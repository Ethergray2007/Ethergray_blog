/**
 * 公开文章数据入口
 * ============================================================
 * 想删除：先将阅读页面、订阅和搜索切回其他数据源，再删除本文件及 README 登记。
 * 所有公开入口使用同一个发布时间窗口；不缓存数据库结果，缓存由公开响应头统一管理。
 * ============================================================
 */
import config from "../../astro-paper.config.ts";
import type { Db } from "../db/client.ts";
import { getDb } from "../db/index.ts";
import { toEntryData } from "../db/loaders/posts.ts";
import {
  getPublicPostBySlug,
  listPublicPostMetadata,
  listPublicPostRevisionsByPostId,
  listPublicPostRevisionsBySlug,
  searchPublicPostMetadata,
  type PostMetadataRow,
  type PublicPostRevisionNode,
} from "../db/repositories/posts.ts";
import {
  listBacklinksForSlug,
  type PublicBacklinkRow,
} from "../db/repositories/postLinks.ts";
import type { PostRow } from "../db/schema.ts";
import {
  calculateReadingTime,
  type ReadingTimeResult,
} from "../utils/readingTime.ts";
import { normalizeWikiSlug } from "../utils/wikiLinks.ts";
import { postSchema, type PublicPostData } from "./postSchema.ts";

export type PublicPost = {
  id: string;
  collection: "posts";
  body?: string;
  data: PublicPostData;
};

export type PublicPostRevision = PublicPostRevisionNode;
export type PublicBacklink = PublicBacklinkRow;
export type PublicPostPreview = {
  slug: string;
  title: string;
  description: string;
  pubDatetime: string;
  readingTime: ReadingTimeResult;
  stage: string | null;
  url: string;
};

function toPublicPost(row: PostMetadataRow | PostRow): PublicPost {
  return {
    id: row.slug,
    collection: "posts",
    data: postSchema.parse(toEntryData(row)),
    ...("body" in row ? { body: row.body } : {}),
  };
}

/** 显式参数供内存数据库测试；页面不传参数就使用真实数据库。 */
export function publicationCutoff(now = new Date()): Date {
  // 与 src/config.ts 的默认值一致；此模块也供 Node 测试使用，不能依赖 astro:env 虚拟模块。
  const margin = config.posts?.scheduledPostMargin ?? 15 * 60 * 1000;
  return new Date(now.getTime() + margin);
}

export async function listPublicPosts(
  db: Db = getDb(),
  now = new Date()
): Promise<PublicPost[]> {
  return (await listPublicPostMetadata(db, publicationCutoff(now))).map(
    toPublicPost
  );
}

export async function getPublicPost(
  slug: string,
  db: Db = getDb(),
  now = new Date()
): Promise<(PublicPost & { body: string }) | null> {
  const row = await getPublicPostBySlug(db, slug, publicationCutoff(now));
  return row ? { ...toPublicPost(row), body: row.body } : null;
}

export async function searchPublicPosts(
  query: string,
  limit = 20,
  db: Db = getDb(),
  now = new Date()
): Promise<PublicPost[]> {
  const keyword = query.trim();
  if (!keyword || keyword.length > 120) return [];
  const boundedLimit = Number.isFinite(limit)
    ? Math.max(1, Math.min(50, Math.floor(limit)))
    : 20;
  return (
    await searchPublicPostMetadata(
      db,
      keyword,
      publicationCutoff(now),
      boundedLimit
    )
  ).map(toPublicPost);
}

/**
 * 读取已发布文章的修订生长时间节点（按文章 id 或 slug 均可查询）。
 *
 * 严格脱敏，只返回修订 id、创建时间与字数摘要，供前台生长日志组件使用。
 */
export async function listPublicPostRevisions(
  postIdOrSlug: number | string,
  db: Db = getDb(),
  now = new Date(),
  limit = 20
): Promise<PublicPostRevision[]> {
  const cutoff = publicationCutoff(now);

  if (typeof postIdOrSlug === "number") {
    if (!Number.isSafeInteger(postIdOrSlug) || postIdOrSlug <= 0) {
      return [];
    }
    return listPublicPostRevisionsByPostId(db, postIdOrSlug, cutoff, limit);
  }

  const slug = postIdOrSlug.trim();
  if (!slug) return [];
  return listPublicPostRevisionsBySlug(db, slug, cutoff, limit);
}

/**
 * 读取指向目标文章 slug 的公开反向引用列表（严格排除草稿、回收站与未到点定时文章）。
 */
export async function listPublicBacklinks(
  slug: string,
  db: Db = getDb(),
  now = new Date()
): Promise<PublicBacklink[]> {
  return listBacklinksForSlug(db, slug, now);
}

/**
 * 读取单篇公开文章的轻量悬停预览信息（不含正文，草稿/未公开/不存在返回 null）。
 */
export async function getPublicPostPreview(
  slug: string,
  db: Db = getDb(),
  now = new Date()
): Promise<PublicPostPreview | null> {
  const normalized = normalizeWikiSlug(slug);
  if (!normalized) return null;

  const post = await getPublicPost(normalized, db, now);
  if (!post) return null;

  return {
    slug: post.id,
    title: post.data.title,
    description: post.data.description,
    pubDatetime: post.data.pubDatetime.toISOString(),
    readingTime: calculateReadingTime(post.body),
    stage: post.data.stage ?? null,
    url: `/posts/${encodeURIComponent(post.id)}/`,
  };
}
