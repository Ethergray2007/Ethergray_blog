/**
 * 相关文章推荐（纯计算模块）
 * ============================================================
 * 自包含模块：零 DOM、零 Astro 依赖，可直接在 Node 单元测试中运行。
 *
 * 推荐打分权重：
 *   1. 标签重合度：共同标签数 × 10 + Jaccard 重合比 × 4
 *   2. 同系列加权：同 seriesSlug +12；相邻 seriesOrder 额外 +2
 *   3. 发布时间近度：3 / (1 + 相隔天数 / 30) —— 严格低于单标签/同系列分，
 *      只用于打破平局与提升近期关联文章权重，不会把完全无关文章顶进推荐。
 *
 * 只有满足「至少 1 个共同标签」或「同属一个系列」的文章才会被纳入推荐；
 * 找不到任何相关文章时返回空数组，前端组件据此静默隐藏。
 *
 * 想删掉这个功能？
 *   1. 删掉这个文件
 *   2. 删掉 src/pages/posts/[...slug]/_components/RelatedPosts.astro
 *   3. 删掉文章页里的 import 与 <RelatedPosts /> 两行
 * ============================================================
 */

export type RelatedPostCandidate = {
  id: string;
  data: {
    title: string;
    description?: string;
    pubDatetime: Date;
    tags: string[];
    draft?: boolean;
    seriesSlug?: string | null;
    seriesOrder?: number | null;
    stage?: "seedling" | "budding" | "evergreen" | null;
  };
};

const MS_PER_DAY = 86_400_000;

function normalizeTags(tags: string[]): Set<string> {
  const normalized = new Set<string>();
  for (const tag of tags) {
    const clean = tag.trim().toLowerCase();
    if (clean.length > 0) {
      normalized.add(clean);
    }
  }
  return normalized;
}

function normalizeSeriesSlug(slug: string | null | undefined): string {
  return slug?.trim().toLowerCase() ?? "";
}

/**
 * 为当前文章选出最多 limit 篇相关公开文章（默认 3 篇），不修改入参数组。
 */
export function getRelatedPosts<T extends RelatedPostCandidate>(
  current: T,
  allPosts: readonly T[],
  limit = 3
): T[] {
  const maxItems = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 3;
  if (maxItems === 0) return [];

  const currentTags = normalizeTags(current.data.tags);
  const currentSeries = normalizeSeriesSlug(current.data.seriesSlug);
  const currentTime = current.data.pubDatetime.getTime();
  const currentOrder = current.data.seriesOrder ?? null;

  const scored: Array<{ post: T; score: number }> = [];

  for (const candidate of allPosts) {
    if (candidate.id === current.id || candidate.data.draft) {
      continue;
    }

    const candidateTags = normalizeTags(candidate.data.tags);
    let sharedTags = 0;
    for (const tag of currentTags) {
      if (candidateTags.has(tag)) {
        sharedTags++;
      }
    }

    const candidateSeries = normalizeSeriesSlug(candidate.data.seriesSlug);
    const sameSeries =
      currentSeries.length > 0 && candidateSeries === currentSeries;

    // 既无共同标签又不同系列时不强行凑数，让页面保持克制
    if (sharedTags === 0 && !sameSeries) {
      continue;
    }

    let score = 0;

    if (sharedTags > 0) {
      const unionSize = currentTags.size + candidateTags.size - sharedTags;
      const jaccard = unionSize > 0 ? sharedTags / unionSize : 0;
      score += sharedTags * 10 + jaccard * 4;
    }

    if (sameSeries) {
      score += 12;
      const candidateOrder = candidate.data.seriesOrder ?? null;
      if (
        currentOrder !== null &&
        candidateOrder !== null &&
        Math.abs(currentOrder - candidateOrder) === 1
      ) {
        score += 2;
      }
    }

    const daysDiff =
      Math.abs(candidate.data.pubDatetime.getTime() - currentTime) / MS_PER_DAY;
    score += 3 / (1 + daysDiff / 30);

    scored.push({ post: candidate, score });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const timeDiff =
      b.post.data.pubDatetime.getTime() - a.post.data.pubDatetime.getTime();
    if (timeDiff !== 0) return timeDiff;
    return a.post.id.localeCompare(b.post.id);
  });

  return scored.slice(0, maxItems).map(item => item.post);
}
