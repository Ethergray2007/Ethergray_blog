/**
 * UX 纯逻辑单元测试
 * ============================================================
 * 自包含：零网络、零数据库，验证面包屑分页解析、命令面板过滤与键盘循环、
 * 代码块语言名映射、以及后台 Markdown 格式工具栏选区变换。
 *
 * 跑法：npm run ux:test
 * 想删掉：删本文件，并移除 package.json 里的 ux:test。
 * ============================================================
 */
import assert from "node:assert/strict";

import { buildBreadcrumbItems } from "../../src/utils/breadcrumb.ts";
import { formatCodeLanguage } from "../../src/utils/codeLanguage.ts";
import {
  filterPaletteCommands,
  stepActiveIndex,
  type PaletteCommand,
} from "../../src/utils/commandPalette.ts";
import { applyMarkdownFormat } from "../../src/utils/markdownToolbar.ts";

let passed = 0;

function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✅ ${name}`);
}

const navLabels: Record<string, string> = {
  posts: "文章",
  tags: "标签",
  archives: "归档",
  notes: "说说",
};

check("面包屑：/posts 与 /posts/page/2/ 正确拼接页码，不再露出 page", () => {
  const page1 = buildBreadcrumbItems({
    currentUrlPath: "/posts",
    labels: navLabels,
    formatPage: n => `第 ${n} 页`,
    resolveHref: p => `/${p}/`,
  });
  assert.deepEqual(page1, [{ label: "文章" }]);

  const page2 = buildBreadcrumbItems({
    currentUrlPath: "/posts/page/2/",
    labels: navLabels,
    formatPage: n => `第 ${n} 页`,
    resolveHref: p => `/${p}/`,
  });
  assert.deepEqual(page2, [{ label: "文章 (第 2 页)" }]);
});

check("面包屑：/tags/:tag/:page 与文章详情轻模式解析正确", () => {
  const tagPage = buildBreadcrumbItems({
    currentUrlPath: "/tags/%E5%89%8D%E7%AB%AF/3",
    labels: navLabels,
    formatPage: n => `第 ${n} 页`,
    resolveHref: p => `/${p}/`,
  });
  assert.deepEqual(tagPage, [
    { label: "标签", href: "/tags/" },
    { label: "前端 (第 3 页)" },
  ]);

  const article = buildBreadcrumbItems({
    currentUrlPath: "/posts/hello-world",
    labels: navLabels,
    formatPage: n => `第 ${n} 页`,
    resolveHref: p => `/${p}/`,
    articleMode: true,
  });
  assert.deepEqual(article, [{ label: "文章", href: "/posts/" }]);
});

check("命令面板：按中英文关键词过滤，且键盘索引首尾回绕", () => {
  const commands: PaletteCommand[] = [
    {
      id: "nav-posts",
      label: "文章",
      group: "nav",
      href: "/posts/",
      keywords: ["posts", "blog"],
    },
    {
      id: "action-theme",
      label: "切换深浅色主题",
      group: "action",
      action: "toggle-theme",
      keywords: ["dark", "theme", "夜间"],
    },
  ];

  assert.equal(filterPaletteCommands(commands, "").length, 2);
  assert.deepEqual(
    filterPaletteCommands(commands, "DARK").map(c => c.id),
    ["action-theme"]
  );
  assert.deepEqual(
    filterPaletteCommands(commands, "文章").map(c => c.id),
    ["nav-posts"]
  );

  assert.equal(stepActiveIndex(-1, 1, 3), 0);
  assert.equal(stepActiveIndex(2, 1, 3), 0);
  assert.equal(stepActiveIndex(0, -1, 3), 2);
  assert.equal(stepActiveIndex(0, 1, 0), -1);
});

check("代码块语言映射：常见语言可读，纯文本类静默隐藏", () => {
  assert.equal(formatCodeLanguage("ts"), "TypeScript");
  assert.equal(formatCodeLanguage("bash"), "Bash");
  assert.equal(formatCodeLanguage("pgsql"), "PostgreSQL");
  assert.equal(formatCodeLanguage("plaintext"), "");
  assert.equal(formatCodeLanguage("txt"), "");
  assert.equal(formatCodeLanguage(""), "");
});

check("Markdown 格式工具栏：选区包裹、空选区占位与链接选区定位准确", () => {
  const bold = applyMarkdownFormat("hello world", 6, 11, "bold");
  assert.equal(bold.value, "hello **world**");
  assert.equal(bold.value.slice(bold.selectionStart, bold.selectionEnd), "world");

  const heading = applyMarkdownFormat("第一段\n标题文字", 4, 4, "heading");
  assert.equal(heading.value, "第一段\n## 标题文字");

  const link = applyMarkdownFormat("看文档", 0, 3, "link");
  assert.equal(link.value, "[看文档](https://)");
  assert.equal(
    link.value.slice(link.selectionStart, link.selectionEnd),
    "https://"
  );

  const codeBlock = applyMarkdownFormat("intro", 5, 5, "code-block");
  assert.equal(codeBlock.value, "intro\n```ts\ncode\n```");
  assert.equal(
    codeBlock.value.slice(codeBlock.selectionStart, codeBlock.selectionEnd),
    "code"
  );
});

console.log(`\n🎉 UX 纯逻辑单元测试：${passed} 项通过。`);
