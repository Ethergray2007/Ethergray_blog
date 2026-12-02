/**
 * 全局轻量提示（Toast）事件派发器
 * ============================================================
 * 自包含：只负责向页面上的 <ToastHost /> 发送标准 CustomEvent，
 * 业务组件不需要直接耦合 DOM 结构，删掉 ToastHost 也不会报错。
 *
 * 想删掉？
 *   1. 删掉本文件与 src/components/ToastHost.astro
 *   2. 删掉 src/layouts/Layout.astro 里的 <ToastHost /> 两行
 *   3. 删掉各处对 showToast 的调用
 * ============================================================
 */

export type ToastTone = "info" | "success" | "error";

export interface ToastDetail {
  message: string;
  tone: ToastTone;
  duration: number;
}

export const TOAST_EVENT_NAME = "ethergray:toast";

export function showToast(
  message: string,
  options?: { tone?: ToastTone; duration?: number }
): void {
  const text = message.trim();
  if (!text || typeof window === "undefined") return;

  const detail: ToastDetail = {
    message: text,
    tone: options?.tone ?? "info",
    duration: options?.duration ?? 2400,
  };

  window.dispatchEvent(
    new CustomEvent<ToastDetail>(TOAST_EVENT_NAME, { detail })
  );
}
