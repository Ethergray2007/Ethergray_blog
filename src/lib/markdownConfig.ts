/**
 * 静态内容与动态文章共用的 Markdown 管线
 * ============================================================
 * 想删除：先在 astro.config 与 postMarkdown 中替换配置，再删除本文件及 README 登记。
 * Mermaid 的集成只会修改构建配置，运行时新建 renderer 不会自动继承，
 * 因此把 Mermaid 代码节点转换放在这份共享配置里，避免两条渲染路径分叉。
 * ============================================================
 */
import type { AstroUserConfig } from "astro";
import { unified } from "@astrojs/markdown-remark";
import rehypeCallouts from "rehype-callouts";
import rehypeKatex from "rehype-katex";
import remarkMath from "remark-math";
import {
  transformerNotationDiff,
  transformerNotationHighlight,
  transformerNotationWordHighlight,
} from "@shikijs/transformers";
import { transformerFileName } from "../utils/transformers/fileName.js";
import { remarkAcg } from "../utils/markdown/remarkAcg.ts";
import { remarkShaderEmbed } from "../utils/markdown/remarkShaderEmbed.ts";
import { remarkWikiLinks } from "../utils/markdown/remarkWikiLinks.ts";

type MarkdownNode = {
  type: string;
  lang?: string | null;
  value?: string;
  children?: MarkdownNode[];
};

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    character =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[character]!
  );
}

function remarkMermaid() {
  return (tree: MarkdownNode) => {
    function visit(node: MarkdownNode) {
      if (node.type === "code" && node.lang === "mermaid") {
        // 转换发生在代码高亮前；必须转义图表文本，不能把用户的 HTML 当标签执行。
        node.type = "html";
        node.value = `<pre class="mermaid">${escapeHtml(node.value ?? "")}</pre>`;
        delete node.lang;
      }
      node.children?.forEach(visit);
    }
    visit(tree);
  };
}

const sharedShikiConfig = {
  themes: { light: "min-light", dark: "night-owl" },
  defaultColor: false,
  wrap: false,
  transformers: [
    transformerFileName({ style: "v2", hideDot: false }),
    transformerNotationHighlight(),
    transformerNotationWordHighlight(),
    transformerNotationDiff({ matchAlgorithm: "v3" }),
  ],
} satisfies NonNullable<AstroUserConfig["markdown"]>["shikiConfig"];

export const markdownConfig = {
  processor: unified({
    // 顺序说明：remarkMath 先解析公式节点，remarkAcg 再处理防剧透/Ruby（把 [[!...!]] 转为安全节点），
    // 随后 remarkWikiLinks 解析 [[slug]] 双链且与行内防剧透零冲突，
    // remarkShaderEmbed 拦截 glsl-live / glsl live 围栏输出语义占位容器（普通 glsl 放行给 Shiki），
    // 最后 remarkMermaid 把 mermaid 代码块转为 <pre class="mermaid">。
    remarkPlugins: [
      remarkMath,
      remarkAcg,
      remarkWikiLinks,
      remarkShaderEmbed,
      remarkMermaid,
    ],
    rehypePlugins: [rehypeCallouts, rehypeKatex],
  }),
  shikiConfig: sharedShikiConfig,
} satisfies NonNullable<AstroUserConfig["markdown"]>;

/**
 * 说说（/notes）专用轻量 Markdown 管线。
 * 与文章管线拆分声明：后续只面向长文的重型互动围栏仅挂到 markdownConfig，
 * 不拖慢短说说列表渲染，也与文章缓存桶隔离。
 */
export const noteMarkdownConfig = {
  processor: unified({
    remarkPlugins: [remarkMath, remarkAcg, remarkMermaid],
    rehypePlugins: [rehypeCallouts, rehypeKatex],
  }),
  shikiConfig: sharedShikiConfig,
} satisfies NonNullable<AstroUserConfig["markdown"]>;
