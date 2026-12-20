/**
 * 双向链接悬停词条预览接口
 * ============================================================
 * 自包含公开只读接口：`GET /api/public-link-preview?slug=...`
 * 只读统一公开数据入口 getPublicPostPreview()，严格不泄露草稿、回收站与定时未发布文章；
 * 成功响应带 60 秒 CDN/代理缓存，不存在或未公开返回 404 且不缓存。
 *
 * 想删掉这个功能？
 *   1. 删掉本文件
 *   2. 删掉 src/pages/posts/[...slug]/_components/LinkPreview.astro 及文章页挂载
 *   3. 移除 src/lib/publicPosts.ts 的 getPublicPostPreview()
 * ============================================================
 */
import type { APIRoute } from "astro";
import { getPublicPostPreview } from "@/lib/publicPosts";
import { publicReadError } from "@/lib/publicCache";
import { getPostUrl } from "@/utils/getPostPaths";
import { normalizeWikiSlug } from "@/utils/wikiLinks";

export const prerender = false;

export const GET: APIRoute = async ({ url }) => {
  const noStoreHeaders = { "Cache-Control": "no-store" };
  const rawSlug = url.searchParams.get("slug") ?? "";
  const slug = normalizeWikiSlug(rawSlug);
  if (!slug) {
    return Response.json(
      { code: "NOT_FOUND" },
      { status: 404, headers: noStoreHeaders }
    );
  }

  const locale = url.searchParams.get("lang") === "en" ? "en" : "zh";

  try {
    const preview = await getPublicPostPreview(slug);
    if (!preview) {
      return Response.json(
        { code: "NOT_FOUND" },
        { status: 404, headers: noStoreHeaders }
      );
    }

    return Response.json(
      {
        slug: preview.slug,
        title: preview.title,
        description: preview.description,
        pubDatetime: preview.pubDatetime,
        readingTime: preview.readingTime,
        stage: preview.stage,
        url: getPostUrl(preview.slug, locale),
      },
      {
        headers: {
          "Cache-Control": "public, s-maxage=60",
        },
      }
    );
  } catch (error) {
    return publicReadError("", error);
  }
};
