/**
 * 说说仓库（数据访问层）
 * ============================================================
 * 只与数据库打交道，不碰 HTTP 与 Astro；接收 db 以便 PGlite 内存测试。
 *
 * 想删除：连同 src/lib/publicNotes.ts、src/pages/api/_routes/notes.ts、
 * src/pages/admin/notes/ 与 notes 表一起移除。
 * ============================================================
 */
import { and, count, desc, eq, sql } from "drizzle-orm";

import type { Db } from "../client.ts";
import { notes, type NewNote, type NoteRow } from "../schema.ts";

/** 按发布时间倒序（同时间按 id 倒序）列出说说，可选按单个标签筛选 */
export async function listNotes(
  db: Db,
  options: { tag?: string } = {}
): Promise<NoteRow[]> {
  const tag = options.tag?.trim();
  const base = db.select().from(notes);
  const filtered = tag ? base.where(sql`${tag} = ANY(${notes.tags})`) : base;

  return filtered.orderBy(desc(notes.publishedAt), desc(notes.id));
}

/** 统计说说总数（供首页侧栏轻量读取，不搬运正文） */
export async function countNotes(db: Db): Promise<number> {
  const rows = await db.select({ value: count() }).from(notes);
  return Number(rows[0]?.value ?? 0);
}

/** 按 id 查单条说说 */
export async function getNoteById(db: Db, id: number): Promise<NoteRow | null> {
  const rows = await db.select().from(notes).where(eq(notes.id, id)).limit(1);
  return rows[0] ?? null;
}

/** 创建说说 */
export async function createNote(db: Db, input: NewNote): Promise<NoteRow> {
  const now = new Date();
  const rows = await db
    .insert(notes)
    .values({
      body: input.body,
      tags: input.tags ?? [],
      mood: input.mood ?? null,
      publishedAt: input.publishedAt ?? now,
      createdAt: input.createdAt ?? input.publishedAt ?? now,
      updatedAt: input.updatedAt ?? input.publishedAt ?? now,
    })
    .returning();

  return rows[0]!;
}

/** 更新说说 */
export async function updateNote(
  db: Db,
  id: number,
  changes: Partial<Pick<NewNote, "body" | "tags" | "mood" | "publishedAt">>
): Promise<NoteRow | null> {
  const rows = await db
    .update(notes)
    .set({
      ...changes,
      updatedAt: new Date(),
    })
    .where(eq(notes.id, id))
    .returning();

  return rows[0] ?? null;
}

/** 删除说说 */
export async function deleteNote(db: Db, id: number): Promise<boolean> {
  const rows = await db
    .delete(notes)
    .where(eq(notes.id, id))
    .returning({ id: notes.id });

  return rows.length > 0;
}

/**
 * 幂等导入一条说说（按发布时间 + 正文判重）。
 * 供 scripts/import-notes.ts 使用，可放心重复运行而不会插入重复记录。
 */
export async function importNoteIdempotent(
  db: Db,
  input: {
    body: string;
    tags: string[];
    mood?: string | null;
    publishedAt: Date;
  }
): Promise<{ note: NoteRow; created: boolean }> {
  const existing = await db
    .select()
    .from(notes)
    .where(
      and(eq(notes.publishedAt, input.publishedAt), eq(notes.body, input.body))
    )
    .limit(1);

  if (existing[0]) {
    return { note: existing[0], created: false };
  }

  const created = await createNote(db, {
    body: input.body,
    tags: input.tags,
    mood: input.mood ?? null,
    publishedAt: input.publishedAt,
    createdAt: input.publishedAt,
    updatedAt: input.publishedAt,
  });

  return { note: created, created: true };
}
