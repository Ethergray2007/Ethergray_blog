/**
 * 实时活体状态存储层（Netlify Blobs + 本地开发降级 + 内存测试实现）
 * ============================================================
 * 【为什么用 Netlify Blobs 而不是 Neon PostgreSQL】
 *   1. 全站页面通过客户端异步读取 /api/public/presence，走 Blobs 零 Neon 冷启动，
 *      既不消耗数据库连接，也不会破坏页面的 30 秒 CDN 缓存。
 *   2. 实时状态是单键覆盖写（current），天然适合轻量 KV 对象存储。
 *   3. 生产环境使用站点级强一致 store，预览环境使用部署级 store，严格隔离。
 *
 * 想删掉这个功能？
 *   1. 删掉本文件与 src/components/LivePresence.astro
 *   2. 删掉 src/pages/api/_routes/presence.ts，并从 index.ts / context.ts 移除挂载
 *   3. 删掉 src/pages/admin/status/ 与 scripts/presence-reporter.ts
 *   4. 从首页（src/pages/index.astro）和个人主页（src/pages/profile.astro）删掉 <LivePresence />
 * ============================================================
 */
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

import { getDeployStore, getStore } from "@netlify/blobs";

/** 允许的状态枚举（用于语义色区分与多语言文案映射） */
export const PRESENCE_STATUSES = [
  "online",
  "coding",
  "shader",
  "watching",
  "listening",
  "reading",
  "away",
  "sleeping",
  "offline",
] as const;

export type PresenceStatus = (typeof PRESENCE_STATUSES)[number];

export const DEFAULT_PRESENCE_TTL_MINUTES = 30;
export const MIN_PRESENCE_TTL_MINUTES = 1;
export const MAX_PRESENCE_TTL_MINUTES = 1440;
export const PRESENCE_ACTIVITY_MAX_LENGTH = 48;
export const PRESENCE_DETAIL_MAX_LENGTH = 120;

/** 持久化存储的单键 JSON 结构 */
export type PresenceRecord = {
  status: PresenceStatus;
  activity: string;
  detail: string;
  updatedAt: string;
  ttlMinutes: number;
};

/** 对外公开的脱敏实时状态（含 TTL 自动过期计算结果） */
export type PublicPresence = {
  online: boolean;
  status: PresenceStatus;
  activity: string;
  detail: string;
  updatedAt: string | null;
  ttlMinutes: number;
  expired: boolean;
};

export type PresenceStore = {
  get(): Promise<PresenceRecord | null>;
  put(record: PresenceRecord): Promise<void>;
  delete(): Promise<void>;
};

const STORE_NAME = "blog-presence";
const RECORD_KEY = "current";
const LOCAL_FALLBACK_FILE = path.resolve(
  ".netlify",
  "local-blobs",
  STORE_NAME,
  `${RECORD_KEY}.json`
);

const STATUS_SET = new Set<string>(PRESENCE_STATUSES);

/** 去除不可见控制字符并截断，避免异常换行或脏字符进入状态徽章 */
export function sanitizePresenceText(raw: string, maxLength: number): string {
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return [...cleaned].slice(0, maxLength).join("");
}

/** 把 ttlMinutes 规整到合法整数区间 */
export function normalizePresenceTtl(ttlMinutes?: number): number {
  if (
    typeof ttlMinutes !== "number" ||
    !Number.isFinite(ttlMinutes) ||
    !Number.isInteger(ttlMinutes)
  ) {
    return DEFAULT_PRESENCE_TTL_MINUTES;
  }
  return Math.min(
    MAX_PRESENCE_TTL_MINUTES,
    Math.max(MIN_PRESENCE_TTL_MINUTES, ttlMinutes)
  );
}

/** 校验并规整从存储读出的原始 JSON；数据损坏时返回 null 而不是抛 500 */
export function parsePresenceRecord(raw: unknown): PresenceRecord | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }

  const candidate = raw as Record<string, unknown>;
  if (
    typeof candidate.status !== "string" ||
    !STATUS_SET.has(candidate.status)
  ) {
    return null;
  }

  const updatedAt =
    typeof candidate.updatedAt === "string" ? candidate.updatedAt.trim() : "";
  if (!updatedAt || Number.isNaN(Date.parse(updatedAt))) {
    return null;
  }

  const activity =
    typeof candidate.activity === "string"
      ? sanitizePresenceText(candidate.activity, PRESENCE_ACTIVITY_MAX_LENGTH)
      : "";
  const detail =
    typeof candidate.detail === "string"
      ? sanitizePresenceText(candidate.detail, PRESENCE_DETAIL_MAX_LENGTH)
      : "";

  const ttlRaw =
    typeof candidate.ttlMinutes === "number"
      ? Math.round(candidate.ttlMinutes)
      : DEFAULT_PRESENCE_TTL_MINUTES;

  return {
    status: candidate.status as PresenceStatus,
    activity,
    detail,
    updatedAt,
    ttlMinutes: normalizePresenceTtl(ttlRaw),
  };
}

/**
 * 纯函数：把持久化的状态记录计算成公开展示态。
 *
 * 【为什么超过 ttlMinutes 要清空 activity / detail】
 * 上报脚本可能在电脑合盖后不再发心跳。超过 TTL 自动回落为离线并隐藏陈旧活动文案，
 * 避免凌晨四点还在页面上挂着六小时前的「正在写 Shader」。
 */
export function resolvePublicPresence(
  record: PresenceRecord | null,
  nowMs = Date.now()
): PublicPresence {
  if (!record) {
    return {
      online: false,
      status: "offline",
      activity: "",
      detail: "",
      updatedAt: null,
      ttlMinutes: DEFAULT_PRESENCE_TTL_MINUTES,
      expired: false,
    };
  }

  const ttlMinutes = normalizePresenceTtl(record.ttlMinutes);
  const updatedMs = Date.parse(record.updatedAt);
  const expired =
    Number.isNaN(updatedMs) || nowMs - updatedMs > ttlMinutes * 60_000;

  if (expired) {
    return {
      online: false,
      status: "offline",
      activity: "",
      detail: "",
      updatedAt: Number.isNaN(updatedMs) ? null : record.updatedAt,
      ttlMinutes,
      expired: true,
    };
  }

  const online = record.status !== "offline" && record.status !== "sleeping";
  return {
    online,
    status: record.status,
    activity: record.activity,
    detail: record.detail,
    updatedAt: record.updatedAt,
    ttlMinutes,
    expired: false,
  };
}

/** 检测当前进程是否处于 Netlify Blobs 运行时 */
function hasNetlifyBlobsRuntime(): boolean {
  return Boolean(
    process.env.NETLIFY_BLOBS_CONTEXT ||
    process.env.NETLIFY_LOCAL ||
    (process.env.NETLIFY && process.env.SITE_ID)
  );
}

/** 生产与预览环境严格隔离，避免预览分支覆盖生产在线状态 */
function openNetlifyBlobStore() {
  if (process.env.CONTEXT === "production") {
    return getStore({ name: STORE_NAME, consistency: "strong" });
  }
  return getDeployStore(STORE_NAME);
}

/** 本地开发兜底：写入 .netlify/local-blobs/blog-presence/current.json */
export function createLocalDiskPresenceStore(
  filePath = LOCAL_FALLBACK_FILE
): PresenceStore {
  return {
    async get() {
      try {
        const text = await readFile(filePath, "utf8");
        return parsePresenceRecord(JSON.parse(text));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
          return null;
        }
        return null;
      }
    },
    async put(record) {
      await mkdir(path.dirname(filePath), { recursive: true });
      await writeFile(filePath, JSON.stringify(record, null, 2), "utf8");
    },
    async delete() {
      await unlink(filePath).catch(() => undefined);
    },
  };
}

/** Netlify Blobs 生产 / 预览实现 */
function createNetlifyPresenceStore(): PresenceStore {
  return {
    async get() {
      const store = openNetlifyBlobStore();
      // 用 getWithMetadata({ type: "text" })：@netlify/blobs 的 get() 首条重载把无参调用误标成 ArrayBuffer，
      // 而 getWithMetadata 的 text 重载准确声明了 `{ data: string } | null`
      const entry = await store.getWithMetadata(RECORD_KEY, { type: "text" });
      if (entry === null) return null;
      try {
        return parsePresenceRecord(JSON.parse(entry.data));
      } catch {
        return null;
      }
    },
    async put(record) {
      const store = openNetlifyBlobStore();
      await store.set(RECORD_KEY, JSON.stringify(record));
    },
    async delete() {
      const store = openNetlifyBlobStore();
      await store.delete(RECORD_KEY);
    },
  };
}

/** 单元测试用纯内存实现，零磁盘、零网络 */
export function createMemoryPresenceStore(
  initial: PresenceRecord | null = null
): PresenceStore {
  let current: PresenceRecord | null = initial ? { ...initial } : null;

  return {
    async get() {
      return current ? { ...current } : null;
    },
    async put(record) {
      current = { ...record };
    },
    async delete() {
      current = null;
    },
  };
}

let cachedDefaultStore: PresenceStore | undefined;

export function getDefaultPresenceStore(): PresenceStore {
  cachedDefaultStore ??= hasNetlifyBlobsRuntime()
    ? createNetlifyPresenceStore()
    : createLocalDiskPresenceStore();
  return cachedDefaultStore;
}
