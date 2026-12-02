/**
 * 公开图片读取路由  GET /media/[...key]
 * ============================================================
 * 核心响应与校验逻辑在 src/lib/mediaServe.ts，这里只做 Astro 路由入口。
 * 想删除：连同 src/lib/mediaStore.ts、src/lib/mediaServe.ts 与 uploads 路由一起删。
 * ============================================================
 */
import type { APIRoute } from "astro";

import { serveMediaKey } from "@/lib/mediaServe";

export const prerender = false;

export const GET: APIRoute = ({ params }) => serveMediaKey(params.key);
