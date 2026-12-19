/**
 * 动态文章与说说正文渲染（分桶 LRU 缓存）
 * ============================================================
 * 想删除：先替换文章页与说说页的渲染调用，再删除本文件。
 *
 * 【为什么要拆成 post / note 两个独立缓存桶】
 * 说说（/notes）是短碎片，单页一次就可能渲染几十条。如果和文章共用同一个
 * 64 条上限的缓存桶，说说超过 64 条时就会把全站热文章的编译结果全部洗掉，
 * 导致文章页反复触发 Shiki / KaTeX 重编译。拆桶后：
 *   · renderPostMarkdown() 仅服务文章与后台预览（64 条 / 8 MB）
 *   · renderNoteMarkdown() 专供说说列表使用（128 条 / 2 MB，走轻量管线）
 *
 * 安全边界：只缓存编译结果，不缓存公开状态；读正文前仍须查询数据库，
 * 已下线文章或说说不能靠旧缓存复活。
 * ============================================================
 */
import { createHash } from "node:crypto";
import type { MarkdownHeading } from "@astrojs/markdown-remark";
import { markdownConfig, noteMarkdownConfig } from "./markdownConfig.ts";

export type RenderedPostMarkdown = {
  html: string;
  headings: MarkdownHeading[];
};

export type RenderedNoteMarkdown = {
  html: string;
};

type CacheEntry<T> = {
  value: T;
  bytes: number;
};

type MarkdownCacheBucket<T> = {
  get: (key: string) => T | undefined;
  set: (key: string, value: T, bytes: number) => void;
};

function createMarkdownCacheBucket<T>(
  maxEntries: number,
  maxBytes: number
): MarkdownCacheBucket<T> {
  const entries = new Map<string, CacheEntry<T>>();
  let totalBytes = 0;

  return {
    get(key: string): T | undefined {
      const existing = entries.get(key);
      if (!existing) return undefined;
      // 刷新 LRU 位置：最新命中的条目移到 Map 尾部
      entries.delete(key);
      entries.set(key, existing);
      return existing.value;
    },
    set(key: string, value: T, bytes: number): void {
      // 巨型单条内容不进入缓存，避免一条内容挤满整个函数实例的内存。
      if (bytes > maxBytes) return;

      const prev = entries.get(key);
      if (prev) {
        totalBytes -= prev.bytes;
        entries.delete(key);
      }

      while (entries.size >= maxEntries || totalBytes + bytes > maxBytes) {
        const oldest = entries.keys().next().value;
        if (oldest === undefined) break;
        totalBytes -= entries.get(oldest)!.bytes;
        entries.delete(oldest);
      }

      entries.set(key, { value, bytes });
      totalBytes += bytes;
    },
  };
}

const POST_MAX_ENTRIES = 64;
const POST_MAX_BYTES = 8 * 1024 * 1024;
const postCache = createMarkdownCacheBucket<RenderedPostMarkdown>(
  POST_MAX_ENTRIES,
  POST_MAX_BYTES
);

const NOTE_MAX_ENTRIES = 128;
const NOTE_MAX_BYTES = 2 * 1024 * 1024;
const noteCache = createMarkdownCacheBucket<RenderedNoteMarkdown>(
  NOTE_MAX_ENTRIES,
  NOTE_MAX_BYTES
);

let postRenderer:
  | ReturnType<typeof markdownConfig.processor.createRenderer>
  | undefined;
let noteRenderer:
  | ReturnType<typeof noteMarkdownConfig.processor.createRenderer>
  | undefined;

function hashBody(body: string): string {
  return createHash("sha256").update(body).digest("hex");
}

export async function renderPostMarkdown(
  body: string
): Promise<RenderedPostMarkdown> {
  const key = hashBody(body);
  const cached = postCache.get(key);
  if (cached) return cached;

  postRenderer ??= markdownConfig.processor.createRenderer(markdownConfig);
  const rendered = await (await postRenderer).render(body);
  // 并发请求可能在等待编译时已经填入同一内容，避免重复计入缓存大小。
  const concurrent = postCache.get(key);
  if (concurrent) return concurrent;

  const value: RenderedPostMarkdown = {
    html: rendered.code,
    headings: rendered.metadata.headings,
  };
  const bytes =
    Buffer.byteLength(body) +
    Buffer.byteLength(value.html) +
    Buffer.byteLength(JSON.stringify(value.headings));
  postCache.set(key, value, bytes);
  return value;
}

export async function renderNoteMarkdown(
  body: string
): Promise<RenderedNoteMarkdown> {
  const key = hashBody(body);
  const cached = noteCache.get(key);
  if (cached) return cached;

  noteRenderer ??=
    noteMarkdownConfig.processor.createRenderer(noteMarkdownConfig);
  const rendered = await (await noteRenderer).render(body);
  const concurrent = noteCache.get(key);
  if (concurrent) return concurrent;

  const value: RenderedNoteMarkdown = { html: rendered.code };
  const bytes = Buffer.byteLength(body) + Buffer.byteLength(value.html);
  noteCache.set(key, value, bytes);
  return value;
}
