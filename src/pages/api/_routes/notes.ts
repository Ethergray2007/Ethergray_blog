/**
 * 说说管理路由（全部需要博主登录）
 * ============================================================
 * GET    /api/notes       列出全部说说
 * POST   /api/notes       发布一条新说说
 * PATCH  /api/notes/:id   编辑说说
 * DELETE /api/notes/:id   删除说说
 *
 * 想删除：删除本文件并移除 src/pages/api/_routes/index.ts 中的挂载。
 * ============================================================
 */
import { Elysia } from "elysia";

import {
  createNote,
  deleteNote,
  listNotes,
  updateNote,
} from "../../../db/repositories/notes.ts";
import { API_ERROR } from "../../../lib/api-errors.ts";

import {
  resolveUserFromSession,
  unauthorized,
  type ResolveUser,
} from "./auth.ts";
import { asContext } from "./context.ts";
import { parseId } from "./posts.ts";
import {
  createNoteSchema,
  parseOptionalDate,
  readJsonBody,
  updateNoteSchema,
  validate,
} from "./validation.ts";

export function noteRoutes(resolveUser: ResolveUser = resolveUserFromSession) {
  async function requireUser(rawCtx: unknown) {
    return resolveUser(asContext(rawCtx));
  }

  return new Elysia({ name: "notes" })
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
        return { error: "说说 id 必须是正整数。", code: API_ERROR.badRequest };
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

      const changes: {
        body?: string;
        tags?: string[];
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
        return { error: "说说 id 必须是正整数。", code: API_ERROR.badRequest };
      }

      const ok = await deleteNote(db, id);
      if (!ok) {
        set.status = 404;
        return { error: "找不到该说说。", code: API_ERROR.notFound };
      }

      return { ok: true };
    });
}
