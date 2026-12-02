import { readFile } from "node:fs/promises";
import path from "node:path";
import type { APIRoute } from "astro";
import { fontData } from "astro:assets";
import { renderOgPng } from "@/lib/ogImage";
import { getFontPathByWeight } from "@/utils/getFontPathByWeight";
import { readFontFile } from "@/utils/readFontFile";
import config from "@/config";

async function readPublicFont(filename: string): Promise<ArrayBuffer> {
  const buf = await readFile(path.resolve("public", "fonts", filename));
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

export const GET: APIRoute = async () => {
  const fonts = fontData["--font-google-sans-code"];
  const regularFontPath = getFontPathByWeight(fonts, 400);
  const boldFontPath = getFontPathByWeight(fonts, 700);

  if (regularFontPath === undefined || boldFontPath === undefined) {
    throw new Error("Cannot find the font path.");
  }

  // 预渲染路由从磁盘读字体，避免构建期向不存在的站点 URL 发起 fetch。
  const [regular, bold, cjkRegular, cjkBold] = await Promise.all([
    readFontFile(regularFontPath),
    readFontFile(boldFontPath),
    readPublicFont("noto-sans-sc-400-subset.ttf"),
    readPublicFont("noto-sans-sc-700-subset.ttf"),
  ]);

  const png = await renderOgPng({
    title: config.site.title,
    subtitle: config.site.description,
    siteLabel: new URL(config.site.url).hostname,
    centered: true,
    fonts: { regular, bold, cjkRegular, cjkBold },
  });

  return new Response(new Uint8Array(png), {
    headers: { "Content-Type": "image/png" },
  });
};
