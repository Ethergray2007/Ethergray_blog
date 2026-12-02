/**
 * 导出数据库中的所有说说为 Markdown 备份文件
 * ============================================================
 * 用法：
 *   npm run notes:export                      默认输出到 backups/notes/
 *   npm run notes:export -- --out ./my-notes  指定目录
 *
 * 想删除：删除本文件与 package.json 的 notes:export 命令。
 * ============================================================
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { stringify as stringifyYaml } from "yaml";

import { createDb } from "../src/db/client.ts";
import { listNotes } from "../src/db/repositories/notes.ts";

const args = process.argv.slice(2);
const outIndex = args.indexOf("--out");
const outDir =
  outIndex !== -1 && args[outIndex + 1] ? args[outIndex + 1]! : "backups/notes";

const targetDir = resolve(outDir);
const db = createDb();
const rows = await listNotes(db);

await mkdir(targetDir, { recursive: true });

if (rows.length === 0) {
  console.log(`\n数据库中暂无说说可导出（输出目录：${targetDir}）。\n`);
  process.exit(0);
}

for (const row of rows) {
  const day = row.publishedAt.toISOString().slice(0, 10);
  const filename = `${day}-note-${row.id}.md`;
  const fm = stringifyYaml({
    date: row.publishedAt.toISOString(),
    tags: row.tags,
  }).trimEnd();
  const body = row.body.replace(/\r\n/g, "\n").trimEnd();
  await writeFile(join(targetDir, filename), `---\n${fm}\n---\n\n${body}\n`, "utf8");
  console.log(`  💾 ${filename}`);
}

console.log(`\n✅ 已导出 ${rows.length} 条说说到 ${targetDir}\n`);
