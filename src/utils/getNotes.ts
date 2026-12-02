/**
 * 说说的纯排序与标签提取工具
 * ============================================================
 * 说说已迁入 Neon 数据库（notes 表），不再依赖 astro:content。
 * 这里保留纯排序函数，便于脱离数据库直接测试时间倒序与稳定兜底规则。
 *
 * 想删除：移除 /notes 页面、src/lib/publicNotes.ts 与本文件。
 * ============================================================
 */
export type SortableNote = {
  id: number | string;
  publishedAt: Date;
  tags: string[];
};

/**
 * 按发布时间倒序排列（最新的在前），不修改入参数组。
 * 时间完全相同时按 id 稳定兜底，避免展示顺序抖动。
 */
export function getNotes<T extends SortableNote>(entries: T[]): T[] {
  return [...entries].sort((a, b) => {
    const diff = b.publishedAt.getTime() - a.publishedAt.getTime();
    if (diff !== 0) return diff;
    return String(a.id).localeCompare(String(b.id));
  });
}

/** 汇总说说里出现过的去重标签（按出现次数降序、中文拼音兜底） */
export function getNoteTags(
  entries: Array<{ tags: string[] }>
): Array<{ tag: string; count: number }> {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    for (const tag of new Set(entry.tags)) {
      const clean = tag.trim();
      if (!clean) continue;
      counts.set(clean, (counts.get(clean) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, "zh-CN"));
}
