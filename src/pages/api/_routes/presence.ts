/**
 * 实时活体状态与 /now 近况路由
 * ============================================================
 * GET /api/public/presence   公开读取脱敏后的实时在线状态（Cache-Control: no-store）
 * PUT /api/presence          更新实时状态（支持 /admin 会话 或 Authorization: Bearer <PRESENCE_API_TOKEN>）
 * GET /api/now               读取当前 /now 近况数据（未写入过则返回 2026-12 默认近况）
 * PUT /api/now               保存 /now 近况分组（仅 /admin 登录态可写，不接受 Bearer Token）
 *
 * 安全边界：
 *   1. PUT 接口全部在读取与校验请求体之前先鉴权，确保 401 优先于 422。
 *   2. Bearer Token 校验先做 SHA-256 等长摘要再使用 crypto.timingSafeEqual，
 *      既防时序攻击，也避免不同长度触发 RangeError 或泄露密钥长度。
 *   3. 严格限制各文本字段长度与分组/条目上限，防止滥用写入大对象。
 *
 * 想删掉这个模块？
 *   1. 删掉本文件、src/lib/presenceStore.ts 与 src/lib/nowStore.ts
 *   2. 移除 src/pages/api/_routes/index.ts 与 context.ts 中的挂载
 * ============================================================
 */
import { createHash, timingSafeEqual } from "node:crypto";

import { Type } from "@sinclair/typebox";
import { Elysia } from "elysia";

import { API_ERROR } from "../../../lib/api-errors.ts";
import {
  formatIsoDateDay,
  getEffectiveNowData,
  NOW_ITEM_LABEL_MAX_LENGTH,
  NOW_ITEM_TEXT_MAX_LENGTH,
  NOW_MAX_ITEMS_PER_SECTION,
  NOW_MAX_SECTIONS,
  NOW_SECTION_TITLE_MAX_LENGTH,
  parseNowData,
} from "../../../lib/nowStore.ts";
import {
  DEFAULT_PRESENCE_TTL_MINUTES,
  MAX_PRESENCE_TTL_MINUTES,
  MIN_PRESENCE_TTL_MINUTES,
  PRESENCE_ACTIVITY_MAX_LENGTH,
  PRESENCE_DETAIL_MAX_LENGTH,
  PRESENCE_STATUSES,
  resolvePublicPresence,
  sanitizePresenceText,
  type PresenceRecord,
  type PresenceStatus,
} from "../../../lib/presenceStore.ts";

import {
  resolveUserFromSession,
  unauthorized,
  type ResolveUser,
} from "./auth.ts";
import { asContext, type ApiContext } from "./context.ts";
import { readJsonBody, validate } from "./validation.ts";

const updatePresenceSchema = Type.Object({
  status: Type.Union(PRESENCE_STATUSES.map(item => Type.Literal(item))),
  activity: Type.Optional(
    Type.String({ maxLength: PRESENCE_ACTIVITY_MAX_LENGTH })
  ),
  detail: Type.Optional(Type.String({ maxLength: PRESENCE_DETAIL_MAX_LENGTH })),
  ttlMinutes: Type.Optional(
    Type.Integer({
      minimum: MIN_PRESENCE_TTL_MINUTES,
      maximum: MAX_PRESENCE_TTL_MINUTES,
    })
  ),
});

const nowItemSchema = Type.Object({
  label: Type.Optional(Type.String({ maxLength: NOW_ITEM_LABEL_MAX_LENGTH })),
  text: Type.String({
    minLength: 1,
    maxLength: NOW_ITEM_TEXT_MAX_LENGTH,
    pattern: "\\S",
  }),
});

const nowSectionSchema = Type.Object({
  title: Type.String({
    minLength: 1,
    maxLength: NOW_SECTION_TITLE_MAX_LENGTH,
    pattern: "\\S",
  }),
  items: Type.Array(nowItemSchema, {
    minItems: 1,
    maxItems: NOW_MAX_ITEMS_PER_SECTION,
  }),
});

const updateNowSchema = Type.Object({
  updatedAt: Type.Optional(Type.String({ maxLength: 32 })),
  sections: Type.Array(nowSectionSchema, {
    minItems: 1,
    maxItems: NOW_MAX_SECTIONS,
  }),
});

export type PresenceRouteOptions = {
  /** 可选时钟注入，便于离线单元测试验证 TTL 过期回落 */
  now?: () => number;
  /** 可选令牌读取函数，默认读取环境变量 PRESENCE_API_TOKEN */
  getPresenceToken?: () => string | undefined;
};

/** 使用等长哈希 + timingSafeEqual 校验 Bearer Token，杜绝空串匹配与长度侧信道 */
export function verifyPresenceBearerToken(
  request: Request,
  expectedToken: string | undefined
): boolean {
  const expected = expectedToken?.trim() ?? "";
  if (expected.length === 0) {
    return false;
  }

  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match) {
    return false;
  }

  const provided = match[1]!.trim();
  if (provided.length === 0) {
    return false;
  }

  const expectedDigest = createHash("sha256").update(expected, "utf8").digest();
  const providedDigest = createHash("sha256").update(provided, "utf8").digest();
  return timingSafeEqual(expectedDigest, providedDigest);
}

/** 校验可选 updatedAt 日期字段，留空则自动使用当天东八区日期 */
function resolveNowUpdatedAt(
  raw: string | undefined,
  nowMs: number
): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) {
    return { ok: true, value: formatIsoDateDay(new Date(nowMs)) };
  }

  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const parsed = Date.parse(`${trimmed}T00:00:00Z`);
    if (!Number.isNaN(parsed)) {
      return { ok: true, value: trimmed };
    }
  } else if (!Number.isNaN(Date.parse(trimmed))) {
    return { ok: true, value: trimmed };
  }

  return { ok: false, error: "更新日期格式不正确，请使用 YYYY-MM-DD 格式。" };
}

export function presenceRoutes(
  resolveUser: ResolveUser = resolveUserFromSession,
  options: PresenceRouteOptions = {}
) {
  const getNowMs = options.now ?? (() => Date.now());
  const getToken =
    options.getPresenceToken ?? (() => process.env.PRESENCE_API_TOKEN);

  async function canWritePresence(ctx: ApiContext): Promise<boolean> {
    if (verifyPresenceBearerToken(ctx.request, getToken())) {
      return true;
    }
    const user = await resolveUser(ctx);
    return user !== null;
  }

  return (
    new Elysia({ name: "presence" })
      /** 公开脱敏实时状态：永不被 CDN 缓存 */
      .get("/public/presence", async rawCtx => {
        const { presenceStore, set } = asContext(rawCtx);
        set.headers["cache-control"] = "no-store";

        const record = await presenceStore.get();
        return resolvePublicPresence(record, getNowMs());
      })

      /** 更新实时状态：支持 /admin 会话或 PRESENCE_API_TOKEN 双鉴权 */
      .put("/presence", async rawCtx => {
        const ctx = asContext(rawCtx);
        ctx.set.headers["cache-control"] = "no-store";

        if (!(await canWritePresence(ctx))) {
          return unauthorized();
        }

        const { presenceStore, request, set } = ctx;
        const parsed = await readJsonBody(request, ctx.body);
        if (!parsed.ok) {
          set.status = 400;
          return { error: parsed.error, code: API_ERROR.badRequest };
        }

        const validated = validate(updatePresenceSchema, parsed.data);
        if (!validated.ok) {
          set.status = 422;
          return { error: validated.error, code: API_ERROR.badRequest };
        }

        const nowMs = getNowMs();
        const record: PresenceRecord = {
          status: validated.data.status as PresenceStatus,
          activity: sanitizePresenceText(
            validated.data.activity ?? "",
            PRESENCE_ACTIVITY_MAX_LENGTH
          ),
          detail: sanitizePresenceText(
            validated.data.detail ?? "",
            PRESENCE_DETAIL_MAX_LENGTH
          ),
          updatedAt: new Date(nowMs).toISOString(),
          ttlMinutes: validated.data.ttlMinutes ?? DEFAULT_PRESENCE_TTL_MINUTES,
        };

        await presenceStore.put(record);
        return {
          presence: resolvePublicPresence(record, nowMs),
          record,
        };
      })

      /** 读取当前生效的 /now 近况（未持久化时返回 2026-12 默认近况） */
      .get("/now", async rawCtx => {
        const { nowStore, set } = asContext(rawCtx);
        set.headers["cache-control"] = "no-store";

        const { data, isDefault } = await getEffectiveNowData(nowStore);
        return {
          updatedAt: data.updatedAt,
          sections: data.sections,
          isDefault,
        };
      })

      /** 保存 /now 近况分组：仅 /admin 登录态可写，不接受 Bearer Token */
      .put("/now", async rawCtx => {
        const ctx = asContext(rawCtx);
        ctx.set.headers["cache-control"] = "no-store";

        const user = await resolveUser(ctx);
        if (!user) {
          return unauthorized();
        }

        const { nowStore, request, set } = ctx;
        const parsed = await readJsonBody(request, ctx.body);
        if (!parsed.ok) {
          set.status = 400;
          return { error: parsed.error, code: API_ERROR.badRequest };
        }

        const validated = validate(updateNowSchema, parsed.data);
        if (!validated.ok) {
          set.status = 422;
          return { error: validated.error, code: API_ERROR.badRequest };
        }

        const dateResult = resolveNowUpdatedAt(
          validated.data.updatedAt,
          getNowMs()
        );
        if (!dateResult.ok) {
          set.status = 422;
          return { error: dateResult.error, code: API_ERROR.badRequest };
        }

        const normalized = parseNowData({
          updatedAt: dateResult.value,
          sections: validated.data.sections,
        });
        if (!normalized) {
          set.status = 422;
          return {
            error: "至少需要保留一个有效分组和一条非空内容。",
            code: API_ERROR.badRequest,
          };
        }

        await nowStore.put(normalized);
        return {
          updatedAt: normalized.updatedAt,
          sections: normalized.sections,
          isDefault: false,
        };
      })
  );
}
