/**
 * 全站快捷命令面板纯逻辑
 * ============================================================
 * 自包含：不碰 DOM，不碰 Astro，负责命令过滤、键盘索引循环、
 * 当前文章 slug 识别与随机文章抽取，供 CommandPalette.astro、
 * /api/public-random 与单元测试共用。
 *
 * 想删掉？
 *   1. 删掉本文件与 src/components/CommandPalette.astro
 *   2. 删掉 src/pages/api/public-random.ts
 *   3. 删掉 src/layouts/Layout.astro 里的 <CommandPalette /> 两行
 *   4. 删掉 practice/tests/ux.ts 里的命令面板测试
 * ============================================================
 */

export type CommandKind = "nav" | "action";

export type CommandAction =
  | "toggle-theme"
  | "random-post"
  | "toggle-calm-mode"
  | "toggle-sound"
  | "cycle-bg-preset"
  | "trigger-wireframe-scan";

export interface PaletteCommand {
  id: string;
  label: string;
  group: CommandKind;
  keywords: string[];
  href?: string;
  action?: CommandAction;
}

/** 纯净阅读模式持久化键（同时被 Layout.astro 头部防闪烁内联脚本读取） */
export const CALM_MODE_STORAGE_KEY = "ethergray-calm-mode";

/** 纯净阅读模式切换时派发的窗口事件名，便于首屏视频等模块即时响停 */
export const CALM_MODE_EVENT_NAME = "ethergray:calm-mode-change";

export function filterPaletteCommands(
  commands: readonly PaletteCommand[],
  rawQuery: string
): PaletteCommand[] {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return [...commands];

  return commands.filter(item => {
    if (item.label.toLowerCase().includes(query)) return true;
    return item.keywords.some(kw => kw.toLowerCase().includes(query));
  });
}

/**
 * 键盘上下键循环计算激活索引。
 * 列表为空时返回 -1；越界时首尾回绕，避免键盘用户卡死在端点。
 */
export function stepActiveIndex(
  current: number,
  delta: 1 | -1,
  total: number
): number {
  if (total <= 0) return -1;
  if (current < 0 || current >= total) {
    return delta > 0 ? 0 : total - 1;
  }
  return (current + delta + total) % total;
}

/**
 * 从当前页面 pathname 提取文章 slug（用于「随便逛逛」排除当前正在读的文章）。
 * 列表页 `/posts/` 与分页 `/posts/page/2/` 返回空字符串，不误判为文章 slug。
 */
export function extractCurrentPostSlug(pathname: string): string {
  const normalized = pathname.replace(/\/+$/, "");
  const match = /(?:^|\/)posts\/(.+)$/.exec(normalized);
  if (!match) return "";
  const rest = match[1];
  if (!rest || rest === "page" || rest.startsWith("page/")) {
    return "";
  }
  try {
    return decodeURIComponent(rest);
  } catch {
    return rest;
  }
}

/**
 * 从公开文章列表随机挑一篇。
 * 尽量排除 excludeSlug 避免随到当前页；如果全站只有这一篇公开文章则兜底返回它，
 * 只有在全站没有任何公开文章时才返回 null。
 */
export function pickRandomPost<T extends { id: string }>(
  posts: readonly T[],
  excludeSlug?: string,
  randomFn: () => number = Math.random
): T | null {
  if (posts.length === 0) return null;

  const trimmed = excludeSlug?.trim() ?? "";
  const candidates = trimmed
    ? posts.filter(post => post.id !== trimmed)
    : posts;
  const pool = candidates.length > 0 ? candidates : posts;

  const raw = randomFn();
  const bounded = Number.isFinite(raw)
    ? Math.min(Math.max(raw, 0), 0.999999)
    : 0;
  const index = Math.floor(bounded * pool.length);
  return pool[index] ?? pool[0] ?? null;
}
