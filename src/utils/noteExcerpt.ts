/**
 * 说说纯文本摘要工具
 * ============================================================
 * 自包含纯计算模块：不碰 DOM，不碰 Astro，不依赖 Markdown 解析器。
 * 供首页右栏「最新一条说说胶囊」把 Markdown 原文收成干净的一小段纯文本。
 *
 * 想删掉？
 *   1. 删掉本文件
 *   2. 删掉 src/pages/index.astro 里的引用与最新说说胶囊块
 * ============================================================
 */

const SPOILER_OPEN_LINE = /^[ \t]*:::spoiler(?:[ \t]+.*)?$/;
const SPOILER_CLOSE_LINE = /^[ \t]*:::[ \t]*$/;
const INLINE_SPOILER_PATTERN = /\[\[!(?=[\s\S]*?\S)[\s\S]*?!\]\]/g;
/**
 * 与 remarkAcg.ts 对齐的 Ruby 匹配规则：
 * 排除反斜杠与数学运算符，且竖线紧邻空白时保留原文，避免误伤数学集合表达式。
 */
const RUBY_PATTERN =
  /\{([^{}|\r\n\\=+<>*^$]{1,64})\|([^{}|\r\n\\=+<>*^$]{1,64})\}/g;
const PROTECTED_SPAN_PATTERN =
  /(``[^`]*``|`[^`\r\n]+`|\$\$[\s\S]*?\$\$|\$(?!\s)[^$\r\n]+?(?<!\s)\$)/g;

/**
 * 把闭合的 `:::spoiler ... :::`（支持嵌套）整体收口为 `[剧透]`，
 * 未闭合块保留原文以免误吞后续正常说说内容。
 */
function maskSpoilerBlocks(source: string): string {
  const lines = source.split(/\r?\n/);
  const output: string[] = [];
  let buffer: string[] = [];
  let depth = 0;

  for (const line of lines) {
    if (SPOILER_OPEN_LINE.test(line)) {
      depth++;
      buffer.push(line);
      continue;
    }

    if (depth > 0) {
      buffer.push(line);
      if (SPOILER_CLOSE_LINE.test(line)) {
        depth--;
        if (depth === 0) {
          output.push("[剧透]");
          buffer = [];
        }
      }
      continue;
    }

    output.push(line);
  }

  if (buffer.length > 0) {
    output.push(...buffer);
  }

  return output.join("\n");
}

/** 仅对普通文本片段脱敏行内黑幕与提取 Ruby 底字，跳过行内代码与数学公式 */
function stripAcgInlineSyntax(source: string): string {
  return source
    .split(PROTECTED_SPAN_PATTERN)
    .map((segment, index) => {
      // 奇数下标是行内代码或公式片段，保持原样不误伤 {a|b} / [[!...!]]
      if (index % 2 === 1) return segment;
      return segment
        .replace(INLINE_SPOILER_PATTERN, "[黑幕]")
        .replace(
          RUBY_PATTERN,
          (
            full: string,
            base: string,
            rt: string,
            offset: number,
            text: string
          ) => {
            if (
              (offset > 0 && text[offset - 1] === "\\") ||
              base.trim() !== base ||
              rt.trim() !== rt
            ) {
              return full;
            }
            return base;
          }
        );
    })
    .join("");
}

/** 把说说 Markdown 压成单行纯文本并按字符数截断 */
export function summarizeNoteExcerpt(markdown: string, maxChars = 68): string {
  const withoutFences = markdown.replace(/```[\s\S]*?```/g, " [代码] ");
  const withoutAcg = stripAcgInlineSyntax(maskSpoilerBlocks(withoutFences));
  const plain = withoutAcg
    // 图片替换成简短占位（优先保留有意义的 alt 文本）
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, (_, alt: string) =>
      alt.trim() ? `[图: ${alt.trim()}]` : "[图片]"
    )
    // 链接保留可读文字，去掉 URL
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    // 去掉行内代码、强调与删除线标记
    .replace(/`([^`]+)`/g, "$1")
    .replace(/(\*\*|__|~~|\*|_)/g, "")
    // 去掉行首标题、引用与列表符号
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+\.\s+)/gm, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!plain) return "";

  const chars = [...plain];
  if (chars.length <= maxChars) {
    return plain;
  }

  return `${chars
    .slice(0, Math.max(1, maxChars - 1))
    .join("")
    .trimEnd()}…`;
}
