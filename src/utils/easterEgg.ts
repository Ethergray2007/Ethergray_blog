/**
 * 图形学 × 二次元隐蔽彩蛋纯逻辑
 * ============================================================
 * 自包含模块：不碰 DOM，不碰 Astro，负责：
 *   1. Konami 序列状态机（支持前缀重叠回退，例如多按一次 ↑ 不会前功尽弃）
 *   2. 表单输入态忽略判断（避免在搜索框/编辑器输入 b、a 时误触发）
 *   3. 线框扫描事件与时长常量
 *
 * 想删掉这个功能？
 *   1. 删掉本文件与 src/components/EasterEggHost.astro
 *   2. 删掉 Layout.astro 里的 <EasterEggHost />
 *   3. 删掉 CommandPalette.astro 里的 trigger-wireframe-scan 动作项
 * ============================================================
 */

export const KONAMI_SEQUENCE = [
  "ArrowUp",
  "ArrowUp",
  "ArrowDown",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "ArrowLeft",
  "ArrowRight",
  "b",
  "a",
] as const;

/** 命令面板或外部脚本触发 2.8 秒线框扫描过场的窗口事件名 */
export const WIREFRAME_SCAN_EVENT_NAME = "ethergray:wireframe-scan";

/** 线框扫描严格播放时长（毫秒），超时后必须销毁 DOM 与 rAF */
export const WIREFRAME_SCAN_DURATION_MS = 2800;

/** 控制台彩蛋每会话只打印一次的 sessionStorage 标记键 */
export const CONSOLE_GREETED_SESSION_KEY = "ethergray-console-greeted";

/**
 * 规范化按键名称：单字符英文字母统一小写（兼容 CapsLock 或 Shift+B/A），
 * 方向键与其他功能键保持原样。
 */
export function normalizeKonamiKey(key: string): string {
  if (key.length === 1) {
    return key.toLowerCase();
  }
  return key;
}

/**
 * 推进 Konami 状态机一步。
 *
 * 【为什么不能在失配时简单归零】
 * 如果用户不小心多按了一次 `↑`（例如 `↑ ↑ ↑ ↓ ↓ ← → ← → b a`），
 * 简单归零会导致整串白按；按最长匹配前缀回退后，第 3 个 `↑` 会留在进度 2，
 * 手感更自然。
 */
export function advanceKonamiState(
  progress: number,
  rawKey: string
): { nextProgress: number; matched: boolean } {
  const safeProgress =
    Number.isInteger(progress) &&
    progress >= 0 &&
    progress < KONAMI_SEQUENCE.length
      ? progress
      : 0;
  const key = normalizeKonamiKey(rawKey);

  if (key === KONAMI_SEQUENCE[safeProgress]) {
    const next = safeProgress + 1;
    if (next === KONAMI_SEQUENCE.length) {
      return { nextProgress: 0, matched: true };
    }
    return { nextProgress: next, matched: false };
  }

  // 失配时计算「已匹配前缀 + 当前按键」的最长有效前缀长度
  const candidate = [...KONAMI_SEQUENCE.slice(0, safeProgress), key];
  for (
    let len = Math.min(candidate.length, KONAMI_SEQUENCE.length - 1);
    len > 0;
    len--
  ) {
    let ok = true;
    for (let i = 0; i < len; i++) {
      if (candidate[candidate.length - len + i] !== KONAMI_SEQUENCE[i]) {
        ok = false;
        break;
      }
    }
    if (ok) {
      return { nextProgress: len, matched: false };
    }
  }

  return { nextProgress: 0, matched: false };
}

/**
 * 输入框、文本域、下拉选择框和富文本编辑区内忽略 Konami 监听，
 * 避免正常打字或方向键移动光标时意外触发全屏彩蛋。
 */
export function shouldIgnoreKonamiTarget(
  tagName: string | null | undefined,
  isContentEditable = false
): boolean {
  if (isContentEditable) return true;
  if (!tagName) return false;
  const upper = tagName.toUpperCase();
  return upper === "INPUT" || upper === "TEXTAREA" || upper === "SELECT";
}

/** 浏览器侧主动派发线框扫描事件（供命令面板等入口调用）。 */
export function triggerWireframeScan(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(WIREFRAME_SCAN_EVENT_NAME));
}
