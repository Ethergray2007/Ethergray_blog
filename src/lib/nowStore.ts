/**
 * /now 近况数据存储层（Netlify Blobs + 本地开发降级 + 内存测试实现）
 * ============================================================
 * 把原本写死在 src/pages/now.astro 里的近况迁入 Netlify Blobs 单键 JSON，
 * 博主在 /admin/status 在线保存后，/now 与 /profile 最多 30 秒即可同步更新，
 * 不必为改一行近况提交代码或触发整站重建。
 *
 * 当存储尚未写入时，自动回落为准确反映当前 2026-12 架构的默认近况数据。
 *
 * 想删掉这个功能？
 *   1. 删掉本文件与 src/pages/admin/status/
 *   2. 移除 src/pages/api/_routes/presence.ts 里的 /now 路由
 *   3. 把 src/pages/now.astro 与 src/pages/profile.astro 改回静态内容
 * ============================================================
 */
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

import { getDeployStore, getStore } from "@netlify/blobs";

export const NOW_MAX_SECTIONS = 10;
export const NOW_MAX_ITEMS_PER_SECTION = 20;
export const NOW_SECTION_TITLE_MAX_LENGTH = 40;
export const NOW_ITEM_LABEL_MAX_LENGTH = 40;
export const NOW_ITEM_TEXT_MAX_LENGTH = 300;

export type NowItem = {
  /** 可选条目标签（例如「软件渲染器」）；留空时按纯句子展示 */
  label?: string;
  /** 条目正文 */
  text: string;
};

export type NowSection = {
  title: string;
  items: NowItem[];
};

export type NowData = {
  /** 最近更新日期（推荐 YYYY-MM-DD） */
  updatedAt: string;
  sections: NowSection[];
};

export type NowHighlight = {
  sectionTitle: string;
  label?: string;
  text: string;
};

export type NowStore = {
  get(): Promise<NowData | null>;
  put(data: NowData): Promise<void>;
  delete(): Promise<void>;
};

const STORE_NAME = "blog-now";
const RECORD_KEY = "current";
const LOCAL_FALLBACK_FILE = path.resolve(
  ".netlify",
  "local-blobs",
  STORE_NAME,
  `${RECORD_KEY}.json`
);

const DEFAULT_NOW_DATA: NowData = {
  updatedAt: "2026-12-19",
  sections: [
    {
      title: "在做",
      items: [
        {
          label: "Ethergray Blog",
          text: "完成了动静结合架构升级：文章与说说迁入 Neon PostgreSQL 动态发布，后台接入 GitHub OAuth、图床、实时预览、修订历史，以及实时在线状态与 /now 在线编辑。",
        },
        {
          label: "软件渲染器",
          text: "用 C++ 从零搭建光栅化管线，一步步拆解模型/视图/投影变换、背面剔除、深度缓冲与基础着色。",
        },
      ],
    },
    {
      title: "在学",
      items: [
        {
          label: "计算机图形学与 Shader",
          text: "在 OpenGL 和 GLSL 里做小型实时渲染实验，把线性代数与光照方程真正跑成画面。",
        },
        {
          label: "TypeScript 与全栈工程",
          text: "拿这个博客当真实练兵场，打磨 Astro 7、Elysia、Drizzle ORM、Netlify Blobs 与离线自动化测试。",
        },
        {
          label: "算法与底层基础",
          text: "长期主线，保持手感，不急于求成也不打算停。",
        },
      ],
    },
    {
      title: "在看与日常",
      items: [
        {
          label: "追番与二次元",
          text: "写代码之余继续追新番、补经典老番，在首页和说说里留住喜欢的片段。",
        },
        {
          label: "碎片沉淀",
          text: "先用说说把零散灵感记下来，沉淀清楚后再整理成完整文章。",
        },
      ],
    },
    {
      title: "这个网站",
      items: [
        {
          label: "动静结合",
          text: "友链、项目与致谢页构建期预渲染；文章、说说、近况与搜索实时读取 Neon 与 Netlify Blobs，并配 30 秒边缘缓存。",
        },
        {
          label: "互动与克制",
          text: "文章已接入阅读量、点赞与 Giscus 评论；没有广告与第三方追踪脚本，源码在 GitHub 上公开。",
        },
      ],
    },
  ],
};

/** 返回一份独立深拷贝，避免调用方意外修改默认常量 */
export function getDefaultNowData(): NowData {
  return {
    updatedAt: DEFAULT_NOW_DATA.updatedAt,
    sections: DEFAULT_NOW_DATA.sections.map(section => ({
      title: section.title,
      items: section.items.map(item =>
        item.label
          ? { label: item.label, text: item.text }
          : { text: item.text }
      ),
    })),
  };
}

/** 取得 YYYY-MM-DD 形式的默认日期字符串（按东八区展示习惯） */
export function formatIsoDateDay(date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const year = parts.find(p => p.type === "year")?.value ?? "2026";
  const month = parts.find(p => p.type === "month")?.value ?? "12";
  const day = parts.find(p => p.type === "day")?.value ?? "19";
  return `${year}-${month}-${day}`;
}

function cleanLine(raw: string, maxLength: number): string {
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return [...cleaned].slice(0, maxLength).join("");
}

/** 校验并规整 NowData 结构；脏数据返回 null，交由上层安全回落默认近况 */
export function parseNowData(raw: unknown): NowData | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }

  const candidate = raw as Record<string, unknown>;
  const updatedAtRaw =
    typeof candidate.updatedAt === "string" ? candidate.updatedAt.trim() : "";
  if (!updatedAtRaw || updatedAtRaw.length > 32) {
    return null;
  }

  if (!Array.isArray(candidate.sections) || candidate.sections.length === 0) {
    return null;
  }

  const sections: NowSection[] = [];
  for (const rawSection of candidate.sections.slice(0, NOW_MAX_SECTIONS)) {
    if (
      !rawSection ||
      typeof rawSection !== "object" ||
      Array.isArray(rawSection)
    ) {
      continue;
    }
    const sectionObj = rawSection as Record<string, unknown>;
    const title =
      typeof sectionObj.title === "string"
        ? cleanLine(sectionObj.title, NOW_SECTION_TITLE_MAX_LENGTH)
        : "";
    if (!title || !Array.isArray(sectionObj.items)) {
      continue;
    }

    const items: NowItem[] = [];
    for (const rawItem of sectionObj.items.slice(
      0,
      NOW_MAX_ITEMS_PER_SECTION
    )) {
      if (typeof rawItem === "string") {
        const text = cleanLine(rawItem, NOW_ITEM_TEXT_MAX_LENGTH);
        if (text) items.push({ text });
        continue;
      }
      if (!rawItem || typeof rawItem !== "object" || Array.isArray(rawItem)) {
        continue;
      }
      const itemObj = rawItem as Record<string, unknown>;
      const text =
        typeof itemObj.text === "string"
          ? cleanLine(itemObj.text, NOW_ITEM_TEXT_MAX_LENGTH)
          : "";
      if (!text) continue;
      const label =
        typeof itemObj.label === "string"
          ? cleanLine(itemObj.label, NOW_ITEM_LABEL_MAX_LENGTH)
          : "";
      items.push(label ? { label, text } : { text });
    }

    if (items.length > 0) {
      sections.push({ title, items });
    }
  }

  if (sections.length === 0) {
    return null;
  }

  return {
    updatedAt: updatedAtRaw,
    sections,
  };
}

/** 从近况分组中提取若干条精选摘要，供 /profile「此刻在做」展示 */
export function extractNowHighlights(
  data: NowData,
  maxItems = 4
): NowHighlight[] {
  const result: NowHighlight[] = [];
  for (const section of data.sections) {
    for (const item of section.items) {
      result.push({
        sectionTitle: section.title,
        ...(item.label ? { label: item.label } : {}),
        text: item.text,
      });
      if (result.length >= maxItems) {
        return result;
      }
    }
  }
  return result;
}

/** 按 locale 格式化 updatedAt（兼容 YYYY-MM-DD 与 ISO 时间戳） */
export function formatNowUpdatedAt(updatedAt: string, locale: string): string {
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(updatedAt.trim());
  if (dateOnly) {
    const [, year, month, day] = dateOnly;
    if (locale === "zh") {
      return `${year}年${Number(month)}月${Number(day)}日`;
    }
    const parsed = new Date(`${year}-${month}-${day}T00:00:00Z`);
    if (!Number.isNaN(parsed.getTime())) {
      return new Intl.DateTimeFormat("en", {
        dateStyle: "long",
        timeZone: "UTC",
      }).format(parsed);
    }
  }

  const parsed = new Date(updatedAt);
  if (Number.isNaN(parsed.getTime())) {
    return updatedAt;
  }

  return locale === "zh"
    ? new Intl.DateTimeFormat("zh-CN", {
        year: "numeric",
        month: "long",
        day: "numeric",
        timeZone: "Asia/Shanghai",
      }).format(parsed)
    : new Intl.DateTimeFormat("en", {
        dateStyle: "long",
        timeZone: "Asia/Shanghai",
      }).format(parsed);
}

/** 读取当前生效的 /now 数据；若 Blobs 尚未写入，自动返回默认近况 */
export async function getEffectiveNowData(
  store: NowStore = getDefaultNowStore()
): Promise<{ data: NowData; isDefault: boolean }> {
  const stored = await store.get();
  if (stored) {
    return { data: stored, isDefault: false };
  }
  return { data: getDefaultNowData(), isDefault: true };
}

function hasNetlifyBlobsRuntime(): boolean {
  return Boolean(
    process.env.NETLIFY_BLOBS_CONTEXT ||
    process.env.NETLIFY_LOCAL ||
    (process.env.NETLIFY && process.env.SITE_ID)
  );
}

function openNetlifyBlobStore() {
  if (process.env.CONTEXT === "production") {
    return getStore({ name: STORE_NAME, consistency: "strong" });
  }
  return getDeployStore(STORE_NAME);
}

/** 本地开发兜底：写入 .netlify/local-blobs/blog-now/current.json */
export function createLocalDiskNowStore(
  filePath = LOCAL_FALLBACK_FILE
): NowStore {
  return {
    async get() {
      try {
        const text = await readFile(filePath, "utf8");
        return parseNowData(JSON.parse(text));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
          return null;
        }
        return null;
      }
    },
    async put(data) {
      await mkdir(path.dirname(filePath), { recursive: true });
      await writeFile(filePath, JSON.stringify(data, null, 2), "utf8");
    },
    async delete() {
      await unlink(filePath).catch(() => undefined);
    },
  };
}

/** Netlify Blobs 生产 / 预览实现 */
function createNetlifyNowStore(): NowStore {
  return {
    async get() {
      const store = openNetlifyBlobStore();
      // 用 getWithMetadata({ type: "text" })：@netlify/blobs 的 get() 首条重载把无参调用误标成 ArrayBuffer，
      // 而 getWithMetadata 的 text 重载准确声明了 `{ data: string } | null`
      const entry = await store.getWithMetadata(RECORD_KEY, { type: "text" });
      if (entry === null) return null;
      try {
        return parseNowData(JSON.parse(entry.data));
      } catch {
        return null;
      }
    },
    async put(data) {
      const store = openNetlifyBlobStore();
      await store.set(RECORD_KEY, JSON.stringify(data));
    },
    async delete() {
      const store = openNetlifyBlobStore();
      await store.delete(RECORD_KEY);
    },
  };
}

/** 单元测试用纯内存实现 */
export function createMemoryNowStore(initial: NowData | null = null): NowStore {
  let current: NowData | null = initial ? parseNowData(initial) : null;

  return {
    async get() {
      return current ? parseNowData(current) : null;
    },
    async put(data) {
      current = parseNowData(data);
    },
    async delete() {
      current = null;
    },
  };
}

let cachedDefaultStore: NowStore | undefined;

export function getDefaultNowStore(): NowStore {
  cachedDefaultStore ??= hasNetlifyBlobsRuntime()
    ? createNetlifyNowStore()
    : createLocalDiskNowStore();
  return cachedDefaultStore;
}
