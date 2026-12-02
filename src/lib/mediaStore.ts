/**
 * 媒体对象存储层（Netlify Blobs + 本地开发降级 + 内存测试实现）
 * ============================================================
 * 【环境隔离原则（遵循 Netlify Blobs 规范）】
 *   · 生产环境（CONTEXT === "production"）使用站点级强一致存储
 *     `getStore({ name: "blog-media", consistency: "strong" })`，跨部署持久保存。
 *   · 预览环境（Deploy Preview / Branch Deploy）使用部署级存储
 *     `getDeployStore("blog-media")`，绝不让预览测试污染或覆盖生产图床。
 *   · 本地 `npm run dev` 未注入 Netlify Blobs 上下文时，自动降级写入
 *     `.netlify/local-blobs/`（已被 .gitignore 忽略），保证本地写作上传开箱即用。
 *   · 单元测试调用 `createMemoryMediaStore()` 注入内存实现，零磁盘、零网络。
 *
 * 想删除：连同 src/utils/mediaValidation.ts、uploads 路由、/media/[...key].ts
 * 与 package.json 中的 @netlify/blobs 一起移除。
 * ============================================================
 */
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

import { getDeployStore, getStore } from "@netlify/blobs";

import {
  isValidMediaKey,
  mimeFromMediaKey,
  type AllowedImageFormat,
} from "../utils/mediaValidation.ts";

export type StoredMedia = {
  data: Uint8Array;
  contentType: AllowedImageFormat["mime"];
  size: number;
};

export type MediaStore = {
  put(
    key: string,
    data: Uint8Array,
    contentType: AllowedImageFormat["mime"]
  ): Promise<void>;
  get(key: string): Promise<StoredMedia | null>;
  delete(key: string): Promise<void>;
};

const STORE_NAME = "blog-media";
const LOCAL_FALLBACK_DIR = path.resolve(".netlify", "local-blobs", STORE_NAME);

/** 检测当前进程是否处于 Netlify 运行时（具备 Blobs 环境变量上下文） */
function hasNetlifyBlobsRuntime(): boolean {
  return Boolean(
    process.env.NETLIFY_BLOBS_CONTEXT ||
    process.env.NETLIFY_LOCAL ||
    (process.env.NETLIFY && process.env.SITE_ID)
  );
}

/** 获取当前 Netlify 上下文对应的 Blobs store（生产与预览严格隔离） */
function openNetlifyBlobStore() {
  if (process.env.CONTEXT === "production") {
    return getStore({ name: STORE_NAME, consistency: "strong" });
  }

  return getDeployStore(STORE_NAME);
}

/** 本地开发兜底：把图片和元信息写进 .netlify/local-blobs/ */
function createLocalDiskMediaStore(baseDir = LOCAL_FALLBACK_DIR): MediaStore {
  function resolveSafePath(key: string): string {
    if (!isValidMediaKey(key)) {
      throw new Error(`非法媒体存储键：${key}`);
    }
    const target = path.resolve(baseDir, key);
    if (!target.startsWith(baseDir + path.sep)) {
      throw new Error(`媒体路径越界：${key}`);
    }
    return target;
  }

  return {
    async put(key, data, contentType) {
      const filePath = resolveSafePath(key);
      await mkdir(path.dirname(filePath), { recursive: true });
      await writeFile(filePath, data);
      await writeFile(
        `${filePath}.meta.json`,
        JSON.stringify({ contentType, size: data.byteLength }),
        "utf8"
      );
    },
    async get(key) {
      if (!isValidMediaKey(key)) return null;
      const filePath = resolveSafePath(key);
      try {
        const buffer = await readFile(filePath);
        let contentType = mimeFromMediaKey(key);
        try {
          const metaRaw = await readFile(`${filePath}.meta.json`, "utf8");
          const meta = JSON.parse(metaRaw) as {
            contentType?: AllowedImageFormat["mime"];
          };
          if (meta.contentType) contentType = meta.contentType;
        } catch {
          // 元数据文件缺失时按扩展名白名单回退
        }
        if (!contentType) return null;
        return {
          data: new Uint8Array(buffer),
          contentType,
          size: buffer.byteLength,
        };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
          return null;
        }
        throw error;
      }
    },
    async delete(key) {
      if (!isValidMediaKey(key)) return;
      const filePath = resolveSafePath(key);
      await Promise.all([
        unlink(filePath).catch(() => undefined),
        unlink(`${filePath}.meta.json`).catch(() => undefined),
      ]);
    },
  };
}

/** Netlify Blobs 生产/预览实现 */
function createNetlifyMediaStore(): MediaStore {
  return {
    async put(key, data, contentType) {
      const store = openNetlifyBlobStore();
      // Uint8Array 复制一份独立 ArrayBuffer，避免共享底层池偏移
      const body = data.slice().buffer;
      await store.set(key, body, {
        metadata: {
          contentType,
          size: data.byteLength,
        },
      });
    },
    async get(key) {
      if (!isValidMediaKey(key)) return null;
      const store = openNetlifyBlobStore();
      // 必须先判断 null 再解构，否则不存在的键会抛 TypeError
      const entry = await store.getWithMetadata(key, { type: "arrayBuffer" });
      if (entry === null) {
        return null;
      }
      const metaType =
        typeof entry.metadata?.contentType === "string"
          ? (entry.metadata.contentType as AllowedImageFormat["mime"])
          : null;
      const contentType = metaType ?? mimeFromMediaKey(key);
      if (!contentType) return null;
      const bytes = new Uint8Array(entry.data);
      return {
        data: bytes,
        contentType,
        size: bytes.byteLength,
      };
    },
    async delete(key) {
      if (!isValidMediaKey(key)) return;
      const store = openNetlifyBlobStore();
      await store.delete(key);
    },
  };
}

/** 测试用纯内存存储实现 */
export function createMemoryMediaStore(): MediaStore {
  const map = new Map<string, StoredMedia>();

  return {
    async put(key, data, contentType) {
      map.set(key, {
        data: data.slice(),
        contentType,
        size: data.byteLength,
      });
    },
    async get(key) {
      const item = map.get(key);
      if (!item) return null;
      return {
        data: item.data.slice(),
        contentType: item.contentType,
        size: item.size,
      };
    },
    async delete(key) {
      map.delete(key);
    },
  };
}

let cachedDefaultStore: MediaStore | undefined;

/** 取得当前环境默认的媒体存储实例 */
export function getDefaultMediaStore(): MediaStore {
  cachedDefaultStore ??= hasNetlifyBlobsRuntime()
    ? createNetlifyMediaStore()
    : createLocalDiskMediaStore();
  return cachedDefaultStore;
}
