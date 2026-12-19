/**
 * 请求数据校验
 * ============================================================
 * 用 typebox 定义校验规则 —— 它正是 Elysia 内部使用的库，
 * 并已在 package.json 中显式声明为直接依赖，不再借道传递依赖。
 *
 * 【为什么不用 Elysia 的 `body: t.Object(...)`】
 * 因为那样校验会发生在**处理函数之前**，导致一个问题：
 *   未登录的人提交一份缺字段的数据，会先收到 422「字段不对」，
 *   而不是 401「请先登录」。
 *   这既不符合语义，也泄露了"这个接口需要哪些字段"。
 *
 * 现在校验放在处理函数内部、鉴权之后执行：
 *   未登录 → 401（一个字的业务信息都不透露）
 *   已登录但数据不对 → 422（这时才告诉他哪里错了）
 * ============================================================
 */
import { Type, type Static, type TSchema } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";

/** 正文最大字符数（约 50 万字符，防误传巨型文本拖垮请求与渲染内存） */
export const POST_BODY_MAX_LENGTH = 500_000;

/** 系列专栏 slug 最大长度 */
export const SERIES_SLUG_MAX_LENGTH = 100;

/** 说说心情/状态标签最大字符数 */
export const NOTE_MOOD_MAX_LENGTH = 24;

/* ------------------------------------------------------------------
 * 新建文章：标题必填（且不能是纯空白）
 * ----------------------------------------------------------------- */
export const createPostSchema = Type.Object({
  title: Type.String({ minLength: 1, maxLength: 200, pattern: "\\S" }),
  description: Type.Optional(Type.String({ maxLength: 500 })),
  body: Type.Optional(Type.String({ maxLength: POST_BODY_MAX_LENGTH })),
  tags: Type.Optional(
    Type.Array(Type.String({ maxLength: 50 }), { maxItems: 20 })
  ),
  status: Type.Optional(
    Type.Union([Type.Literal("draft"), Type.Literal("published")])
  ),
  featured: Type.Optional(Type.Boolean()),
  slug: Type.Optional(Type.String({ maxLength: 200 })),
  /** 所属系列专栏标识（slug）；传 null 或空串表示独立文章 */
  seriesSlug: Type.Optional(
    Type.Union([
      Type.String({ maxLength: SERIES_SLUG_MAX_LENGTH }),
      Type.Null(),
    ])
  ),
  /** 系列内排序序号（正整数）；传 null 表示取消序号 */
  seriesOrder: Type.Optional(
    Type.Union([Type.Integer({ minimum: 1, maximum: 99999 }), Type.Null()])
  ),
  /** 数字花园成熟度；传 null 或空串表示未设置 */
  stage: Type.Optional(
    Type.Union([
      Type.Literal("seedling"),
      Type.Literal("budding"),
      Type.Literal("evergreen"),
      Type.Literal(""),
      Type.Null(),
    ])
  ),
  /** 可选发布时间（ISO 8601 字符串，支持定时发布；传 null 或空串表示不指定） */
  publishedAt: Type.Optional(
    Type.Union([Type.String({ maxLength: 64 }), Type.Null()])
  ),
});

export type CreatePostBody = Static<typeof createPostSchema>;

/* ------------------------------------------------------------------
 * 修改文章：全部字段可选
 *
 * 用 Type.Partial 从新建的规则推导出来，而不是重抄一遍 ——
 * 以后改字段时只改一处，两边不会不一致。
 * ----------------------------------------------------------------- */
export const updatePostSchema = Type.Partial(createPostSchema);

export type UpdatePostBody = Static<typeof updatePostSchema>;

/** 从回收站恢复文章时的可选请求体（允许换新 slug 解决冲突） */
export const restorePostSchema = Type.Object({
  slug: Type.Optional(Type.String({ maxLength: 200 })),
});

export type RestorePostBody = Static<typeof restorePostSchema>;

/** 后台实时预览 Markdown 请求体 */
export const previewPostSchema = Type.Object({
  body: Type.String({ maxLength: POST_BODY_MAX_LENGTH }),
});

export type PreviewPostBody = Static<typeof previewPostSchema>;

/** 说说正文最大字符数（说说偏向碎片记录，上限 20,000 字足够宽裕） */
export const NOTE_BODY_MAX_LENGTH = 20_000;

export const createNoteSchema = Type.Object({
  body: Type.String({
    minLength: 1,
    maxLength: NOTE_BODY_MAX_LENGTH,
    pattern: "\\S",
  }),
  tags: Type.Optional(
    Type.Array(Type.String({ maxLength: 50 }), { maxItems: 10 })
  ),
  /** 可选心情/状态标签（预设枚举 key 或短中文，上限 24 字符） */
  mood: Type.Optional(
    Type.Union([Type.String({ maxLength: NOTE_MOOD_MAX_LENGTH }), Type.Null()])
  ),
  publishedAt: Type.Optional(
    Type.Union([Type.String({ maxLength: 64 }), Type.Null()])
  ),
});

export type CreateNoteBody = Static<typeof createNoteSchema>;
export const updateNoteSchema = Type.Partial(createNoteSchema);
export type UpdateNoteBody = Static<typeof updateNoteSchema>;

/* ------------------------------------------------------------------
 * 校验工具
 * ----------------------------------------------------------------- */

/**
 * 判断是不是"普通的对象"。
 *
 * JSON.parse("null")、JSON.parse("[1,2]")、JSON.parse('"abc"')
 * 都是合法的 JSON，但都不是我们期望的请求体。
 */
export function isPlainObject(
  value: unknown
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 取得请求体（已解析成对象）。
 *
 * 【为什么要写成"优先用 ctx.body"】
 * Elysia 在 Astro 运行时里看到 content-type: application/json 会自动解析
 * 并放进 ctx.body，同时把 request.bodyUsed 标为 true。
 * 如果 body 已被消耗但 preParsedBody 却是 undefined（例如上层丢弃了流），
 * 不能再静默伪装成 `{}`，必须显式返回错误。
 */
export async function readJsonBody(
  request: Request,
  preParsedBody?: unknown,
  options: { allowEmpty?: boolean } = {}
): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> {
  const { allowEmpty = false } = options;

  // 情况一：body 已经被上层读过了
  if (request.bodyUsed) {
    if (preParsedBody === undefined) {
      return allowEmpty
        ? { ok: true, data: {} }
        : { ok: false, error: "请求体缺失或已被读取，请重新提交。" };
    }

    return { ok: true, data: preParsedBody };
  }

  // 情况二：还没读过，自己读
  const text = await request.text();

  if (text.trim().length === 0) {
    return allowEmpty
      ? { ok: true, data: {} }
      : { ok: false, error: "请求体不能为空。" };
  }

  try {
    return { ok: true, data: JSON.parse(text) };
  } catch {
    return { ok: false, error: "请求体不是合法的 JSON。" };
  }
}

/**
 * 校验数据并返回判别联合，调用方无需再写 `as` 类型断言。
 */
export function validate<T extends TSchema>(
  schema: T,
  data: unknown
): { ok: true; data: Static<T> } | { ok: false; error: string } {
  if (!isPlainObject(data)) {
    return { ok: false, error: "请求体必须是一个 JSON 对象。" };
  }

  if (Value.Check(schema, data)) {
    return { ok: true, data };
  }

  const problems = [...Value.Errors(schema, data)]
    .slice(0, 3)
    .map(error => `${error.path || "/"} ${error.message}`);

  return { ok: false, error: `提交的数据格式不对：${problems.join("；")}` };
}

/** 解析并校验可选的 publishedAt 字符串 */
export function parseOptionalDate(
  raw: string | null | undefined
): { ok: true; value: Date | null | undefined } | { ok: false; error: string } {
  if (raw === undefined) {
    return { ok: true, value: undefined };
  }

  if (raw === null || raw.trim().length === 0) {
    return { ok: true, value: null };
  }

  const parsed = new Date(raw);

  if (Number.isNaN(parsed.getTime())) {
    return { ok: false, error: "发布时间格式不正确，请重新选择日期时间。" };
  }

  return { ok: true, value: parsed };
}

/** 规范化可选的数字花园成熟度取值（空串与 null 统一转为 null） */
export function normalizeOptionalStage(
  raw: "seedling" | "budding" | "evergreen" | "" | null | undefined
): "seedling" | "budding" | "evergreen" | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || raw === "") return null;
  return raw;
}

/** 解析并规范化可选的说说心情标签（空串与 null 统一转为 null，按码点限制长度） */
export function parseOptionalMood(
  raw: string | null | undefined
):
  | { ok: true; value: string | null | undefined }
  | { ok: false; error: string } {
  if (raw === undefined) {
    return { ok: true, value: undefined };
  }

  if (raw === null) {
    return { ok: true, value: null };
  }

  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: true, value: null };
  }

  if (Array.from(trimmed).length > NOTE_MOOD_MAX_LENGTH) {
    return {
      ok: false,
      error: `心情标签最多 ${NOTE_MOOD_MAX_LENGTH} 个字符。`,
    };
  }

  return { ok: true, value: trimmed };
}
