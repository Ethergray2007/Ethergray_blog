/**
 * 图床上传、媒体输出与 Markdown 预览测试
 * ============================================================
 * 使用 PGlite 与纯内存 MediaStore，不联网、不写磁盘、不碰真实 Blobs。
 *
 * 跑法：
 *   npm run media:test
 * ============================================================
 */
import assert from "node:assert/strict";

import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";

import type { Db } from "../../src/db/client.ts";
import { applyMigrations } from "../../src/db/migrate-for-test.ts";
import * as schema from "../../src/db/schema.ts";
import { serveMediaKey } from "../../src/lib/mediaServe.ts";
import { createMemoryMediaStore } from "../../src/lib/mediaStore.ts";
import type { ResolveUser } from "../../src/pages/api/_routes/auth.ts";
import { createApi } from "../../src/pages/api/_routes/index.ts";
import {
  createMediaKey,
  detectAllowedImageFormat,
  isValidMediaKey,
  MAX_UPLOAD_BYTES,
  validateImageUpload,
} from "../../src/utils/mediaValidation.ts";

let passed = 0;

async function check(name: string, run: () => Promise<void> | void) {
  await run();
  passed++;
  console.log(`  ✅ ${name}`);
}

const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52,
]);
const JPEG_BYTES = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
]);
const WEBP_BYTES = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
]);
const GIF_BYTES = new Uint8Array([
  0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00,
]);
const AVIF_BYTES = new Uint8Array([
  0x00, 0x00, 0x00, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66,
]);
const SVG_BYTES = new TextEncoder().encode(
  '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
);

await check("Magic Bytes 正确识别五种允许的图片格式", () => {
  assert.equal(detectAllowedImageFormat(PNG_BYTES)?.mime, "image/png");
  assert.equal(detectAllowedImageFormat(JPEG_BYTES)?.mime, "image/jpeg");
  assert.equal(detectAllowedImageFormat(WEBP_BYTES)?.mime, "image/webp");
  assert.equal(detectAllowedImageFormat(GIF_BYTES)?.mime, "image/gif");
  assert.equal(detectAllowedImageFormat(AVIF_BYTES)?.mime, "image/avif");
});

await check("拒绝 SVG、空文件与超过 5 MB 的大文件", () => {
  assert.equal(validateImageUpload(SVG_BYTES).ok, false);
  assert.equal(validateImageUpload(new Uint8Array(0)).ok, false);
  const oversized = new Uint8Array(MAX_UPLOAD_BYTES + 1);
  oversized.set(PNG_BYTES, 0);
  assert.equal(validateImageUpload(oversized).ok, false);
});

await check("媒体键白名单能拦住路径穿越与非法扩展名", () => {
  const valid = createMediaKey("png", new Date("2026-12-02T00:00:00Z"));
  assert.ok(isValidMediaKey(valid));
  assert.equal(isValidMediaKey("../etc/passwd"), false);
  assert.equal(isValidMediaKey("2026/12/abcdef1234567890.svg"), false);
  assert.equal(isValidMediaKey("/2026/12/abcdef1234567890.png"), false);
});

const client = new PGlite();
const db = drizzle(client, { schema }) as unknown as Db;
await applyMigrations(client);

const mediaStore = createMemoryMediaStore();
const alwaysLoggedIn: ResolveUser = async () => ({
  id: "owner",
  username: "ethergray",
});
const neverLoggedIn: ResolveUser = async () => null;

const authedApp = createApi(db, alwaysLoggedIn, mediaStore);
const anonApp = createApi(db, neverLoggedIn, mediaStore);

try {
  await check("未登录调用 /api/uploads 与 /api/posts/preview 一律 401", async () => {
    const form = new FormData();
    form.append("file", new File([PNG_BYTES], "test.png", { type: "image/png" }));
    const uploadRes = await anonApp.handle(
      new Request("http://localhost/api/uploads", {
        method: "POST",
        body: form,
      })
    );
    assert.equal(uploadRes.status, 401);

    const previewRes = await anonApp.handle(
      new Request("http://localhost/api/posts/preview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body: "## hello" }),
      })
    );
    assert.equal(previewRes.status, 401);
  });

  await check("已登录上传合法 PNG 并通过 /media/[...key] 带安全头输出", async () => {
    const form = new FormData();
    form.append(
      "file",
      new File([PNG_BYTES], "shot.png", { type: "image/png" })
    );
    const res = await authedApp.handle(
      new Request("http://localhost/api/uploads", {
        method: "POST",
        body: form,
      })
    );
    assert.equal(res.status, 201);
    const payload = (await res.json()) as {
      key: string;
      url: string;
      contentType: string;
      size: number;
    };
    assert.equal(payload.contentType, "image/png");
    assert.equal(payload.size, PNG_BYTES.byteLength);
    assert.equal(payload.url, `/media/${payload.key}`);

    const served = await serveMediaKey(payload.key, mediaStore);
    assert.equal(served.status, 200);
    assert.equal(served.headers.get("content-type"), "image/png");
    assert.equal(served.headers.get("x-content-type-options"), "nosniff");
    assert.equal(
      served.headers.get("content-security-policy"),
      "default-src 'none'"
    );
    assert.match(served.headers.get("cache-control") ?? "", /immutable/);
    assert.deepEqual(new Uint8Array(await served.arrayBuffer()), PNG_BYTES);
  });

  await check("伪装成 .png 的 SVG 上传被 422 拒绝", async () => {
    const form = new FormData();
    form.append(
      "file",
      new File([SVG_BYTES], "fake.png", { type: "image/png" })
    );
    const res = await authedApp.handle(
      new Request("http://localhost/api/uploads", {
        method: "POST",
        body: form,
      })
    );
    assert.equal(res.status, 422);
  });

  await check("非法或不存在的媒体键返回 400 / 404 且不缓存", async () => {
    const bad = await serveMediaKey("../../secret.png", mediaStore);
    assert.equal(bad.status, 400);
    assert.equal(bad.headers.get("cache-control"), "no-store");

    const missing = await serveMediaKey(
      "2026/12/0123456789abcdef01234567.png",
      mediaStore
    );
    assert.equal(missing.status, 404);
    assert.equal(missing.headers.get("cache-control"), "no-store");
  });

  await check("已登录调用 /api/posts/preview 返回同款渲染 HTML 与目录", async () => {
    const res = await authedApp.handle(
      new Request("http://localhost/api/posts/preview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          body: "## 小节一\n\n数学 $E=mc^2$\n\n> [!TIP]\n> 提示内容",
        }),
      })
    );
    assert.equal(res.status, 200);
    const data = (await res.json()) as {
      html: string;
      headings: Array<{ slug: string }>;
    };
    assert.match(data.html, /katex/);
    assert.match(data.html, /callout/);
    assert.equal(data.headings[0]?.slug, "小节一");
  });

  console.log(`\n🎉 媒体与预览测试：${passed} 项通过。`);
} finally {
  await client.close();
}
