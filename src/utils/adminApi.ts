/**
 * 后台专用的 API 调用工具
 * ============================================================
 * 自包含模块：只依赖浏览器自带的 fetch 和 Better Auth 的客户端。
 *
 * 想删掉后台？
 *   1. 删掉 src/pages/admin/ 整个目录
 *   2. 删掉这个文件
 *   3. 删掉 src/pages/api/ 和 src/lib/auth.ts（如果连接口和登录也不要了）
 * ============================================================
 */
import { createAuthClient } from "better-auth/client";

/**
 * 登录客户端。
 *
 * basePath 必须和 src/lib/auth.ts 里的 basePath 一致，
 * 否则请求会打到不存在的地址上。
 */
const authClient = createAuthClient({
  basePath: "/api/session",
});

/**
 * 发起 GitHub 登录。
 *
 * SDK 会先请求本站取得授权地址，再整页跳到 GitHub。
 * 第一步也可能超时或返回错误，所以必须等待它，页面才能恢复按钮并提示重试。
 *
 * @param callbackURL 授权成功后回到哪个页面
 */
export async function signInWithGitHub(
  callbackURL = "/admin/posts",
  signal?: AbortSignal
): Promise<void> {
  const { data, error } = await authClient.signIn.social({
    provider: "github",
    callbackURL,
    // 授权取消或失败时回到自己的登录页，不让作者落到 SDK 的默认错误页。
    errorCallbackURL: "/admin",
    fetchOptions: { signal },
  });

  if (error || !data?.url) {
    throw new Error("GITHUB_SIGN_IN_FAILED");
  }
}

/** 登出 */
export async function signOut(): Promise<void> {
  await authClient.signOut();
}

/** 查当前登录状态。未登录返回 null */
export async function getCurrentUser(signal?: AbortSignal): Promise<{
  id: string;
  name: string;
} | null> {
  const { data, error } = await authClient.getSession({
    fetchOptions: { signal },
  });

  if (error && error.status !== 401) {
    throw new Error("SESSION_CHECK_FAILED");
  }

  if (!data?.user) {
    return null;
  }

  return { id: data.user.id, name: data.user.name ?? "管理员" };
}

/* ------------------------------------------------------------------
 * 文章接口
 * ----------------------------------------------------------------- */

/** 文章成长阶段（数字花园成熟度） */
export type PostStage = "seedling" | "budding" | "evergreen";

/** 后台列表返回的文章元数据（不含正文） */
export type AdminPostSummary = {
  id: number;
  slug: string;
  title: string;
  description: string;
  tags: string[];
  status: "draft" | "published";
  featured: boolean;
  seriesSlug: string | null;
  seriesOrder: number | null;
  stage: PostStage | null;
  publishedAt: string | null;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

/** 单篇文章详情（含 Markdown 正文） */
export type AdminPost = AdminPostSummary & {
  body: string;
};

/** 文章修订历史快照 */
export type AdminPostRevision = {
  id: number;
  postId: number;
  slug: string;
  title: string;
  description: string;
  body: string;
  tags: string[];
  status: "draft" | "published";
  createdAt: string;
};

export type AdminPostScope = "active" | "trash";

/** 未登录时抛这个，页面据此跳转到登录页 */
export class NotLoggedInError extends Error {
  constructor() {
    super("未登录");
    this.name = "NotLoggedInError";
  }
}

/** 保留接口错误码，让界面按当前语言显示错误说明 */
export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly code: string | undefined
  ) {
    super(message);
    this.name = "ApiRequestError";
  }
}

/** 写文章接口的返回形状（文章实时读取，不再触发整站重建） */
type SaveResult = {
  post: AdminPost;
};

/**
 * 发一个请求到我们自己的接口。
 *
 * @throws NotLoggedInError 当后端返回 401
 * @throws ApiRequestError  其他错误，message 是后端给的中文说明
 */
export async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const isFormData =
    typeof FormData !== "undefined" && options.body instanceof FormData;

  const response = await fetch(path, {
    credentials: "same-origin",
    ...options,
    headers: {
      ...(options.body === undefined || isFormData
        ? {}
        : { "content-type": "application/json" }),
      ...options.headers,
    },
  });

  if (response.status === 401) {
    throw new NotLoggedInError();
  }

  const data = (await response.json().catch(() => null)) as
    | (T & { error?: string; code?: string })
    | null;

  if (!response.ok) {
    throw new ApiRequestError(
      data?.error ?? `请求失败（HTTP ${response.status}）`,
      data?.code
    );
  }

  if (data === null) {
    throw new Error("服务器返回的内容无法解析。");
  }

  return data;
}

export const postsApi = {
  /** 列出活跃文章或回收站文章（仅元数据） */
  async list(scope: AdminPostScope = "active"): Promise<AdminPostSummary[]> {
    const query = scope === "trash" ? "?scope=trash" : "";
    const data = await apiRequest<{ posts: AdminPostSummary[] }>(
      `/api/posts${query}`
    );

    return data.posts;
  },

  /** 单篇文章（含正文） */
  async get(id: number): Promise<AdminPost> {
    const data = await apiRequest<{ post: AdminPost }>(`/api/posts/${id}`);

    return data.post;
  },

  /** 新建 */
  async create(input: Partial<AdminPost>): Promise<SaveResult> {
    return await apiRequest<SaveResult>("/api/posts", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  /** 修改（只传要改的字段） */
  async update(id: number, input: Partial<AdminPost>): Promise<SaveResult> {
    return await apiRequest<SaveResult>(`/api/posts/${id}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    });
  },

  /** 软删除（移入回收站） */
  async remove(id: number): Promise<void> {
    await apiRequest(`/api/posts/${id}`, { method: "DELETE" });
  },

  /** 彻底删除（物理删除，不可撤销） */
  async removePermanent(id: number): Promise<void> {
    await apiRequest(`/api/posts/${id}?permanent=true`, { method: "DELETE" });
  },

  /** 从回收站恢复 */
  async restore(id: number, slug?: string): Promise<SaveResult> {
    return await apiRequest<SaveResult>(`/api/posts/${id}/restore`, {
      method: "POST",
      body: JSON.stringify(slug ? { slug } : {}),
    });
  },

  /** 查看修订历史 */
  async listRevisions(id: number): Promise<AdminPostRevision[]> {
    const data = await apiRequest<{ revisions: AdminPostRevision[] }>(
      `/api/posts/${id}/revisions`
    );

    return data.revisions;
  },

  /** 回滚到指定修订版本 */
  async restoreRevision(id: number, revisionId: number): Promise<SaveResult> {
    return await apiRequest<SaveResult>(
      `/api/posts/${id}/revisions/${revisionId}/restore`,
      { method: "POST" }
    );
  },

  /** 服务端渲染 Markdown 预览（复用前台同一渲染管线） */
  async preview(
    body: string,
    signal?: AbortSignal
  ): Promise<{
    html: string;
    headings: Array<{ depth: number; slug: string; text: string }>;
  }> {
    return await apiRequest<{
      html: string;
      headings: Array<{ depth: number; slug: string; text: string }>;
    }>("/api/posts/preview", {
      method: "POST",
      body: JSON.stringify({ body }),
      signal,
    });
  },
};

export type UploadedMedia = {
  key: string;
  url: string;
  contentType: string;
  size: number;
};

export const mediaApi = {
  /** 上传单张图片到 Netlify Blobs，返回可直接写入 Markdown 的 /media/... 地址 */
  async upload(file: File, signal?: AbortSignal): Promise<UploadedMedia> {
    const form = new FormData();
    form.append("file", file);
    return await apiRequest<UploadedMedia>("/api/uploads", {
      method: "POST",
      body: form,
      signal,
    });
  },
};

/* ------------------------------------------------------------------
 * 说说接口
 * ----------------------------------------------------------------- */

export type AdminNote = {
  id: number;
  body: string;
  tags: string[];
  mood: string | null;
  publishedAt: string;
  createdAt: string;
  updatedAt: string;
};

export const notesApi = {
  async list(): Promise<AdminNote[]> {
    const data = await apiRequest<{ notes: AdminNote[] }>("/api/notes");
    return data.notes;
  },

  async create(input: {
    body: string;
    tags?: string[];
    mood?: string | null;
    publishedAt?: string | null;
  }): Promise<AdminNote> {
    const data = await apiRequest<{ note: AdminNote }>("/api/notes", {
      method: "POST",
      body: JSON.stringify(input),
    });
    return data.note;
  },

  async update(
    id: number,
    input: {
      body?: string;
      tags?: string[];
      mood?: string | null;
      publishedAt?: string | null;
    }
  ): Promise<AdminNote> {
    const data = await apiRequest<{ note: AdminNote }>(`/api/notes/${id}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    });
    return data.note;
  },

  async remove(id: number): Promise<void> {
    await apiRequest(`/api/notes/${id}`, { method: "DELETE" });
  },

  /** 把一条说说一键发芽为新的文章草稿，返回新建文章对象 */
  async sprout(id: number): Promise<AdminPost> {
    const data = await apiRequest<{ post: AdminPost }>(
      `/api/notes/${id}/sprout`,
      { method: "POST" }
    );
    return data.post;
  },
};
