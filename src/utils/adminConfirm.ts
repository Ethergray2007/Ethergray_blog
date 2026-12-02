/**
 * 后台主题化确认弹窗调用器
 * ============================================================
 * 自包含：通过标准 DOM 元素 #admin-confirm-dialog 协调弹窗 Promise，
 * 不存在弹窗节点时安全退回 window.confirm，不阻断删除等保护流程。
 *
 * 想删掉？
 *   1. 删掉本文件与 src/pages/admin/_components/AdminConfirmDialog.astro
 *   2. 在后台页面改回 window.confirm
 * ============================================================
 */

export interface AdminConfirmOptions {
  title?: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

type ConfirmFn = (options: AdminConfirmOptions) => Promise<boolean>;

declare global {
  interface Window {
    __adminConfirm?: ConfirmFn;
  }
}

export async function confirmAdminAction(
  options: AdminConfirmOptions
): Promise<boolean> {
  if (typeof window === "undefined") return false;
  if (typeof window.__adminConfirm === "function") {
    return window.__adminConfirm(options);
  }
  return window.confirm(options.message);
}
