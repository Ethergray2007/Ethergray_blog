/**
 * 把数据库中的文章导出为 Markdown 备份文件（与 scripts/import-posts.ts 对称）
 * ============================================================
 * 用法：
 *   npm run posts:export                           导出活跃文章到 backups/posts/
 *   npm run posts:export -- --include-trash        连同回收站文章一起导出
 *   npm run posts:export -- --out ./my-backup      指定导出目录
 *
 * 想删除：删除本文件、src/utils/postMarkdownExport.ts 与 package.json 的 posts:export 命令。
 * ============================================================
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { createDb } from "../src/db/client.ts";
import { listAllPosts } from "../src/db/repositories/posts.ts";
import {
  formatPostAsMarkdown,
  toExportFilename,
} from "../src/utils/postMarkdownExport.ts";

const args = process.argv.slice(2);
const includeTrash = args.includes("--include-trash");
const outIndex = args.indexOf("--out");
const outDir =
  outIndex !== -1 && args[outIndex + 1] ? args[outIndex + 1]! : "backups/posts";

const targetDir = resolve(outDir);
const db = createDb();
const rows = await listAllPosts(db, { includeTrash });

await mkdir(targetDir, { recursive: true });

if (rows.length === 0) {
  console.log(`\n数据库中暂无可导出的文章（输出目录：${targetDir}）。\n`);
  process.exit(0);
}

const usedNames = new Set<string>();
let exported = 0;

for (const row of rows) {
  let filename = toExportFilename(row.slug, row.id);
  if (usedNames.has(filename)) {
    filename = toExportFilename(`${row.slug}-${row.id}`, row.id);
  }
  usedNames.add(filename);

  const content = formatPostAsMarkdown(row);
  await writeFile(join(targetDir, filename), content, "utf8");
  exported++;
  const stateLabel = row.deletedAt ? "回收站" : row.status;
  console.log(`  💾 ${filename}  (${stateLabel})`);
}

console.log(`\n✅ 已导出 ${exported} 篇文章到 ${targetDir}\n`);
