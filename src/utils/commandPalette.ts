/**
 * 全站快捷命令面板纯逻辑
 * ============================================================
 * 自包含：不碰 DOM，不碰 Astro，负责命令过滤与键盘索引循环，
 * 供 CommandPalette.astro 与单元测试共用。
 *
 * 想删掉？
 *   1. 删掉本文件与 src/components/CommandPalette.astro
 *   2. 删掉 src/layouts/Layout.astro 里的 <CommandPalette /> 两行
 *   3. 删掉 practice/tests/ux.ts 里的命令面板测试
 * ============================================================
 */

export type CommandKind = "nav" | "action";

export interface PaletteCommand {
  id: string;
  label: string;
  group: CommandKind;
  keywords: string[];
  href?: string;
  action?: "toggle-theme";
}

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
