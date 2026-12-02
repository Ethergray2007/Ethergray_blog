/**
 * 公开图片响应构造函数（纯 Node 与 Astro 共用）
 * ============================================================
 * 从 src/pages/media/[...key].ts 拆出来，方便离线测试直接调用真实逻辑。
 * ============================================================
 */
import { getDefaultMediaStore, type MediaStore } from "./mediaStore.ts";
import { logPublicReadError } from "./publicCache.ts";
import { isValidMediaKey } from "../utils/mediaValidation.ts";

export async function serveMediaKey(
  rawKey: string | undefined,
  store: MediaStore = getDefaultMediaStore()
): Promise<Response> {
  const key = (rawKey ?? "").replace(/^\/+/, "");

  if (!isValidMediaKey(key)) {
    return new Response("Invalid media key", {
      status: 400,
      headers: { "Cache-Control": "no-store" },
    });
  }

  try {
    const media = await store.get(key);

    if (!media) {
      return new Response(null, {
        status: 404,
        headers: { "Cache-Control": "no-store" },
      });
    }

    return new Response(new Uint8Array(media.data), {
      status: 200,
      headers: {
        "Content-Type": media.contentType,
        "Content-Length": String(media.size),
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'",
        "Cache-Control": "public, max-age=31536000, immutable",
        "Netlify-CDN-Cache-Control": "public, s-maxage=31536000, immutable",
      },
    });
  } catch (error) {
    logPublicReadError(error);
    return new Response("Media unavailable", {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    });
  }
}
