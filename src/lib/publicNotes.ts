/**
 * 公开说说数据入口
 * ============================================================
 * 与 src/lib/publicPosts.ts 同构：统一封装公开页面（/notes 与首页侧栏计数）
 * 对数据库的只读查询，缓存由公开响应头（setPublicCache）统一管理。
 *
 * 想删除：删本文件及 /notes 与首页里的调用。
 * ============================================================
 */
import type { Db } from "../db/client.ts";
import { getDb } from "../db/index.ts";
import { countNotes, listNotes } from "../db/repositories/notes.ts";
import type { NoteRow } from "../db/schema.ts";

export type PublicNote = {
  id: number;
  body: string;
  tags: string[];
  mood: string | null;
  publishedAt: Date;
};

function toPublicNote(row: NoteRow): PublicNote {
  return {
    id: row.id,
    body: row.body,
    tags: row.tags,
    mood: row.mood ?? null,
    publishedAt: row.publishedAt,
  };
}

export async function listPublicNotes(
  options: { tag?: string } = {},
  db: Db = getDb()
): Promise<PublicNote[]> {
  return (await listNotes(db, options)).map(toPublicNote);
}

export async function countPublicNotes(db: Db = getDb()): Promise<number> {
  return countNotes(db);
}
