/**
 * 数据库表结构（Drizzle schema）
 * ============================================================
 * 这个文件是整个数据库的**唯一真相**：表长什么样、字段什么类型、
 * 迁移文件长什么样，都以这里为准。
 *
 * 改完 schema 之后要生成迁移文件：
 *   npm run db:generate
 * 然后把迁移应用到数据库：
 *   npm run db:migrate
 *
 * 为什么字段设计和 src/content.config.ts 尽力保持一致：
 *   文章**已经搬进数据库**了（src/content/posts/ 那个目录没有了，
 *   但 content.config.ts 里定义字段清单和类型的地方还在）。
 *   搬运完成后两边继续对齐，作用变成"改一边时必须改另一边"：
 *   数据库列和集合字段是同一份数据的两种写法，
 *   真正做转换的是 src/db/loaders/posts.ts 的 toEntryData()。
 *   字段一旦错位，页面上会表现为某个值变成 undefined，
 *   而不是像类型错误那样当场报出来。
 * ============================================================
 */
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";

/**
 * 【为什么这里没有 users 表】
 * 登录交给 Better Auth 的**无状态模式**（见 src/lib/auth.ts）：
 * 登录状态和 GitHub 身份都存在加密 Cookie 里，服务端验证时不查库。
 * 所以这张表整个不需要了 —— 少一张表、少一份要维护的数据。
 *
 * 代价是没法"立刻踢掉某个会话"（要作废全部登录得改配置里的
 * cookieCache.version 再部署）。个人博客没有这个需求。
 *
 * 如果哪天想记录"谁在什么时候登录过"，再加表也不迟。
 */

/**
 * 文章
 *
 * status 字段用字符串而不是布尔值 `published`：
 *   现在需要区分"草稿"和"已发布"，将来说不定还要"定时发布"、
 *   "已归档"。用字符串扩展时只加一个取值，不用改表结构。
 */
export const posts = pgTable(
  "posts",
  {
    id: serial("id").primaryKey(),

    /**
     * 网址里用的标识，例如 /posts/hello-astro/
     * 必须是唯一的，否则两篇文章会抢同一个地址。
     */
    slug: varchar("slug", { length: 200 }).notNull(),

    title: varchar("title", { length: 200 }).notNull(),
    description: text("description").notNull().default(""),

    /** 正文，Markdown 原文 */
    body: text("body").notNull().default(""),

    /**
     * 标签用 text[] （Postgres 原生数组）而不是单独开一张表。
     *
     * 取舍说明：
     *   独立 tag 表 + 关联表   更规范，能统计、能重命名，但多两张表和一堆 join
     *   text[] 数组           简单直接，够个人博客用
     * 现在选简单的。将来真需要"按标签统计"这类查询时再迁移。
     */
    tags: text("tags").array().notNull().default([]),

    /** draft（草稿）| published（已发布） */
    status: varchar("status", { length: 20 }).notNull().default("draft"),

    /** 是否首页精选 */
    featured: boolean("featured").notNull().default(false),

    /** 所属系列专栏标识（如 webgl-101）；为空表示独立文章 */
    seriesSlug: text("series_slug"),

    /** 系列内排序号（正整数，升序阅读）；为空时按发布时间兜底 */
    seriesOrder: integer("series_order"),

    /** 数字花园成熟度：seedling（种子）| budding（萌芽）| evergreen（常青） */
    stage: text("stage"),

    /** 发布时间。草稿阶段可以为空，发布时必须填；支持填写未来时间实现定时发布 */
    publishedAt: timestamp("published_at", { withTimezone: true }),

    /**
     * 软删除时间（回收站）。
     * NULL 表示正常活跃文章；非空表示已移入回收站，前台不可见且不再占用 slug。
     */
    deletedAt: timestamp("deleted_at", { withTimezone: true }),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),

    /** 每次保存都更新，仅用于展示"最后更新于"，不影响公开列表和订阅排序 */
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  table => [
    // 仅活跃文章的 slug 必须唯一：移入回收站后释放该 slug，避免无法复用旧网址
    uniqueIndex("posts_slug_unique")
      .on(table.slug)
      .where(sql`${table.deletedAt} IS NULL`),

    // 列表页只查未删除的已发布文章并按发布时间倒序，部分索引更小、命中更稳
    index("posts_status_published_at_idx")
      .on(table.status, table.publishedAt)
      .where(sql`${table.deletedAt} IS NULL`),

    // 系列专栏按 series_slug 聚合并按 series_order 升序排列，部分索引跳过独立文章
    index("posts_series_slug_order_idx")
      .on(table.seriesSlug, table.seriesOrder)
      .where(sql`${table.seriesSlug} IS NOT NULL`),

    // 在数据库层兜住合法状态值，避免拼错状态导致文章静默从公开站点消失
    check(
      "posts_status_allowed",
      sql`${table.status} IN ('draft', 'published')`
    ),

    // 在数据库层兜住数字花园成熟度取值，防止任意拼写混入
    check(
      "posts_stage_allowed",
      sql`${table.stage} IS NULL OR ${table.stage} IN ('seedling', 'budding', 'evergreen')`
    ),

    /**
     * 已发布的文章必须有发布时间。
     *
     * 为什么把这个规则交给数据库而不是只写在代码里：
     *   "已发布但没有发布时间"是一份**自相矛盾**的数据。
     *   如果不挡在数据库层，排序时它既排不到前面也排不到后面
     *   （NULL 排序行为反直觉），列表会出现难以复现的错乱。
     *
     *   放在数据库层还有个好处：不管是通过后台、脚本还是手工 SQL
     *   写入，都不可能绕过这条规则。
     *
     * 有了这个约束，查询里就不用再写 "nulls last" 之类的东西了 ——
     * 已发布的文章必然有发布时间。
     */
    check(
      "posts_published_requires_date",
      sql`${table.status} <> 'published' OR ${table.publishedAt} IS NOT NULL`
    ),
  ]
);

/**
 * 文章修订历史快照
 *
 * 每次编辑真正修改了标题、摘要、正文、标签或 slug 时，
 * 把修改前的旧内容存成一条快照，支持后台查看与一键回滚。
 * 文章被彻底删除时通过外键级联清理。
 */
export const postRevisions = pgTable(
  "post_revisions",
  {
    id: serial("id").primaryKey(),
    postId: integer("post_id")
      .notNull()
      .references(() => posts.id, { onDelete: "cascade" }),
    slug: varchar("slug", { length: 200 }).notNull(),
    title: varchar("title", { length: 200 }).notNull(),
    description: text("description").notNull().default(""),
    body: text("body").notNull().default(""),
    tags: text("tags").array().notNull().default([]),
    status: varchar("status", { length: 20 }).notNull().default("draft"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  table => [
    index("post_revisions_post_id_created_at_idx").on(
      table.postId,
      table.createdAt
    ),
  ]
);

/**
 * 说说 / 碎片
 *
 * 有意不设标题字段（降低随手记录门槛），正文支持 Markdown，
 * 按发布时间倒序在 /notes 展示，由 /admin/notes 在线快发与管理。
 */
export const notes = pgTable(
  "notes",
  {
    id: serial("id").primaryKey(),
    /** 说说正文（Markdown） */
    body: text("body").notNull(),
    /** 可选话题标签 */
    tags: text("tags").array().notNull().default([]),
    /** 可选当下心情/状态标签（预设枚举 key 或 ≤24 字短中文） */
    mood: text("mood"),
    /** 发布时间（时间线排序依据） */
    publishedAt: timestamp("published_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  table => [index("notes_published_at_idx").on(table.publishedAt)]
);

/**
 * 文章互动计数（阅读量与点赞）
 *
 * 与 posts 一对一外键关联（彻底删除文章时级联清理），
 * 由客户端异步请求读写，不破坏文章 HTML 的 30 秒 CDN 缓存。
 */
export const postMetrics = pgTable(
  "post_metrics",
  {
    postId: integer("post_id")
      .primaryKey()
      .references(() => posts.id, { onDelete: "cascade" }),
    views: integer("views").notNull().default(0),
    likes: integer("likes").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  table => [
    check(
      "post_metrics_non_negative",
      sql`${table.views} >= 0 AND ${table.likes} >= 0`
    ),
  ]
);

/**
 * 文章互动防刷去重记录（不存任何明文 IP）
 *
 * - kind = 'view'：window_bucket 为 30 分钟时间桶，同访客同文章 30 分钟内仅计一次阅读
 * - kind = 'like'：window_bucket 固定为 0，复合主键保证同访客同文章唯一点赞状态
 */
export const postMetricEvents = pgTable(
  "post_metric_events",
  {
    postId: integer("post_id")
      .notNull()
      .references(() => posts.id, { onDelete: "cascade" }),
    kind: varchar("kind", { length: 10 }).notNull(),
    visitorHash: varchar("visitor_hash", { length: 64 }).notNull(),
    windowBucket: bigint("window_bucket", { mode: "number" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  table => [
    primaryKey({
      columns: [
        table.postId,
        table.kind,
        table.visitorHash,
        table.windowBucket,
      ],
      name: "post_metric_events_pk",
    }),
    index("post_metric_events_kind_created_at_idx").on(
      table.kind,
      table.createdAt
    ),
    check(
      "post_metric_events_kind_allowed",
      sql`${table.kind} IN ('view', 'like')`
    ),
  ]
);

/**
 * 文章双向链接边表（[[slug]] 与站内文章引用）
 *
 * 每条记录表示 source_post_id 的正文引用了目标文章 target_slug，
 * 并缓存一段脱敏后的周边纯文本摘录，供目标文章文末渲染「反向引用」。
 * 源文章彻底删除时通过外键级联清理；保存文章时由单条 PostgreSQL CTE 原子刷新。
 */
export const postLinks = pgTable(
  "post_links",
  {
    sourcePostId: integer("source_post_id")
      .notNull()
      .references(() => posts.id, { onDelete: "cascade" }),
    targetSlug: text("target_slug").notNull(),
    contextSnippet: text("context_snippet").notNull().default(""),
  },
  table => [
    primaryKey({
      columns: [table.sourcePostId, table.targetSlug],
      name: "post_links_pk",
    }),
    index("post_links_target_slug_idx").on(table.targetSlug),
  ]
);

/** 从表定义推导出的行类型，供仓库函数使用 */
export type PostRow = typeof posts.$inferSelect;
export type NewPost = typeof posts.$inferInsert;
export type PostRevisionRow = typeof postRevisions.$inferSelect;
export type NewPostRevision = typeof postRevisions.$inferInsert;
export type NoteRow = typeof notes.$inferSelect;
export type NewNote = typeof notes.$inferInsert;
export type PostMetricRow = typeof postMetrics.$inferSelect;
export type PostLinkRow = typeof postLinks.$inferSelect;
export type NewPostLink = typeof postLinks.$inferInsert;

/** 文章状态的可选值 */
export const POST_STATUS = {
  draft: "draft",
  published: "published",
} as const;

export type PostStatus = (typeof POST_STATUS)[keyof typeof POST_STATUS];

/** 文章成长阶段（数字花园成熟度）的可选值 */
export const POST_STAGE = {
  seedling: "seedling",
  budding: "budding",
  evergreen: "evergreen",
} as const;

export type PostStage = (typeof POST_STAGE)[keyof typeof POST_STAGE];
