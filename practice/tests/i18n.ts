/**
 * i18n 文案一致性测试
 * ============================================================
 * 守卫 AGENTS.md 的硬性约定：zh.ts 与 en.ts 必须保持键集合、非空值
 * 和占位符（如 {{n}}、{{year}}）完全一致，避免漏写键导致静默回退。
 *
 * 跑法：
 *   npm run i18n:test
 * ============================================================
 */
import assert from "node:assert/strict";

import zh from "../../src/i18n/lang/zh.ts";
import en from "../../src/i18n/lang/en.ts";

let passed = 0;

function check(name: string, run: () => void) {
  run();
  passed++;
  console.log(`  ✅ ${name}`);
}

/** 递归拍平嵌套对象为 "a.b.c" -> string 映射 */
function flatten(
  obj: Record<string, unknown>,
  prefix = ""
): Map<string, string> {
  const result = new Map<string, string>();

  for (const [key, value] of Object.entries(obj)) {
    const fullKey = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") {
      result.set(fullKey, value);
    } else if (value && typeof value === "object" && !Array.isArray(value)) {
      for (const [subKey, subVal] of flatten(
        value as Record<string, unknown>,
        fullKey
      )) {
        result.set(subKey, subVal);
      }
    } else {
      throw new Error(`文案键 ${fullKey} 的值既不是字符串也不是对象`);
    }
  }

  return result;
}

/** 提取字符串中的所有 {{placeholder}} 占位符（排序去重） */
function extractPlaceholders(text: string): string[] {
  const matches = text.match(/\{\{\s*[\w-]+\s*\}\}/g) ?? [];
  return [...new Set(matches.map(item => item.replace(/\s+/g, "")))].sort();
}

const zhMap = flatten(zh);
const enMap = flatten(en);

check("zh.ts 与 en.ts 拥有完全一致的文案键集合", () => {
  const zhKeys = [...zhMap.keys()].sort();
  const enKeys = [...enMap.keys()].sort();
  assert.deepEqual(zhKeys, enKeys);
  assert.ok(zhKeys.length > 0);
});

check("所有中英文文案均为非空字符串", () => {
  for (const [key, value] of zhMap) {
    assert.ok(value.trim().length > 0, `zh.${key} 不能为空`);
  }
  for (const [key, value] of enMap) {
    assert.ok(value.trim().length > 0, `en.${key} 不能为空`);
  }
});

check("中英文文案中的模板占位符（{{...}}）逐键一致", () => {
  for (const [key, zhValue] of zhMap) {
    const enValue = enMap.get(key)!;
    assert.deepEqual(
      extractPlaceholders(zhValue),
      extractPlaceholders(enValue),
      `键 ${key} 的占位符不一致：zh=${zhValue} vs en=${enValue}`
    );
  }
});

console.log(`\n🎉 i18n 一致性测试：${passed} 项通过（共校验 ${zhMap.size} 个文案键）。`);
