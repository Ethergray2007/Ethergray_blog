/**
 * 本机实时状态轻量上报脚本（可选示例）
 * ============================================================
 * 用途：把当前正在使用的白名单软件映射到博客实时状态，通过
 *   PUT /api/presence + Authorization: Bearer <PRESENCE_API_TOKEN>
 * 仅在状态变化（或接近 TTL 过期续命）时发送一次请求，零噪音、零隐私泄露。
 *
 * 使用前准备：
 *   1. 在 Netlify 环境变量与本地终端配置同一个随机长令牌 PRESENCE_API_TOKEN
 *   2. 设置站点地址 BLOG_URL（例如 https://ethergray.netlify.app）
 *
 * 跑法（Node 22+ 原生支持直接跑 .ts）：
 *   # 单次手动上报：
 *   BLOG_URL=https://ethergray.netlify.app PRESENCE_API_TOKEN=你的令牌 \
 *     node scripts/presence-reporter.ts coding "写博客" "调试实时状态接口"
 *
 *   # 传入进程名走白名单映射（未命中白名单一律忽略，绝不上传未知窗口标题）：
 *   BLOG_URL=https://ethergray.netlify.app PRESENCE_API_TOKEN=你的令牌 \
 *     node scripts/presence-reporter.ts --app renderdoc
 *
 * 想删掉这个脚本？直接删除本文件即可，不影响站点运行。
 * ============================================================
 */
import type { PresenceStatus } from "../src/lib/presenceStore.ts";

type PresencePayload = {
  status: PresenceStatus;
  activity: string;
  detail: string;
  ttlMinutes: number;
};

/** 仅允许上报白名单内的软件映射，绝不上传原始窗口名或隐私进程 */
const APP_WHITELIST: Record<string, Omit<PresencePayload, "ttlMinutes">> = {
  code: { status: "coding", activity: "写代码", detail: "VS Code" },
  cursor: { status: "coding", activity: "写代码", detail: "Cursor" },
  devenv: { status: "coding", activity: "写 C++", detail: "Visual Studio" },
  renderdoc: { status: "shader", activity: "调渲染管线", detail: "RenderDoc" },
  blender: { status: "shader", activity: "折腾 3D 场景", detail: "Blender" },
  mpv: { status: "watching", activity: "看番中", detail: "mpv" },
  spotify: { status: "listening", activity: "听歌中", detail: "Spotify" },
  cloudmusic: { status: "listening", activity: "听歌中", detail: "网易云音乐" },
  obsidian: { status: "reading", activity: "记笔记", detail: "Obsidian" },
};

const DEFAULT_TTL_MINUTES = 30;
let lastDigest = "";

function buildPayloadFromArgs(argv: string[]): PresencePayload | null {
  if (argv[0] === "--app") {
    const appName = (argv[1] ?? "").trim().toLowerCase().replace(/\.exe$/, "");
    const mapped = APP_WHITELIST[appName];
    if (!mapped) {
      console.log(`[presence] "${appName || "(空)"}" 不在白名单内，跳过上报。`);
      return null;
    }
    return { ...mapped, ttlMinutes: DEFAULT_TTL_MINUTES };
  }

  const [status = "coding", activity = "写代码", detail = ""] = argv;
  return {
    status: status as PresenceStatus,
    activity,
    detail,
    ttlMinutes: DEFAULT_TTL_MINUTES,
  };
}

/** 仅当状态指纹发生变化时才发起 PUT 请求，节省无谓网络与函数调用 */
async function reportIfChanged(payload: PresencePayload): Promise<void> {
  const blogUrl = (process.env.BLOG_URL ?? "").trim().replace(/\/+$/, "");
  const token = (process.env.PRESENCE_API_TOKEN ?? "").trim();

  if (!blogUrl || !token) {
    console.error("[presence] 请先设置环境变量 BLOG_URL 与 PRESENCE_API_TOKEN。");
    process.exit(1);
  }

  const digest = JSON.stringify([payload.status, payload.activity, payload.detail]);
  if (digest === lastDigest) {
    console.log("[presence] 状态未变化，跳过上报。");
    return;
  }

  const response = await fetch(`${blogUrl}/api/presence`, {
    method: "PUT",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    console.error(`[presence] 上报失败（HTTP ${response.status}）：${text}`);
    process.exit(1);
  }

  lastDigest = digest;
  console.log(`[presence] 已上报：${payload.status} · ${payload.activity}`);
}

const payload = buildPayloadFromArgs(process.argv.slice(2));
if (payload) {
  await reportIfChanged(payload);
}
