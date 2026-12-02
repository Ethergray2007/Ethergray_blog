/**
 * 文章纯排序函数（按首次发布时间降序）
 * ============================================================
 * 不依赖 Astro 虚拟模块，供 getSortedPosts 与离线测试共同调用。
 * 固定按 pubDatetime 排序：改旧文错字只更新页面上的「更新于」，
 * 不会把老文章顶到首页首位或重新推给 RSS 订阅者。
 * ============================================================
 */
export type SortablePost = {
  id: string;
  data: {
    pubDatetime: Date;
  };
};

export function sortPostsByPubDatetime<T extends SortablePost>(
  posts: T[]
): T[] {
  return [...posts].sort((a, b) => {
    const diff =
      Math.floor(new Date(b.data.pubDatetime).getTime() / 1000) -
      Math.floor(new Date(a.data.pubDatetime).getTime() / 1000);

    return diff !== 0 ? diff : a.id.localeCompare(b.id);
  });
}
