/**
 * 阅读时长统计单元测试
 * ============================================================
 * 跑法：npm run reading-time:test
 * ============================================================
 */
import assert from "node:assert/strict";

import { calculateReadingTime } from "../../src/utils/readingTime.ts";

let passed = 0;
function check(name: string, run: () => void) {
  run();
  passed++;
  console.log(`  ✅ ${name}`);
}

check("空文本返回 0 字 / 0 分钟", () => {
  assert.deepEqual(calculateReadingTime("   \n\t "), { words: 0, minutes: 0 });
});

check("纯中文按 300 字/分钟向上取整且至少 1 分钟", () => {
  const short = calculateReadingTime("这是一段简短的中文文章。");
  assert.equal(short.words, 11);
  assert.equal(short.minutes, 1);

  const long = calculateReadingTime("字".repeat(650));
  assert.equal(long.words, 650);
  assert.equal(long.minutes, 3);
});

check("纯英文按 200 词/分钟统计，保留连字符单词", () => {
  const result = calculateReadingTime("hello world ".repeat(105) + "well-known");
  assert.equal(result.words, 211);
  assert.equal(result.minutes, 2);
});

check("剥离图片、链接网址、HTML 标签与围栏代码标识符", () => {
  const md = [
    "# 标题",
    "![说明](https://example.com/very/long/image/path.png)",
    "阅读 [官方文档](https://docs.astro.build/en/getting-started/) 了解详情。",
    "```ts",
    "const veryLongIdentifierName = 12345;",
    "console.log(veryLongIdentifierName);",
    "```",
  ].join("\n");
  const result = calculateReadingTime(md);
  // 有效汉字：标题(2) + 阅读(2) + 官方文档(4) + 了解详情(4) = 12
  assert.equal(result.words, 12);
  assert.equal(result.minutes, 1);
});

console.log(`\n🎉 阅读时长测试：${passed} 项通过。`);
