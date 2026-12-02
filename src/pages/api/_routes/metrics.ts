/**
 * 公开文章互动接口（阅读量 PV 与点赞 Likes）
 * ============================================================
 * GET  /api/public/posts/:slug/metrics   读取当前阅读量、点赞数与是否已赞
 * POST /api/public/posts/:slug/view      登记一次阅读（30 分钟内同访客仅计一次）
 * POST /api/public/posts/:slug/like      切换点赞 / 取消赞
 *
 * 安全边界：
 *   1. 只对公开已发布且未删除的文章生效（草稿/回收站/未到发布时间一律 404，防止探测私密文章）
 *   2. 所有写请求校验同源 Origin（带 Origin 头且与本站不一致直接 403）
 *   3. 轻量实例内速率限制（单匿名访客每分钟写操作上限 30 次），数据库层再由复合主键去重兜底
 *   4. 所有响应强制 Cache-Control: no-store，绝不被 CDN 缓成陈旧计数
 *
 * 想删除：删除本文件并移除 src/pages/api/_routes/index.ts 中的挂载。
 * ============================================================
 */
import { Elysia } from "elysia";

import {
  getPostMetrics,
  recordPostView,
  togglePostLike,
} from "../../../db/repositories/metrics.ts";
import { getPublicPostBySlug } from "../../../db/repositories/posts.ts";
import { API_ERROR } from "../../../lib/api-errors.ts";
import { publicationCutoff } from "../../../lib/publicPosts.ts";
import { hashVisitorFromRequest } from "../../../lib/visitorHash.ts";

import { asContext } from "./context.ts";

const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT_PER_WINDOW = 30;
const RATE_MAP_MAX_KEYS = 2000;

/** 校验写请求是否同源（无 Origin 头时允许同源非浏览器客户端/测试，有 Origin 则必须严格匹配） */
function isAllowedOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

/** 解码路径中的 slug（中文 slug 会经过 URL 编码） */
function decodeSlug(raw: string | undefined): string {
  if (!raw) return "";
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    return raw.trim();
  }
}

export function metricsRoutes() {
  const rateBuckets = new Map<string, { count: number; resetAt: number }>();

  function allowWrite(visitorHash: string, nowMs = Date.now()): boolean {
    if (rateBuckets.size > RATE_MAP_MAX_KEYS) {
      for (const [key, entry] of rateBuckets) {
        if (entry.resetAt <= nowMs) rateBuckets.delete(key);
      }
      if (rateBuckets.size > RATE_MAP_MAX_KEYS) {
        rateBuckets.clear();
      }
    }

    const current = rateBuckets.get(visitorHash);
    if (!current || current.resetAt <= nowMs) {
      rateBuckets.set(visitorHash, {
        count: 1,
        resetAt: nowMs + RATE_WINDOW_MS,
      });
      return true;
    }

    if (current.count >= RATE_LIMIT_PER_WINDOW) {
      return false;
    }

    current.count += 1;
    return true;
  }

  return new Elysia({ name: "metrics" })
    .get("/public/posts/:slug/metrics", async rawCtx => {
      const { db, request, set, params } = asContext(rawCtx);
      set.headers["cache-control"] = "no-store";

      const slug = decodeSlug(params.slug);
      if (!slug) {
        set.status = 404;
        return { error: "找不到该文章。", code: API_ERROR.notFound };
      }

      const post = await getPublicPostBySlug(db, slug, publicationCutoff());
      if (!post) {
        set.status = 404;
        return { error: "找不到该文章。", code: API_ERROR.notFound };
      }

      const visitorHash = hashVisitorFromRequest(request);
      return await getPostMetrics(db, post.id, visitorHash);
    })

    .post("/public/posts/:slug/view", async rawCtx => {
      const { db, request, set, params } = asContext(rawCtx);
      set.headers["cache-control"] = "no-store";

      if (!isAllowedOrigin(request)) {
        set.status = 403;
        return { error: "不允许跨站提交。", code: API_ERROR.forbidden };
      }

      const visitorHash = hashVisitorFromRequest(request);
      if (!allowWrite(visitorHash)) {
        set.status = 429;
        return {
          error: "操作过于频繁，请稍后再试。",
          code: API_ERROR.tooManyRequests,
        };
      }

      const slug = decodeSlug(params.slug);
      const post = slug
        ? await getPublicPostBySlug(db, slug, publicationCutoff())
        : null;
      if (!post) {
        set.status = 404;
        return { error: "找不到该文章。", code: API_ERROR.notFound };
      }

      return await recordPostView(db, post.id, visitorHash);
    })

    .post("/public/posts/:slug/like", async rawCtx => {
      const { db, request, set, params } = asContext(rawCtx);
      set.headers["cache-control"] = "no-store";

      if (!isAllowedOrigin(request)) {
        set.status = 403;
        return { error: "不允许跨站提交。", code: API_ERROR.forbidden };
      }

      const visitorHash = hashVisitorFromRequest(request);
      if (!allowWrite(visitorHash)) {
        set.status = 429;
        return {
          error: "操作过于频繁，请稍后再试。",
          code: API_ERROR.tooManyRequests,
        };
      }

      const slug = decodeSlug(params.slug);
      const post = slug
        ? await getPublicPostBySlug(db, slug, publicationCutoff())
        : null;
      if (!post) {
        set.status = 404;
        return { error: "找不到该文章。", code: API_ERROR.notFound };
      }

      return await togglePostLike(db, post.id, visitorHash);
    });
}
