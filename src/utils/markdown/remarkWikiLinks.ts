/**
 * 双向链接 `[[slug]]` / `[[slug|别名]]` Remark AST 插件
 * ============================================================
 * 自包含 AST 插件：只操作 MDAST，不碰 DOM，不碰 Astro。
 *
 * 【为什么必须挂在 remarkAcg 之后】
 * 行内防剧透语法 `[[!...!]]` 也以 `[[` 开头，由 remarkAcg 先转换为
 * `acgSpoilerInline` 节点；本插件在其后运行并跳过 `acgSpoilerInline`
 * 及所有以 `!` 开头的内容，双保险确保与行内剧透零冲突。
 *
 * 安全与防误伤边界：
 *   · 严格跳过 code / inlineCode / math / inlineMath / link / linkReference / html 等节点
 *   · 所有输出通过 MDAST data.hName="a" + hProperties + text 子节点交给 rehype-stringify 转义，
 *     不拼原始 HTML 字符串；即使别名里写了 `<img ...>` 等内联 HTML 也会降级为纯文本转义
 *   · slug 必须通过 normalizeWikiSlug() 校验并用 encodeURIComponent() 编码进 /posts/<slug>/
 *
 * 想删掉这个功能？
 *   1. 删掉本文件与 src/utils/wikiLinks.ts
 *   2. 从 src/lib/markdownConfig.ts 移除 remarkWikiLinks 的 import 与注册
 *   3. 从 src/styles/typography.css 移除 .wiki-link 样式
 * ============================================================
 */
import type { MarkdownNode } from "./remarkAcg.ts";
import { normalizeWikiSlug } from "../wikiLinks.ts";

/** 这些节点内容属于代码、公式、已有链接或已转换的 ACG 结构，必须整体跳过 */
const SKIP_NODE_TYPES = new Set([
  "code",
  "inlineCode",
  "math",
  "inlineMath",
  "html",
  "yaml",
  "toml",
  "definition",
  "link",
  "linkReference",
  "image",
  "imageReference",
  "wikiLink",
  "acgSpoilerInline",
  "acgRuby",
  "acgRp",
  "acgRt",
  "acgSpoilerSummary",
]);

/** 匹配单个普通文本节点内的 [[slug]] 或 [[slug|别名]] */
const WIKI_LINK_PATTERN = /\[\[([^[\]\r\n]+?)\]\]/g;

function createWikiLinkNode(slug: string, label: string): MarkdownNode {
  return {
    type: "wikiLink",
    data: {
      hName: "a",
      hProperties: {
        className: ["wiki-link"],
        href: `/posts/${encodeURIComponent(slug)}/`,
        dataWikiLink: slug,
      },
    },
    // 标签始终作为纯 text 节点输出，由 rehype-stringify 统一进行 HTML 转义，杜绝 XSS。
    children: [{ type: "text", value: label }],
  };
}

function parseWikiInner(inner: string): { slug: string; label: string } | null {
  // 防御性跳过未闭合或残留的行内防剧透标记
  if (inner.startsWith("!")) {
    return null;
  }

  const pipeIdx = inner.indexOf("|");
  const rawSlug = pipeIdx === -1 ? inner : inner.slice(0, pipeIdx);
  const rawAlias = pipeIdx === -1 ? "" : inner.slice(pipeIdx + 1);

  const slug = normalizeWikiSlug(rawSlug);
  if (!slug) {
    return null;
  }

  const label = rawAlias.trim() || slug;
  return { slug, label };
}

/** 切分单个普通 text 节点中的完整 [[...]] 双链 */
function splitWikiLinksInText(text: string): MarkdownNode[] | null {
  if (!text.includes("[[") || !text.includes("]]")) {
    return null;
  }

  WIKI_LINK_PATTERN.lastIndex = 0;
  const parts: MarkdownNode[] = [];
  let lastIndex = 0;
  let matched = false;

  for (
    let match = WIKI_LINK_PATTERN.exec(text);
    match;
    match = WIKI_LINK_PATTERN.exec(text)
  ) {
    const full = match[0];
    const inner = match[1];
    const index = match.index;

    const parsed = parseWikiInner(inner);
    if (!parsed) {
      continue;
    }

    if (index > lastIndex) {
      parts.push({ type: "text", value: text.slice(lastIndex, index) });
    }

    parts.push(createWikiLinkNode(parsed.slug, parsed.label));
    lastIndex = index + full.length;
    matched = true;
  }

  if (!matched) {
    return null;
  }

  if (lastIndex < text.length) {
    parts.push({ type: "text", value: text.slice(lastIndex) });
  }

  return parts;
}

/**
 * 处理别名里带有 `<img ...>` / `<script>` 时 remark 把 `[[slug|<tag>]]` 拆成
 * `[text("[[slug|"), html("<tag>"), text("]]")]` 的跨兄弟节点形态，
 * 把内部 html 降级为纯文本转义，避免恶意别名逃逸为可执行标签。
 */
function transformCrossHtmlWikiLinks(children: MarkdownNode[]): MarkdownNode[] {
  const queue = [...children];
  const output: MarkdownNode[] = [];
  let i = 0;

  while (i < queue.length) {
    const node = queue[i];
    if (
      node.type !== "text" ||
      typeof node.value !== "string" ||
      !node.value.includes("[[")
    ) {
      output.push(node);
      i++;
      continue;
    }

    // 仅当末尾存在尚未闭合的 `[[` 时才向右跨 text/html 兄弟寻找 `]]`
    const lastOpen = node.value.lastIndexOf("[[");
    const closeAfterOpen = node.value.indexOf("]]", lastOpen + 2);
    if (closeAfterOpen !== -1) {
      output.push(node);
      i++;
      continue;
    }

    let combinedInner = node.value.slice(lastOpen + 2);
    if (combinedInner.startsWith("!") || combinedInner.includes("\n")) {
      output.push(node);
      i++;
      continue;
    }

    let foundCloseIndex = -1;
    let remainderAfterClose = "";

    for (let j = i + 1; j < queue.length; j++) {
      const sibling = queue[j];
      if (
        (sibling.type !== "text" && sibling.type !== "html") ||
        typeof sibling.value !== "string"
      ) {
        break;
      }

      if (sibling.value.includes("\n")) {
        break;
      }

      const closeIdx = sibling.value.indexOf("]]");
      if (closeIdx !== -1) {
        combinedInner += sibling.value.slice(0, closeIdx);
        remainderAfterClose = sibling.value.slice(closeIdx + 2);
        foundCloseIndex = j;
        break;
      }

      combinedInner += sibling.value;
    }

    if (foundCloseIndex === -1) {
      output.push(node);
      i++;
      continue;
    }

    const parsed = parseWikiInner(combinedInner);
    if (!parsed) {
      output.push(node);
      i++;
      continue;
    }

    const prefix = node.value.slice(0, lastOpen);
    if (prefix) {
      output.push({ type: "text", value: prefix });
    }
    output.push(createWikiLinkNode(parsed.slug, parsed.label));
    if (remainderAfterClose) {
      // 同一行剩余文本可能还有下一个跨 HTML 节点的 [[...]]，放回队列继续扫描
      queue[foundCloseIndex] = { type: "text", value: remainderAfterClose };
      i = foundCloseIndex;
    } else {
      i = foundCloseIndex + 1;
    }
  }

  return output;
}

function transformChildren(children: MarkdownNode[]): MarkdownNode[] {
  const afterCross = transformCrossHtmlWikiLinks(children);
  let changed = afterCross !== children;
  const output: MarkdownNode[] = [];

  for (const child of afterCross) {
    if (child.type === "text" && typeof child.value === "string") {
      const split = splitWikiLinksInText(child.value);
      if (split) {
        output.push(...split);
        changed = true;
        continue;
      }
    }
    output.push(child);
  }

  return changed ? output : children;
}

/**
 * Remark 插件入口：挂到 `markdownConfig.processor` 的 `remarkPlugins` 中，
 * 位于 `remarkAcg` 之后、`remarkMermaid` 之前。
 */
export function remarkWikiLinks() {
  return (tree: MarkdownNode) => {
    function visit(node: MarkdownNode): void {
      if (SKIP_NODE_TYPES.has(node.type) || !node.children) {
        return;
      }

      node.children = transformChildren(node.children);

      for (const child of node.children) {
        visit(child);
      }
    }

    visit(tree);
  };
}
