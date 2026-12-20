/**
 * 数据库迁移完整性与漂移守卫
 * ============================================================
 * 验证三件事：
 *   1. drizzle/meta/_journal.json 与 drizzle/*.sql 严格一一对应（无孤儿或缺失 SQL）
 *   2. 每个迁移的快照文件 drizzle/meta/XXXX_snapshot.json 均存在且可解析
 *   3. 按 journal 顺序在全新的 PGlite 上可以一次性跑通，并具备核心表与约束
 *
 * 跑法：
 *   npm run migrations:test
 * ============================================================
 */
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import { PGlite } from "@electric-sql/pglite";

import {
  applyMigrations,
  listJournalMigrationFiles,
} from "../../src/db/migrate-for-test.ts";

let passed = 0;

async function check(name: string, run: () => Promise<void> | void) {
  await run();
  passed++;
  console.log(`  ✅ ${name}`);
}

const migrationsDir = "drizzle";

await check("_journal.json 与 drizzle/*.sql 文件集合严格一一对应", async () => {
  const journalFiles = await listJournalMigrationFiles(migrationsDir);
  const diskSqlFiles = (await readdir(migrationsDir))
    .filter(name => name.endsWith(".sql"))
    .sort();

  assert.deepEqual([...journalFiles].sort(), diskSqlFiles);
});

await check("每一条迁移都存在对应的 Drizzle 快照文件", async () => {
  const journalFiles = await listJournalMigrationFiles(migrationsDir);
  for (let idx = 0; idx < journalFiles.length; idx++) {
    const prefix = String(idx).padStart(4, "0");
    const snapshotPath = path.join(
      migrationsDir,
      "meta",
      `${prefix}_snapshot.json`
    );
    const raw = await readFile(snapshotPath, "utf8");
    const parsed = JSON.parse(raw) as { id?: string; dialect?: string };
    assert.equal(parsed.dialect, "postgresql", `${snapshotPath} 方言应为 postgresql`);
    assert.ok(parsed.id, `${snapshotPath} 缺少 id`);
  }
});

const client = new PGlite();
try {
  await check("全新 PGlite 可按 journal 顺序一次性应用全部迁移", async () => {
    const applied = await applyMigrations(client, migrationsDir);
    assert.ok(applied >= 4, `预期至少 4 个迁移，实际 ${applied}`);
  });

  await check("核心表、列、部分唯一索引与 CHECK 约束均已就位", async () => {
    const tables = await client.query<{ tablename: string }>(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public'"
    );
    const tableNames = new Set(tables.rows.map(row => row.tablename));
    assert.ok(tableNames.has("posts"), "缺少 posts 表");
    assert.ok(tableNames.has("post_revisions"), "缺少 post_revisions 表");
    assert.ok(tableNames.has("notes"), "缺少 notes 表");
    assert.ok(tableNames.has("post_metrics"), "缺少 post_metrics 表");
    assert.ok(tableNames.has("post_metric_events"), "缺少 post_metric_events 表");
    assert.ok(tableNames.has("post_links"), "缺少 post_links 表");

    const constraints = await client.query<{ conname: string }>(
      "SELECT conname FROM pg_constraint WHERE conrelid = 'posts'::regclass"
    );
    const constraintNames = new Set(constraints.rows.map(row => row.conname));
    assert.ok(
      constraintNames.has("posts_status_allowed"),
      "缺少 posts_status_allowed 检查约束"
    );
    assert.ok(
      constraintNames.has("posts_published_requires_date"),
      "缺少 posts_published_requires_date 检查约束"
    );

    const indexes = await client.query<{
      indexname: string;
      indexdef: string;
    }>("SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'posts'");
    const slugIndex = indexes.rows.find(
      row => row.indexname === "posts_slug_unique"
    );
    assert.ok(slugIndex, "缺少 posts_slug_unique 索引");
    assert.match(
      slugIndex.indexdef,
      /WHERE \(deleted_at IS NULL\)/i,
      "posts_slug_unique 应为软删除部分唯一索引"
    );
  });
} finally {
  await client.close();
}

console.log(`\n🎉 迁移完整性守卫：${passed} 项通过。`);
