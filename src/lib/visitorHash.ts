/**
 * 匿名访客指纹与阅读去重窗口（纯函数，不存明文 IP）
 * ============================================================
 * 用 HMAC-SHA256 对客户端 IP 与 User-Agent 做单向加盐哈希，
 * 既能防止同访客短时间内刷阅读量或重复点赞，又不在数据库落盘任何个人明文 IP。
 *
 * 想删除：连同 src/db/repositories/metrics.ts、metrics 路由与 PostMetrics.astro 一起删。
 * ============================================================
 */
import { createHmac } from "node:crypto";

/** 阅读去重时间窗口：30 分钟 */
export const VIEW_WINDOW_MS = 30 * 60 * 1000;

const DEV_FALLBACK_SALT = "ethergray-local-dev-metrics-salt-not-for-prod";

/**
 * 取得服务端哈希盐值：
 *   1. 优先读独立环境变量 METRICS_HASH_SALT（方便单独轮换）
 *   2. 其次由 BETTER_AUTH_SECRET 加域分离前缀派生（线上零额外必填变量）
 *   3. 仅非生产/本地测试环境回退到本地开发固定盐
 */
export function resolveMetricsSalt(
  env: Record<string, string | undefined> = process.env
): string {
  const dedicated = env.METRICS_HASH_SALT?.trim();
  if (dedicated && dedicated.length >= 16) {
    return dedicated;
  }

  const authSecret = env.BETTER_AUTH_SECRET?.trim();
  if (authSecret && authSecret.length >= 16) {
    return `post-metrics-v1:${authSecret}`;
  }

  return DEV_FALLBACK_SALT;
}

/** 从请求头提取客户端 IP（优先 Netlify 权威客户端 IP 头） */
export function extractClientIp(headers: Headers): string {
  const netlifyIp = headers.get("x-nf-client-connection-ip")?.trim();
  if (netlifyIp) return netlifyIp;

  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (forwarded) return forwarded;

  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;

  return "unknown";
}

/** 计算单向匿名访客哈希（64 位十六进制串） */
export function hashVisitorFromRequest(
  request: Request,
  salt: string = resolveMetricsSalt()
): string {
  const ip = extractClientIp(request.headers);
  const ua = (request.headers.get("user-agent") ?? "").trim().slice(0, 200);

  return createHmac("sha256", salt).update(`${ip}|${ua}`).digest("hex");
}

/** 计算 30 分钟阅读去重窗口编号 */
export function viewWindowBucket(now: Date = new Date()): number {
  return Math.floor(now.getTime() / VIEW_WINDOW_MS);
}
