/**
 * 文章管理路由（全部需要登录）
 * ============================================================
 * 这个文件只负责 HTTP 层的事：解析请求、判断权限、决定状态码。
 * 真正的数据库操作在 src/db/repositories/posts.ts 里 ——
 * 那边是纯函数，已经单独测试过了。
 *
 * 分层的好处在这里很明显：
 *   要改"文章怎么存" → 只动仓库层，这个文件不用改
 *   要改"谁能操作"   → 只动守卫，仓库层不用改
 * ============================================================
 */
import { Elysia } from "elysia";

import {
  createPost,
  getPostById,
  isSlugTaken,
  listAdminPosts,
  listPostRevisions,
  permanentlyDeletePost,
  restorePost,
  restorePostRevision,
  softDeletePost,
  updatePost,
  type AdminPostScope,
} from "../../../db/repositories/posts.ts";
import { syncPostLinks } from "../../../db/repositories/postLinks.ts";
import { POST_STATUS, type PostRow } from "../../../db/schema.ts";
import { API_ERROR } from "../../../lib/api-errors.ts";
import { renderPostMarkdown } from "../../../lib/postMarkdown.ts";
import { slugifyStr } from "../../../utils/slugify.ts";
import { extractWikiLinks } from "../../../utils/wikiLinks.ts";

import {
  resolveUserFromSession,
  unauthorized,
  type ResolveUser,
} from "./auth.ts";
import { asContext } from "./context.ts";
import {
  SERIES_SLUG_MAX_LENGTH,
  createPostSchema,
  normalizeOptionalStage,
  parseOptionalDate,
  previewPostSchema,
  readJsonBody,
  restorePostSchema,
  updatePostSchema,
  validate,
} from "./validation.ts";

/** slug 的长度上限，要和数据库那列对齐（src/db/schema.ts 里的 varchar(200)）。 */
const POST_SLUG_MAX_LENGTH = 200;

/** PostgreSQL int4（serial 主键）最大值，超出会在数据库层报整数溢出 500 */
const PG_INT4_MAX = 2_147_483_647;

/**
 * 把标题转成可用的 slug。
 *
 * 中文标题会被 slugifyStr 保留成中文（所以网址里能直接看到中文）。
 * 转出来是空串、"." 或 ".." 时兜底成 "post"，避免生成坏网址。
 */
export function toSlug(input: string): string {
  const slug = slugifyStr(input.trim());

  if (slug.length === 0 || slug === "." || slug === "..") {
    return "post";
  }

  /*
   * 按**码点**截断而不是 .slice()：
   *   .slice() 数的是 UTF-16 码元，正好切在 emoji 中间会留下半个代理对，
   *   Array.from() 按码点切就不会。
   */
  return Array.from(slug).slice(0, POST_SLUG_MAX_LENGTH).join("");
}

/**
 * 规范化可选的系列专栏 slug。
 *
 * 空串或 null 表示移出系列；非空值走与文章 slug 相同的 slugify 规范，
 * 防止把带斜杠/空格/点号的脏路径写进 /series/:slug。
 */
function parseOptionalSeriesSlug(
  raw: string | null | undefined
):
  | { ok: true; value: string | null | undefined }
  | { ok: false; error: string } {
  if (raw === undefined) {
    return { ok: true, value: undefined };
  }

  if (raw === null) {
    return { ok: true, value: null };
  }

  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: true, value: null };
  }

  const normalized = slugifyStr(trimmed);
  if (normalized.length === 0 || normalized === "." || normalized === "..") {
    return {
      ok: false,
      error: "系列标识格式不正确，请使用字母、数字或中文词组。",
    };
  }

  return {
    ok: true,
    value: Array.from(normalized).slice(0, SERIES_SLUG_MAX_LENGTH).join(""),
  };
}

/** 校验 status 是不是允许的取值 */
function isPostStatus(value: unknown): value is "draft" | "published" {
  return value === POST_STATUS.draft || value === POST_STATUS.published;
}

/** 识别 slug 唯一索引冲突；Drizzle 会把驱动错误放在 cause 链上 */
export function isSlugUniqueViolation(error: unknown): boolean {
  let current: unknown = error;

  for (let depth = 0; depth < 5 && current; depth++) {
    if (typeof current !== "object") {
      return false;
    }

    const cause = current as {
      cause?: unknown;
      code?: unknown;
      constraint?: unknown;
      message?: unknown;
    };

    if (
      cause.constraint === "posts_slug_unique" ||
      (cause.code === "23505" &&
        typeof cause.message === "string" &&
        cause.message.includes("posts_slug_unique"))
    ) {
      return true;
    }

    current = cause.cause;
  }

  return false;
}

/**
 * 解析并校验路径里的整数 id（必须落在 PostgreSQL int4 正整数范围内）。
 *
 * @returns 合法返回数字；不合法返回 null（由调用方回 400）
 */
export function parseId(raw: string | undefined): number | null {
  if (!/^\d+$/.test(raw ?? "")) {
    return null;
  }

  const id = Number(raw);

  return Number.isSafeInteger(id) && id > 0 && id <= PG_INT4_MAX ? id : null;
}

export function postRoutes(resolveUser: ResolveUser = resolveUserFromSession) {
  async function requireUser(rawCtx: unknown) {
    return resolveUser(asContext(rawCtx));
  }

  return (
    new Elysia({ name: "posts" })
      /** -------------------------------------------------------
       * 列出文章元数据  GET /api/posts?scope=active|trash
       *
       * 默认 scope=active（所有活跃草稿和已发布）；scope=trash 查回收站。
       * 只返回元数据列，不再把所有文章的正文一次性塞给列表页。
       * ----------------------------------------------------- */
      .get("/posts", async rawCtx => {
        const user = await requireUser(rawCtx);

        if (!user) {
          return unauthorized();
        }

        const { db, request, set } = asContext(rawCtx);
        const rawScope =
          new URL(request.url).searchParams.get("scope") ?? "active";

        if (rawScope !== "active" && rawScope !== "trash") {
          set.status = 400;
          return {
            error: "列表范围参数只能是 active 或 trash。",
            code: API_ERROR.badRequest,
          };
        }

        const scope: AdminPostScope = rawScope;
        const rows = await listAdminPosts(db, scope);

        return { posts: rows };
      })

      /** -------------------------------------------------------
       * 看单篇  GET /api/posts/:id
       * ----------------------------------------------------- */
      .get("/posts/:id", async rawCtx => {
        const user = await requireUser(rawCtx);

        if (!user) {
          return unauthorized();
        }

        const { db, request, set, params } = asContext(rawCtx);
        const id = parseId(params.id);

        if (id === null) {
          set.status = 400;
          return {
            error: "文章 id 必须是正整数。",
            code: API_ERROR.badRequest,
          };
        }

        const includeTrash =
          new URL(request.url).searchParams.get("includeTrash") === "true";
        const post = await getPostById(db, id, { includeTrash });

        if (!post) {
          set.status = 404;
          return { error: "找不到该文章。", code: API_ERROR.notFound };
        }

        return { post };
      })

      /** -------------------------------------------------------
       * 新建  POST /api/posts
       * ----------------------------------------------------- */
      .post("/posts", async rawCtx => {
        const user = await requireUser(rawCtx);

        if (!user) {
          return unauthorized();
        }

        const ctx = asContext(rawCtx);
        const { db, request, set } = ctx;
        const parsed = await readJsonBody(request, ctx.body);

        if (!parsed.ok) {
          set.status = 400;
          return { error: parsed.error, code: API_ERROR.badRequest };
        }

        const validated = validate(createPostSchema, parsed.data);

        if (!validated.ok) {
          set.status = 422;
          return { error: validated.error, code: API_ERROR.badRequest };
        }

        const body = validated.data;
        const publishedAtResult = parseOptionalDate(body.publishedAt);

        if (!publishedAtResult.ok) {
          set.status = 422;
          return {
            error: publishedAtResult.error,
            code: API_ERROR.badRequest,
          };
        }

        const seriesSlugResult = parseOptionalSeriesSlug(body.seriesSlug);

        if (!seriesSlugResult.ok) {
          set.status = 422;
          return {
            error: seriesSlugResult.error,
            code: API_ERROR.badRequest,
          };
        }

        const normalizedStage = normalizeOptionalStage(body.stage);

        const cleanTitle = body.title.trim();
        const slug = body.slug?.trim() ? toSlug(body.slug) : toSlug(cleanTitle);

        if (await isSlugTaken(db, slug)) {
          set.status = 409;
          return {
            error: `网址标识「${slug}」已被占用，换一个或清空让它自动生成。`,
            code: API_ERROR.slugTaken,
          };
        }

        let post: PostRow;

        try {
          post = await createPost(db, {
            slug,
            title: cleanTitle,
            description: body.description ?? "",
            body: body.body ?? "",
            tags: body.tags ?? [],
            status: isPostStatus(body.status) ? body.status : POST_STATUS.draft,
            featured: body.featured ?? false,
            ...(seriesSlugResult.value !== undefined && {
              seriesSlug: seriesSlugResult.value,
            }),
            ...(body.seriesOrder !== undefined && {
              seriesOrder: body.seriesOrder,
            }),
            ...(normalizedStage !== undefined && {
              stage: normalizedStage,
            }),
            ...(publishedAtResult.value !== undefined && {
              publishedAt: publishedAtResult.value,
            }),
          });
        } catch (error) {
          if (!isSlugUniqueViolation(error)) {
            throw error;
          }

          set.status = 409;
          return {
            error: `网址标识「${slug}」已被占用，换一个或清空让它自动生成。`,
            code: API_ERROR.slugTaken,
          };
        }

        await syncPostLinks(
          db,
          post.id,
          extractWikiLinks(post.body, post.slug)
        );

        set.status = 201;

        return { post };
      })

      /** -------------------------------------------------------
       * 实时渲染 Markdown 预览  POST /api/posts/preview
       *
       * 复用前台完全相同的 renderPostMarkdown（含 Shiki、KaTeX、Callout），
       * 零前端 Markdown 解析依赖，预览效果与线上正文 100% 一致。
       * ----------------------------------------------------- */
      .post("/posts/preview", async rawCtx => {
        const user = await requireUser(rawCtx);

        if (!user) {
          return unauthorized();
        }

        const ctx = asContext(rawCtx);
        const { request, set } = ctx;
        const parsed = await readJsonBody(request, ctx.body);

        if (!parsed.ok) {
          set.status = 400;
          return { error: parsed.error, code: API_ERROR.badRequest };
        }

        const validated = validate(previewPostSchema, parsed.data);

        if (!validated.ok) {
          set.status = 422;
          return { error: validated.error, code: API_ERROR.badRequest };
        }

        const rendered = await renderPostMarkdown(validated.data.body);

        return { html: rendered.html, headings: rendered.headings };
      })

      /** -------------------------------------------------------
       * 修改  PATCH /api/posts/:id
       * ----------------------------------------------------- */
      .patch("/posts/:id", async rawCtx => {
        const user = await requireUser(rawCtx);

        if (!user) {
          return unauthorized();
        }

        const ctx = asContext(rawCtx);
        const { db, request, set, params } = ctx;
        const id = parseId(params.id);

        if (id === null) {
          set.status = 400;
          return {
            error: "文章 id 必须是正整数。",
            code: API_ERROR.badRequest,
          };
        }

        const parsed = await readJsonBody(request, ctx.body);

        if (!parsed.ok) {
          set.status = 400;
          return { error: parsed.error, code: API_ERROR.badRequest };
        }

        const validated = validate(updatePostSchema, parsed.data);

        if (!validated.ok) {
          set.status = 422;
          return { error: validated.error, code: API_ERROR.badRequest };
        }

        const body = { ...validated.data };
        const publishedAtResult = parseOptionalDate(body.publishedAt);

        if (!publishedAtResult.ok) {
          set.status = 422;
          return {
            error: publishedAtResult.error,
            code: API_ERROR.badRequest,
          };
        }

        const seriesSlugResult = parseOptionalSeriesSlug(body.seriesSlug);

        if (!seriesSlugResult.ok) {
          set.status = 422;
          return {
            error: seriesSlugResult.error,
            code: API_ERROR.badRequest,
          };
        }

        const normalizedStage = normalizeOptionalStage(body.stage);

        if (body.title !== undefined) {
          body.title = body.title.trim();
        }

        if (body.slug !== undefined) {
          const requested = body.slug.trim();

          if (requested) {
            body.slug = toSlug(requested);
          } else if (body.title?.trim()) {
            body.slug = toSlug(body.title);
          } else {
            delete body.slug;
          }
        }

        const changes = {
          ...(body.title !== undefined && { title: body.title }),
          ...(body.description !== undefined && {
            description: body.description,
          }),
          ...(body.body !== undefined && { body: body.body }),
          ...(body.tags !== undefined && { tags: body.tags }),
          ...(body.slug !== undefined && { slug: body.slug }),
          ...(body.featured !== undefined && { featured: body.featured }),
          ...(seriesSlugResult.value !== undefined && {
            seriesSlug: seriesSlugResult.value,
          }),
          ...(body.seriesOrder !== undefined && {
            seriesOrder: body.seriesOrder,
          }),
          ...(normalizedStage !== undefined && {
            stage: normalizedStage,
          }),
          ...(isPostStatus(body.status) && { status: body.status }),
          ...(publishedAtResult.value !== undefined && {
            publishedAt: publishedAtResult.value,
          }),
        };

        if (Object.keys(changes).length === 0) {
          set.status = 400;
          return {
            error: "至少需要提供一个要修改的字段。",
            code: API_ERROR.badRequest,
          };
        }

        if (changes.slug !== undefined) {
          if (await isSlugTaken(db, changes.slug, id)) {
            set.status = 409;
            return {
              error: `网址标识「${changes.slug}」已被占用。`,
              code: API_ERROR.slugTaken,
            };
          }
        }

        let post: PostRow | null;

        try {
          post = await updatePost(db, id, changes);
        } catch (error) {
          if (!isSlugUniqueViolation(error)) {
            throw error;
          }

          set.status = 409;
          return {
            error: `网址标识「${changes.slug ?? ""}」已被占用。`,
            code: API_ERROR.slugTaken,
          };
        }

        if (!post) {
          set.status = 404;
          return { error: "找不到该文章。", code: API_ERROR.notFound };
        }

        if (changes.body !== undefined || changes.slug !== undefined) {
          await syncPostLinks(
            db,
            post.id,
            extractWikiLinks(post.body, post.slug)
          );
        }

        return { post };
      })

      /** -------------------------------------------------------
       * 删除  DELETE /api/posts/:id[?permanent=true]
       *
       * 默认软删除（移入回收站）；带 permanent=true 彻底删除。
       * ----------------------------------------------------- */
      .delete("/posts/:id", async rawCtx => {
        const user = await requireUser(rawCtx);

        if (!user) {
          return unauthorized();
        }

        const { db, request, set, params } = asContext(rawCtx);
        const id = parseId(params.id);

        if (id === null) {
          set.status = 400;
          return {
            error: "文章 id 必须是正整数。",
            code: API_ERROR.badRequest,
          };
        }

        const permanent =
          new URL(request.url).searchParams.get("permanent") === "true";
        const deleted = permanent
          ? await permanentlyDeletePost(db, id)
          : await softDeletePost(db, id);

        if (!deleted) {
          set.status = 404;
          return { error: "找不到该文章。", code: API_ERROR.notFound };
        }

        return { ok: true, permanent };
      })

      /** -------------------------------------------------------
       * 从回收站恢复  POST /api/posts/:id/restore
       * ----------------------------------------------------- */
      .post("/posts/:id/restore", async rawCtx => {
        const user = await requireUser(rawCtx);

        if (!user) {
          return unauthorized();
        }

        const ctx = asContext(rawCtx);
        const { db, request, set, params } = ctx;
        const id = parseId(params.id);

        if (id === null) {
          set.status = 400;
          return {
            error: "文章 id 必须是正整数。",
            code: API_ERROR.badRequest,
          };
        }

        const parsed = await readJsonBody(request, ctx.body, {
          allowEmpty: true,
        });

        if (!parsed.ok) {
          set.status = 400;
          return { error: parsed.error, code: API_ERROR.badRequest };
        }

        const validated = validate(restorePostSchema, parsed.data);

        if (!validated.ok) {
          set.status = 422;
          return { error: validated.error, code: API_ERROR.badRequest };
        }

        const requestedSlug = validated.data.slug?.trim()
          ? toSlug(validated.data.slug)
          : undefined;

        let post: PostRow | null;

        try {
          post = await restorePost(db, id, requestedSlug);
        } catch (error) {
          if (!isSlugUniqueViolation(error)) {
            throw error;
          }

          set.status = 409;
          return {
            error: "恢复失败：该网址标识已被另一篇活跃文章占用。",
            code: API_ERROR.slugTaken,
          };
        }

        if (!post) {
          set.status = 404;
          return {
            error: "回收站中找不到该文章。",
            code: API_ERROR.notFound,
          };
        }

        await syncPostLinks(
          db,
          post.id,
          extractWikiLinks(post.body, post.slug)
        );

        return { post };
      })

      /** -------------------------------------------------------
       * 查看修订历史  GET /api/posts/:id/revisions
       * ----------------------------------------------------- */
      .get("/posts/:id/revisions", async rawCtx => {
        const user = await requireUser(rawCtx);

        if (!user) {
          return unauthorized();
        }

        const { db, set, params } = asContext(rawCtx);
        const id = parseId(params.id);

        if (id === null) {
          set.status = 400;
          return {
            error: "文章 id 必须是正整数。",
            code: API_ERROR.badRequest,
          };
        }

        const existing = await getPostById(db, id, { includeTrash: true });

        if (!existing) {
          set.status = 404;
          return { error: "找不到该文章。", code: API_ERROR.notFound };
        }

        const revisions = await listPostRevisions(db, id);

        return { revisions };
      })

      /** -------------------------------------------------------
       * 回滚到指定修订版本  POST /api/posts/:id/revisions/:revId/restore
       * ----------------------------------------------------- */
      .post("/posts/:id/revisions/:revId/restore", async rawCtx => {
        const user = await requireUser(rawCtx);

        if (!user) {
          return unauthorized();
        }

        const { db, set, params } = asContext(rawCtx);
        const id = parseId(params.id);
        const revId = parseId(params.revId);

        if (id === null || revId === null) {
          set.status = 400;
          return {
            error: "文章和版本 id 必须是正整数。",
            code: API_ERROR.badRequest,
          };
        }

        const post = await restorePostRevision(db, id, revId);

        if (!post) {
          set.status = 404;
          return {
            error: "找不到该文章或指定历史版本。",
            code: API_ERROR.notFound,
          };
        }

        await syncPostLinks(
          db,
          post.id,
          extractWikiLinks(post.body, post.slug)
        );

        return { post };
      })
  );
}
