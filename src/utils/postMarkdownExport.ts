/**
 * 文章数据库行 → Markdown 文件（含 YAML frontmatter）纯格式化工具
 * ============================================================
 * 自包含纯函数：只依赖 yaml，不碰数据库也不碰文件系统。
 * 与 scripts/import-posts.ts 的解析格式严格对称，保证备份后可无损导回。
 *
 * 想删除：连同 scripts/export-posts.ts 一起删除即可。
 * ============================================================
 */
import { stringify as stringifyYaml } from "yaml";

import { POST_STATUS, type PostRow } from "../db/schema.ts";

export type ExportablePost = Pick<
  PostRow,
  | "slug"
  | "title"
  | "description"
  | "body"
  | "tags"
  | "status"
  | "featured"
  | "publishedAt"
  | "deletedAt"
  | "createdAt"
  | "updatedAt"
>;

/** 生成安全文件名（防止 slug 含斜杠或 Windows 非法字符） */
export function toExportFilename(slug: string, id?: number): string {
  const safe = slug
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "-")
    .replace(/^\.+/, "")
    .trim();

  const base = safe.length > 0 ? safe : `post-${id ?? "unnamed"}`;

  return `${base}.md`;
}

/** 把一条数据库文章行序列化为带 YAML frontmatter 的 Markdown 文本 */
export function formatPostAsMarkdown(post: ExportablePost): string {
  const pubDatetime = post.publishedAt ?? post.createdAt;
  const frontmatter: Record<string, unknown> = {
    title: post.title,
    slug: post.slug,
    pubDatetime: pubDatetime.toISOString(),
    modDatetime: post.updatedAt.toISOString(),
    description: post.description,
    tags: post.tags,
    draft: post.status !== POST_STATUS.published,
    featured: post.featured,
  };

  if (post.deletedAt) {
    frontmatter.deletedAt = post.deletedAt.toISOString();
  }

  const yaml = stringifyYaml(frontmatter).trimEnd();
  const normalizedBody = post.body.replace(/\r\n/g, "\n");
  const trailing = normalizedBody.endsWith("\n") ? "" : "\n";

  return `---\n${yaml}\n---\n\n${normalizedBody}${trailing}`;
}
