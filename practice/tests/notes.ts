/**
 * 说说动态化测试：纯排序 + 数据库 CRUD + 幂等导入 + /api/notes 权限与增删改查
 * ============================================================
 * 使用 PGlite 内存库与替身鉴权，不碰线上数据。
 *
 * 跑法：
 *   npm run notes:test
 * ============================================================
 */
import assert from "node:assert/strict";

import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";

import type { Db } from "../../src/db/client.ts";
import { applyMigrations } from "../../src/db/migrate-for-test.ts";
import { importNoteIdempotent } from "../../src/db/repositories/notes.ts";
import * as schema from "../../src/db/schema.ts";
import { createMemoryMediaStore } from "../../src/lib/mediaStore.ts";
import {
  countPublicNotes,
  listPublicNotes,
} from "../../src/lib/publicNotes.ts";
import type { ResolveUser } from "../../src/pages/api/_routes/auth.ts";
import { createApi } from "../../src/pages/api/_routes/index.ts";
import { getNotes, getNoteTags } from "../../src/utils/getNotes.ts";

let passed = 0;

async function check(name: string, run: () => Promise<void> | void) {
  await run();
  passed++;
  console.log(`  ✅ ${name}`);
}

/* ==================================================================
 * 1. 纯排序与标签聚合
 * ================================================================ */
await check("按发布时间倒序排列，同时间按 id 稳定兜底且不修改原数组", () => {
  const input = [
    { id: 2, publishedAt: new Date("2026-09-25T10:00:00+08:00"), tags: ["A"] },
    { id: 3, publishedAt: new Date("2026-09-30T21:20:00+08:00"), tags: ["B"] },
    { id: 1, publishedAt: new Date("2026-09-30T21:20:00+08:00"), tags: ["A"] },
  ];
  const sorted = getNotes(input);
  assert.deepEqual(
    sorted.map(n => n.id),
    [1, 3, 2]
  );
  assert.deepEqual(
    input.map(n => n.id),
    [2, 3, 1]
  );
  assert.deepEqual(getNoteTags(input), [
    { tag: "A", count: 2 },
    { tag: "B", count: 1 },
  ]);
});

/* ==================================================================
 * 2. PGlite 仓库、公开数据与 /api/notes 权限集成测试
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
  await check("未登录访问 /api/notes 全部读写接口均返回 401", async () => {
    assert.equal((await req(anonApp, "GET", "/api/notes")).status, 401);
    assert.equal(
      (await req(anonApp, "POST", "/api/notes", { body: "偷偷发" })).status,
      401
    );
    assert.equal(
      (await req(anonApp, "PATCH", "/api/notes/1", { body: "偷偷改" })).status,
      401
    );
    assert.equal((await req(anonApp, "DELETE", "/api/notes/1")).status, 401);
  });

  await check("幂等导入同一条说说两次只生成一条记录", async () => {
    const seed = {
      publishedAt: new Date("2026-09-25T10:30:00+08:00"),
      tags: ["开始"],
      body: "第一条历史说说",
    };
    const first = await importNoteIdempotent(db, seed);
    const second = await importNoteIdempotent(db, seed);
    assert.equal(first.created, true);
    assert.equal(second.created, false);
    assert.equal(await countPublicNotes(db), 1);
  });

  await check("已登录完成说说的发布、标签筛选、编辑与删除闭环", async () => {
    assert.equal(
      (await req(authedApp, "POST", "/api/notes", { body: "   " })).status,
      422
    );

    const created = await req(authedApp, "POST", "/api/notes", {
      body: "实时发布的**动态说说**",
      tags: ["开发", "开发", " 博客 "],
    });
    assert.equal(created.status, 201);
    const createdNote = created.body?.note as {
      id: number;
      tags: string[];
      body: string;
    };
    assert.deepEqual(createdNote.tags, ["开发", "博客"]);
    assert.equal(await countPublicNotes(db), 2);

    const tagged = await listPublicNotes({ tag: "博客" }, db);
    assert.equal(tagged.length, 1);
    assert.equal(tagged[0]!.id, createdNote.id);

    const patched = await req(
      authedApp,
      "PATCH",
      `/api/notes/${createdNote.id}`,
      { body: "已修改后的说说正文" }
    );
    assert.equal(patched.status, 200);
    assert.equal(
      (patched.body?.note as { body: string }).body,
      "已修改后的说说正文"
    );

    assert.equal(
      (await req(authedApp, "DELETE", `/api/notes/${createdNote.id}`)).status,
      200
    );
    assert.equal(await countPublicNotes(db), 1);
    assert.equal(
      (await req(authedApp, "DELETE", `/api/notes/${createdNote.id}`)).status,
      404
    );
  });

  console.log(`\n🎉 说说动态化测试：${passed} 项通过。`);
} finally {
  await client.close();
}
