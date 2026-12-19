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

/** 把说说 Markdown 压成单行纯文本并按字符数截断 */
export function summarizeNoteExcerpt(markdown: string, maxChars = 68): string {
  const plain = markdown
    // 先清掉围栏代码块，避免代码标点挤占原本很短的胶囊空间
    .replace(/```[\s\S]*?```/g, " [代码] ")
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
