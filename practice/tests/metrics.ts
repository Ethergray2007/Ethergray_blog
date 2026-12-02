/**
 * 文章阅读量（PV）与点赞（Likes）互动测试
 * ============================================================
 * 使用 PGlite 真实 PostgreSQL 引擎验证单条 CTE 原子性、30 分钟阅读去重、
 * 点赞切换、跨站 403 拦截与草稿/回收站 404 防探测。
 *
 * 跑法：
 *   npm run metrics:test
 * ============================================================
 */
import assert from "node:assert/strict";

import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";

import type { Db } from "../../src/db/client.ts";
import { applyMigrations } from "../../src/db/migrate-for-test.ts";
import {
  getPostMetrics,
  recordPostView,
  togglePostLike,
} from "../../src/db/repositories/metrics.ts";
import {
  createPost,
  permanentlyDeletePost,
  softDeletePost,
} from "../../src/db/repositories/posts.ts";
import * as schema from "../../src/db/schema.ts";
import { createMemoryMediaStore } from "../../src/lib/mediaStore.ts";
import {
  hashVisitorFromRequest,
  VIEW_WINDOW_MS,
} from "../../src/lib/visitorHash.ts";
import { createApi } from "../../src/pages/api/_routes/index.ts";

let passed = 0;

async function check(name: string, run: () => Promise<void> | void) {
  await run();
  passed++;
  console.log(`  ✅ ${name}`);
}

await check("匿名访客哈希是 64 位单向十六进制串，不暴露明文 IP", () => {
  const reqA = new Request("http://localhost/api/public/posts/demo/view", {
    headers: {
      "x-nf-client-connection-ip": "203.0.113.42",
      "user-agent": "Mozilla/5.0 TestBrowser",
    },
  });
  const h1 = hashVisitorFromRequest(reqA, "salt-one-1234567890");
  const h2 = hashVisitorFromRequest(reqA, "salt-one-1234567890");
  const h3 = hashVisitorFromRequest(reqA, "salt-two-1234567890");

  assert.match(h1, /^[a-f0-9]{64}$/);
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
  assert.ok(!h1.includes("203.0.113.42"));
});

const client = new PGlite();
const db = drizzle(client, { schema }) as unknown as Db;
await applyMigrations(client);

const app = createApi(db, async () => null, createMemoryMediaStore());

try {
  const pubPost = await createPost(db, {
    slug: "中文互动测试",
    title: "中文互动测试",
    status: "published",
    publishedAt: new Date("2026-01-01T00:00:00Z"),
  });
  const draftPost = await createPost(db, {
    slug: "secret-draft",
    title: "私密草稿",
    status: "draft",
  });
  const futurePost = await createPost(db, {
    slug: "future-post",
    title: "未来定时文章",
    status: "published",
    publishedAt: new Date("2099-01-01T00:00:00Z"),
  });
  const trashedPost = await createPost(db, {
    slug: "trashed-post",
    title: "回收站文章",
    status: "published",
    publishedAt: new Date("2026-01-01T00:00:00Z"),
  });
  await softDeletePost(db, trashedPost.id);

  await check("仓库层 CTE：30 分钟窗口内多次与并发阅读仅 +1，跨窗口才再 +1", async () => {
    const t0 = new Date("2026-12-02T10:00:00Z");
    const visitor = "a".repeat(64);
    const other = "b".repeat(64);

    // 并发 3 次同窗口上报，原子去重后仅计 1 次
    const concurrent = await Promise.all([
      recordPostView(db, pubPost.id, visitor, t0),
      recordPostView(db, pubPost.id, visitor, t0),
      recordPostView(db, pubPost.id, visitor, t0),
    ]);
    assert.equal(concurrent.filter(item => item.counted).length, 1);

    const sameWindow = await recordPostView(
      db,
      pubPost.id,
      visitor,
      new Date(t0.getTime() + 60_000)
    );
    assert.equal(sameWindow.counted, false);
    assert.equal(sameWindow.views, 1);

    // 换一个访客 → +1
    const secondVisitor = await recordPostView(db, pubPost.id, other, t0);
    assert.equal(secondVisitor.counted, true);
    assert.equal(secondVisitor.views, 2);

    // 跨过 30 分钟窗口 → 原访客再次计 +1
    const nextWindow = await recordPostView(
      db,
      pubPost.id,
      visitor,
      new Date(t0.getTime() + VIEW_WINDOW_MS + 1000)
    );
    assert.equal(nextWindow.counted, true);
    assert.equal(nextWindow.views, 3);
  });

  await check("仓库层 CTE：点赞切换 0 → 1 → 0 → 1 且多访客独立累加", async () => {
    const v1 = "c".repeat(64);
    const v2 = "d".repeat(64);

    const first = await togglePostLike(db, pubPost.id, v1);
    assert.deepEqual({ likes: first.likes, liked: first.liked }, { likes: 1, liked: true });

    const second = await togglePostLike(db, pubPost.id, v2);
    assert.deepEqual({ likes: second.likes, liked: second.liked }, { likes: 2, liked: true });

    const unlike = await togglePostLike(db, pubPost.id, v1);
    assert.deepEqual({ likes: unlike.likes, liked: unlike.liked }, { likes: 1, liked: false });

    const relike = await togglePostLike(db, pubPost.id, v1);
    assert.deepEqual({ likes: relike.likes, liked: relike.liked }, { likes: 2, liked: true });

    const snap = await getPostMetrics(db, pubPost.id, v1);
    assert.equal(snap.liked, true);
    assert.equal(snap.likes, 2);
  });

  await check("HTTP 路由支持中文 slug、响应 no-store、并拒绝草稿/回收站/未来文章探测", async () => {
    const encoded = encodeURIComponent(pubPost.slug);
    const getRes = await app.handle(
      new Request(`http://localhost/api/public/posts/${encoded}/metrics`, {
        headers: {
          "x-nf-client-connection-ip": "198.51.100.7",
          "user-agent": "ClientA",
        },
      })
    );
    assert.equal(getRes.status, 200);
    assert.equal(getRes.headers.get("cache-control"), "no-store");
    const getBody = (await getRes.json()) as {
      views: number;
      likes: number;
      liked: boolean;
    };
    assert.equal(getBody.views, 3);
    assert.equal(getBody.likes, 2);
    assert.equal(getBody.liked, false);

    // 同源 POST view 与 like
    const viewRes = await app.handle(
      new Request(`http://localhost/api/public/posts/${encoded}/view`, {
        method: "POST",
        headers: {
          origin: "http://localhost",
          "x-nf-client-connection-ip": "198.51.100.7",
          "user-agent": "ClientA",
        },
      })
    );
    assert.equal(viewRes.status, 200);
    assert.equal(((await viewRes.json()) as { views: number }).views, 4);

    const likeRes = await app.handle(
      new Request(`http://localhost/api/public/posts/${encoded}/like`, {
        method: "POST",
        headers: {
          origin: "http://localhost",
          "x-nf-client-connection-ip": "198.51.100.7",
          "user-agent": "ClientA",
        },
      })
    );
    assert.equal(likeRes.status, 200);
    const likeBody = (await likeRes.json()) as { likes: number; liked: boolean };
    assert.equal(likeBody.likes, 3);
    assert.equal(likeBody.liked, true);

    // 跨站 Origin 写请求被 403 拦截
    const evilLike = await app.handle(
      new Request(`http://localhost/api/public/posts/${encoded}/like`, {
        method: "POST",
        headers: { origin: "https://evil.example" },
      })
    );
    assert.equal(evilLike.status, 403);

    // 非公开文章一律 404
    for (const hiddenSlug of [
      draftPost.slug,
      futurePost.slug,
      trashedPost.slug,
      "does-not-exist",
    ]) {
      assert.equal(
        (
          await app.handle(
            new Request(`http://localhost/api/public/posts/${hiddenSlug}/metrics`)
          )
        ).status,
        404
      );
      assert.equal(
        (
          await app.handle(
            new Request(`http://localhost/api/public/posts/${hiddenSlug}/view`, {
              method: "POST",
            })
          )
        ).status,
        404
      );
      assert.equal(
        (
          await app.handle(
            new Request(`http://localhost/api/public/posts/${hiddenSlug}/like`, {
              method: "POST",
            })
          )
        ).status,
        404
      );
    }
  });

  await check("彻底删除文章时级联清空 post_metrics 与 post_metric_events", async () => {
    await permanentlyDeletePost(db, pubPost.id);
    const mCount = await client.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM post_metrics WHERE post_id = $1",
      [pubPost.id]
    );
    const eCount = await client.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM post_metric_events WHERE post_id = $1",
      [pubPost.id]
    );
    assert.equal(mCount.rows[0]?.count, "0");
    assert.equal(eCount.rows[0]?.count, "0");
  });

  console.log(`\n🎉 阅读量与点赞测试：${passed} 项通过。`);
} finally {
  await client.close();
}
