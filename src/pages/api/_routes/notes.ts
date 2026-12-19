/**
 * 说说管理路由（全部需要博主登录）
 * ============================================================
 * GET    /api/notes              列出全部说说
 * POST   /api/notes              发布一条新说说
 * PATCH  /api/notes/:id          编辑说说
 * DELETE /api/notes/:id          删除说说
 * POST   /api/notes/:id/sprout   把一条说说一键发芽为种子文章草稿
 *
 * 想删除：删除本文件并移除 src/pages/api/_routes/index.ts 中的挂载。
 * ============================================================
 */
import { Elysia } from "elysia";

import type { Db } from "../../../db/client.ts";
import {
  createNote,
  deleteNote,
  getNoteById,
  listNotes,
  updateNote,
} from "../../../db/repositories/notes.ts";
import { createPost, isSlugTaken } from "../../../db/repositories/posts.ts";
import { POST_STAGE, POST_STATUS, type PostRow } from "../../../db/schema.ts";
import { API_ERROR } from "../../../lib/api-errors.ts";

import {
  resolveUserFromSession,
  unauthorized,
  type ResolveUser,
} from "./auth.ts";
import { asContext } from "./context.ts";
import { isSlugUniqueViolation, parseId } from "./posts.ts";
import {
  createNoteSchema,
  parseOptionalDate,
  parseOptionalMood,
  readJsonBody,
  updateNoteSchema,
  validate,
} from "./validation.ts";

/** 去掉常见行内 Markdown 符号，用于从说说正文提炼草稿标题与摘要 */
function stripMarkdownInline(line: string): string {
  return line
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#+\s*/, "")
    .replace(/^>\s*/, "")
    .replace(/[`*_~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function buildSproutTitle(noteId: number, body: string): string {
  for (const rawLine of body.split(/\r?\n/)) {
    const cleaned = stripMarkdownInline(rawLine);
    if (cleaned.length > 0) {
      const chars = Array.from(cleaned);
      return chars.length > 48 ? `${chars.slice(0, 48).join("")}…` : cleaned;
    }
  }
  return `来自说说 #${noteId}`;
}

function buildSproutDescription(body: string): string {
  const collapsed = body
    .split(/\r?\n/)
    .map(stripMarkdownInline)
    .filter(Boolean)
    .join(" ");
  const chars = Array.from(collapsed);
  return chars.length > 120 ? `${chars.slice(0, 120).join("")}…` : collapsed;
}

/** 生成不与活跃文章冲突的发芽草稿 slug */
async function pickAvailableSproutSlug(
  db: Db,
  noteId: number,
  startAttempt = 1
): Promise<string> {
  const base = `note-${noteId}-sprout`;
  for (let attempt = startAttempt; attempt < startAttempt + 20; attempt++) {
    const candidate = attempt === 1 ? base : `${base}-${attempt}`;
    if (!(await isSlugTaken(db, candidate))) {
      return candidate;
    }
  }
  return `${base}-${Date.now()}`;
}

export function noteRoutes(resolveUser: ResolveUser = resolveUserFromSession) {
  async function requireUser(rawCtx: unknown) {
    return resolveUser(asContext(rawCtx));
  }

  return (
    new Elysia({ name: "notes" })
      .get("/notes", async rawCtx => {
        const user = await requireUser(rawCtx);
        if (!user) return unauthorized();

        const { db } = asContext(rawCtx);
        const rows = await listNotes(db);
        return { notes: rows };
      })

      .post("/notes", async rawCtx => {
        const user = await requireUser(rawCtx);
        if (!user) return unauthorized();

        const ctx = asContext(rawCtx);
        const { db, request, set } = ctx;
        const parsed = await readJsonBody(request, ctx.body);
        if (!parsed.ok) {
          set.status = 400;
          return { error: parsed.error, code: API_ERROR.badRequest };
        }

        const validated = validate(createNoteSchema, parsed.data);
        if (!validated.ok) {
          set.status = 422;
          return { error: validated.error, code: API_ERROR.badRequest };
        }

        const publishedAtResult = parseOptionalDate(validated.data.publishedAt);
        if (!publishedAtResult.ok) {
          set.status = 422;
          return { error: publishedAtResult.error, code: API_ERROR.badRequest };
        }

        const moodResult = parseOptionalMood(validated.data.mood);
        if (!moodResult.ok) {
          set.status = 422;
          return { error: moodResult.error, code: API_ERROR.badRequest };
        }

        const tags = [
          ...new Set(
            (validated.data.tags ?? [])
              .map(tag => tag.trim())
              .filter(tag => tag.length > 0)
          ),
        ];

        const note = await createNote(db, {
          body: validated.data.body.trim(),
          tags,
          mood: moodResult.value ?? null,
          ...(publishedAtResult.value
            ? { publishedAt: publishedAtResult.value }
            : {}),
        });

        set.status = 201;
        return { note };
      })

      .patch("/notes/:id", async rawCtx => {
        const user = await requireUser(rawCtx);
        if (!user) return unauthorized();

        const ctx = asContext(rawCtx);
        const { db, request, set, params } = ctx;
        const id = parseId(params.id);
        if (id === null) {
          set.status = 400;
          return {
            error: "说说 id 必须是正整数。",
            code: API_ERROR.badRequest,
          };
        }

        const parsed = await readJsonBody(request, ctx.body);
        if (!parsed.ok) {
          set.status = 400;
          return { error: parsed.error, code: API_ERROR.badRequest };
        }

        const validated = validate(updateNoteSchema, parsed.data);
        if (!validated.ok) {
          set.status = 422;
          return { error: validated.error, code: API_ERROR.badRequest };
        }

        const publishedAtResult = parseOptionalDate(validated.data.publishedAt);
        if (!publishedAtResult.ok) {
          set.status = 422;
          return { error: publishedAtResult.error, code: API_ERROR.badRequest };
        }

        const moodResult = parseOptionalMood(validated.data.mood);
        if (!moodResult.ok) {
          set.status = 422;
          return { error: moodResult.error, code: API_ERROR.badRequest };
        }

        const changes: {
          body?: string;
          tags?: string[];
          mood?: string | null;
          publishedAt?: Date;
        } = {};

        if (validated.data.body !== undefined) {
          changes.body = validated.data.body.trim();
        }
        if (validated.data.tags !== undefined) {
          changes.tags = [
            ...new Set(
              validated.data.tags
                .map(tag => tag.trim())
                .filter(tag => tag.length > 0)
            ),
          ];
        }
        if (moodResult.value !== undefined) {
          changes.mood = moodResult.value;
        }
        if (publishedAtResult.value) {
          changes.publishedAt = publishedAtResult.value;
        }

        if (Object.keys(changes).length === 0) {
          set.status = 400;
          return {
            error: "至少需要提供一个要修改的字段。",
            code: API_ERROR.badRequest,
          };
        }

        const note = await updateNote(db, id, changes);
        if (!note) {
          set.status = 404;
          return { error: "找不到该说说。", code: API_ERROR.notFound };
        }

        return { note };
      })

      .delete("/notes/:id", async rawCtx => {
        const user = await requireUser(rawCtx);
        if (!user) return unauthorized();

        const { db, set, params } = asContext(rawCtx);
        const id = parseId(params.id);
        if (id === null) {
          set.status = 400;
          return {
            error: "说说 id 必须是正整数。",
            code: API_ERROR.badRequest,
          };
        }

        const ok = await deleteNote(db, id);
        if (!ok) {
          set.status = 404;
          return { error: "找不到该说说。", code: API_ERROR.notFound };
        }

        return { ok: true };
      })

      /**
       * 一键发芽  POST /api/notes/:id/sprout
       *
       * 将碎片说说转化为一篇新的文章草稿（status=draft, stage=seedling），
       * 预填正文、保留标签并自动分配不冲突 slug，返回新建文章对象供前端直跳编辑页。
       */
      .post("/notes/:id/sprout", async rawCtx => {
        const user = await requireUser(rawCtx);
        if (!user) return unauthorized();

        const { db, set, params } = asContext(rawCtx);
        const id = parseId(params.id);
        if (id === null) {
          set.status = 400;
          return {
            error: "说说 id 必须是正整数。",
            code: API_ERROR.badRequest,
          };
        }

        const note = await getNoteById(db, id);
        if (!note) {
          set.status = 404;
          return { error: "找不到该说说。", code: API_ERROR.notFound };
        }

        const title = buildSproutTitle(note.id, note.body);
        const description = buildSproutDescription(note.body);
        let post: PostRow | null = null;

        // 并发点击同一条说说时如遇 slug 唯一冲突，递增重试避开 500
        for (let round = 0; round < 5; round++) {
          const slug = await pickAvailableSproutSlug(db, note.id, round + 1);
          try {
            post = await createPost(db, {
              slug,
              title,
              description,
              body: note.body,
              tags: [...note.tags],
              status: POST_STATUS.draft,
              featured: false,
              stage: POST_STAGE.seedling,
            });
            break;
          } catch (error) {
            if (!isSlugUniqueViolation(error) || round === 4) {
              throw error;
            }
          }
        }

        set.status = 201;
        return { post };
      })
  );
}
