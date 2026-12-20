/**
 * 双向链接提取、Slug 规范化与上下文脱敏（纯函数）
 * ============================================================
 * 自包含纯计算模块：不碰 DOM，不碰 Astro，不碰数据库，可离线单测并供前后端复用。
 *
 * 职责：
 *   1. normalizeWikiSlug()      — 规范化并校验 [[slug]] 与站内文章 slug，阻断路径穿越与非法字符
 *   2. extractPostSlugFromHref() — 从站内 /posts/<slug>/ 链接提取目标 slug
 *   3. sanitizeAcgToPlainText() — 脱敏防剧透（[[!...!]] / :::spoiler）与 Ruby 注音（{底字|注音}）
 *   4. extractWikiLinks()       — 提取去重后的站内双链及周边纯文本上下文摘录（≤140 字）
 *
 * 想删掉这个功能？
 *   1. 删掉本文件与 src/utils/markdown/remarkWikiLinks.ts
 *   2. 从 src/lib/markdownConfig.ts 移除 remarkWikiLinks 注册
 *   3. 删掉 src/db/repositories/postLinks.ts 与 post_links 表定义
 *   4. 删掉文章页里的 <Backlinks /> 与 <LinkPreview />
 * ============================================================
 */

/** 与 src/db/schema.ts 中 posts.slug 的 varchar(200) 上限保持一致 */
export const MAX_WIKI_SLUG_LENGTH = 200;

/** 反向引用上下文摘录最大字符数（按 Unicode 码点计） */
export const MAX_CONTEXT_SNIPPET_LENGTH = 140;

export type ExtractedWikiLink = {
  targetSlug: string;
  contextSnippet: string;
};

/**
 * 与 remarkAcg.ts 保持一致的 Ruby 注音匹配规则：
 * 仅剥离合法注音 `{底字|注音}` 中的读音部分，避免误伤数学集合或 LaTeX。
 */
const RUBY_PATTERN =
  /\{([^{}|\r\n\\=+<>*^$]{1,64})\|([^{}|\r\n\\=+<>*^$]{1,64})\}/g;

/** 不允许出现在文章 slug 中的字符（防路径穿越、HTML 属性注入与语法冲突） */
const DISALLOWED_SLUG_CHARS = /[\s/\\<>'"`!|?#{}\[\]:\x00-\x1f\x7f]/;

/**
 * 规范化并校验双链目标 slug。
 *
 * 兼容写法：
 *   · `hello-astro` / `Hello-Astro` → `hello-astro`
 *   · `图形学入门` / `%E5%9B%BE%E5%BD%A2%E5%AD%A6` → 原样保留中文
 *   · `/posts/hello-astro/#sec` → `hello-astro`
 *
 * 任何空串、`.`、`..`、多段路径（含 `/`）、或带 `!` / HTML / 协议符的非法值一律返回 null。
 */
export function normalizeWikiSlug(raw: string): string | null {
  let value = raw.trim();
  if (!value || value.startsWith("!")) {
    return null;
  }

  // 兼容误把整条站内路径写进 [[/posts/slug/]] 的情况
  value = value.replace(/^(?:\/(?:zh|en))?\/posts\//i, "");
  // 去掉可选锚点与查询串
  value = value.replace(/[?#].*$/, "");
  // 去掉尾部斜杠（但保留中间斜杠以在后续校验中拒绝多段路径如 page/2）
  value = value.replace(/\/+$/, "");

  if (!value) {
    return null;
  }

  try {
    value = decodeURIComponent(value);
  } catch {
    return null;
  }

  value = value.trim().toLowerCase();

  if (
    !value ||
    value === "." ||
    value === ".." ||
    DISALLOWED_SLUG_CHARS.test(value) ||
    Array.from(value).length > MAX_WIKI_SLUG_LENGTH
  ) {
    return null;
  }

  return value;
}

/**
 * 从站内链接 href 中提取文章 slug。
 *
 * 仅接受站内相对路径 `/posts/<slug>`、`/posts/<slug>/`、`/zh/posts/<slug>/`、`/en/posts/<slug>/`；
 * 自动忽略分页路由（`/posts/page/2/`）、列表页（`/posts/`）和外链（`https://...`）。
 */
export function extractPostSlugFromHref(href: string): string | null {
  const trimmed = href.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) {
    return null;
  }

  const withoutQueryOrHash = trimmed.replace(/[?#].*$/, "");
  const match = /^(?:\/(?:zh|en))?\/posts\/([^/]+)\/?$/i.exec(
    withoutQueryOrHash
  );
  if (!match) {
    return null;
  }

  return normalizeWikiSlug(match[1]);
}

/** 判断指定位置前是否有奇数个连续反斜杠（用于识别转义符号如 \$） */
function isEscaped(text: string, index: number): boolean {
  let backslashes = 0;
  for (let i = index - 1; i >= 0 && text[i] === "\\"; i--) {
    backslashes++;
  }
  return backslashes % 2 === 1;
}

/**
 * 把 Markdown 中不该参与双链提取的区域用等长空格遮蔽（保留换行符），
 * 使得后续正则匹配得到的索引与原文完全一一对应。
 *
 * 严格跳过以下五类区域：
 *   1. 围栏代码块（```...``` 与 ~~~...~~~）
 *   2. 块级数学公式（$$...$$）
 *   3. 行内代码（`...`，支持多反引号定界）
 *   4. 行内数学公式（$...$）
 *   5. 行内防剧透黑幕（[[!...!]]）
 */
function maskNonLinkRegions(markdown: string): string {
  const chars = markdown.split("");
  const len = chars.length;

  const maskRange = (start: number, end: number) => {
    for (let k = start; k < end && k < len; k++) {
      if (chars[k] !== "\n" && chars[k] !== "\r") {
        chars[k] = " ";
      }
    }
  };

  let i = 0;
  let atLineStart = true;

  while (i < len) {
    // 1. 围栏代码块（行首允许最多 3 个前导空格）
    if (atLineStart) {
      let lead = i;
      while (lead < len && lead - i < 3 && markdown[lead] === " ") {
        lead++;
      }
      const fenceChar = markdown[lead];
      if (fenceChar === "`" || fenceChar === "~") {
        let fenceEnd = lead;
        while (fenceEnd < len && markdown[fenceEnd] === fenceChar) {
          fenceEnd++;
        }
        const fenceLen = fenceEnd - lead;
        // CommonMark 规定反引号围栏的 info string 不能再包含反引号（否则是行内代码）
        const lineEndIdx = markdown.indexOf("\n", fenceEnd);
        const infoStr = markdown.slice(
          fenceEnd,
          lineEndIdx === -1 ? len : lineEndIdx
        );
        if (fenceLen >= 3 && !(fenceChar === "`" && infoStr.includes("`"))) {
          let cursor = lineEndIdx === -1 ? len : lineEndIdx + 1;
          while (cursor < len) {
            const nextNl = markdown.indexOf("\n", cursor);
            const rowEnd = nextNl === -1 ? len : nextNl;
            const row = markdown.slice(cursor, rowEnd).replace(/\r$/, "");
            const closeMatch = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(row);
            cursor = nextNl === -1 ? len : nextNl + 1;
            if (
              closeMatch &&
              closeMatch[1][0] === fenceChar &&
              closeMatch[1].length >= fenceLen
            ) {
              break;
            }
          }
          maskRange(i, cursor);
          i = cursor;
          atLineStart = true;
          continue;
        }
      }
    }

    const ch = markdown[i];

    if (ch === "\n") {
      atLineStart = true;
      i++;
      continue;
    }

    // 2. 行内代码（支持单个或多个反引号定界）
    if (ch === "`" && !isEscaped(markdown, i)) {
      let tickEnd = i;
      while (tickEnd < len && markdown[tickEnd] === "`") {
        tickEnd++;
      }
      const tickCount = tickEnd - i;
      const closingToken = "`".repeat(tickCount);
      let searchFrom = tickEnd;
      let closePos = -1;

      while (searchFrom < len) {
        const candidate = markdown.indexOf(closingToken, searchFrom);
        if (candidate === -1) break;
        // 不能跨空行（防止未闭合反引号吞掉整篇文章）
        if (/\r?\n[ \t]*\r?\n/.test(markdown.slice(tickEnd, candidate))) {
          break;
        }
        const beforeOk = candidate === 0 || markdown[candidate - 1] !== "`";
        const afterOk =
          candidate + tickCount >= len ||
          markdown[candidate + tickCount] !== "`";
        if (beforeOk && afterOk) {
          closePos = candidate + tickCount;
          break;
        }
        searchFrom = candidate + 1;
      }

      if (closePos !== -1) {
        maskRange(i, closePos);
        i = closePos;
        atLineStart = false;
        continue;
      }
    }

    // 3. 块级数学公式 $$...$$
    if (ch === "$" && markdown[i + 1] === "$" && !isEscaped(markdown, i)) {
      let searchFrom = i + 2;
      let closePos = -1;
      while (searchFrom < len) {
        const candidate = markdown.indexOf("$$", searchFrom);
        if (candidate === -1) break;
        if (!isEscaped(markdown, candidate)) {
          closePos = candidate + 2;
          break;
        }
        searchFrom = candidate + 2;
      }
      if (closePos !== -1) {
        maskRange(i, closePos);
        i = closePos;
        atLineStart = false;
        continue;
      }
    }

    // 4. 行内数学公式 $...$（不跨行，避免普通货币符号误吞多段正文）
    if (ch === "$" && markdown[i + 1] !== "$" && !isEscaped(markdown, i)) {
      const lineEnd = markdown.indexOf("\n", i + 1);
      const limit = lineEnd === -1 ? len : lineEnd;
      let closePos = -1;
      for (let k = i + 1; k < limit; k++) {
        if (markdown[k] === "$" && !isEscaped(markdown, k)) {
          closePos = k + 1;
          break;
        }
      }
      if (closePos !== -1 && closePos > i + 2) {
        maskRange(i, closePos);
        i = closePos;
        atLineStart = false;
        continue;
      }
    }

    // 5. 行内防剧透黑幕 [[!...!]]
    if (ch === "[" && markdown[i + 1] === "[" && markdown[i + 2] === "!") {
      const closeIdx = markdown.indexOf("!]]", i + 3);
      if (
        closeIdx !== -1 &&
        !/\r?\n[ \t]*\r?\n/.test(markdown.slice(i + 3, closeIdx))
      ) {
        const closeEnd = closeIdx + 3;
        maskRange(i, closeEnd);
        i = closeEnd;
        atLineStart = false;
        continue;
      }
    }

    atLineStart = false;
    i++;
  }

  return chars.join("");
}

/** 剥离块级防剧透 `:::spoiler ... :::`（按嵌套深度安全移除，不泄露剧透正文） */
function stripBlockSpoilers(text: string): string {
  const lines = text.split(/\r?\n/);
  const output: string[] = [];
  let depth = 0;

  for (const line of lines) {
    if (/^[ \t]*:::spoiler(?:[ \t]+|$)/.test(line)) {
      depth++;
      continue;
    }
    if (depth > 0 && /^[ \t]*:::[ \t]*$/.test(line)) {
      depth--;
      continue;
    }
    if (depth === 0) {
      output.push(line);
    }
  }

  return output.join("\n");
}

/**
 * 将包含 ACG 语法（剧透、Ruby 注音）与 Markdown 标记的片段清洗为纯文本。
 *
 * 用于两处：
 *   · 双向链接反向引用的 contextSnippet 脱敏
 *   · 全站扩域搜索中说说（notes）的摘要脱敏
 */
export function sanitizeAcgToPlainText(raw: string): string {
  if (!raw) return "";

  let text = stripBlockSpoilers(raw);

  // 移除围栏代码块与块级公式，避免原始代码/LaTeX 挤占摘录空间
  text = text.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, " ");
  text = text.replace(/\$\$[\s\S]*?\$\$/g, " ");

  // 行内防剧透黑幕统一替换为占位符，严禁泄露剧透原文
  text = text.replace(/\[\[![\s\S]*?!\]\]/g, "***");

  // Ruby 注音仅保留底字，移除读音注脚
  text = text.replace(RUBY_PATTERN, (full, base: string, rt: string) => {
    if (base.trim() !== base || rt.trim() !== rt) return full;
    return base;
  });

  // 双链还原为可读别名或 slug
  text = text.replace(/\[\[([^\]\r\n]+?)\]\]/g, (_full, inner: string) => {
    if (inner.startsWith("!")) return "***";
    const pipeIdx = inner.indexOf("|");
    if (pipeIdx !== -1) {
      const alias = inner.slice(pipeIdx + 1).trim();
      if (alias) return alias;
      return inner.slice(0, pipeIdx).trim();
    }
    return inner.trim();
  });

  // 图片与链接保留可读文字
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");

  // 去掉行内代码反引号、行内公式定界符、HTML 标签与常见 Markdown 标点
  text = text.replace(/`+([^`]+)`+/g, "$1");
  text = text.replace(/\$([^$\r\n]+)\$/g, "$1");
  text = text.replace(/<[^>]+>/g, "");
  text = text.replace(
    /^[ \t]*(?:#{1,6}[ \t]+|>[ \t]*|[-*+][ \t]+|\d+\.[ \t]+)/gm,
    ""
  );
  text = text.replace(/(\*\*|__|~~|\*|_)/g, "");

  return text.replace(/\s+/g, " ").trim();
}

/** 按 Unicode 码点截断字符串（不切碎 emoji 代理对），保证最终长度 <= maxLen */
export function truncateCodePoints(text: string, maxLen: number): string {
  if (maxLen <= 0) return "";
  const chars = Array.from(text);
  if (chars.length <= maxLen) return text;
  if (maxLen === 1) return "…";
  return `${chars
    .slice(0, maxLen - 1)
    .join("")
    .trimEnd()}…`;
}

/** 检查指定偏移量是否位于未闭合的 :::spoiler 块级剧透内部 */
function isInsideBlockSpoiler(markdown: string, offset: number): boolean {
  const before = markdown.slice(0, offset);
  const lines = before.split(/\r?\n/);
  let depth = 0;
  for (const line of lines) {
    if (/^[ \t]*:::spoiler(?:[ \t]+|$)/.test(line)) {
      depth++;
    } else if (depth > 0 && /^[ \t]*:::[ \t]*$/.test(line)) {
      depth--;
    }
  }
  return depth > 0;
}

/**
 * 截取命中双链所在段落的脱敏纯文本摘录，尽量以命中词为中心裁剪到 ≤140 字。
 */
function buildContextSnippet(
  markdown: string,
  matchStart: number,
  matchEnd: number,
  maxLength = MAX_CONTEXT_SNIPPET_LENGTH
): string {
  // 块级剧透内部不向外泄露任何周边摘录
  if (isInsideBlockSpoiler(markdown, matchStart)) {
    return "";
  }

  // 定位当前自然段边界（以空行分隔）
  const beforeAll = markdown.slice(0, matchStart);
  let paraStart = 0;
  const blankBefore = [...beforeAll.matchAll(/\r?\n[ \t]*\r?\n/g)];
  if (blankBefore.length > 0) {
    const lastBlank = blankBefore[blankBefore.length - 1];
    paraStart = (lastBlank.index ?? 0) + lastBlank[0].length;
  }

  const afterAll = markdown.slice(matchEnd);
  const blankAfter = /\r?\n[ \t]*\r?\n/.exec(afterAll);
  const paraEnd = blankAfter ? matchEnd + blankAfter.index : markdown.length;

  const leftClean = sanitizeAcgToPlainText(
    markdown.slice(paraStart, matchStart)
  );
  const centerClean = sanitizeAcgToPlainText(
    markdown.slice(matchStart, matchEnd)
  );
  const rightClean = sanitizeAcgToPlainText(markdown.slice(matchEnd, paraEnd));

  const parts = [leftClean, centerClean, rightClean].filter(Boolean);
  const full = parts.join(" ").replace(/\s+/g, " ").trim();
  const fullChars = Array.from(full);
  if (fullChars.length <= maxLength) {
    return full;
  }

  // 超长段落以链接文字为中心截取前后上下文
  const leftChars = Array.from(leftClean);
  const centerChars = Array.from(centerClean);
  const centerStart = leftChars.length > 0 ? leftChars.length + 1 : 0;
  const centerMid = centerStart + Math.floor(centerChars.length / 2);

  // 为可能的前后省略号各预留 1 个码点
  const budget = Math.max(10, maxLength - 2);
  let sliceStart = Math.max(0, centerMid - Math.floor(budget / 2));
  let sliceEnd = sliceStart + budget;

  if (sliceEnd > fullChars.length) {
    sliceEnd = fullChars.length;
    sliceStart = Math.max(0, sliceEnd - budget);
  }

  const prefix = sliceStart > 0 ? "…" : "";
  const suffix = sliceEnd < fullChars.length ? "…" : "";
  const body = fullChars.slice(sliceStart, sliceEnd).join("").trim();
  return truncateCodePoints(`${prefix}${body}${suffix}`, maxLength);
}

type RawLinkHit = {
  index: number;
  end: number;
  targetSlug: string;
};

/**
 * 从 Markdown 正文提取所有站内双向链接（去重、排除自引用、脱敏上下文摘录）。
 *
 * 提取范围：
 *   1. Wiki 双链：`[[slug]]` 与 `[[slug|别名]]`
 *   2. 站内 Markdown 链接：`[文本](/posts/<slug>/)`（排除图片 `![alt](...)` 与分页路由）
 *
 * 严格跳过：围栏代码块、行内代码、数学公式与 `[[!...!]]` 行内防剧透。
 */
export function extractWikiLinks(
  markdown: string,
  selfSlug?: string
): ExtractedWikiLink[] {
  if (!markdown) return [];

  const masked = maskNonLinkRegions(markdown);
  const normalizedSelf = selfSlug ? normalizeWikiSlug(selfSlug) : null;
  const hits: RawLinkHit[] = [];

  // 1. 提取 [[slug]] 与 [[slug|别名]]
  const wikiPattern = /\[\[([^\]\r\n]+?)\]\]/g;
  for (
    let match = wikiPattern.exec(masked);
    match;
    match = wikiPattern.exec(masked)
  ) {
    const start = match.index;
    const end = start + match[0].length;
    const rawInner = markdown.slice(start + 2, end - 2);

    // 防御性排除任何以 ! 开头的防剧透写法
    if (rawInner.startsWith("!")) {
      continue;
    }

    const pipeIdx = rawInner.indexOf("|");
    const rawSlug = pipeIdx === -1 ? rawInner : rawInner.slice(0, pipeIdx);
    const targetSlug = normalizeWikiSlug(rawSlug);
    if (!targetSlug) {
      continue;
    }

    hits.push({ index: start, end, targetSlug });
  }

  // 2. 提取站内 Markdown 链接 [文本](/posts/<slug>/)（跳过图片 ![alt](...)）
  const mdLinkPattern = /\[[^\]\r\n]*\]\(([^)\r\n]+)\)/g;
  for (
    let match = mdLinkPattern.exec(masked);
    match;
    match = mdLinkPattern.exec(masked)
  ) {
    const start = match.index;
    if (start > 0 && markdown[start - 1] === "!") {
      continue;
    }
    const end = start + match[0].length;
    // 取 Markdown 原文里的目标地址并去掉可选标题（如 `/posts/foo/ "title"`）与尖括号
    const rawParen = markdown.slice(start + match[0].indexOf("(") + 1, end - 1);
    const hrefToken = rawParen
      .trim()
      .replace(/^<([^>]+)>.*/, "$1")
      .split(/\s+/)[0];

    const targetSlug = extractPostSlugFromHref(hrefToken ?? "");
    if (!targetSlug) {
      continue;
    }

    hits.push({ index: start, end, targetSlug });
  }

  // 按正文出现顺序稳定排序，首次出现提供上下文摘录
  hits.sort((a, b) => a.index - b.index);

  const seen = new Set<string>();
  const results: ExtractedWikiLink[] = [];

  for (const hit of hits) {
    if (normalizedSelf && hit.targetSlug === normalizedSelf) {
      continue;
    }
    if (seen.has(hit.targetSlug)) {
      continue;
    }
    seen.add(hit.targetSlug);
    results.push({
      targetSlug: hit.targetSlug,
      contextSnippet: buildContextSnippet(markdown, hit.index, hit.end),
    });
  }

  return results;
}
