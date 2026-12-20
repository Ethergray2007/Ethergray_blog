/**
 * 触感音效、生成式氛围背景与图形学彩蛋纯逻辑测试
 * ============================================================
 * 自包含：零网络、零数据库、零 DOM，验证：
 *   1. Web Audio 触感音效偏好解析、calm-mode/reduced-motion 拦截与 5 种微声参数表
 *   2. 生成式氛围背景预设循环、渲染闸门、淡樱枝分形分支硬上限（防死循环）
 *   3. 拓扑 SDF 标量场与 Marching Squares 等高线采样边界
 *   4. Konami 序列状态机（含前缀重叠回退、大小写归一化与输入框忽略守卫）
 *   5. 命令面板新增 3 项快捷动作的中英文关键词过滤
 *
 * 跑法：npm run delight:test
 * 想删掉：删本文件，并移除 package.json 里的 delight:test。
 * ============================================================
 */
import assert from "node:assert/strict";

import {
  filterPaletteCommands,
  type PaletteCommand,
} from "../../src/utils/commandPalette.ts";
import {
  KONAMI_SEQUENCE,
  WIREFRAME_SCAN_DURATION_MS,
  advanceKonamiState,
  normalizeKonamiKey,
  shouldIgnoreKonamiTarget,
} from "../../src/utils/easterEgg.ts";
import {
  BG_PRESETS,
  HARD_SAKURA_MAX_BRANCHES,
  HARD_SAKURA_MAX_DEPTH,
  createSeededRandom,
  extractContourSegments,
  nextBgPreset,
  parseBgPreset,
  planSakuraBranches,
  sampleContourField,
  shouldRenderGenerativeBg,
} from "../../src/utils/generativeBg.ts";
import {
  SOUND_MODE_EVENT_NAME,
  SOUND_MODE_STORAGE_KEY,
  getSoundPresetSpec,
  parseSoundEnabled,
  playSound,
  shouldPlaySound,
  type SoundEffect,
} from "../../src/utils/soundEngine.ts";

let passed = 0;

function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✅ ${name}`);
}

check("触感音效：默认关闭，仅显式 'true' 开启，且受纯净模式与减弱动效拦截", () => {
  assert.equal(SOUND_MODE_STORAGE_KEY, "ethergray-sound-enabled");
  assert.equal(SOUND_MODE_EVENT_NAME, "ethergray:sound-mode-change");

  assert.equal(parseSoundEnabled(null), false);
  assert.equal(parseSoundEnabled(undefined), false);
  assert.equal(parseSoundEnabled(""), false);
  assert.equal(parseSoundEnabled("false"), false);
  assert.equal(parseSoundEnabled("1"), false);
  assert.equal(parseSoundEnabled("true"), true);

  assert.equal(
    shouldPlaySound({ enabled: true, calmMode: false, reducedMotion: false }),
    true
  );
  assert.equal(
    shouldPlaySound({ enabled: false, calmMode: false, reducedMotion: false }),
    false
  );
  assert.equal(
    shouldPlaySound({ enabled: true, calmMode: true, reducedMotion: false }),
    false
  );
  assert.equal(
    shouldPlaySound({ enabled: true, calmMode: false, reducedMotion: true }),
    false
  );
  assert.equal(
    shouldPlaySound({ enabled: true, calmMode: true, reducedMotion: true }),
    false
  );

  // 无浏览器环境（SSR / Node 测试）下调用 playSound 必须静默返回 false 不抛错
  assert.equal(playSound("tick"), false);
});

check("触感音效：5 种合成微声参数克制（低增益、短时长、有效频率）", () => {
  const effects: SoundEffect[] = ["tick", "theme", "copy", "like", "reveal"];
  for (const effect of effects) {
    const spec = getSoundPresetSpec(effect);
    assert.equal(spec.id, effect);
    assert.ok(spec.steps.length > 0, `${effect} 至少应包含 1 个音步`);
    for (const step of spec.steps) {
      assert.ok(step.startHz >= 100 && step.startHz <= 4000);
      assert.ok(step.endHz >= 100 && step.endHz <= 4000);
      assert.ok(step.durationSec > 0 && step.durationSec <= 0.25);
      assert.ok(step.gain > 0 && step.gain <= 0.08, "微声增益必须克制");
    }
  }
});

check("生成式背景：预设解析、三态循环与渲染闸门", () => {
  assert.deepEqual([...BG_PRESETS], ["grid", "sakura", "contour"]);
  assert.equal(parseBgPreset(null), "grid");
  assert.equal(parseBgPreset("unknown"), "grid");
  assert.equal(parseBgPreset("grid"), "grid");
  assert.equal(parseBgPreset("sakura"), "sakura");
  assert.equal(parseBgPreset("contour"), "contour");

  assert.equal(nextBgPreset("grid"), "sakura");
  assert.equal(nextBgPreset("sakura"), "contour");
  assert.equal(nextBgPreset("contour"), "grid");

  // 默认 grid 零 Canvas 开销
  assert.equal(
    shouldRenderGenerativeBg({
      preset: "grid",
      calmMode: false,
      reducedMotion: false,
      width: 1440,
      height: 900,
    }),
    false
  );
  // sakura / contour 在正常模式下放行
  assert.equal(
    shouldRenderGenerativeBg({
      preset: "sakura",
      calmMode: false,
      reducedMotion: false,
      width: 1440,
      height: 900,
    }),
    true
  );
  // calmMode / reducedMotion / 非法或过小视口拦截
  assert.equal(
    shouldRenderGenerativeBg({
      preset: "contour",
      calmMode: true,
      reducedMotion: false,
      width: 1440,
      height: 900,
    }),
    false
  );
  assert.equal(
    shouldRenderGenerativeBg({
      preset: "sakura",
      calmMode: false,
      reducedMotion: true,
      width: 1440,
      height: 900,
    }),
    false
  );
  assert.equal(
    shouldRenderGenerativeBg({
      preset: "contour",
      calmMode: false,
      reducedMotion: false,
      width: 0,
      height: 900,
    }),
    false
  );
});

check("淡樱枝分形规划：受分支上限与最大深度硬约束（防死循环）且同 seed 可复现", () => {
  const randA = createSeededRandom(42);
  const randB = createSeededRandom(42);
  assert.equal(randA(), randB());
  assert.equal(randA(), randB());

  // 即使传入极大上限，也必须被 HARD_SAKURA_MAX_* 夹紧并在毫秒级收敛
  const capped = planSakuraBranches({
    width: 1440,
    height: 900,
    seed: 2026,
    maxBranches: 999_999,
    maxDepth: 999,
  });
  assert.ok(capped.length > 0);
  assert.ok(capped.length <= HARD_SAKURA_MAX_BRANCHES);
  assert.ok(capped.every(seg => seg.depth < HARD_SAKURA_MAX_DEPTH));

  // 自定义小上限严格生效
  const small = planSakuraBranches({
    width: 1280,
    height: 800,
    seed: 2026,
    maxBranches: 40,
    maxDepth: 5,
  });
  assert.ok(small.length > 0 && small.length <= 40);
  assert.ok(small.every(seg => seg.depth < 5));

  // 同参数同 seed 完全一致
  const smallRepeat = planSakuraBranches({
    width: 1280,
    height: 800,
    seed: 2026,
    maxBranches: 40,
    maxDepth: 5,
  });
  assert.deepEqual(small, smallRepeat);

  // 边界兜底：非法视口或零上限返回空数组
  assert.deepEqual(planSakuraBranches({ width: 0, height: 800 }), []);
  assert.deepEqual(planSakuraBranches({ width: 1280, height: -10 }), []);
  assert.deepEqual(
    planSakuraBranches({ width: 1280, height: 800, maxBranches: 0 }),
    []
  );
});

check("拓扑 SDF 等高线：标量场稳定有限，线段提取受视口与网格边界约束", () => {
  assert.ok(Number.isFinite(sampleContourField(0.5, 0.5)));
  assert.ok(Number.isFinite(sampleContourField(Number.NaN, Number.POSITIVE_INFINITY)));

  const segments = extractContourSegments({
    width: 1200,
    height: 800,
    cols: 32,
    rows: 24,
  });
  assert.ok(segments.length > 50, "正常视口下应提取出平滑等高线段");

  for (const seg of segments) {
    assert.ok(seg.x1 >= -1e-6 && seg.x1 <= 1200 + 1e-6);
    assert.ok(seg.x2 >= -1e-6 && seg.x2 <= 1200 + 1e-6);
    assert.ok(seg.y1 >= -1e-6 && seg.y1 <= 800 + 1e-6);
    assert.ok(seg.y2 >= -1e-6 && seg.y2 <= 800 + 1e-6);
    assert.ok(seg.levelIndex >= 0);
  }

  // 极端网格密度会被安全夹紧，不会爆内存；空层级或无效视口返回空数组
  const clamped = extractContourSegments({
    width: 800,
    height: 600,
    cols: 10_000,
    rows: 10_000,
    levels: [0],
  });
  assert.ok(clamped.length > 0);
  assert.deepEqual(
    extractContourSegments({ width: 800, height: 600, levels: [] }),
    []
  );
  assert.deepEqual(extractContourSegments({ width: 32, height: 600 }), []);
});

check("Konami 序列状态机：完整匹配、大小写兼容、重叠前缀回退与表单忽略", () => {
  assert.equal(WIREFRAME_SCAN_DURATION_MS, 2800);
  assert.equal(normalizeKonamiKey("B"), "b");
  assert.equal(normalizeKonamiKey("A"), "a");
  assert.equal(normalizeKonamiKey("ArrowUp"), "ArrowUp");

  // 1. 标准序列命中并归零
  let progress = 0;
  let matched = false;
  for (const key of KONAMI_SEQUENCE) {
    const step = advanceKonamiState(progress, key);
    progress = step.nextProgress;
    matched = step.matched;
  }
  assert.equal(matched, true);
  assert.equal(progress, 0);

  // 2. 多按一次 ↑ 且 B/A 为大写，仍应顺利命中
  const overlapped = [
    "ArrowUp",
    "ArrowUp",
    "ArrowUp",
    "ArrowDown",
    "ArrowDown",
    "ArrowLeft",
    "ArrowRight",
    "ArrowLeft",
    "ArrowRight",
    "B",
    "A",
  ];
  progress = 0;
  matched = false;
  for (const key of overlapped) {
    const step = advanceKonamiState(progress, key);
    progress = step.nextProgress;
    matched = step.matched;
  }
  assert.equal(matched, true);
  assert.equal(progress, 0);

  // 3. 中途按错键应正确复位
  const broken = advanceKonamiState(4, "Escape");
  assert.deepEqual(broken, { nextProgress: 0, matched: false });

  // 4. 表单输入态忽略判断
  assert.equal(shouldIgnoreKonamiTarget("INPUT", false), true);
  assert.equal(shouldIgnoreKonamiTarget("textarea", false), true);
  assert.equal(shouldIgnoreKonamiTarget("SELECT", false), true);
  assert.equal(shouldIgnoreKonamiTarget("DIV", true), true);
  assert.equal(shouldIgnoreKonamiTarget("BODY", false), false);
  assert.equal(shouldIgnoreKonamiTarget(undefined, false), false);
});

check("命令面板：新增音效、氛围底纹与线框扫描 3 项动作可按中英文关键词过滤", () => {
  const delightCommands: PaletteCommand[] = [
    {
      id: "action-sound",
      label: "触感音效",
      group: "action",
      action: "toggle-sound",
      keywords: ["sound", "audio", "音效", "触感"],
    },
    {
      id: "action-bg-preset",
      label: "切换氛围底纹（当前：网格）",
      group: "action",
      action: "cycle-bg-preset",
      keywords: ["backdrop", "sakura", "contour", "氛围", "淡樱枝", "等高线"],
    },
    {
      id: "action-wireframe-scan",
      label: "彩蛋：启动线框扫描",
      group: "action",
      action: "trigger-wireframe-scan",
      keywords: ["wireframe", "konami", "线框", "彩蛋"],
    },
  ];

  assert.deepEqual(
    filterPaletteCommands(delightCommands, "音效").map(c => c.id),
    ["action-sound"]
  );
  assert.deepEqual(
    filterPaletteCommands(delightCommands, "sakura").map(c => c.id),
    ["action-bg-preset"]
  );
  assert.deepEqual(
    filterPaletteCommands(delightCommands, "wireframe").map(c => c.id),
    ["action-wireframe-scan"]
  );
});

console.log(`\n🎉 触感与彩蛋纯逻辑测试：${passed} 项通过。`);
