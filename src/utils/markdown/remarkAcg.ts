/**
 * ACG 轻量排版语法插件（防剧透块 / 行内黑幕 / Ruby 注音）
 * ============================================================
 * 自包含 AST 插件：只操作 MDAST，不碰 DOM，不碰 Astro。
 *
 * 支持语法：
 *   1. 防剧透折叠块：
 *        :::spoiler 可选自定义标题
 *        剧透正文（支持完整 Markdown，但原始 HTML 会被安全转义）
 *        :::
 *      渲染为语义化 <details class="acg-spoiler">，天然支持点击与键盘展开。
 *   2. 行内防剧透黑幕：
 *        [[!剧透文字!]]
 *      渲染为 <span class="acg-spoiler-inline" role="button" tabindex="0">。
 *      ⚠️ 严禁使用 `||...||`，避免与图形学 / 数学里的范数写法 `||v||` 冲突。
 *   3. 日语 / 汉字注音（Ruby）：
 *        {汉字|かんじ}
 *      渲染为标准 <ruby>汉字<rp>(</rp><rt>かんじ</rt><rp>)</rp></ruby>。
 *
 * 安全与防误伤边界：
 *   · 严格跳过 code / inlineCode / math / inlineMath / html 节点
 *   · 不使用原始字符串拼 HTML，所有结构通过 MDAST data.hName + text 节点输出，
 *     由 rehype-stringify 统一转义，防止标题或内容注入 XSS
 *   · 防剧透块与行内黑幕内部的原始 html 节点会降级为纯文本节点，阻断标签执行
 *   · Ruby 拒绝反斜杠、数学运算符及竖线紧邻空白，避免误伤集合/LaTeX 写法
 *
 * 想删掉这个功能？
 *   1. 删掉本文件
 *   2. 从 src/lib/markdownConfig.ts 移除 remarkAcg 的 import 与注册
 *   3. 从 src/styles/typography.css 移除 .acg-spoiler / .acg-spoiler-inline / ruby 样式
 *   4. 从 src/pages/posts/[...slug]/index.astro 移除行内黑幕点击切换脚本
 *   5. 删掉 practice/tests/acg-ux.ts 中对应断言
 * ============================================================
 */

export type MarkdownNode = {
  type: string;
  value?: string;
  lang?: string | null;
  children?: MarkdownNode[];
  data?: {
    hName?: string;
    hProperties?: Record<string, unknown>;
  };
};

export type RemarkAcgOptions = {
  /** 未写自定义标题时的默认防剧透折叠标题 */
  defaultSpoilerTitle?: string;
};

const DEFAULT_SPOILER_TITLE = "剧透警告（点击展开）";

/** 这些节点内容属于代码、公式、原始 HTML 或元数据，必须整体跳过 */
const SKIP_NODE_TYPES = new Set([
  "code",
  "inlineCode",
  "math",
  "inlineMath",
  "html",
  "yaml",
  "toml",
  "definition",
  "acgRuby",
  "acgRp",
  "acgRt",
  "acgSpoilerSummary",
]);

/** 可能包含块级子节点的容器，防剧透块可在其中生效 */
const BLOCK_CONTAINER_TYPES = new Set([
  "root",
  "blockquote",
  "listItem",
  "acgSpoilerBody",
]);

/**
 * 匹配普通文本中的 `{底字|注音}`。
 * 排除反斜杠与常见数学运算符（\ = + < > * ^ $）以及换行/嵌套花括号，
 * 避免误伤 LaTeX 命令或数学集合表达式。
 */
const RUBY_PATTERN =
  /\{([^{}|\r\n\\=+<>*^$]{1,64})\|([^{}|\r\n\\=+<>*^$]{1,64})\}/g;

const SPOILER_OPEN_PREFIX = /^:::spoiler(?:[ \t]+|$|\r?\n)/;
const SPOILER_CLOSE_ONLY = /^[ \t]*:::[ \t]*$/;
const SPOILER_CLOSE_TRAILING = /\r?\n[ \t]*:::[ \t]*$/;
const LINE_BREAK_PATTERN = /\r?\n/;

type BlockEntry =
  | { kind: "node"; node: MarkdownNode }
  | { kind: "open"; title: string; fallback: MarkdownNode; groupId: number }
  | { kind: "close"; fallback: MarkdownNode; groupId: number }
  | {
      kind: "part";
      node: MarkdownNode;
      fallback: MarkdownNode;
      groupId: number;
    };

function extractPlainText(node: MarkdownNode): string {
  if (typeof node.value === "string") return node.value;
  if (!node.children) return "";
  return node.children.map(extractPlainText).join("");
}

/**
 * 把防剧透块 / 行内黑幕内的原始 html 节点降级为纯文本节点，
 * 避免作者或外部测试在防剧透区放入 `<script>` / `<img onerror=...>` 时执行。
 * 代码块与公式节点不触碰，保证语法高亮和 KaTeX 不受影响。
 */
function sanitizeHtmlInSubtree(node: MarkdownNode): void {
  if (
    node.type === "code" ||
    node.type === "inlineCode" ||
    node.type === "math" ||
    node.type === "inlineMath"
  ) {
    return;
  }
  if (node.type === "html") {
    node.type = "text";
    node.value = node.value ?? "";
    return;
  }
  if (!node.children) return;
  for (const child of node.children) {
    sanitizeHtmlInSubtree(child);
  }
}

/**
 * 尝试把一个 paragraph 节点拆解为「开头标记 / 中间正文 / 结尾标记」。
 *
 * 为什么不能只认独立段落的 `:::spoiler`：
 * Markdown 写法里经常不在 `:::spoiler 标题` 后空行（紧接着写正文，最后一行写 `:::`），
 * CommonMark 会把整块合成同一个 paragraph 节点；此外标题里如果出现 `<img ...>`，
 * remark 还会把它拆成 `text + html + text` 多个内联子节点。这里统一处理这些形态。
 */
function tokenizeParagraph(
  paragraph: MarkdownNode,
  defaultTitle: string,
  groupId: number
): BlockEntry[] {
  const children = paragraph.children;
  if (!children || children.length === 0) {
    return [{ kind: "node", node: paragraph }];
  }

  const openTitles: string[] = [];
  let remaining: MarkdownNode[] = children;

  // 支持连续多行 `:::spoiler` 开头而不隔空行的嵌套写法
  while (remaining.length > 0) {
    const first = remaining[0];
    if (
      first.type !== "text" ||
      typeof first.value !== "string" ||
      !SPOILER_OPEN_PREFIX.test(first.value)
    ) {
      break;
    }

    const titleParts: string[] = [];
    const restAfterPrefix = first.value.slice(":::spoiler".length);
    const firstBreak = LINE_BREAK_PATTERN.exec(restAfterPrefix);

    if (firstBreak) {
      titleParts.push(restAfterPrefix.slice(0, firstBreak.index));
      const afterText = restAfterPrefix.slice(
        firstBreak.index + firstBreak[0].length
      );
      remaining = [
        ...(afterText ? [{ type: "text", value: afterText }] : []),
        ...remaining.slice(1),
      ];
    } else {
      titleParts.push(restAfterPrefix);
      let splitIndex = remaining.length;
      let trailingFromSplit: MarkdownNode | null = null;

      for (let i = 1; i < remaining.length; i++) {
        const child = remaining[i];
        if (child.type === "break") {
          splitIndex = i + 1;
          break;
        }
        if (
          (child.type === "text" || child.type === "html") &&
          typeof child.value === "string"
        ) {
          const match = LINE_BREAK_PATTERN.exec(child.value);
          if (match) {
            titleParts.push(child.value.slice(0, match.index));
            const after = child.value.slice(match.index + match[0].length);
            if (after) {
              trailingFromSplit = { type: child.type, value: after };
            }
            splitIndex = i + 1;
            break;
          }
          titleParts.push(child.value);
        } else {
          titleParts.push(extractPlainText(child));
        }
      }

      remaining = [
        ...(trailingFromSplit ? [trailingFromSplit] : []),
        ...remaining.slice(splitIndex),
      ];
    }

    const trimmedTitle = titleParts.join("").trim();
    openTitles.push(trimmedTitle || defaultTitle);
  }

  let closeCount = 0;
  let bodyChildren: MarkdownNode[] = remaining;

  // 支持连续多行 `:::` 结尾而不隔空行的嵌套闭合写法
  while (bodyChildren.length > 0) {
    if (
      bodyChildren.length === 1 &&
      bodyChildren[0].type === "text" &&
      typeof bodyChildren[0].value === "string" &&
      SPOILER_CLOSE_ONLY.test(bodyChildren[0].value)
    ) {
      closeCount++;
      bodyChildren = [];
      break;
    }

    const last = bodyChildren[bodyChildren.length - 1];
    if (
      last.type === "text" &&
      typeof last.value === "string" &&
      SPOILER_CLOSE_TRAILING.test(last.value)
    ) {
      closeCount++;
      const stripped = last.value.replace(SPOILER_CLOSE_TRAILING, "");
      bodyChildren = [
        ...bodyChildren.slice(0, -1),
        ...(stripped ? [{ ...last, value: stripped }] : []),
      ];
      continue;
    }

    if (
      bodyChildren.length >= 2 &&
      bodyChildren[bodyChildren.length - 2].type === "break" &&
      last.type === "text" &&
      typeof last.value === "string" &&
      SPOILER_CLOSE_ONLY.test(last.value)
    ) {
      closeCount++;
      bodyChildren = bodyChildren.slice(0, -2);
      continue;
    }

    break;
  }

  if (openTitles.length === 0 && closeCount === 0) {
    return [{ kind: "node", node: paragraph }];
  }

  const entries: BlockEntry[] = [];
  for (const title of openTitles) {
    entries.push({
      kind: "open",
      title,
      fallback: paragraph,
      groupId,
    });
  }
  if (bodyChildren.length > 0) {
    entries.push({
      kind: "part",
      node: { type: "paragraph", children: bodyChildren },
      fallback: paragraph,
      groupId,
    });
  }
  for (let c = 0; c < closeCount; c++) {
    entries.push({ kind: "close", fallback: paragraph, groupId });
  }
  return entries;
}

function createSpoilerBlockNode(
  title: string,
  innerNodes: MarkdownNode[]
): MarkdownNode {
  for (const child of innerNodes) {
    sanitizeHtmlInSubtree(child);
  }
  return {
    type: "acgSpoiler",
    data: {
      hName: "details",
      hProperties: { className: ["acg-spoiler"] },
    },
    children: [
      {
        type: "acgSpoilerSummary",
        data: {
          hName: "summary",
          hProperties: { className: ["acg-spoiler__summary"] },
        },
        // 标题始终以纯 text 节点输出，rehype-stringify 会自动转义 HTML 特殊字符。
        children: [{ type: "text", value: title }],
      },
      {
        type: "acgSpoilerBody",
        data: {
          hName: "div",
          hProperties: { className: ["acg-spoiler__body"] },
        },
        children: innerNodes,
      },
    ],
  };
}

/**
 * 处理 CommonMark HTML 块吞掉紧随其后的 `:::` 闭合行的情况：
 * 例如 `<iframe ...></iframe>\n:::` 会被 CommonMark 合并为单个 `html` 节点，
 * 拆出尾部闭合标记后即可正确配对防剧透块并对该 HTML 节点进行纯文本转义。
 */
function tokenizeHtmlBlock(
  htmlNode: MarkdownNode,
  groupId: number
): BlockEntry[] {
  const raw = htmlNode.value;
  if (typeof raw !== "string") {
    return [{ kind: "node", node: htmlNode }];
  }

  let body = raw;
  let closeCount = 0;
  while (SPOILER_CLOSE_TRAILING.test(body)) {
    closeCount++;
    body = body.replace(SPOILER_CLOSE_TRAILING, "");
  }

  if (closeCount === 0) {
    return [{ kind: "node", node: htmlNode }];
  }

  const entries: BlockEntry[] = [];
  if (body.length > 0) {
    entries.push({
      kind: "part",
      node: { type: "html", value: body },
      fallback: htmlNode,
      groupId,
    });
  }
  for (let c = 0; c < closeCount; c++) {
    entries.push({ kind: "close", fallback: htmlNode, groupId });
  }
  return entries;
}

/** 扫描一个块级容器的 children，把配对的 `:::spoiler ... :::` 组装成折叠节点 */
function transformBlockSpoilers(
  children: MarkdownNode[],
  defaultTitle: string
): MarkdownNode[] {
  const entries: BlockEntry[] = [];
  let nextGroupId = 1;

  for (const child of children) {
    if (child.type === "paragraph") {
      entries.push(...tokenizeParagraph(child, defaultTitle, nextGroupId++));
    } else if (child.type === "html") {
      entries.push(...tokenizeHtmlBlock(child, nextGroupId++));
    } else {
      entries.push({ kind: "node", node: child });
    }
  }

  // 如果整层没有任何防剧透标记，直接原样返回避免无谓重组。
  if (!entries.some(e => e.kind === "open")) {
    return children;
  }

  const result: MarkdownNode[] = [];
  let i = 0;

  while (i < entries.length) {
    const entry = entries[i];

    if (entry.kind === "node") {
      result.push(entry.node);
      i++;
      continue;
    }

    if (entry.kind === "open") {
      // 按嵌套深度寻找配对的关闭标记 `:::`
      let depth = 1;
      let closeIndex = -1;
      for (let j = i + 1; j < entries.length; j++) {
        if (entries[j].kind === "open") depth++;
        else if (entries[j].kind === "close") {
          depth--;
          if (depth === 0) {
            closeIndex = j;
            break;
          }
        }
      }

      if (closeIndex === -1) {
        // 未闭合的 `:::spoiler` 保持原始段落原样不动，避免吞掉后文。
        const gid = entry.groupId;
        result.push(entry.fallback);
        i++;
        while (
          i < entries.length &&
          entries[i].kind !== "node" &&
          (entries[i] as { groupId: number }).groupId === gid
        ) {
          i++;
        }
        continue;
      }

      // 收集内部块节点，再递归处理内部可能存在的嵌套防剧透块。
      const innerRaw: MarkdownNode[] = [];
      for (let j = i + 1; j < closeIndex; j++) {
        const inner = entries[j];
        if (inner.kind === "node" || inner.kind === "part") {
          innerRaw.push(inner.node);
        } else if (inner.kind === "open") {
          // 嵌套开闭标记交由外层回退到原节点再递归解析较复杂，
          // 这里直接重建简单标记段落并递归处理即可。
          innerRaw.push({
            type: "paragraph",
            children: [{ type: "text", value: `:::spoiler ${inner.title}` }],
          });
        } else if (inner.kind === "close") {
          innerRaw.push({
            type: "paragraph",
            children: [{ type: "text", value: ":::" }],
          });
        }
      }

      const processedInner = transformBlockSpoilers(innerRaw, defaultTitle);
      result.push(createSpoilerBlockNode(entry.title, processedInner));
      i = closeIndex + 1;
      continue;
    }

    // 孤立的 `part` 或未配对的 `close`：恢复其原始段落并跳过同组条目。
    const gid = entry.groupId;
    result.push(entry.fallback);
    i++;
    while (
      i < entries.length &&
      entries[i].kind !== "node" &&
      (entries[i] as { groupId: number }).groupId === gid
    ) {
      i++;
    }
  }

  return result;
}

function createInlineSpoilerNode(innerNodes: MarkdownNode[]): MarkdownNode {
  for (const child of innerNodes) {
    sanitizeHtmlInSubtree(child);
  }
  return {
    type: "acgSpoilerInline",
    data: {
      hName: "span",
      hProperties: {
        className: ["acg-spoiler-inline"],
        role: "button",
        tabIndex: 0,
        ariaPressed: "false",
        dataSpoilerInline: "",
        dataRevealed: "false",
      },
    },
    children: innerNodes,
  };
}

/**
 * 转换行内防剧透 `[[!剧透文字!]]`。
 * 支持跨内联节点（如 `[[!真凶是 **管家**!]]` 或 `[[!<img ...>!]]`），
 * 并且绝不匹配 `||...||`（避免与图形学向量范数冲突）。
 */
function transformInlineSpoilers(children: MarkdownNode[]): MarkdownNode[] {
  const output: MarkdownNode[] = [];
  let i = 0;

  while (i < children.length) {
    const node = children[i];
    if (
      node.type !== "text" ||
      typeof node.value !== "string" ||
      !node.value.includes("[[!")
    ) {
      output.push(node);
      i++;
      continue;
    }

    let cursorText = node.value;
    let consumedNext = false;

    while (cursorText.length > 0) {
      const openPos = cursorText.indexOf("[[!");
      if (openPos === -1) {
        output.push({ type: "text", value: cursorText });
        cursorText = "";
        break;
      }

      const before = cursorText.slice(0, openPos);
      if (before) {
        output.push({ type: "text", value: before });
      }

      const afterOpen = cursorText.slice(openPos + 3);
      const sameNodeClose = afterOpen.indexOf("!]]");
      if (sameNodeClose !== -1) {
        const content = afterOpen.slice(0, sameNodeClose);
        if (content.trim().length > 0) {
          output.push(
            createInlineSpoilerNode([{ type: "text", value: content }])
          );
        } else {
          // 空内容 `[[!!]]` 原样保留，不生成空黑幕按钮
          output.push({ type: "text", value: `[[!${content}!]]` });
        }
        cursorText = afterOpen.slice(sameNodeClose + 3);
        continue;
      }

      // 跨兄弟节点寻找配对的 `!]]`
      const innerNodes: MarkdownNode[] = [];
      if (afterOpen) {
        innerNodes.push({ type: "text", value: afterOpen });
      }

      let foundCloseIndex = -1;
      let remainderAfterClose = "";

      for (let j = i + 1; j < children.length; j++) {
        const sibling = children[j];
        if (
          sibling.type === "text" &&
          typeof sibling.value === "string" &&
          sibling.value.includes("!]]")
        ) {
          const closePos = sibling.value.indexOf("!]]");
          const head = sibling.value.slice(0, closePos);
          if (head) innerNodes.push({ type: "text", value: head });
          remainderAfterClose = sibling.value.slice(closePos + 3);
          foundCloseIndex = j;
          break;
        }
        innerNodes.push(sibling);
      }

      if (foundCloseIndex === -1) {
        // 未闭合的 `[[!`，原样放回剩余文本并退出循环
        output.push({ type: "text", value: cursorText.slice(openPos) });
        cursorText = "";
        break;
      }

      const hasVisibleContent =
        innerNodes.length > 0 &&
        innerNodes.some(
          item =>
            item.type !== "text" ||
            (typeof item.value === "string" && item.value.trim().length > 0)
        );

      if (hasVisibleContent) {
        output.push(createInlineSpoilerNode(innerNodes));
      } else {
        output.push({ type: "text", value: "[[!" }, ...innerNodes, {
          type: "text",
          value: "!]]",
        });
      }

      i = foundCloseIndex;
      cursorText = remainderAfterClose;
      consumedNext = true;
    }

    if (!consumedNext || cursorText === "") {
      i++;
    }
  }

  return output;
}

/** 把单个普通文本节点里的 `{汉字|かんじ}` 拆成标准 `<ruby>` AST 节点 */
function splitRubyTextNode(text: string): MarkdownNode[] | null {
  if (!text.includes("{") || !text.includes("|") || !text.includes("}")) {
    return null;
  }

  RUBY_PATTERN.lastIndex = 0;
  const parts: MarkdownNode[] = [];
  let lastIndex = 0;
  let matched = false;

  for (
    let match = RUBY_PATTERN.exec(text);
    match;
    match = RUBY_PATTERN.exec(text)
  ) {
    const full = match[0];
    const base = match[1];
    const rt = match[2];
    const index = match.index;

    // 紧跟反斜杠（如 `\{a|b\}`）或竖线两侧带空白（如 `{a | b}`）一律按普通文本保留
    if (
      (index > 0 && text[index - 1] === "\\") ||
      base.trim() !== base ||
      rt.trim() !== rt ||
      base.length === 0 ||
      rt.length === 0
    ) {
      continue;
    }

    if (index > lastIndex) {
      parts.push({ type: "text", value: text.slice(lastIndex, index) });
    }

    parts.push({
      type: "acgRuby",
      data: { hName: "ruby" },
      children: [
        { type: "text", value: base },
        {
          type: "acgRp",
          data: { hName: "rp" },
          children: [{ type: "text", value: "(" }],
        },
        {
          type: "acgRt",
          data: { hName: "rt" },
          children: [{ type: "text", value: rt }],
        },
        {
          type: "acgRp",
          data: { hName: "rp" },
          children: [{ type: "text", value: ")" }],
        },
      ],
    });

    lastIndex = index + full.length;
    matched = true;
  }

  if (!matched) return null;

  if (lastIndex < text.length) {
    parts.push({ type: "text", value: text.slice(lastIndex) });
  }
  return parts;
}

function transformRubyInChildren(children: MarkdownNode[]): MarkdownNode[] {
  let changed = false;
  const output: MarkdownNode[] = [];

  for (const child of children) {
    if (child.type === "text" && typeof child.value === "string") {
      const split = splitRubyTextNode(child.value);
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
 * Remark 插件入口：挂到 `markdownConfig.processor` 的 `remarkPlugins` 中。
 * 顺序建议放在 `remarkMath` 之后、`remarkMermaid` 之前。
 */
export function remarkAcg(options: RemarkAcgOptions = {}) {
  const defaultTitle =
    options.defaultSpoilerTitle?.trim() || DEFAULT_SPOILER_TITLE;

  return (tree: MarkdownNode) => {
    function visit(node: MarkdownNode, insideLink: boolean): void {
      if (SKIP_NODE_TYPES.has(node.type) || !node.children) {
        return;
      }

      if (BLOCK_CONTAINER_TYPES.has(node.type)) {
        node.children = transformBlockSpoilers(node.children, defaultTitle);
      }

      const nextInsideLink =
        insideLink || node.type === "link" || node.type === "linkReference";

      if (!nextInsideLink && node.type !== "acgSpoilerInline") {
        node.children = transformInlineSpoilers(node.children);
      }

      node.children = transformRubyInChildren(node.children);

      for (const child of node.children) {
        visit(child, nextInsideLink);
      }
    }

    visit(tree, false);
  };
}
