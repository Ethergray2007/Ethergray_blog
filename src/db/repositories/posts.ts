/**
 * 文章仓库（数据访问层）
 * ============================================================
 * 这一层只做一件事：**和数据库打交道**。
 * 不碰 HTTP、不碰 Astro、不判断权限 —— 那些是上层的事。
 *
 * 【为什么这里不使用 db.transaction()】
 * 生产环境走 Neon HTTP 驱动（见 src/db/client.ts），它结构性不支持
 * 交互式事务；而测试用的 PGlite 支持事务。为了避免「测试全绿、线上 500」，
 * 本仓库严禁调用 db.transaction()，所有写入都按失败安全顺序组合。
 *
 * 约定：
 *   所有返回单条记录的函数，查不到时返回 null（不抛异常）。
 *   "查不到"是正常情况，不是错误；由调用方决定怎么处理。
 * ============================================================
 */
import {
  and,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm";

import type { Db } from "../client.ts";
import {
  POST_STATUS,
  postRevisions,
  posts,
  type NewPost,
  type PostRevisionRow,
  type PostRow,
} from "../schema.ts";

/** 单篇文章最多保留的修订快照条数，防止频繁保存导致表无限膨胀 */
export const MAX_REVISIONS_PER_POST = 50;

/** 列表和搜索不下载正文，避免每次打开首页或后台列表都搬运整个博客。 */
const metadataColumns = {
  id: posts.id,
  slug: posts.slug,
  title: posts.title,
  description: posts.description,
  tags: posts.tags,
  status: posts.status,
  featured: posts.featured,
  seriesSlug: posts.seriesSlug,
  seriesOrder: posts.seriesOrder,
  stage: posts.stage,
  publishedAt: posts.publishedAt,
  deletedAt: posts.deletedAt,
  createdAt: posts.createdAt,
  updatedAt: posts.updatedAt,
};

export type PostMetadataRow = Omit<PostRow, "body">;
export type AdminPostScope = "active" | "trash";

function publiclyVisibleBefore(cutoff: Date) {
  return and(
    isNull(posts.deletedAt),
    eq(posts.status, POST_STATUS.published),
    lt(posts.publishedAt, cutoff)
  );
}

/** 比较两份文章状态，判断是否有值得留档的内容变化 */
function hasRevisionWorthyChange(before: PostRow, after: PostRow): boolean {
  if (
    before.slug !== after.slug ||
    before.title !== after.title ||
    before.description !== after.description ||
    before.body !== after.body
  ) {
    return true;
  }

  if (before.tags.length !== after.tags.length) {
    return true;
  }

  return before.tags.some((tag, index) => tag !== after.tags[index]);
}

/** 为单篇文章记录一条旧版本快照，并裁剪超出上限的最旧快照 */
async function saveRevisionSnapshot(db: Db, snapshot: PostRow): Promise<void> {
  await db.insert(postRevisions).values({
    postId: snapshot.id,
    slug: snapshot.slug,
    title: snapshot.title,
    description: snapshot.description,
    body: snapshot.body,
    tags: snapshot.tags,
    status: snapshot.status,
  });

  const overflow = await db
    .select({ id: postRevisions.id })
    .from(postRevisions)
    .where(eq(postRevisions.postId, snapshot.id))
    .orderBy(desc(postRevisions.createdAt), desc(postRevisions.id))
    .offset(MAX_REVISIONS_PER_POST);

  if (overflow.length > 0) {
    await db.delete(postRevisions).where(
      inArray(
        postRevisions.id,
        overflow.map(item => item.id)
      )
    );
  }
}

export async function listPublicPostMetadata(
  db: Db,
  cutoff: Date
): Promise<PostMetadataRow[]> {
  return db
    .select(metadataColumns)
    .from(posts)
    .where(publiclyVisibleBefore(cutoff))
    .orderBy(desc(posts.publishedAt));
}

export async function getPublicPostBySlug(
  db: Db,
  slug: string,
  cutoff: Date
): Promise<PostRow | null> {
  const rows = await db
    .select()
    .from(posts)
    .where(and(publiclyVisibleBefore(cutoff), eq(posts.slug, slug)))
    .limit(1);
  return rows[0] ?? null;
}

export async function searchPublicPostMetadata(
  db: Db,
  keyword: string,
  cutoff: Date,
  limit = 20
): Promise<PostMetadataRow[]> {
  // LIKE 中的 % 和 _ 原本是通配符；搜索框按字面匹配，且参数始终交给驱动绑定。
  const escaped = keyword.replace(/[\\%_]/g, "\\$&");
  const pattern = `%${escaped}%`;
  return db
    .select(metadataColumns)
    .from(posts)
    .where(
      and(
        publiclyVisibleBefore(cutoff),
        or(
          ilike(posts.title, pattern),
          ilike(posts.description, pattern),
          ilike(posts.body, pattern),
          sql`array_to_string(${posts.tags}, ' ') ILIKE ${pattern}`
        )
      )
    )
    .orderBy(desc(posts.publishedAt))
    .limit(limit);
}

/**
 * 列出后台文章（只取元数据列，不含正文）。
 *
 * - active：正常文章（含草稿与已发布），按发布/创建时间倒序
 * - trash：回收站文章，按删除时间倒序
 */
export async function listAdminPosts(
  db: Db,
  scope: AdminPostScope = "active"
): Promise<PostMetadataRow[]> {
  if (scope === "trash") {
    return db
      .select(metadataColumns)
      .from(posts)
      .where(isNotNull(posts.deletedAt))
      .orderBy(desc(posts.deletedAt), desc(posts.id));
  }

  return db
    .select(metadataColumns)
    .from(posts)
    .where(isNull(posts.deletedAt))
    .orderBy(
      desc(sql`coalesce(${posts.publishedAt}, ${posts.createdAt})`),
      desc(posts.id)
    );
}

/**
 * 列出文章完整行（含正文），主要供导出备份脚本与全量检查使用。
 * 默认只含活跃文章；传 includeTrash: true 可连同回收站一起导出。
 */
export async function listAllPosts(
  db: Db,
  options: { includeTrash?: boolean } = {}
): Promise<PostRow[]> {
  const baseQuery = db.select().from(posts);
  const filtered = options.includeTrash
    ? baseQuery
    : baseQuery.where(isNull(posts.deletedAt));

  return filtered.orderBy(
    desc(sql`coalesce(${posts.publishedAt}, ${posts.createdAt})`),
    desc(posts.id)
  );
}

/**
 * 按 slug 查活跃文章。
 *
 * 移入回收站的文章不再占用该 slug，因此这里固定排除已软删除行。
 */
export async function getPostBySlug(
  db: Db,
  slug: string
): Promise<PostRow | null> {
  const rows = await db
    .select()
    .from(posts)
    .where(and(eq(posts.slug, slug), isNull(posts.deletedAt)))
    .limit(1);

  return rows[0] ?? null;
}

/**
 * 按 id 查单篇文章。
 *
 * 默认只查活跃文章（软删除后视为 404）；后台查看回收站或恢复时传 includeTrash: true。
 */
export async function getPostById(
  db: Db,
  id: number,
  options: { includeTrash?: boolean } = {}
): Promise<PostRow | null> {
  const where = options.includeTrash
    ? eq(posts.id, id)
    : and(eq(posts.id, id), isNull(posts.deletedAt));

  const rows = await db.select().from(posts).where(where).limit(1);

  return rows[0] ?? null;
}

/**
 * 新建文章。
 *
 * status 为 published 而 publishedAt 为空时，自动补上当前时间 ——
 * 否则文章会触发数据库的 posts_published_requires_date 检查约束。
 */
export async function createPost(db: Db, input: NewPost): Promise<PostRow> {
  const values: NewPost = { ...input };

  if (values.status === POST_STATUS.published && !values.publishedAt) {
    values.publishedAt = new Date();
  }

  const rows = await db.insert(posts).values(values).returning();

  return rows[0]!;
}

/**
 * 按 slug 新增或更新一篇活跃文章（供 Markdown 导入脚本幂等使用）。
 *
 * 注意：posts_slug_unique 已升级为带 `WHERE deleted_at IS NULL` 的部分唯一索引，
 * PostgreSQL 要求 ON CONFLICT 必须带完全匹配的 targetWhere 才能命中该索引。
 */
export async function upsertPostBySlug(
  db: Db,
  input: NewPost & { slug: string; createdAt: Date; updatedAt: Date }
): Promise<PostRow> {
  const values: NewPost & { slug: string } = {
    slug: input.slug,
    title: input.title,
    description: input.description ?? "",
    body: input.body ?? "",
    tags: input.tags ?? [],
    status: input.status ?? POST_STATUS.draft,
    featured: input.featured ?? false,
    seriesSlug: input.seriesSlug ?? null,
    seriesOrder: input.seriesOrder ?? null,
    stage: input.stage ?? null,
    publishedAt: input.publishedAt ?? null,
    deletedAt: null,
    createdAt: input.createdAt,
    updatedAt: input.updatedAt,
  };

  const rows = await db
    .insert(posts)
    .values(values)
    .onConflictDoUpdate({
      target: posts.slug,
      targetWhere: isNull(posts.deletedAt),
      set: values,
    })
    .returning();

  return rows[0]!;
}

/**
 * 更新活跃文章，并在内容发生实质变化时自动把旧版本写入 post_revisions。
 *
 * 顺序设计（不用交互式事务，兼容 Neon HTTP 驱动）：
 *   1. 先查出修改前的活跃行 existing（不存在或已在回收站直接返回 null）
 *   2. 执行 UPDATE posts ... RETURNING *（若 slug 冲突或约束失败会直接抛错，不留脏快照）
 *   3. UPDATE 成功后，仅当标题/摘要/正文/标签/slug 真正变化时，把 existing 存入修订历史
 *
 * @returns 更新后的文章；id 不存在或已在回收站则返回 null
 */
export async function updatePost(
  db: Db,
  id: number,
  changes: Partial<NewPost>
): Promise<PostRow | null> {
  const existing = await getPostById(db, id);

  if (!existing) {
    return null;
  }

  const nextStatus = changes.status ?? existing.status;
  const values: Partial<NewPost> = {
    ...changes,
    updatedAt: new Date(),
  };

  // 已发布文章必须有发布时间：
  //   · 草稿改发布且未传 publishedAt → 自动补当前时间
  //   · 已发布文章把 publishedAt 置空 → 保留原发布时间（不触发数据库 CHECK 报错）
  if (nextStatus === POST_STATUS.published) {
    const resolvedPublishedAt =
      values.publishedAt !== undefined
        ? values.publishedAt
        : existing.publishedAt;

    if (!resolvedPublishedAt) {
      values.publishedAt = existing.publishedAt ?? new Date();
    }
  }

  const rows = await db
    .update(posts)
    .set(values)
    .where(and(eq(posts.id, id), isNull(posts.deletedAt)))
    .returning();

  const updated = rows[0] ?? null;

  if (updated && hasRevisionWorthyChange(existing, updated)) {
    await saveRevisionSnapshot(db, existing);
  }

  return updated;
}

/**
 * 软删除文章（移入回收站）。
 *
 * 移入回收站后前台立即不可见，且因为部分唯一索引只管 deleted_at IS NULL，
 * 原来的 slug 会被释放出来可供新文章使用。
 *
 * @returns 成功移入回收站返回 true；不存在或已在回收站返回 false
 */
export async function softDeletePost(db: Db, id: number): Promise<boolean> {
  const now = new Date();
  const rows = await db
    .update(posts)
    .set({ deletedAt: now, updatedAt: now })
    .where(and(eq(posts.id, id), isNull(posts.deletedAt)))
    .returning({ id: posts.id });

  return rows.length > 0;
}

/** 默认删除即软删除（保持原有导出名兼容） */
export const deletePost = softDeletePost;

/**
 * 从回收站恢复文章。
 *
 * 可选传入 newSlug 以解决恢复时与现有活跃文章 slug 撞车的问题；
 * 若撞车，数据库部分唯一索引会抛出 23505 唯一冲突供上层转成 409。
 *
 * @returns 恢复后的文章；id 不存在或本就不在回收站返回 null
 */
export async function restorePost(
  db: Db,
  id: number,
  newSlug?: string
): Promise<PostRow | null> {
  const rows = await db
    .update(posts)
    .set({
      deletedAt: null,
      updatedAt: new Date(),
      ...(newSlug !== undefined ? { slug: newSlug } : {}),
    })
    .where(and(eq(posts.id, id), isNotNull(posts.deletedAt)))
    .returning();

  return rows[0] ?? null;
}

/**
 * 彻底删除文章（物理 DELETE，并由外键级联清理修订历史与计数）。
 *
 * @returns 删掉了返回 true；id 不存在返回 false
 */
export async function permanentlyDeletePost(
  db: Db,
  id: number
): Promise<boolean> {
  const rows = await db.delete(posts).where(eq(posts.id, id)).returning({
    id: posts.id,
  });

  return rows.length > 0;
}

/** 列出某篇文章的历史版本快照（最新的在前） */
export async function listPostRevisions(
  db: Db,
  postId: number
): Promise<PostRevisionRow[]> {
  return db
    .select()
    .from(postRevisions)
    .where(eq(postRevisions.postId, postId))
    .orderBy(desc(postRevisions.createdAt), desc(postRevisions.id));
}

/**
 * 公开生长日志使用的修订时间节点（严格脱敏）。
 *
 * 只返回 id、时间与当时正文字数摘要，不传输正文/标题/摘要/状态，
 * 既避免泄露修改前的草稿内容，也减少数据库传输体积。
 */
export type PublicPostRevisionNode = {
  id: number;
  createdAt: Date;
  charCount: number;
};

function boundRevisionLimit(limit: number): number {
  return Number.isFinite(limit)
    ? Math.max(1, Math.min(50, Math.floor(limit)))
    : 20;
}

/**
 * 按文章 id 查询**已公开可见**文章的修订时间节点。
 *
 * 与 posts 表做 INNER JOIN 并复用 publiclyVisibleBefore(cutoff)，
 * 确保草稿、回收站或尚未到点的定时文章绝不会泄露修订记录。
 */
export async function listPublicPostRevisionsByPostId(
  db: Db,
  postId: number,
  cutoff: Date,
  limit = 20
): Promise<PublicPostRevisionNode[]> {
  const rows = await db
    .select({
      id: postRevisions.id,
      createdAt: postRevisions.createdAt,
      charCount: sql<number>`char_length(${postRevisions.body})::int`,
    })
    .from(postRevisions)
    .innerJoin(posts, eq(postRevisions.postId, posts.id))
    .where(and(publiclyVisibleBefore(cutoff), eq(posts.id, postId)))
    .orderBy(desc(postRevisions.createdAt), desc(postRevisions.id))
    .limit(boundRevisionLimit(limit));

  return rows.map(row => ({
    id: row.id,
    createdAt: row.createdAt,
    charCount: Number(row.charCount ?? 0),
  }));
}

/**
 * 按文章 slug 查询**已公开可见**文章的修订时间节点（严格脱敏）。
 */
export async function listPublicPostRevisionsBySlug(
  db: Db,
  slug: string,
  cutoff: Date,
  limit = 20
): Promise<PublicPostRevisionNode[]> {
  const rows = await db
    .select({
      id: postRevisions.id,
      createdAt: postRevisions.createdAt,
      charCount: sql<number>`char_length(${postRevisions.body})::int`,
    })
    .from(postRevisions)
    .innerJoin(posts, eq(postRevisions.postId, posts.id))
    .where(and(publiclyVisibleBefore(cutoff), eq(posts.slug, slug)))
    .orderBy(desc(postRevisions.createdAt), desc(postRevisions.id))
    .limit(boundRevisionLimit(limit));

  return rows.map(row => ({
    id: row.id,
    createdAt: row.createdAt,
    charCount: Number(row.charCount ?? 0),
  }));
}

/** 查询单条历史版本快照 */
export async function getPostRevision(
  db: Db,
  postId: number,
  revisionId: number
): Promise<PostRevisionRow | null> {
  const rows = await db
    .select()
    .from(postRevisions)
    .where(
      and(eq(postRevisions.postId, postId), eq(postRevisions.id, revisionId))
    )
    .limit(1);

  return rows[0] ?? null;
}

/**
 * 回滚活跃文章到指定的历史版本内容（恢复标题、摘要、正文、标签）。
 *
 * 不强行覆写当前 slug 和发布状态，避免线上外链突然 404 或草稿意外公开；
 * 复用 updatePost()，所以回滚前当前版本也会自动存成新快照，回滚本身可撤销。
 */
export async function restorePostRevision(
  db: Db,
  postId: number,
  revisionId: number
): Promise<PostRow | null> {
  const revision = await getPostRevision(db, postId, revisionId);

  if (!revision) {
    return null;
  }

  return updatePost(db, postId, {
    title: revision.title,
    description: revision.description,
    body: revision.body,
    tags: revision.tags,
  });
}

/**
 * 判断某个 slug 是否已被其他**活跃**文章占用。
 *
 * 编辑文章时如果没改 slug，它当然会"被自己占用"，
 * 所以可以传 excludeId 把当前文章排除掉。
 */
export async function isSlugTaken(
  db: Db,
  slug: string,
  excludeId?: number
): Promise<boolean> {
  const where =
    excludeId === undefined
      ? and(eq(posts.slug, slug), isNull(posts.deletedAt))
      : and(
          eq(posts.slug, slug),
          isNull(posts.deletedAt),
          sql`${posts.id} <> ${excludeId}`
        );

  const rows = await db
    .select({ id: posts.id })
    .from(posts)
    .where(where)
    .limit(1);

  return rows.length > 0;
}
