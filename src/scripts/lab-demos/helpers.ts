/**
 * 交互实验室 Canvas 2D 共用辅助
 * ============================================================
 * 自包含：统一处理主题色读取、纯净阅读模式 / prefers-reduced-motion 检测、
 * 以及深浅色切换观察，避免三个实验脚本各自重复监听同一套环境状态。
 *
 * 想删掉？随 src/scripts/lab-demos/ 目录一并删除。
 * ============================================================
 */
import { CALM_MODE_EVENT_NAME } from "@/utils/commandPalette";

export interface DemoPaletteColors {
  isDark: boolean;
  surface: string;
  surfaceMuted: string;
  border: string;
  text: string;
  textMuted: string;
  primary: string;
  secondary: string;
  accent: string;
  primaryRgb: [number, number, number];
  secondaryRgb: [number, number, number];
  accentRgb: [number, number, number];
  surfaceRgb: [number, number, number];
}

export function isCalmOrReduced(explicitReduced?: boolean): boolean {
  if (explicitReduced) return true;
  if (typeof document !== "undefined") {
    if (document.documentElement.dataset.calmMode === "true") return true;
  }
  if (typeof window !== "undefined" && window.matchMedia) {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }
  return false;
}

export function parseHexRgb(
  hex: string,
  fallback: [number, number, number]
): [number, number, number] {
  const clean = hex.trim().replace(/^#/, "");
  if (clean.length === 3) {
    const r = Number.parseInt(clean[0]! + clean[0]!, 16);
    const g = Number.parseInt(clean[1]! + clean[1]!, 16);
    const b = Number.parseInt(clean[2]! + clean[2]!, 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return [r, g, b];
    }
  }
  if (clean.length === 6) {
    const r = Number.parseInt(clean.slice(0, 2), 16);
    const g = Number.parseInt(clean.slice(2, 4), 16);
    const b = Number.parseInt(clean.slice(4, 6), 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return [r, g, b];
    }
  }
  return fallback;
}

/**
 * 读取 theme.css 暴露的语义变量，让 Canvas 绘制色板与全站明暗主题保持唯一事实来源。
 */
export function readThemeColors(): DemoPaletteColors {
  const root = document.documentElement;
  const isDark = root.dataset.theme === "dark";
  const styles = getComputedStyle(root);

  const primary =
    styles.getPropertyValue("--color-primary").trim() ||
    (isDark ? "#f06292" : "#d6336c");
  const secondary =
    styles.getPropertyValue("--color-secondary").trim() ||
    (isDark ? "#a78bfa" : "#7c3aed");
  const accent =
    styles.getPropertyValue("--color-accent").trim() ||
    (isDark ? "#5eead4" : "#0d9488");
  const surface =
    styles.getPropertyValue("--color-base-100").trim() ||
    (isDark ? "#0e1119" : "#ffffff");
  const surfaceMuted =
    styles.getPropertyValue("--color-base-200").trim() ||
    (isDark ? "#161a24" : "#f6f6fa");
  const border =
    styles.getPropertyValue("--color-base-300").trim() ||
    (isDark ? "#232838" : "#e7e7f0");
  const text =
    styles.getPropertyValue("--color-base-content").trim() ||
    (isDark ? "#e8e9f0" : "#14141d");
  const textMuted = isDark
    ? "rgba(232, 233, 240, 0.68)"
    : "rgba(20, 20, 29, 0.66)";

  return {
    isDark,
    surface,
    surfaceMuted,
    border,
    text,
    textMuted,
    primary,
    secondary,
    accent,
    primaryRgb: parseHexRgb(primary, isDark ? [240, 98, 146] : [214, 51, 108]),
    secondaryRgb: parseHexRgb(
      secondary,
      isDark ? [167, 139, 250] : [124, 58, 237]
    ),
    accentRgb: parseHexRgb(accent, isDark ? [94, 234, 212] : [13, 148, 136]),
    surfaceRgb: parseHexRgb(surface, isDark ? [14, 17, 25] : [255, 255, 255]),
  };
}

/** 订阅主题切换与纯净模式变更，返回统一注销函数 */
export function observeDemoEnvironment(
  onThemeChange: () => void,
  onMotionPreferenceChange: () => void
): () => void {
  const observer = new MutationObserver(mutations => {
    for (const mutation of mutations) {
      if (mutation.attributeName === "data-theme") {
        onThemeChange();
      }
      if (mutation.attributeName === "data-calm-mode") {
        onMotionPreferenceChange();
      }
    }
  });
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme", "data-calm-mode"],
  });

  const handleCalm = () => onMotionPreferenceChange();
  window.addEventListener(CALM_MODE_EVENT_NAME, handleCalm);

  const mql = window.matchMedia("(prefers-reduced-motion: reduce)");
  const handleReduced = () => onMotionPreferenceChange();
  if (typeof mql.addEventListener === "function") {
    mql.addEventListener("change", handleReduced);
  }

  return () => {
    observer.disconnect();
    window.removeEventListener(CALM_MODE_EVENT_NAME, handleCalm);
    if (typeof mql.removeEventListener === "function") {
      mql.removeEventListener("change", handleReduced);
    }
  };
}

/** 为 Canvas 同步物理分辨率（限制 DPR <= 2 兼顾锐度与性能） */
export function resizeCanvasToDisplay(
  canvas: HTMLCanvasElement,
  fallbackWidth = 480,
  fallbackHeight = 300
): { width: number; height: number; dpr: number } {
  const rect = canvas.getBoundingClientRect();
  const width = Math.max(160, Math.round(rect.width || fallbackWidth));
  const height = Math.max(120, Math.round(rect.height || fallbackHeight));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const targetW = Math.round(width * dpr);
  const targetH = Math.round(height * dpr);

  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  return { width, height, dpr };
}
