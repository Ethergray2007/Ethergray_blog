/**
 * 系列专栏聚合与阅读进度计算（纯计算模块）
 * ============================================================
 * 自包含模块：零 DOM、零 Astro 依赖，可直接在 Node 单元测试中运行。
 *
 * 排序规则：
 *   · 系列内文章：seriesOrder 升序（有编号的排在未编号之前）→ pubDatetime 升序 → id 字典序
 *   · 系列列表页：按系列最新更新时间倒序 → 篇数倒序 → slug 字典序
 *
 * 想删掉这个功能？
 *   1. 删掉这个文件
 *   2. 删掉 src/pages/series/ 与 src/pages/posts/[...slug]/_components/SeriesNav.astro
 *   3. 删掉页眉、面包屑与文章页中的系列入口引用
 * ============================================================
 */

export type SeriesPostCandidate = {
  id: string;
  data: {
    title: string;
    description?: string;
    pubDatetime: Date;
    modDatetime?: Date | null;
    tags: string[];
    draft?: boolean;
    seriesSlug?: string | null;
    seriesOrder?: number | null;
    stage?: "seedling" | "budding" | "evergreen" | null;
  };
};

export interface SeriesGroup<T extends SeriesPostCandidate> {
  slug: string;
  name: string;
  posts: T[];
  count: number;
  firstPost: T;
  latestUpdatedAt: Date;
}

export interface PostSeriesContext<T extends SeriesPostCandidate> {
  slug: string;
  name: string;
  posts: T[];
  /** 当前文章在系列中的位置（从 1 开始） */
  currentPosition: number;
  total: number;
  prevPost: T | null;
  nextPost: T | null;
}

/**
 * 把 series_slug 格式化为可读标题（不另建 series 元数据表，保持结构轻量）。
 *
 * · 含非 ASCII（如中文 `图形学-入门`）：连字符换空格
 * · 纯 ASCII（如 `opengl-shader-101`）：按连字符/下划线拆分并首字母大写
 */
export function formatSeriesName(slug: string): string {
  const trimmed = slug.trim();
  if (!trimmed) return "";

  if (/[^\x00-\x7F]/.test(trimmed)) {
    return trimmed.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  }

  return trimmed
    .split(/[-_]+/)
    .filter(Boolean)
    .map(part => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

/** 系列内文章按阅读顺序排序（不修改入参数组） */
export function sortSeriesPosts<T extends SeriesPostCandidate>(
  posts: readonly T[]
): T[] {
  return [...posts].sort((a, b) => {
    const orderA =
      typeof a.data.seriesOrder === "number" &&
      Number.isFinite(a.data.seriesOrder)
        ? a.data.seriesOrder
        : Number.POSITIVE_INFINITY;
    const orderB =
      typeof b.data.seriesOrder === "number" &&
      Number.isFinite(b.data.seriesOrder)
        ? b.data.seriesOrder
        : Number.POSITIVE_INFINITY;

    if (orderA !== orderB) return orderA - orderB;

    const pubDiff = a.data.pubDatetime.getTime() - b.data.pubDatetime.getTime();
    if (pubDiff !== 0) return pubDiff;

    return a.id.localeCompare(b.id);
  });
}

function getLatestActivityDate(post: SeriesPostCandidate): Date {
  const mod = post.data.modDatetime;
  if (mod && mod.getTime() > post.data.pubDatetime.getTime()) {
    return mod;
  }
  return post.data.pubDatetime;
}

/** 聚合所有带有 seriesSlug 的公开文章，返回按最近活跃倒序排列的系列清单 */
export function getSeriesList<T extends SeriesPostCandidate>(
  posts: readonly T[]
): SeriesGroup<T>[] {
  const buckets = new Map<string, T[]>();

  for (const post of posts) {
    if (post.data.draft) continue;
    const slug = post.data.seriesSlug?.trim();
    if (!slug) continue;

    const bucket = buckets.get(slug);
    if (bucket) {
      bucket.push(post);
    } else {
      buckets.set(slug, [post]);
    }
  }

  const groups: SeriesGroup<T>[] = [];

  for (const [slug, groupPosts] of buckets) {
    const ordered = sortSeriesPosts(groupPosts);
    let latestUpdatedAt = getLatestActivityDate(ordered[0]!);

    for (let i = 1; i < ordered.length; i++) {
      const candidate = getLatestActivityDate(ordered[i]!);
      if (candidate.getTime() > latestUpdatedAt.getTime()) {
        latestUpdatedAt = candidate;
      }
    }

    groups.push({
      slug,
      name: formatSeriesName(slug),
      posts: ordered,
      count: ordered.length,
      firstPost: ordered[0]!,
      latestUpdatedAt,
    });
  }

  groups.sort((a, b) => {
    const timeDiff = b.latestUpdatedAt.getTime() - a.latestUpdatedAt.getTime();
    if (timeDiff !== 0) return timeDiff;
    if (b.count !== a.count) return b.count - a.count;
    return a.slug.localeCompare(b.slug, "zh-CN");
  });

  return groups;
}

/** 按精确 seriesSlug 查找单个系列详情 */
export function getSeriesBySlug<T extends SeriesPostCandidate>(
  posts: readonly T[],
  slug: string
): SeriesGroup<T> | null {
  const target = slug.trim();
  if (!target) return null;
  return getSeriesList(posts).find(group => group.slug === target) ?? null;
}

/**
 * 计算单篇文章在所属系列中的进度（第 N / M 篇）与系列上下篇。
 *
 * 文章不属于任何系列时返回 null。
 */
export function getPostSeriesContext<T extends SeriesPostCandidate>(
  posts: readonly T[],
  currentPost: T
): PostSeriesContext<T> | null {
  const slug = currentPost.data.seriesSlug?.trim();
  if (!slug) return null;

  const sameSeriesPosts = posts.filter(
    post => !post.data.draft && post.data.seriesSlug?.trim() === slug
  );

  // 确保即使列表与当前页有短暂查询差，也能稳定定位到当前文章本身
  if (!sameSeriesPosts.some(post => post.id === currentPost.id)) {
    sameSeriesPosts.push(currentPost);
  }

  const ordered = sortSeriesPosts(sameSeriesPosts);
  const currentIndex = ordered.findIndex(post => post.id === currentPost.id);
  if (currentIndex === -1) return null;

  return {
    slug,
    name: formatSeriesName(slug),
    posts: ordered,
    currentPosition: currentIndex + 1,
    total: ordered.length,
    prevPost: ordered[currentIndex - 1] ?? null,
    nextPost: ordered[currentIndex + 1] ?? null,
  };
}
