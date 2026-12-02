/**
 * 图片上传校验与安全存储键生成（纯函数）
 * ============================================================
 * 不碰 DOM、不碰磁盘、不碰 Netlify Blobs —— 可单独离线单元测试。
 *
 * 【为什么用 Magic Bytes 而不是信浏览器传的 file.type】
 * Content-Type 和文件名后缀都由客户端填写，伪造一个扩展名为 .png 的
 * HTML/SVG 文件毫无成本。读文件前几个字节（魔数）才能确认真实类型；
 * 同时显式禁止 SVG（可内嵌 <script> 形成同源 XSS）。
 *
 * 想删除：连同 src/lib/mediaStore.ts、uploads 路由和 /media/[...key].ts 一起删。
 * ============================================================
 */
import { randomBytes } from "node:crypto";

/** 单张图片大小上限：5 MB */
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

export type AllowedImageFormat = {
  mime: "image/png" | "image/jpeg" | "image/webp" | "image/gif" | "image/avif";
  ext: "png" | "jpg" | "webp" | "gif" | "avif";
};

/**
 * 通过文件头字节识别允许的栅格图片格式。
 * 识别不出（包括 SVG / HTML / 文本 / 空文件）返回 null。
 */
export function detectAllowedImageFormat(
  bytes: Uint8Array
): AllowedImageFormat | null {
  if (bytes.byteLength < 12) {
    return null;
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { mime: "image/png", ext: "png" };
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: "image/jpeg", ext: "jpg" };
  }

  // GIF: "GIF87a" 或 "GIF89a"
  if (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return { mime: "image/gif", ext: "gif" };
  }

  // WebP: "RIFF" .... "WEBP"
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { mime: "image/webp", ext: "webp" };
  }

  // AVIF (ISO BMFF): .... "ftyp" + ("avif" | "avis")
  if (
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    const brand = String.fromCharCode(
      bytes[8]!,
      bytes[9]!,
      bytes[10]!,
      bytes[11]!
    );
    if (brand === "avif" || brand === "avis") {
      return { mime: "image/avif", ext: "avif" };
    }
  }

  return null;
}

/** 校验上传图片的大小和真实文件头 */
export function validateImageUpload(
  bytes: Uint8Array
): { ok: true; format: AllowedImageFormat } | { ok: false; error: string } {
  if (bytes.byteLength === 0) {
    return { ok: false, error: "上传的文件为空。" };
  }

  if (bytes.byteLength > MAX_UPLOAD_BYTES) {
    return {
      ok: false,
      error: `图片大小不能超过 ${Math.floor(MAX_UPLOAD_BYTES / (1024 * 1024))} MB。`,
    };
  }

  const format = detectAllowedImageFormat(bytes);

  if (!format) {
    return {
      ok: false,
      error: "仅支持 PNG、JPEG、WebP、GIF 或 AVIF 图片格式。",
    };
  }

  return { ok: true, format };
}

/** 生成按年月分桶且不可猜测的存储键：YYYY/MM/<24位随机hex>.<ext> */
export function createMediaKey(
  ext: AllowedImageFormat["ext"],
  now = new Date()
): string {
  const year = String(now.getUTCFullYear());
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  const token = randomBytes(12).toString("hex");
  return `${year}/${month}/${token}.${ext}`;
}

/**
 * 公开访问 /media/[...key] 的严格白名单正则：
 * 只允许 `YYYY/MM/<hex>.<allowed-ext>`，从根源阻断路径穿越与任意键探测。
 */
const MEDIA_KEY_PATTERN =
  /^\d{4}\/(?:0[1-9]|1[0-2])\/[a-f0-9]{16,64}\.(?:png|jpg|webp|gif|avif)$/;

export function isValidMediaKey(key: string): boolean {
  return MEDIA_KEY_PATTERN.test(key);
}

/** 根据合法键扩展名反推 MIME，用于元数据丢失时的兜底 */
export function mimeFromMediaKey(
  key: string
): AllowedImageFormat["mime"] | null {
  if (!isValidMediaKey(key)) return null;
  if (key.endsWith(".png")) return "image/png";
  if (key.endsWith(".jpg")) return "image/jpeg";
  if (key.endsWith(".webp")) return "image/webp";
  if (key.endsWith(".gif")) return "image/gif";
  if (key.endsWith(".avif")) return "image/avif";
  return null;
}
