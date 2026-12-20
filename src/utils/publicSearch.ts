/**
 * 公开搜索的输入边界、结果字段、扩域检索（文章 + 说说 + 项目）与安全高亮切分
 * ============================================================
 * 自包含纯函数，不访问数据库或 DOM。
 * 想删除：先移除 public-search.ts、search.astro 和 CommandPalette.astro 的调用，
 * 再删本文件、相关测试和 README 的实时搜索模块登记。
 * ============================================================
 */
import { sanitizeAcgToPlainText, truncateCodePoints } from "./wikiLinks.ts";

export const MAX_SEARCH_QUERY_LENGTH = 100;
export const SEARCH_RESULT_LIMIT = 20;

export type PublicSearchKind = "post" | "note" | "project";

export function parseSearchQuery(raw: string | null): {
  query: string;
  error: "QUERY_TOO_LONG" | null;
} {
  const query = (raw ?? "").trim();
  return {
    query,
    error: query.length > MAX_SEARCH_QUERY_LENGTH ? "QUERY_TOO_LONG" : null,
  };
}

export type PublicSearchResult = {
  title: string;
  description: string;
  url: string;
  kind?: PublicSearchKind;
};

export type ExpandedSearchResult = {
  kind: PublicSearchKind;
  title: string;
  description: string;
  url: string;
};

export function toPublicSearchResult(
  post: { data: { title: string; description: string } },
  url: string
): PublicSearchResult {
  // 明确挑出三个字段，不能展开整篇文章，否则将来新增后台字段也会一起暴露。
  return { title: post.data.title, description: post.data.description, url };
}

export function toPostSearchResult(
  post: { data: { title: string; description: string } },
  url: string
): ExpandedSearchResult {
  return {
    kind: "post",
    title: post.data.title,
    description: post.data.description,
    url,
  };
}

export type SearchableNoteInput = {
  id: number;
  body: string;
  tags: string[];
  publishedAt?: Date;
};

/**
 * 在公开说说列表中按关键词检索（大小写不敏感）。
 *
 * 【为什么必须先脱敏再匹配】
 * 说说可能包含行内黑幕 `[[!...!]]` 或块级 `:::spoiler` 与 `{底字|注音}`。
 * 先用 sanitizeAcgToPlainText 清洗再匹配，既避免把隐藏剧透搜出来泄露原文，
 * 也让标题与摘要保持干净可读。
 */
export function searchNotesForPublicSearch(
  notes: readonly SearchableNoteInput[],
  query: string,
  options: {
    notesUrl: string;
    fallbackTitle?: string;
    limit?: number;
  }
): ExpandedSearchResult[] {
  const keyword = query.trim().toLowerCase();
  if (!keyword) return [];

  const maxItems = options.limit ?? 8;
  const fallbackTitle = options.fallbackTitle ?? "说说";
  const results: ExpandedSearchResult[] = [];

  for (const note of notes) {
    if (results.length >= maxItems) break;

    const cleanBody = sanitizeAcgToPlainText(note.body);
    const haystack = `${cleanBody} ${note.tags.join(" ")}`.toLowerCase();
    if (!haystack.includes(keyword)) {
      continue;
    }

    const title = cleanBody
      ? truncateCodePoints(cleanBody, 42)
      : note.tags.length > 0
        ? `${fallbackTitle} · #${note.tags[0]}`
        : fallbackTitle;
    const description = cleanBody
      ? truncateCodePoints(cleanBody, 140)
      : note.tags.map(tag => `#${tag}`).join(" ");

    const baseUrl = options.notesUrl.replace(/#.*$/, "");
    results.push({
      kind: "note",
      title,
      description,
      url: `${baseUrl}#note-${note.id}`,
    });
  }

  return results;
}

export type SearchableProjectInput = {
  id?: string;
  body?: string;
  data: {
    title: string;
    summary: string;
    description: string;
    status: string;
    tags: string[];
  };
};

/**
 * 在项目集合（getCollection("projects")）中按关键词检索（大小写不敏感）。
 *
 * 结果链接始终指向站内同源 `/projects/` 页面，不跳转到外部 GitHub 地址，
 * 与 search.astro / CommandPalette.astro 的同源导航安全校验保持一致。
 */
export function searchProjectsForPublicSearch(
  projects: readonly SearchableProjectInput[],
  query: string,
  options: {
    projectsUrl: string;
    limit?: number;
  }
): ExpandedSearchResult[] {
  const keyword = query.trim().toLowerCase();
  if (!keyword) return [];

  const maxItems = options.limit ?? 8;
  const results: ExpandedSearchResult[] = [];

  for (const project of projects) {
    if (results.length >= maxItems) break;

    const cleanBody = project.body ? sanitizeAcgToPlainText(project.body) : "";
    const haystack = [
      project.data.title,
      project.data.summary,
      project.data.description,
      project.data.status,
      project.data.tags.join(" "),
      cleanBody,
    ]
      .join(" ")
      .toLowerCase();

    if (!haystack.includes(keyword)) {
      continue;
    }

    const rawDesc =
      project.data.summary.trim() ||
      project.data.description.trim() ||
      cleanBody;

    results.push({
      kind: "project",
      title: project.data.title,
      description: truncateCodePoints(rawDesc, 140),
      url: options.projectsUrl,
    });
  }

  return results;
}

/**
 * 按总条数上限合并三域结果（文章优先，同时为命中的项目与说说保留曝光配额）。
 */
export function mergeExpandedSearchResults(
  posts: readonly ExpandedSearchResult[],
  projects: readonly ExpandedSearchResult[],
  notes: readonly ExpandedSearchResult[],
  limit = SEARCH_RESULT_LIMIT
): ExpandedSearchResult[] {
  const safeLimit = Math.max(1, Math.floor(limit));
  if (posts.length + projects.length + notes.length <= safeLimit) {
    return [...posts, ...projects, ...notes];
  }

  // 当文章较多时，为命中的项目和说说各保底预留少量槽位，避免完全被文章挤出首屏
  const projectTake = Math.min(projects.length, 4);
  const noteTake = Math.min(notes.length, 4);
  const postQuota = Math.max(1, safeLimit - projectTake - noteTake);
  const pickedPosts = posts.slice(0, postQuota);

  const remainingAfterPosts = safeLimit - pickedPosts.length;
  const pickedProjects = projects.slice(
    0,
    Math.min(
      projects.length,
      Math.max(projectTake, remainingAfterPosts - noteTake)
    )
  );
  const remainingAfterProjects = remainingAfterPosts - pickedProjects.length;
  const pickedNotes = notes.slice(0, Math.max(0, remainingAfterProjects));

  return [...pickedPosts, ...pickedProjects, ...pickedNotes].slice(
    0,
    safeLimit
  );
}

export type HighlightSegment = {
  text: string;
  match: boolean;
};

/**
 * 把一段文本按搜索关键词（大小写不敏感、字面量匹配）拆成高亮与普通片段。
 *
 * 【为什么返回片段数组而不是拼 `<mark>...</mark>` HTML 字符串】
 * 调用方在 Astro 模板或 DOM 中用 textContent 渲染每个片段，
 * 无论标题或关键词里包含 `<script>` 还是正则特殊字符，都绝对不会引发 XSS 或正则异常。
 */
export function splitHighlightSegments(
  text: string,
  query: string
): HighlightSegment[] {
  const keyword = query.trim();
  if (!text) return [];
  if (!keyword) return [{ text, match: false }];

  const lowerText = text.toLowerCase();
  const lowerKey = keyword.toLowerCase();
  const step = lowerKey.length;
  const segments: HighlightSegment[] = [];

  let cursor = 0;
  let found = lowerText.indexOf(lowerKey, cursor);

  while (found !== -1) {
    if (found > cursor) {
      segments.push({ text: text.slice(cursor, found), match: false });
    }
    segments.push({ text: text.slice(found, found + step), match: true });
    cursor = found + step;
    found = lowerText.indexOf(lowerKey, cursor);
  }

  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), match: false });
  }

  return segments;
}
