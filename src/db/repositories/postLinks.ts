/**
 * 文章双向链接边表仓库（单条 SQL CTE 原子刷新，兼容 Neon HTTP 驱动）
 * ============================================================
 * 【为什么使用单条 PostgreSQL 数据修改 CTE 而不是 db.transaction()】
 * 生产环境走 Neon HTTP 驱动（见 src/db/client.ts），不支持交互式事务。
 * 单条数据修改 CTE（WITH incoming ... deleted AS (DELETE ...) INSERT ... ON CONFLICT DO UPDATE）
 * 在数据库引擎内天然作为一个原子语句执行，既零事务报错、又只需一次 HTTP 往返；
 * 同时把「删除不再引用的旧边」与「插入/更新现存边」拆成互不相交的两组目标行，
 * 避免 PostgreSQL 同快照下删除再插同一主键行触发冲突丢行。
 *
 * 想删掉这个功能？
 *   1. 删掉本文件与 src/utils/wikiLinks.ts、src/utils/markdown/remarkWikiLinks.ts
 *   2. 移除 src/pages/api/_routes/posts.ts 与 src/lib/publicPosts.ts 中的调用
 *   3. 删掉文章页里的 <Backlinks /> 与 <LinkPreview />
 * ============================================================
 */
import { and, desc, eq, isNull, lte, sql } from "drizzle-orm";

import type { Db } from "../client.ts";
import { POST_STATUS, postLinks, posts } from "../schema.ts";
import {
  MAX_CONTEXT_SNIPPET_LENGTH,
  normalizeWikiSlug,
  truncateCodePoints,
  type ExtractedWikiLink,
} from "../../utils/wikiLinks.ts";

export type PublicBacklinkRow = {
  slug: string;
  title: string;
  description: string;
  pubDatetime: Date;
  contextSnippet: string;
};

/**
 * 原子刷新单篇文章在 post_links 中的全部出链边。
 *
 * - 当 links 为空时：单条 DELETE 清空旧出链。
 * - 当 links 非空时：单条 PostgreSQL 数据修改 CTE 删除已移除的旧边，
 *   并原子 UPSERT 保留边与新增边（更新 context_snippet），严禁 db.transaction()。
 */
export async function syncPostLinks(
  db: Db,
  sourcePostId: number,
  links: readonly ExtractedWikiLink[]
): Promise<void> {
  // 防御性规范化与按 targetSlug 去重（保留首次出现的摘录），防止 VALUES 内出现重复主键
  const deduped = new Map<string, string>();
  for (const link of links) {
    const targetSlug = normalizeWikiSlug(link.targetSlug);
    if (!targetSlug || deduped.has(targetSlug)) {
      continue;
    }
    const snippet = truncateCodePoints(
      (link.contextSnippet ?? "").trim(),
      MAX_CONTEXT_SNIPPET_LENGTH
    );
    deduped.set(targetSlug, snippet);
  }

  if (deduped.size === 0) {
    await db.delete(postLinks).where(eq(postLinks.sourcePostId, sourcePostId));
    return;
  }

  const rows = [...deduped.entries()];
  const valuesSql = sql.join(
    rows.map(
      ([targetSlug, contextSnippet]) =>
        sql`(${targetSlug}::text, ${contextSnippet}::text)`
    ),
    sql`, `
  );

  // 单条 PostgreSQL CTE：
  //   1. deleted 仅删掉新出链集合之外的旧边（与插入/更新目标行完全不相交）
  //   2. INSERT ... ON CONFLICT DO UPDATE 原子写入新增边并刷新保留边的上下文摘录
  await db.execute(sql`
    WITH incoming("target_slug", "context_snippet") AS (
      VALUES ${valuesSql}
    ),
    deleted AS (
      DELETE FROM "post_links"
      WHERE "source_post_id" = ${sourcePostId}
        AND "target_slug" NOT IN (SELECT "target_slug" FROM incoming)
    )
    INSERT INTO "post_links" ("source_post_id", "target_slug", "context_snippet")
    SELECT ${sourcePostId}, "target_slug", "context_snippet"
    FROM incoming
    ON CONFLICT ("source_post_id", "target_slug")
    DO UPDATE SET "context_snippet" = EXCLUDED."context_snippet"
  `);
}

/**
 * 查询引用了指定 targetSlug 的**已公开发布**反向引用文章列表。
 *
 * 安全过滤（INNER JOIN posts）：
 *   · status = 'published'
 *   · deleted_at IS NULL
 *   · published_at <= now
 *   · 排除自身 slug（防止文章改名后自引用残留）
 * 严格屏蔽草稿、回收站与未来定时发布的文章。
 */
export async function listBacklinksForSlug(
  db: Db,
  targetSlug: string,
  now: Date = new Date()
): Promise<PublicBacklinkRow[]> {
  const normalizedTarget = normalizeWikiSlug(targetSlug);
  if (!normalizedTarget) {
    return [];
  }

  const rows = await db
    .select({
      slug: posts.slug,
      title: posts.title,
      description: posts.description,
      publishedAt: posts.publishedAt,
      contextSnippet: postLinks.contextSnippet,
    })
    .from(postLinks)
    .innerJoin(posts, eq(postLinks.sourcePostId, posts.id))
    .where(
      and(
        eq(postLinks.targetSlug, normalizedTarget),
        eq(posts.status, POST_STATUS.published),
        isNull(posts.deletedAt),
        lte(posts.publishedAt, now),
        sql`${posts.slug} <> ${normalizedTarget}`
      )
    )
    .orderBy(desc(posts.publishedAt), desc(posts.id));

  return rows
    .filter(
      (row): row is typeof row & { publishedAt: Date } =>
        row.publishedAt instanceof Date
    )
    .map(row => ({
      slug: row.slug,
      title: row.title,
      description: row.description,
      pubDatetime: row.publishedAt,
      contextSnippet: row.contextSnippet,
    }));
}
