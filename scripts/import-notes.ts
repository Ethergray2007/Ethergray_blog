/**
 * 幂等导入历史说说或 Markdown 备份到 Neon 数据库 notes 表
 * ============================================================
 * 用法：
 *   npm run notes:import                    导入原始两条历史说说（幂等，重复跑不重复插入）
 *   npm run notes:import -- --dry-run       仅打印待导入内容，不写库
 *   npm run notes:import -- --dir backups/notes  从导出的备份目录导入
 *
 * 想删除：删除本文件与 package.json 的 notes:import 命令。
 * ============================================================
 */
import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { parse as parseYaml } from "yaml";

import { createDb } from "../src/db/client.ts";
import { importNoteIdempotent } from "../src/db/repositories/notes.ts";

type SeedNote = {
  publishedAt: Date;
  tags: string[];
  body: string;
};

/** 原本存在 src/content/notes/ 里的两条历史说说（保留原始时间与正文） */
const LEGACY_SEED_NOTES: SeedNote[] = [
  {
    publishedAt: new Date("2026-09-25T10:30:00+08:00"),
    tags: ["开始"],
    body: [
      "第一篇文章写完了。",
      "",
      "本来想等功能都做全了再开始写，后来发现这个想法本身就是拖延 ——",
      "东西永远做不完，而没写过就不知道缺什么。",
    ].join("\n"),
  },
  {
    publishedAt: new Date("2026-09-30T21:20:00+08:00"),
    tags: ["博客"],
    body: [
      "给博客加了一堆东西：数学公式、流程图、Atom 订阅、友链页。",
      "",
      "加之前先去看了同圈子的 65 个博客用什么方案 —— 结果挺意外：",
      "抽样下来 **Astro 是压倒性主流**（29 个），而且我的版本比他们所有人都新。",
      "",
      "那些功能里，真正高频的其实是\"友链页\"（42%）和\"说说\"（26%），",
      "不是我以为的那些花哨效果。",
    ].join("\n"),
  },
];

async function readNotesFromDir(dir: string): Promise<SeedNote[]> {
  const files = (await readdir(dir)).filter(file => /\.mdx?$/.test(file)).sort();
  const list: SeedNote[] = [];

  for (const file of files) {
    const raw = await readFile(join(dir, file), "utf8");
    const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
    if (!match) {
      throw new Error(`${file}：找不到 YAML frontmatter`);
    }
    const fm = parseYaml(match[1]!) as Record<string, unknown>;
    const rawDate = fm.date ?? fm.publishedAt;
    const date = rawDate instanceof Date ? rawDate : new Date(String(rawDate));
    if (Number.isNaN(date.getTime())) {
      throw new Error(`${file}：date/publishedAt 不是合法时间`);
    }
    const tags = Array.isArray(fm.tags)
      ? fm.tags.filter((item): item is string => typeof item === "string")
      : [];
    list.push({
      publishedAt: date,
      tags,
      body: match[2]!.trim(),
    });
  }

  return list;
}

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const dirIndex = args.indexOf("--dir");
const sourceNotes =
  dirIndex !== -1 && args[dirIndex + 1]
    ? await readNotesFromDir(resolve(args[dirIndex + 1]!))
    : LEGACY_SEED_NOTES;

console.log(
  `\n${dryRun ? "（dry-run，不写数据库）" : ""}准备导入 ${sourceNotes.length} 条说说：\n`
);

const db = dryRun ? null : createDb();
let createdCount = 0;
let skippedCount = 0;

for (const item of sourceNotes) {
  if (dryRun) {
    console.log(
      `  · ${item.publishedAt.toISOString()} · [${item.tags.join(", ")}] · ${item.body.slice(0, 32)}...`
    );
    continue;
  }

  const { created } = await importNoteIdempotent(db!, item);
  if (created) {
    createdCount++;
    console.log(`  ✅ 已导入 ${item.publishedAt.toISOString()}`);
  } else {
    skippedCount++;
    console.log(`  ⏭️ 已存在，跳过 ${item.publishedAt.toISOString()}`);
  }
}

console.log(
  dryRun
    ? "\ndry-run 结束，未写入任何数据。\n"
    : `\n完成：新建 ${createdCount} 条，跳过已存在 ${skippedCount} 条。\n`
);
