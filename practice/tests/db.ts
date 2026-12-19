/**
 * 一次性验证：文章 / 用户仓库在真实 PostgreSQL 上跑得对不对。
 * 用完即删。
 *
 * 跑法：
 *   node practice/_repo-probe.ts
 *
 * 为什么用 PGlite 而不是连线上数据库：
 *   它是**进程内**的 PostgreSQL（WASM 编译版），
 *   建表、增删改查的行为和真实 Postgres 一致，
 *   但不需要任何服务、不联网、不污染线上数据。
 */
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";

import { parse as parseYaml } from "yaml";
import { applyMigrations } from "../../src/db/migrate-for-test.ts";
import * as schema from "../../src/db/schema.ts";
import {
  createPost,
  deletePost,
  getPostBySlug,
  isSlugTaken,
  listAdminPosts,
  listAllPosts,
  listPostRevisions,
  listPublicPostMetadata,
  permanentlyDeletePost,
  restorePost,
  restorePostRevision,
  updatePost,
} from "../../src/db/repositories/posts.ts";
import {
  formatPostAsMarkdown,
  toExportFilename,
} from "../../src/utils/postMarkdownExport.ts";
/**
 * 只导入那个纯函数。
 *
 * 这个模块里还有依赖 Astro 上下文的 loader 本体（测不了），
 * 但 toEntryData 是独立的纯函数 —— 这正是把它单独导出的原因。
 */
import { toEntryData } from "../../src/db/loaders/posts.ts";

/* ---------- 准备一个干净的测试数据库 ---------- */
const client = new PGlite();
const db = drizzle(client, { schema });

const count = await applyMigrations(client);
console.log(`✅ 应用了 ${count} 个迁移，表结构就绪`);

/** 断言小工具 */
let passed = 0;
const failed: string[] = [];
function check(name: string, condition: boolean, detail = "") {
  if (condition) {
    passed++;
    console.log(`  ✅ ${name}`);
  } else {
    failed.push(name);
    console.log(`  ❌ ${name}${detail ? "  ← " + detail : ""}`);
  }
}

/**
 * 在整条错误链里找关键字。
 *
 * ⚠️ 不能只看 error.message。Drizzle 会把底层驱动的错误**包装**一层：
 *     error.message        "Failed query: insert into ..."   ← 看不到原因
 *     error.cause.message  'duplicate key value violates ...' ← 真正的原因
 * 所以要顺着 cause 一路找下去。
 */
function errorChainContains(error: unknown, keyword: string): boolean {
  let current: unknown = error;

  for (let depth = 0; depth < 5 && current; depth++) {
    const message =
      current instanceof Error ? current.message : String(current);

    if (message.includes(keyword)) {
      return true;
    }

    current = (current as { cause?: unknown }).cause;
  }

  return false;
}

/* ============================================================
 * 文章仓库
 * ========================================================== */
console.log("\n=== 文章仓库 ===");

const draft = await createPost(db, {
  slug: "draft-one",
  title: "草稿文章",
  body: "内容",
  tags: ["测试"],
  status: "draft",
});
check("创建草稿", draft.id > 0 && draft.status === "draft");
check("草稿不该有发布时间", draft.publishedAt === null);

const pub1 = await createPost(db, {
  slug: "published-one",
  title: "已发布一",
  body: "内容 A",
  tags: ["Astro", "测试"],
  status: "published",
});
check("创建已发布文章时自动补发布时间", pub1.publishedAt instanceof Date);

const pub2 = await createPost(db, {
  slug: "published-two",
  title: "已发布二",
  body: "内容 B",
  tags: [],
  status: "published",
  publishedAt: new Date("2020-01-01T00:00:00Z"),
});

const published = await listPublicPostMetadata(
  db,
  new Date(Date.now() + 60_000)
);
check("只返回已发布的", published.length === 2, `实际 ${published.length} 条`);
check("不包含草稿", !published.some(p => p.slug === "draft-one"));
check(
  "按发布时间从新到旧",
  published[0]!.slug === "published-one",
  `第一条是 ${published[0]!.slug}`
);

const adminActive = await listAdminPosts(db, "active");
check("后台列表包含草稿且不含正文列", adminActive.length === 3 && !("body" in adminActive[0]!));

const all = await listAllPosts(db);
check("全量导出列表包含草稿", all.length === 3, `实际 ${all.length} 条`);

const found = await getPostBySlug(db, "published-two");
check("按 slug 查到文章", found?.title === "已发布二");
check("查不到的 slug 返回 null", (await getPostBySlug(db, "nope")) === null);

check("slug 被占用检测（占用）", await isSlugTaken(db, "published-one"));
check("slug 被占用检测（空闲）", !(await isSlugTaken(db, "brand-new")));
check(
  "排除自己后不算占用",
  !(await isSlugTaken(db, "published-one", pub1.id))
);

const updated = await updatePost(db, draft.id, { status: "published" });
check("草稿改为已发布时补上发布时间", updated?.publishedAt instanceof Date);
check("status 已变更", updated?.status === "published");

const beforeUpdate = await getPostBySlug(db, "published-two");
await new Promise(r => setTimeout(r, 10));
const afterUpdate = await updatePost(db, pub2.id, { title: "改过的标题" });
check("标题已更新", afterUpdate?.title === "改过的标题");
check(
  "updatedAt 自动刷新",
  (afterUpdate?.updatedAt.getTime() ?? 0) > (beforeUpdate?.updatedAt.getTime() ?? 0)
);

check("更新不存在的 id 返回 null", (await updatePost(db, 99999, { title: "x" })) === null);

check("软删除成功返回 true", await deletePost(db, pub2.id));
check("重复软删除返回 false", !(await deletePost(db, pub2.id)));
check(
  "软删除后在回收站可见，且从活跃列表消失",
  (await listAdminPosts(db, "trash")).some(p => p.id === pub2.id) &&
    !(await listAdminPosts(db, "active")).some(p => p.id === pub2.id)
);
check(
  "软删除后释放原 slug，可供新文章复用",
  !(await isSlugTaken(db, "published-two"))
);

/* ============================================================
 * 修订历史与回收站恢复
 * ========================================================== */
console.log("\n=== 修订历史与回收站恢复 ===");

const revisionsBefore = await listPostRevisions(db, pub2.id);
check(
  "前面修改 pub2 标题时已自动存下旧快照",
  revisionsBefore.length === 1 && revisionsBefore[0]!.title === "已发布二",
  `实际 ${revisionsBefore.length} 条`
);

// 从回收站恢复 pub2
const restoredPub2 = await restorePost(db, pub2.id);
check(
  "从回收站恢复成功且清空 deletedAt",
  restoredPub2 !== null && restoredPub2.deletedAt === null
);

// 回滚 pub2 到修订快照
const rolledBack = await restorePostRevision(
  db,
  pub2.id,
  revisionsBefore[0]!.id
);
check(
  "回滚历史版本恢复原标题，且当前状态又自动存成新快照",
  rolledBack?.title === "已发布二" &&
    (await listPostRevisions(db, pub2.id)).length === 2
);

// 仅修改非内容字段（featured）不会产生无意义快照
await updatePost(db, pub2.id, { featured: true });
check(
  "仅切换 featured 不新增修订历史",
  (await listPostRevisions(db, pub2.id)).length === 2
);

// 再次软删除 pub2 → 新建同名 slug → 尝试直接恢复应撞部分唯一索引 → 换新 slug 恢复成功
await deletePost(db, pub2.id);
const replacement = await createPost(db, {
  slug: "published-two",
  title: "占用回收站旧 slug 的新文章",
  status: "draft",
});
check("复用回收站文章的 slug 新建成功", replacement.id > 0);
try {
  await restorePost(db, pub2.id);
  check("slug 已被活跃文章占用时直接恢复应失败", false, "居然恢复成功了");
} catch (error) {
  check(
    "slug 已被占用时恢复被部分唯一索引拦截",
    errorChainContains(error, "posts_slug_unique")
  );
}
const restoredWithNewSlug = await restorePost(db, pub2.id, "published-two-restored");
check(
  "传入新 slug 后从回收站恢复成功",
  restoredWithNewSlug?.slug === "published-two-restored"
);

// 彻底删除级联清理修订历史
check("彻底删除返回 true", await permanentlyDeletePost(db, pub2.id));
check(
  "彻底删除后修订历史已级联清空",
  (await listPostRevisions(db, pub2.id)).length === 0
);
await permanentlyDeletePost(db, replacement.id);

// Markdown 反向导出纯函数对称性
const sampleExport = formatPostAsMarkdown(pub1);
const fmMatch = /^---\n([\s\S]*?)\n---\n\n([\s\S]*)$/.exec(sampleExport);
check("导出 Markdown 包含合法 YAML frontmatter 与正文", fmMatch !== null);
const parsedFm = parseYaml(fmMatch![1]!) as Record<string, unknown>;
check(
  "导出 frontmatter 字段与原文一致",
  parsedFm.title === pub1.title &&
    parsedFm.slug === pub1.slug &&
    parsedFm.draft === false &&
    toExportFilename("a/b:c") === "a-b-c.md"
);

/* ============================================================
 * slug 唯一约束
 * ========================================================== */
console.log("\n=== 唯一约束 ===");
try {
  await createPost(db, {
    slug: "published-one",
    title: "重复 slug",
    body: "",
    tags: [],
  });
  check("重复 slug 应该被拒绝", false, "居然插入成功了");
} catch (error) {
  check(
    "重复 slug 被数据库拒绝",
    errorChainContains(error, "posts_slug_unique"),
    error instanceof Error ? error.message.split("\n")[0] : String(error)
  );
}

/* ============================================================
 * 用户相关测试已移除
 * ============================================================
 * 登录改用 Better Auth 的无状态模式（见 src/lib/auth.ts）：
 * 登录状态存在加密 Cookie 里，服务端验证时不查数据库，
 * 所以 users 表和它的仓库函数都不存在了。
 *
 * 这部分逻辑现在由 Better Auth 负责，它有自己的测试，
 * 我们不需要重复测一遍。
 * ========================================================== */

/* ============================================================
 * 数据库层的检查约束
 * ========================================================== */
console.log("\n=== 检查约束（数据库层挡住矛盾数据）===");

try {
  await createPost(db, {
    slug: "bad-post",
    title: "已发布但没有发布时间",
    body: "",
    tags: [],
    status: "published",
    // publishedAt 故意不传 —— 仓库函数会自动补上，所以这里绕过仓库直接写库
  });
  // 仓库会自动补时间，所以这条应该成功（这正是它的作用）
  check("仓库自动补发布时间，所以正常", true);
} catch {
  check("仓库自动补发布时间，所以正常", false, "不该失败");
}

// 直接写库，绕过仓库的自动补全逻辑，验证约束真的生效
try {
  await db.insert(schema.posts).values({
    slug: "constraint-test",
    title: "绕过仓库直接插入",
    status: "published",
    publishedAt: null,
  });
  check("已发布但无发布时间应被数据库拒绝", false, "居然插进去了");
} catch (error) {
  check(
    "已发布但无发布时间被拒绝",
    errorChainContains(error, "posts_published_requires_date"),
    error instanceof Error ? error.message.split("\n")[0] : String(error)
  );
}

// 直接写库，验证非法 status 被数据库 CHECK 约束拒绝
try {
  await db.insert(schema.posts).values({
    slug: "bad-status-test",
    title: "非法状态测试",
    status: "Published",
    publishedAt: new Date(),
  });
  check("非法 status 应被数据库拒绝", false, "居然插进去了");
} catch (error) {
  check(
    "非法 status 被 posts_status_allowed 拒绝",
    errorChainContains(error, "posts_status_allowed"),
    error instanceof Error ? error.message.split("\n")[0] : String(error)
  );
}

// 草稿不需要发布时间，应该能正常插入
const draftOk = await db
  .insert(schema.posts)
  .values({ slug: "draft-ok", title: "草稿", status: "draft" })
  .returning();
check("草稿允许没有发布时间", draftOk.length === 1);

/* ============================================================
 * 文章集合的映射（数据库行 → 页面用的字段）
 * ============================================================
 * 这是 src/db/loaders/posts.ts 里的 toEntryData()。
 *
 * 【为什么专门测它】
 *   它是"文章从数据库到页面"这条链路上唯一有判断逻辑的地方：
 *   status 反推 draft、草稿用创建时间顶替发布时间、修改时间的判定。
 *   而它上面没有页面 —— 写错了不会报错，只会让文章从列表里消失、
 *   或者日期显示成另一个日子。所以在这里锁住。
 * ========================================================== */
console.log("\n=== 文章集合的映射 ===");

/** 造一行数据库记录，只写关心的字段 */
function fakeRow(overrides: Partial<schema.PostRow>): schema.PostRow {
  const base = new Date("2026-09-25T02:00:00Z");

  return {
    id: 1,
    slug: "demo",
    title: "标题",
    description: "描述",
    body: "正文",
    tags: ["Astro"],
    status: schema.POST_STATUS.published,
    featured: false,
    seriesSlug: null,
    seriesOrder: null,
    stage: null,
    publishedAt: base,
    deletedAt: null,
    createdAt: base,
    updatedAt: base,
    ...overrides,
  };
}

const publishedEntry = toEntryData(fakeRow({}));

check("已发布的文章 draft 是 false", publishedEntry.draft === false);
check("dbId 来自数据库的 id", publishedEntry.dbId === 1);
check(
  "发布时间用 published_at",
  publishedEntry.pubDatetime.getTime() ===
    new Date("2026-09-25T02:00:00Z").getTime()
);

/**
 * 这一条是重点：数据库的 updated_at 每次保存都会变，
 * 直接当成"修改时间"会让页面显示"更新于 <刚按保存的时间>"，
 * 还会把老文章顶到首页第一位。
 */
check(
  "刚发布就改（同一个瞬间）不算修改过",
  toEntryData(fakeRow({ updatedAt: new Date("2026-09-25T02:00:30Z") }))
    .modDatetime === null
);

check(
  "过了一小时真的改了才算修改过",
  toEntryData(fakeRow({ updatedAt: new Date("2026-09-25T03:00:00Z") }))
    .modDatetime instanceof Date
);

const draftEntry = toEntryData(
  fakeRow({
    status: schema.POST_STATUS.draft,
    publishedAt: null,
    updatedAt: new Date("2026-09-25T02:00:00Z"),
  })
);

check("草稿的 draft 是 true", draftEntry.draft === true);
check(
  "草稿没有发布时间时退回用创建时间",
  draftEntry.pubDatetime.getTime() ===
    new Date("2026-09-25T02:00:00Z").getTime()
);

/* ============================================================
 * 结果
 * ========================================================== */
await client.close();

console.log(`\n${"=".repeat(50)}`);
console.log(`通过 ${passed} 项，失败 ${failed.length} 项`);
if (failed.length > 0) {
  console.log("失败项：");
  failed.forEach(name => console.log(`  - ${name}`));
  process.exit(1);
}
console.log("🎉 数据层全部正常");
