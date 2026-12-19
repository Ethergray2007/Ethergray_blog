/**
 * 数字花园 Phase 1 综合测试
 * ============================================================
 * 覆盖：
 *   1. getRelatedPosts 纯计算（标签重合度 + 同系列加权 + 发布时间近度 + 上限 3 篇）
 *   2. getSeries 纯计算（聚合、seriesOrder 升序 + pubDatetime 排序、进度 N/M 与上下篇）
 *   3. 迁移后字段读写（seriesSlug / seriesOrder / stage / mood）与 stage CHECK 约束
 *   4. /api/posts 与 /api/notes 扩展字段校验，以及 /api/notes/:id/sprout 发芽接口与 401 鉴权
 *   5. 已发布文章修订历史读取（按 id / slug 均可，严格脱敏且不泄露草稿/回收站）
 *
 * 跑法：
 *   npm run garden:test
 *
 * 想删掉？删除本文件并移除 package.json 中的 garden:test。
 * ============================================================
 */
import assert from "node:assert/strict";

import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";

import type { Db } from "../../src/db/client.ts";
import { toEntryData } from "../../src/db/loaders/posts.ts";
import { applyMigrations } from "../../src/db/migrate-for-test.ts";
import { createNote } from "../../src/db/repositories/notes.ts";
import {
  createPost,
  softDeletePost,
  updatePost,
} from "../../src/db/repositories/posts.ts";
import * as schema from "../../src/db/schema.ts";
import { createMemoryMediaStore } from "../../src/lib/mediaStore.ts";
import { listPublicNotes } from "../../src/lib/publicNotes.ts";
import {
  listPublicPostRevisions,
  listPublicPosts,
} from "../../src/lib/publicPosts.ts";
import type { ResolveUser } from "../../src/pages/api/_routes/auth.ts";
import { createApi } from "../../src/pages/api/_routes/index.ts";
import {
  getRelatedPosts,
  type RelatedPostCandidate,
} from "../../src/utils/getRelatedPosts.ts";
import {
  formatSeriesName,
  getPostSeriesContext,
  getSeriesBySlug,
  getSeriesList,
  type SeriesPostCandidate,
} from "../../src/utils/getSeries.ts";

let passed = 0;

async function check(name: string, run: () => Promise<void> | void) {
  await run();
  passed++;
  console.log(`  ✅ ${name}`);
}

function errorChainContains(error: unknown, keyword: string): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current; depth++) {
    const message =
      current instanceof Error ? current.message : String(current);
    if (message.includes(keyword)) return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

/* ==================================================================
 * 1. 纯函数：getRelatedPosts
 * ================================================================ */
await check(
  "getRelatedPosts 按标签重合度 + 同系列加权 + 时间近度排序，上限 3 篇且排除自身与草稿",
  () => {
    const current: RelatedPostCandidate = {
      id: "gl-01",
      data: {
        title: "OpenGL 入门 01",
        pubDatetime: new Date("2026-10-10T00:00:00Z"),
        tags: ["OpenGL", "GLSL", "图形学"],
        seriesSlug: "opengl-101",
        seriesOrder: 1,
      },
    };

    const candidates: RelatedPostCandidate[] = [
      current,
      {
        id: "gl-02",
        data: {
          title: "OpenGL 入门 02（同系列相邻 + 2 共同标签）",
          pubDatetime: new Date("2026-10-12T00:00:00Z"),
          tags: ["OpenGL", "GLSL"],
          seriesSlug: "opengl-101",
          seriesOrder: 2,
        },
      },
      {
        id: "draft-related",
        data: {
          title: "草稿即使同系列同标签也不应入选",
          pubDatetime: new Date("2026-10-11T00:00:00Z"),
          tags: ["OpenGL", "GLSL", "图形学"],
          seriesSlug: "opengl-101",
          seriesOrder: 2,
          draft: true,
        },
      },
      {
        id: "shader-near",
        data: {
          title: "近期单标签相关",
          pubDatetime: new Date("2026-10-09T00:00:00Z"),
          tags: ["GLSL"],
        },
      },
      {
        id: "shader-old",
        data: {
          title: "两年前单标签相关",
          pubDatetime: new Date("2024-01-01T00:00:00Z"),
          tags: ["GLSL"],
        },
      },
      {
        id: "math-two-tags",
        data: {
          title: "两个共同标签（非同系列）",
          pubDatetime: new Date("2026-09-01T00:00:00Z"),
          tags: ["OpenGL", "图形学"],
        },
      },
      {
        id: "unrelated-cooking",
        data: {
          title: "完全无关文章",
          pubDatetime: new Date("2026-10-10T00:00:00Z"),
          tags: ["做饭"],
        },
      },
    ];

    const originalOrder = candidates.map(p => p.id);
    const related = getRelatedPosts(current, candidates);

    assert.deepEqual(
      related.map(p => p.id),
      ["gl-02", "math-two-tags", "shader-near"]
    );
    assert.deepEqual(
      candidates.map(p => p.id),
      originalOrder,
      "不应修改入参数组"
    );

    // 孤立文章（无共同标签也无系列）返回空数组
    const lonely = candidates.find(p => p.id === "unrelated-cooking")!;
    assert.deepEqual(getRelatedPosts(lonely, candidates), []);
  }
);

/* ==================================================================
 * 2. 纯函数：getSeries
 * ================================================================ */
await check(
  "getSeries 聚合系列、按 seriesOrder 升序与 pubDatetime 排序并计算进度和上下篇",
  () => {
    const posts: SeriesPostCandidate[] = [
      {
        id: "p3",
        data: {
          title: "第三篇（无序号，按时间垫后）",
          pubDatetime: new Date("2026-10-01T00:00:00Z"),
          tags: ["graphics"],
          seriesSlug: "soft-renderer",
          seriesOrder: null,
          stage: "seedling",
        },
      },
      {
        id: "p2",
        data: {
          title: "第二篇",
          pubDatetime: new Date("2026-10-05T00:00:00Z"),
          tags: ["graphics"],
          seriesSlug: "soft-renderer",
          seriesOrder: 2,
          stage: "budding",
        },
      },
      {
        id: "p1",
        data: {
          title: "第一篇",
          pubDatetime: new Date("2026-10-02T00:00:00Z"),
          tags: ["graphics"],
          seriesSlug: "soft-renderer",
          seriesOrder: 1,
          stage: "evergreen",
        },
      },
      {
        id: "draft-in-series",
        data: {
          title: "草稿不计入系列",
          pubDatetime: new Date("2026-10-06T00:00:00Z"),
          tags: ["graphics"],
          seriesSlug: "soft-renderer",
          seriesOrder: 3,
          draft: true,
        },
      },
      {
        id: "standalone",
        data: {
          title: "独立文章",
          pubDatetime: new Date("2026-10-10T00:00:00Z"),
          tags: ["misc"],
          seriesSlug: null,
        },
      },
    ];

    const list = getSeriesList(posts);
    assert.equal(list.length, 1);
    assert.equal(list[0]!.slug, "soft-renderer");
    assert.equal(list[0]!.name, "Soft Renderer");
    assert.equal(list[0]!.count, 3);
    assert.deepEqual(
      list[0]!.posts.map(p => p.id),
      ["p1", "p2", "p3"]
    );
    assert.equal(list[0]!.firstPost.id, "p1");

    assert.equal(formatSeriesName("图形学-入门"), "图形学 入门");
    assert.equal(getSeriesBySlug(posts, "soft-renderer")?.count, 3);
    assert.equal(getSeriesBySlug(posts, "missing-series"), null);

    const middleCtx = getPostSeriesContext(posts, posts[1]!);
    assert.ok(middleCtx);
    assert.equal(middleCtx.currentPosition, 2);
    assert.equal(middleCtx.total, 3);
    assert.equal(middleCtx.prevPost?.id, "p1");
    assert.equal(middleCtx.nextPost?.id, "p3");

    const firstCtx = getPostSeriesContext(posts, posts[2]!);
    assert.equal(firstCtx?.prevPost, null);
    assert.equal(firstCtx?.nextPost?.id, "p2");

    const standaloneCtx = getPostSeriesContext(posts, posts[4]!);
    assert.equal(standaloneCtx, null);
  }
);

/* ==================================================================
 * 3. PGlite 迁移、新字段读写、CHECK 约束与 API / 发芽 / 修订历史集成测试
 * ================================================================ */
const client = new PGlite();
const db = drizzle(client, { schema }) as unknown as Db;
await applyMigrations(client);

const alwaysLoggedIn: ResolveUser = async () => ({
  id: "owner",
  username: "ethergray",
});
const neverLoggedIn: ResolveUser = async () => null;
const authedApp = createApi(db, alwaysLoggedIn, createMemoryMediaStore());
const anonApp = createApi(db, neverLoggedIn, createMemoryMediaStore());

async function req(
  app: { handle: (r: Request) => Promise<Response> },
  method: string,
  path: string,
  body?: unknown
) {
  const res = await app.handle(
    new Request(`http://localhost${path}`, {
      method,
      headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  );
  return {
    status: res.status,
    body: (await res.json().catch(() => null)) as Record<string, unknown> | null,
  };
}

try {
  await check("迁移后 series 索引与 posts_stage_allowed CHECK 约束已就位并生效", async () => {
    const indexes = await client.query<{ indexname: string }>(
      "SELECT indexname FROM pg_indexes WHERE tablename = 'posts'"
    );
    assert.ok(
      indexes.rows.some(r => r.indexname === "posts_series_slug_order_idx"),
      "缺少 posts_series_slug_order_idx 索引"
    );

    let rejected = false;
    try {
      await db.insert(schema.posts).values({
        slug: "invalid-stage-db",
        title: "非法成熟度",
        status: "draft",
        stage: "invalid_stage",
      });
    } catch (error) {
      rejected = errorChainContains(error, "posts_stage_allowed");
    }
    assert.equal(rejected, true, "非法 stage 应被 posts_stage_allowed 约束拒绝");
  });

  await check("文章与说说新字段在仓库层、toEntryData 与公开数据层完整透传", async () => {
    const row = await createPost(db, {
      slug: "shader-basics-1",
      title: "Shader 基础 01",
      description: "第一篇",
      body: "初始正文内容",
      tags: ["GLSL"],
      status: "published",
      seriesSlug: "shader-101",
      seriesOrder: 1,
      stage: "budding",
    });

    assert.equal(row.seriesSlug, "shader-101");
    assert.equal(row.seriesOrder, 1);
    assert.equal(row.stage, "budding");

    const mapped = toEntryData(row);
    assert.equal(mapped.seriesSlug, "shader-101");
    assert.equal(mapped.seriesOrder, 1);
    assert.equal(mapped.stage, "budding");

    const pubPosts = await listPublicPosts(db);
    const hit = pubPosts.find(p => p.id === "shader-basics-1");
    assert.ok(hit);
    assert.equal(hit.data.seriesSlug, "shader-101");
    assert.equal(hit.data.seriesOrder, 1);
    assert.equal(hit.data.stage, "budding");

    const note = await createNote(db, {
      body: "刚写完一个抗锯齿 Shader",
      tags: ["图形学"],
      mood: "coding",
    });
    assert.equal(note.mood, "coding");

    const pubNotes = await listPublicNotes({}, db);
    assert.equal(pubNotes[0]?.mood, "coding");
  });

  await check("POST / PATCH /api/posts 支持 seriesSlug / seriesOrder / stage 校验与清空", async () => {
    assert.equal(
      (
        await req(authedApp, "POST", "/api/posts", {
          title: "非法阶段",
          stage: "master",
        })
      ).status,
      422
    );
    assert.equal(
      (
        await req(authedApp, "POST", "/api/posts", {
          title: "非法序号 0",
          seriesOrder: 0,
        })
      ).status,
      422
    );
    assert.equal(
      (
        await req(authedApp, "POST", "/api/posts", {
          title: "非法小数序号",
          seriesOrder: 1.5,
        })
      ).status,
      422
    );

    const created = await req(authedApp, "POST", "/api/posts", {
      title: "OpenGL 管线笔记",
      seriesSlug: "OpenGL Basics",
      seriesOrder: 2,
      stage: "seedling",
    });
    assert.equal(created.status, 201);
    const createdPost = created.body?.post as {
      id: number;
      seriesSlug: string | null;
      seriesOrder: number | null;
      stage: string | null;
    };
    assert.equal(createdPost.seriesSlug, "opengl-basics");
    assert.equal(createdPost.seriesOrder, 2);
    assert.equal(createdPost.stage, "seedling");

    const cleared = await req(authedApp, "PATCH", `/api/posts/${createdPost.id}`, {
      seriesSlug: "",
      seriesOrder: null,
      stage: "",
    });
    assert.equal(cleared.status, 200);
    const clearedPost = cleared.body?.post as typeof createdPost;
    assert.equal(clearedPost.seriesSlug, null);
    assert.equal(clearedPost.seriesOrder, null);
    assert.equal(clearedPost.stage, null);
  });

  await check("POST /api/notes 与 /api/notes/:id/sprout 校验、401 鉴权与一键发芽闭环", async () => {
    // 超过 24 字符的 mood 应返回 422
    assert.equal(
      (
        await req(authedApp, "POST", "/api/notes", {
          body: "测试心情超长",
          mood: "字".repeat(25),
        })
      ).status,
      422
    );

    const noteRes = await req(authedApp, "POST", "/api/notes", {
      body: "## PBR 粗糙度直觉\n\n粗糙度越大，高光越发散，能量守恒体现在 BRDF 归一化里。",
      tags: ["图形学", "Shader"],
      mood: "调 Shader 中",
    });
    assert.equal(noteRes.status, 201);
    const note = noteRes.body?.note as {
      id: number;
      body: string;
      tags: string[];
      mood: string | null;
    };
    assert.equal(note.mood, "调 Shader 中");

    // 更新说说心情并清空
    const patchMood = await req(authedApp, "PATCH", `/api/notes/${note.id}`, {
      mood: "thinking",
    });
    assert.equal(patchMood.status, 200);
    assert.equal((patchMood.body?.note as { mood: string | null }).mood, "thinking");

    // 未登录发芽必须返回 401
    assert.equal(
      (await req(anonApp, "POST", `/api/notes/${note.id}/sprout`)).status,
      401
    );
    // 非法 id 返回 400；不存在的说说返回 404
    assert.equal(
      (await req(authedApp, "POST", "/api/notes/abc/sprout")).status,
      400
    );
    assert.equal(
      (await req(authedApp, "POST", "/api/notes/99999/sprout")).status,
      404
    );

    // 第一次发芽
    const sprout1 = await req(authedApp, "POST", `/api/notes/${note.id}/sprout`);
    assert.equal(sprout1.status, 201);
    const draft1 = sprout1.body?.post as {
      id: number;
      slug: string;
      title: string;
      body: string;
      tags: string[];
      status: string;
      stage: string | null;
    };
    assert.equal(draft1.status, "draft");
    assert.equal(draft1.stage, "seedling");
    assert.equal(draft1.body, note.body);
    assert.deepEqual(draft1.tags, ["图形学", "Shader"]);
    assert.equal(draft1.title, "PBR 粗糙度直觉");
    assert.ok(draft1.slug.length > 0);

    // 同一条说说再次发芽，自动生成不冲突的新 slug
    const sprout2 = await req(authedApp, "POST", `/api/notes/${note.id}/sprout`);
    assert.equal(sprout2.status, 201);
    const draft2 = sprout2.body?.post as { id: number; slug: string };
    assert.notEqual(draft2.id, draft1.id);
    assert.notEqual(draft2.slug, draft1.slug);
  });

  await check("listPublicPostRevisions 按 id / slug 读取脱敏修订节点且不泄露草稿与回收站", async () => {
    const pub = await createPost(db, {
      slug: "growth-log-demo",
      title: "生长日志测试篇",
      body: "第一版正文，十个字左右。",
      tags: ["数字花园"],
      status: "published",
      stage: "seedling",
    });

    await updatePost(db, pub.id, {
      body: "第二版正文，补充了更多推导过程与实验截图说明。",
      stage: "budding",
    });
    await updatePost(db, pub.id, {
      body: "第三版常青正文，完整整理了全部细节与结论。",
      stage: "evergreen",
    });

    const byId = await listPublicPostRevisions(pub.id, db);
    const bySlug = await listPublicPostRevisions("growth-log-demo", db);
    assert.equal(byId.length, 2);
    assert.equal(bySlug.length, 2);
    assert.deepEqual(
      byId.map(item => item.id),
      bySlug.map(item => item.id)
    );

    // 严格脱敏校验：只暴露 id、createdAt、charCount，不泄露正文/标题/状态等
    const keys = Object.keys(byId[0]!).sort();
    assert.deepEqual(keys, ["charCount", "createdAt", "id"]);
    assert.ok(byId[0]!.createdAt instanceof Date);
    assert.ok(byId[0]!.charCount > 0);

    // 移入回收站后，不再对外暴露修订历史
    await softDeletePost(db, pub.id);
    assert.deepEqual(await listPublicPostRevisions(pub.id, db), []);
    assert.deepEqual(await listPublicPostRevisions("growth-log-demo", db), []);

    // 草稿修改产生修订后，同样不对外暴露
    const draft = await createPost(db, {
      slug: "private-draft-rev",
      title: "私密草稿",
      body: "草稿第一版",
      status: "draft",
    });
    await updatePost(db, draft.id, { body: "草稿第二版" });
    assert.deepEqual(await listPublicPostRevisions(draft.id, db), []);
    assert.deepEqual(await listPublicPostRevisions("private-draft-rev", db), []);
  });

  console.log(`\n🎉 数字花园 Phase 1 测试：${passed} 项通过。`);
} finally {
  await client.close();
}
