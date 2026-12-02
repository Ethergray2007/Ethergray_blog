/**
 * 公开搜索的输入边界、结果字段与安全高亮切分
 * ============================================================
 * 自包含纯函数，不访问数据库或 DOM。
 * 想删除：先移除 public-search.ts 和 search.astro 的调用，
 * 再删本文件、相关测试和 README 的实时搜索模块登记。
 * ============================================================
 */
export const MAX_SEARCH_QUERY_LENGTH = 100;
export const SEARCH_RESULT_LIMIT = 20;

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
};

export function toPublicSearchResult(
  post: { data: { title: string; description: string } },
  url: string
): PublicSearchResult {
  // 明确挑出三个字段，不能展开整篇文章，否则将来新增后台字段也会一起暴露。
  return { title: post.data.title, description: post.data.description, url };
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
