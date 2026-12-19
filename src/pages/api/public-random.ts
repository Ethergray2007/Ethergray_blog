/**
 * 随机公开文章端点（供命令面板「随便逛逛」调用）
 * ============================================================
 * 只读取统一公开文章数据层 listPublicPosts()，不接触草稿或后台接口。
 * 支持 `?exclude=<currentSlug>` 尽量避开当前阅读页，无公开文章时回 404。
 * 响应强制 `Cache-Control: no-store`，确保每次点击都能重新随机。
 *
 * 想删掉？
 *   1. 删掉本文件
 *   2. 从 src/components/CommandPalette.astro 移除 action-random-post 命令与调用
 * ============================================================
 */
import type { APIRoute } from "astro";
import { listPublicPosts } from "@/lib/publicPosts";
import { publicReadError } from "@/lib/publicCache";
import { getPostUrl } from "@/utils/getPostPaths";
import { pickRandomPost } from "@/utils/commandPalette";

export const prerender = false;

export const GET: APIRoute = async ({ url }) => {
  const headers = { "cache-control": "no-store" };
  const exclude = (url.searchParams.get("exclude") ?? "").trim();
  const locale = url.searchParams.get("lang") === "en" ? "en" : "zh";

  try {
    const posts = await listPublicPosts();
    const picked = pickRandomPost(posts, exclude);
    if (!picked) {
      return Response.json({ code: "NO_POSTS" }, { status: 404, headers });
    }

    return Response.json(
      {
        slug: picked.id,
        title: picked.data.title,
        url: getPostUrl(picked.id, locale),
      },
      { headers }
    );
  } catch (error) {
    return publicReadError("", error);
  }
};
