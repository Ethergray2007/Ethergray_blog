/**
 * Markdown 编辑器轻量格式变换（纯计算）
 * ============================================================
 * 自包含：不碰 DOM，输入原文本、选区起止与格式动作，返回新文本与新选区范围。
 * 供后台文章编辑器工具栏与单元测试复用。
 *
 * 想删掉？
 *   1. 删掉本文件
 *   2. 删掉 src/pages/admin/posts/[id].astro 的格式工具栏片段
 *   3. 删掉 practice/tests/ux.ts 里的对应测试
 * ============================================================
 */

export type MarkdownAction =
  | "heading"
  | "bold"
  | "italic"
  | "inline-code"
  | "code-block"
  | "quote"
  | "link";

export interface MarkdownTransformResult {
  value: string;
  selectionStart: number;
  selectionEnd: number;
}

function wrapInline(
  value: string,
  start: number,
  end: number,
  prefix: string,
  suffix: string,
  placeholder: string
): MarkdownTransformResult {
  const selected = value.slice(start, end);
  const content = selected || placeholder;
  const next = `${value.slice(0, start)}${prefix}${content}${suffix}${value.slice(end)}`;
  const nextStart = start + prefix.length;
  return {
    value: next,
    selectionStart: nextStart,
    selectionEnd: nextStart + content.length,
  };
}

function prefixLine(
  value: string,
  start: number,
  end: number,
  prefix: string,
  placeholder: string
): MarkdownTransformResult {
  const lineStart = value.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
  const selected = value.slice(start, end);

  if (!selected) {
    const lineEndIdx = value.indexOf("\n", start);
    const lineEnd = lineEndIdx === -1 ? value.length : lineEndIdx;
    const currentLine = value.slice(lineStart, lineEnd);

    if (currentLine.trim().length === 0) {
      const insert = `${prefix}${placeholder}`;
      const next = `${value.slice(0, start)}${insert}${value.slice(end)}`;
      return {
        value: next,
        selectionStart: start + prefix.length,
        selectionEnd: start + insert.length,
      };
    }

    const next = `${value.slice(0, lineStart)}${prefix}${value.slice(lineStart)}`;
    return {
      value: next,
      selectionStart: start + prefix.length,
      selectionEnd: end + prefix.length,
    };
  }

  const transformed = selected
    .split("\n")
    .map(line => (line.startsWith(prefix) ? line : `${prefix}${line}`))
    .join("\n");
  const next = `${value.slice(0, start)}${transformed}${value.slice(end)}`;
  return {
    value: next,
    selectionStart: start,
    selectionEnd: start + transformed.length,
  };
}

export function applyMarkdownFormat(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  action: MarkdownAction
): MarkdownTransformResult {
  const start = Math.max(0, Math.min(selectionStart, value.length));
  const end = Math.max(start, Math.min(selectionEnd, value.length));

  switch (action) {
    case "heading":
      return prefixLine(value, start, end, "## ", "小节标题");
    case "quote":
      return prefixLine(value, start, end, "> ", "引用内容");
    case "bold":
      return wrapInline(value, start, end, "**", "**", "加粗文字");
    case "italic":
      return wrapInline(value, start, end, "*", "*", "斜体文字");
    case "inline-code":
      return wrapInline(value, start, end, "`", "`", "code");
    case "code-block": {
      const selected = value.slice(start, end);
      const content = selected || "code";
      const needLeadingNewline = start > 0 && value[start - 1] !== "\n";
      const prefix = `${needLeadingNewline ? "\n" : ""}\`\`\`ts\n`;
      const suffix = "\n```";
      const next = `${value.slice(0, start)}${prefix}${content}${suffix}${value.slice(end)}`;
      const nextStart = start + prefix.length;
      return {
        value: next,
        selectionStart: nextStart,
        selectionEnd: nextStart + content.length,
      };
    }
    case "link": {
      const selected = value.slice(start, end);
      const label = selected || "链接文字";
      const urlPlaceholder = "https://";
      const snippet = `[${label}](${urlPlaceholder})`;
      const next = `${value.slice(0, start)}${snippet}${value.slice(end)}`;
      const urlStart = start + label.length + 3;
      return {
        value: next,
        selectionStart: urlStart,
        selectionEnd: urlStart + urlPlaceholder.length,
      };
    }
  }
}
