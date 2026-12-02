/**
 * 文章阅读量与点赞仓库（单条 SQL CTE 原子更新，兼容 Neon HTTP 驱动）
 * ============================================================
 * 【为什么用单条 PostgreSQL CTE 而不是 db.transaction()】
 * Neon HTTP 驱动不支持交互式事务（见 src/db/client.ts）。
 * PostgreSQL 的单条数据修改 CTE（WITH ... INSERT/DELETE/UPDATE ... SELECT）
 * 在数据库引擎内天然作为一个原子语句执行，既零事务报错、又只需一次 HTTP 往返，
 * 并发下阅读去重与点赞切换计数严格一致。
 *
 * 想删除：连同 post_metrics / post_metric_events 表、metrics 路由与 PostMetrics.astro 一起删。
 * ============================================================
 */
import { and, eq, lt, sql } from "drizzle-orm";

import type { Db } from "../client.ts";
import { postMetricEvents, postMetrics } from "../schema.ts";
import { viewWindowBucket } from "../../lib/visitorHash.ts";

export type PostMetricsSnapshot = {
  views: number;
  likes: number;
  liked: boolean;
};

/** 兼容 Drizzle Neon HTTP 与 PGlite 两种 execute() 返回结果行数组 */
function extractRows<T>(result: unknown): T[] {
  if (Array.isArray(result)) {
    return result as T[];
  }
  if (
    result &&
    typeof result === "object" &&
    "rows" in result &&
    Array.isArray((result as { rows?: unknown }).rows)
  ) {
    return (result as { rows: T[] }).rows;
  }
  return [];
}

/** 查询单篇文章的阅读量、点赞数，以及当前访客是否已点赞 */
export async function getPostMetrics(
  db: Db,
  postId: number,
  visitorHash: string
): Promise<PostMetricsSnapshot> {
  const [counterRows, likeRows] = await Promise.all([
    db
      .select({ views: postMetrics.views, likes: postMetrics.likes })
      .from(postMetrics)
      .where(eq(postMetrics.postId, postId))
      .limit(1),
    db
      .select({ kind: postMetricEvents.kind })
      .from(postMetricEvents)
      .where(
        and(
          eq(postMetricEvents.postId, postId),
          eq(postMetricEvents.kind, "like"),
          eq(postMetricEvents.visitorHash, visitorHash),
          eq(postMetricEvents.windowBucket, 0)
        )
      )
      .limit(1),
  ]);

  return {
    views: Number(counterRows[0]?.views ?? 0),
    likes: Number(counterRows[0]?.likes ?? 0),
    liked: likeRows.length > 0,
  };
}

/**
 * 原子登记一次阅读（同访客同文章 30 分钟内仅 +1）。
 */
export async function recordPostView(
  db: Db,
  postId: number,
  visitorHash: string,
  now: Date = new Date()
): Promise<PostMetricsSnapshot & { counted: boolean }> {
  const bucket = viewWindowBucket(now);

  const raw = await db.execute(sql`
    WITH ins AS (
      INSERT INTO "post_metric_events" ("post_id", "kind", "visitor_hash", "window_bucket")
      VALUES (${postId}, 'view', ${visitorHash}, ${bucket})
      ON CONFLICT DO NOTHING
      RETURNING 1
    ),
    upserted AS (
      INSERT INTO "post_metrics" ("post_id", "views", "likes", "updated_at")
      SELECT ${postId}, 1, 0, now() FROM ins
      ON CONFLICT ("post_id") DO UPDATE
        SET "views" = "post_metrics"."views" + 1, "updated_at" = now()
      RETURNING "views", "likes"
    )
    SELECT
      COALESCE(
        (SELECT "views" FROM upserted),
        (SELECT "views" FROM "post_metrics" WHERE "post_id" = ${postId}),
        0
      ) AS "views",
      COALESCE(
        (SELECT "likes" FROM upserted),
        (SELECT "likes" FROM "post_metrics" WHERE "post_id" = ${postId}),
        0
      ) AS "likes",
      EXISTS(
        SELECT 1 FROM "post_metric_events"
        WHERE "post_id" = ${postId}
          AND "kind" = 'like'
          AND "visitor_hash" = ${visitorHash}
          AND "window_bucket" = 0
      ) AS "liked",
      EXISTS(SELECT 1 FROM ins) AS "counted"
  `);

  const row = extractRows<{
    views: number | string;
    likes: number | string;
    liked: boolean;
    counted: boolean;
  }>(raw)[0];

  return {
    views: Number(row?.views ?? 0),
    likes: Number(row?.likes ?? 0),
    liked: Boolean(row?.liked),
    counted: Boolean(row?.counted),
  };
}

/**
 * 原子切换点赞状态（已赞 → 取消赞；未赞 → 点赞）。
 *
 * 利用 PostgreSQL 数据修改 CTE 共享同一快照的特性：
 *   · deleted 尝试删除已有 like 记录
 *   · inserted 仅在 deleted 为空时插入（并带 ON CONFLICT DO NOTHING 防并发双插）
 *   · 同步原子加减 post_metrics.likes（下限保护为 0）
 */
export async function togglePostLike(
  db: Db,
  postId: number,
  visitorHash: string
): Promise<PostMetricsSnapshot> {
  const raw = await db.execute(sql`
    WITH deleted AS (
      DELETE FROM "post_metric_events"
      WHERE "post_id" = ${postId}
        AND "kind" = 'like'
        AND "visitor_hash" = ${visitorHash}
        AND "window_bucket" = 0
      RETURNING 1
    ),
    inserted AS (
      INSERT INTO "post_metric_events" ("post_id", "kind", "visitor_hash", "window_bucket")
      SELECT ${postId}, 'like', ${visitorHash}, 0
      WHERE NOT EXISTS (SELECT 1 FROM deleted)
      ON CONFLICT DO NOTHING
      RETURNING 1
    ),
    inc AS (
      INSERT INTO "post_metrics" ("post_id", "views", "likes", "updated_at")
      SELECT ${postId}, 0, 1, now() FROM inserted
      ON CONFLICT ("post_id") DO UPDATE
        SET "likes" = "post_metrics"."likes" + 1, "updated_at" = now()
      RETURNING "views", "likes"
    ),
    dec AS (
      UPDATE "post_metrics"
      SET "likes" = GREATEST("likes" - 1, 0), "updated_at" = now()
      WHERE "post_id" = ${postId} AND EXISTS (SELECT 1 FROM deleted)
      RETURNING "views", "likes"
    )
    SELECT
      COALESCE(
        (SELECT "views" FROM inc),
        (SELECT "views" FROM dec),
        (SELECT "views" FROM "post_metrics" WHERE "post_id" = ${postId}),
        0
      ) AS "views",
      COALESCE(
        (SELECT "likes" FROM inc),
        (SELECT "likes" FROM dec),
        (SELECT "likes" FROM "post_metrics" WHERE "post_id" = ${postId}),
        0
      ) AS "likes",
      EXISTS(SELECT 1 FROM inserted) AS "liked"
  `);

  const row = extractRows<{
    views: number | string;
    likes: number | string;
    liked: boolean;
  }>(raw)[0];

  return {
    views: Number(row?.views ?? 0),
    likes: Number(row?.likes ?? 0),
    liked: Boolean(row?.liked),
  };
}

/** 清理超过指定保留期的过期阅读去重窗口记录（可选按需调用） */
export async function pruneExpiredViewEvents(
  db: Db,
  before: Date
): Promise<void> {
  await db
    .delete(postMetricEvents)
    .where(
      and(
        eq(postMetricEvents.kind, "view"),
        lt(postMetricEvents.createdAt, before)
      )
    );
}
