/**
 * 动态文章分页与页码序列构建
 * ============================================================
 * 纯函数：请求时不再有 Astro 的构建期 paginate()，但保留 Page 的形状，
 * 这样现有分页组件不必另写一套。非法页码返回 null，由路由回 404。
 * 想删除：换掉文章及标签路由的分页调用，再删本文件与 README 对应登记。
 * ============================================================
 */
import type { Page } from "astro";
import type { PublicPost } from "../lib/publicPosts";

export type PaginationPage<T> = Page<T> & {
  /** 按页码生成对应路由 URL（1 → firstUrl，N → pagesUrl/N/） */
  pageUrl: (pageNumber: number) => string;
};

export type PaginationItem =
  | { type: "page"; page: number }
  | { type: "ellipsis" };

/**
 * 计算页码直达序列（带省略号）。
 *
 * 例：total=10, current=5 → [1, …, 4, 5, 6, …, 10]
 * 始终保留首页、末页和当前页左右各 siblingCount 页，
 * 窄屏也不至于把分页条撑爆。
 */
export function buildPaginationItems(
  currentPage: number,
  lastPage: number,
  siblingCount = 1
): PaginationItem[] {
  if (lastPage <= 1) return [];

  const pages = new Set<number>([1, lastPage]);
  const start = Math.max(2, currentPage - siblingCount);
  const end = Math.min(lastPage - 1, currentPage + siblingCount);

  for (let p = start; p <= end; p++) {
    pages.add(p);
  }

  const sorted = [...pages].sort((a, b) => a - b);
  const items: PaginationItem[] = [];

  for (let i = 0; i < sorted.length; i++) {
    const page = sorted[i]!;
    const prev = sorted[i - 1];
    if (prev !== undefined && page - prev > 1) {
      // 如果只隔了 1 页（例如 1 和 3 之间只缺 2），直接展示页码比展示 "..." 更实用
      if (page - prev === 2) {
        items.push({ type: "page", page: prev + 1 });
      } else {
        items.push({ type: "ellipsis" });
      }
    }
    items.push({ type: "page", page });
  }

  return items;
}

export function paginatePosts(
  posts: PublicPost[],
  rawPage: string | undefined,
  options: { pageSize: number; firstUrl: string; pagesUrl: string }
): PaginationPage<PublicPost> | null {
  if (rawPage !== undefined && !/^[1-9]\d*$/.test(rawPage)) return null;
  const currentPage = Number(rawPage ?? "1");
  const lastPage = Math.max(1, Math.ceil(posts.length / options.pageSize));
  if (!Number.isSafeInteger(currentPage) || currentPage > lastPage) return null;
  const pageUrl = (n: number) =>
    n === 1 ? options.firstUrl : `${options.pagesUrl}/${n}/`;
  const start = (currentPage - 1) * options.pageSize;
  const data = posts.slice(start, start + options.pageSize);
  return {
    data,
    start,
    end: start + data.length - 1,
    size: options.pageSize,
    total: posts.length,
    currentPage,
    lastPage,
    pageUrl,
    url: {
      current: pageUrl(currentPage),
      prev: currentPage > 1 ? pageUrl(currentPage - 1) : undefined,
      next: currentPage < lastPage ? pageUrl(currentPage + 1) : undefined,
      first: currentPage > 1 ? pageUrl(1) : undefined,
      last: currentPage < lastPage ? pageUrl(lastPage) : undefined,
    },
  };
}
