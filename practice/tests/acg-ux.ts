/**
 * ACG 轻量排版、缓存桶隔离与命令面板增强回归测试
 * ============================================================
 * 自包含：零网络、零数据库，覆盖：
 *   1. :::spoiler 折叠块（默认/自定义标题、单段/多段、嵌套、未闭合）与 XSS 转义
 *   2. 行内防剧透 [[!...!]]（含 XSS 转义、链接内禁止嵌套交互按钮）
 *   3. {汉字|かんじ} Ruby 注音渲染，以及普通文本数学集合/LaTeX 防误伤
 *   4. 图形学数学范数 ||v||、$||a - b||$、公式与代码块内 {a|b} 绝对不被误改
 *   5. renderPostMarkdown 与 renderNoteMarkdown 独立 LRU 缓存桶互相隔离
 *   6. 命令面板随机文章抽取、当前 slug 识别与新快捷动作过滤
 *
 * 跑法：npm run acg-ux:test
 * 想删掉：删本文件，并移除 package.json 里的 acg-ux:test。
 * ============================================================
 */
import assert from "node:assert/strict";

import config from "../../astro-paper.config.ts";
import {
  renderNoteMarkdown,
  renderPostMarkdown,
} from "../../src/lib/postMarkdown.ts";
import {
  extractCurrentPostSlug,
  filterPaletteCommands,
  pickRandomPost,
  type PaletteCommand,
} from "../../src/utils/commandPalette.ts";

let passed = 0;

async function check(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed++;
  console.log(`  ✅ ${name}`);
}

await check(":::spoiler 块级防剧透支持默认/自定义标题、单段多段与嵌套", async () => {
  const md = [
    ":::spoiler",
    "默认标题下的单段剧透，含 **加粗**。",
    ":::",
    "",
    ":::spoiler 第三章结局剧透",
    "第一段内容。",
    "",
    "第二段内容。",
    "",
    ":::spoiler 嵌套里层剧透",
    "里层正文。",
    ":::",
    ":::",
  ].join("\n");

  const { html } = await renderPostMarkdown(md);
  assert.match(
    html,
    /<details class="acg-spoiler"><summary class="acg-spoiler__summary">剧透警告（点击展开）<\/summary>/
  );
  assert.match(html, /<strong>加粗<\/strong>/);
  assert.match(
    html,
    /<summary class="acg-spoiler__summary">第三章结局剧透<\/summary>/
  );
  assert.match(html, /<p>第一段内容。<\/p><p>第二段内容。<\/p>/);
  assert.match(
    html,
    /<summary class="acg-spoiler__summary">嵌套里层剧透<\/summary>/
  );
});

await check(":::spoiler 未闭合时保持原文不吞掉后续段落", async () => {
  const md = [":::spoiler 忘了闭合", "", "后面的正常正文。"].join("\n");
  const { html } = await renderPostMarkdown(md);
  assert.ok(!html.includes("acg-spoiler"));
  assert.ok(html.includes("后面的正常正文。"));
});

await check(":::spoiler 标题与正文中的原始 HTML/XSS 会被安全转义", async () => {
  const md = [
    ":::spoiler <img src=x onerror=alert(1)>",
    "正文带 <script>alert(1)</script> 和 <svg onload=alert(2)>。",
    "",
    "<iframe src=\"javascript:alert(3)\"></iframe>",
    ":::",
  ].join("\n");

  const { html } = await renderPostMarkdown(md);
  assert.match(html, /<details class="acg-spoiler">/);
  assert.ok(!html.includes("<img "));
  assert.ok(!html.includes("<script>"));
  assert.ok(!html.includes("<svg "));
  assert.ok(!html.includes("<iframe "));
  assert.match(html, /&(?:lt|#x3c|#60);img/i);
  assert.match(html, /&(?:lt|#x3c|#60);script/i);
  assert.match(html, /&(?:lt|#x3c|#60);iframe/i);
});

await check("行内防剧透 [[!...!]] 正确渲染并转义 XSS，链接内不嵌套交互按钮", async () => {
  const md = [
    "真凶是 [[!管家!]]，且支持 [[!带 **加粗** 的剧透!]]。",
    "",
    "XSS 防护：[[!<img src=x onerror=alert(1)>!]]",
    "",
    "链接内保持文本：[点我 [[!不嵌套!]]](https://example.com)",
  ].join("\n");

  const { html } = await renderPostMarkdown(md);
  assert.match(
    html,
    /<span class="acg-spoiler-inline" role="button" tabindex="0" aria-pressed="false" data-spoiler-inline="" data-revealed="false">管家<\/span>/
  );
  assert.match(html, /带 <strong>加粗<\/strong> 的剧透<\/span>/);
  assert.ok(!html.includes("<img "));
  assert.match(html, /&(?:lt|#x3c|#60);img src=x onerror=alert\(1\)>/i);
  // 链接内不应出现 role="button" 嵌套
  const linkMatch = html.match(/<a href="https:\/\/example\.com">([\s\S]*?)<\/a>/);
  assert.ok(linkMatch);
  assert.ok(!linkMatch[1].includes("acg-spoiler-inline"));
});

await check("Ruby 注音 {汉字|かんじ} 输出标准语义标签，并避开数学集合表达式", async () => {
  const md = [
    "我喜欢 {汉字|かんじ} 与 {境界の彼方|きょうかいのかなた}，以及 {命运石之门|Steins;Gate}。",
    "",
    "普通文本里的集合写法不受影响：{x | x > 0}、{\\alpha|\\beta}、{a|b+c}。",
  ].join("\n");

  const { html } = await renderPostMarkdown(md);
  assert.ok(html.includes("<ruby>汉字<rp>(</rp><rt>かんじ</rt><rp>)</rp></ruby>"));
  assert.ok(
    html.includes(
      "<ruby>境界の彼方<rp>(</rp><rt>きょうかいのかなた</rt><rp>)</rp></ruby>"
    )
  );
  assert.ok(
    html.includes(
      "<ruby>命运石之门<rp>(</rp><rt>Steins;Gate</rt><rp>)</rp></ruby>"
    )
  );
  assert.ok(html.includes("{x | x &gt; 0}") || html.includes("{x | x > 0}"));
  assert.ok(html.includes("{\\alpha|\\beta}"));
  assert.ok(html.includes("{a|b+c}"));
});

await check(
  "图形学数学范数 ||v||、$||a - b||$ 与代码块/公式内 {a|b} 绝对不被误改",
  async () => {
    const md = [
      "图形学向量归一化需要计算范数 ||v|| 以及距离 ||p - q||。",
      "",
      "行内公式：$||a - b||$ 与集合 ${a|b}$ 与 $\\{x \\mid x > 0\\}$。",
      "",
      "块级公式：",
      "",
      "$$",
      "||v||_2 = \\sqrt{x^2 + y^2}, \\quad S = \\{a|b\\}",
      "$$",
      "",
      "行内代码：`{a|b}`、`{汉字|かんじ}`、`[[!不是剧透!]]`、`||v||`。",
      "",
      "```ts",
      'const setText = "{a|b}";',
      'const rubyText = "{汉字|かんじ}";',
      "// :::spoiler 不是剧透块",
      "// [[!不是黑幕!]] ||v||",
      "```",
    ].join("\n");

    const { html } = await renderPostMarkdown(md);

    // 1. 绝不产生任何剧透或 Ruby 标签
    assert.ok(!html.includes("acg-spoiler"), "不应在数学范数或代码中生成剧透");
    assert.ok(!html.includes("<ruby>"), "不应在公式或代码中生成 Ruby 标签");

    // 2. 范数原文和 KaTeX 注释完整保留
    assert.ok(html.includes("||v||"));
    assert.ok(html.includes("||p - q||"));
    assert.ok(html.includes("||a - b||"));
    assert.ok(html.includes("{a|b}"));
    assert.match(html, /class="katex/);

    // 3. 行内代码保持原样
    assert.ok(html.includes("<code>{a|b}</code>"));
    assert.ok(html.includes("<code>{汉字|かんじ}</code>"));
    assert.ok(html.includes("<code>[[!不是剧透!]]</code>"));
    assert.ok(html.includes("<code>||v||</code>"));
  }
);

await check(
  "renderNoteMarkdown 与 renderPostMarkdown 拥有独立 LRU 缓存桶，互不挤出",
  async () => {
    const probePost = "## 缓存桶隔离探针文章\n\n包含 {汉字|かんじ}。";
    const probeNote = [
      "缓存桶隔离探针说说：[[!轻量黑幕!]] 与 {境界|きょうかい}。",
      "",
      ":::spoiler 说说防剧透",
      "剧透内容。",
      ":::",
    ].join("\n");

    const cachedPost = await renderPostMarkdown(probePost);
    const cachedNote = await renderNoteMarkdown(probeNote);

    assert.equal(await renderPostMarkdown(probePost), cachedPost);
    assert.equal(await renderNoteMarkdown(probeNote), cachedNote);
    assert.ok(cachedNote.html.includes("acg-spoiler-inline"));
    assert.ok(cachedNote.html.includes('<details class="acg-spoiler">'));
    assert.ok(
      cachedNote.html.includes("<ruby>境界<rp>(</rp><rt>きょうかい</rt><rp>)</rp></ruby>")
    );

    // 刷入 80 条不同说说（超过文章桶 64 条上限），文章桶里的探针必须仍在缓存中
    for (let i = 0; i < 80; i++) {
      await renderNoteMarkdown(`说说刷桶测试 #${i}`);
    }
    assert.equal(
      await renderPostMarkdown(probePost),
      cachedPost,
      "大量说说渲染不应冲爆文章缓存桶"
    );

    // 反过来刷入 70 篇不同文章（超过文章桶 64 条上限），说说桶里的探针必须仍在缓存中
    for (let i = 0; i < 70; i++) {
      await renderPostMarkdown(`## 文章刷桶测试 #${i}`);
    }
    assert.equal(
      await renderNoteMarkdown(probeNote),
      cachedNote,
      "大量文章渲染不应挤出说说缓存桶"
    );
  }
);

await check("命令面板随机文章抽取、当前文章 slug 识别与新动作关键词过滤", () => {
  assert.equal(extractCurrentPostSlug("/posts/hello-world/"), "hello-world");
  assert.equal(extractCurrentPostSlug("/posts/hello-world"), "hello-world");
  assert.equal(extractCurrentPostSlug("/en/posts/webgl-math/"), "webgl-math");
  assert.equal(extractCurrentPostSlug("/posts/"), "");
  assert.equal(extractCurrentPostSlug("/posts/page/2/"), "");
  assert.equal(extractCurrentPostSlug("/notes"), "");

  assert.equal(pickRandomPost([]), null);

  const single = [{ id: "only-one" }];
  assert.equal(pickRandomPost(single, "only-one")?.id, "only-one");

  const multi = [{ id: "post-a" }, { id: "post-b" }];
  assert.equal(pickRandomPost(multi, "post-a", () => 0)?.id, "post-b");
  assert.equal(pickRandomPost(multi, "post-a", () => 0.99)?.id, "post-b");
  assert.equal(pickRandomPost(multi, "post-b", () => 0.5)?.id, "post-a");

  const commands: PaletteCommand[] = [
    {
      id: "action-random-post",
      label: "随便逛逛（随机读一篇）",
      group: "action",
      action: "random-post",
      keywords: ["random", "随便", "随机", "逛逛"],
    },
    {
      id: "action-calm-mode",
      label: "纯净阅读模式",
      group: "action",
      action: "toggle-calm-mode",
      keywords: ["calm", "zen", "纯净", "专注"],
    },
  ];

  assert.deepEqual(
    filterPaletteCommands(commands, "逛逛").map(c => c.id),
    ["action-random-post"]
  );
  assert.deepEqual(
    filterPaletteCommands(commands, "calm").map(c => c.id),
    ["action-calm-mode"]
  );
});

await check("分享配置已清理冗余海外平台，仅保留克制分享项", () => {
  const names = (config.shareLinks ?? []).map(item => item.name);
  assert.ok(!names.includes("whatsapp"));
  assert.ok(!names.includes("facebook"));
  assert.ok(!names.includes("pinterest"));
  assert.ok(names.length > 0);
});

console.log(`\n🎉 ACG 与阅读 UX 测试：${passed} 项通过。`);
