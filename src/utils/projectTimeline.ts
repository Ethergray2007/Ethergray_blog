/**
 * 项目演进时间线匹配（纯计算模块）
 * ============================================================
 * 自包含：不碰 DOM，不碰 Astro，不依赖数据库，
 * 负责按项目的 tags（大小写不敏感）匹配公开长文与说说，
 * 合并输出按时间倒序排列的「项目演进时间线」。
 *
 * 想删掉？
 *   1. 删掉本文件
 *   2. 删掉 src/pages/projects/[slug].astro 中的时间线区块与引用
 *   3. 删掉 practice/tests/lab.ts 里对应的时间线测试用例
 * ============================================================
 */

export interface ProjectTimelinePostInput {
  id: string;
  data: {
    title: string;
    description: string;
    tags: readonly string[];
    pubDatetime: Date;
    modDatetime?: Date | null;
  };
}

export interface ProjectTimelineNoteInput {
  id: number;
  body: string;
  tags: readonly string[];
  mood?: string | null;
  publishedAt: Date;
}

export interface ProjectTimelinePostItem {
  kind: "post";
  id: string;
  title: string;
  description: string;
  date: Date;
  updatedAt: Date | null;
  tags: string[];
  matchedTags: string[];
}

export interface ProjectTimelineNoteItem {
  kind: "note";
  id: number;
  body: string;
  mood: string | null;
  date: Date;
  tags: string[];
  matchedTags: string[];
}

export type ProjectTimelineEntry =
  | ProjectTimelinePostItem
  | ProjectTimelineNoteItem;

export interface ProjectTimelineResult {
  items: ProjectTimelineEntry[];
  postCount: number;
  noteCount: number;
}

/** 归一化项目标签集合（去首尾空白、转小写、过滤空串） */
export function normalizeProjectTagSet(tags: readonly string[]): Set<string> {
  const result = new Set<string>();
  for (const tag of tags) {
    const clean = tag.trim().toLowerCase();
    if (clean) result.add(clean);
  }
  return result;
}

/**
 * 找出目标条目的标签中与项目标签（大小写不敏感）命中的原始标签列表（去重保序）。
 */
export function findMatchedProjectTags(
  itemTags: readonly string[],
  projectTagSet: ReadonlySet<string>
): string[] {
  if (projectTagSet.size === 0 || itemTags.length === 0) return [];

  const matched: string[] = [];
  const seen = new Set<string>();
  for (const rawTag of itemTags) {
    const trimmed = rawTag.trim();
    const key = trimmed.toLowerCase();
    if (!key || seen.has(key)) continue;
    if (projectTagSet.has(key)) {
      seen.add(key);
      matched.push(trimmed);
    }
  }
  return matched;
}

/**
 * 组装项目的演进时间线：
 *   1. 按项目 tags 做大小写不敏感匹配，筛选关联长文与说说
 *   2. 合并为统一时间线，按发布时间倒序（最新在前）
 *   3. 相同时间下长文排在说说之前，保证排序确定性
 */
export function buildProjectTimeline(
  projectTags: readonly string[],
  posts: readonly ProjectTimelinePostInput[],
  notes: readonly ProjectTimelineNoteInput[],
  limit = 20
): ProjectTimelineResult {
  const tagSet = normalizeProjectTagSet(projectTags);
  if (tagSet.size === 0) {
    return { items: [], postCount: 0, noteCount: 0 };
  }

  const matchedEntries: ProjectTimelineEntry[] = [];
  let postCount = 0;
  let noteCount = 0;

  for (const post of posts) {
    const matchedTags = findMatchedProjectTags(post.data.tags, tagSet);
    if (matchedTags.length === 0) continue;
    postCount++;
    matchedEntries.push({
      kind: "post",
      id: post.id,
      title: post.data.title,
      description: post.data.description,
      date: post.data.pubDatetime,
      updatedAt: post.data.modDatetime ?? null,
      tags: [...post.data.tags],
      matchedTags,
    });
  }

  for (const note of notes) {
    const matchedTags = findMatchedProjectTags(note.tags, tagSet);
    if (matchedTags.length === 0) continue;
    noteCount++;
    matchedEntries.push({
      kind: "note",
      id: note.id,
      body: note.body,
      mood: note.mood ?? null,
      date: note.publishedAt,
      tags: [...note.tags],
      matchedTags,
    });
  }

  matchedEntries.sort((a, b) => {
    const diff = b.date.getTime() - a.date.getTime();
    if (diff !== 0) return diff;
    if (a.kind !== b.kind) return a.kind === "post" ? -1 : 1;
    return String(a.id).localeCompare(String(b.id));
  });

  const safeLimit =
    Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 20;

  return {
    items: matchedEntries.slice(0, safeLimit),
    postCount,
    noteCount,
  };
}
