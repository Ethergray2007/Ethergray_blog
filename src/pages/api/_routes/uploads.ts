/**
 * 媒体上传路由（需要博主登录）
 * ============================================================
 * POST /api/uploads
 *   接收 multipart/form-data 中的 file 字段，按 Magic Bytes 校验真实图片格式
 *   与大小上限（5 MB），写入 Netlify Blobs（或注入的测试 store），返回公开 URL。
 *
 * 想删除：删本文件，并移除 src/pages/api/_routes/index.ts 中的挂载。
 * ============================================================
 */
import { Elysia } from "elysia";

import { API_ERROR } from "../../../lib/api-errors.ts";
import {
  createMediaKey,
  validateImageUpload,
} from "../../../utils/mediaValidation.ts";

import {
  resolveUserFromSession,
  unauthorized,
  type ResolveUser,
} from "./auth.ts";
import { asContext } from "./context.ts";

/** 从 Elysia 预解析结果或原始 multipart 请求中取出上传文件 */
async function extractUploadedBlob(
  request: Request,
  preParsedBody?: unknown
): Promise<Blob | null> {
  if (
    preParsedBody &&
    typeof preParsedBody === "object" &&
    "file" in preParsedBody
  ) {
    const candidate = (preParsedBody as { file?: unknown }).file;
    if (candidate instanceof Blob) {
      return candidate;
    }
  }

  if (request.bodyUsed) {
    return null;
  }

  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("multipart/form-data")) {
    return null;
  }

  const form = await request.formData();
  const file = form.get("file");
  return file instanceof Blob ? file : null;
}

export function uploadRoutes(
  resolveUser: ResolveUser = resolveUserFromSession
) {
  return new Elysia({ name: "uploads" }).post("/uploads", async rawCtx => {
    const ctx = asContext(rawCtx);
    const user = await resolveUser(ctx);

    if (!user) {
      return unauthorized();
    }

    const { mediaStore, request, set } = ctx;
    let file: Blob | null;

    try {
      file = await extractUploadedBlob(request, ctx.body);
    } catch {
      set.status = 400;
      return {
        error: "上传数据无法解析，请使用表单文件上传。",
        code: API_ERROR.badRequest,
      };
    }

    if (!file) {
      set.status = 400;
      return {
        error: "请提供要上传的图片文件（字段名：file）。",
        code: API_ERROR.badRequest,
      };
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const checked = validateImageUpload(bytes);

    if (!checked.ok) {
      set.status = 422;
      return {
        error: checked.error,
        code: API_ERROR.badRequest,
      };
    }

    const key = createMediaKey(checked.format.ext);
    await mediaStore.put(key, bytes, checked.format.mime);

    set.status = 201;
    return {
      key,
      url: `/media/${key}`,
      contentType: checked.format.mime,
      size: bytes.byteLength,
    };
  });
}
