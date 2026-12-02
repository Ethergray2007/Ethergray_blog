/**
 * 剪贴板写入工具
 * ============================================================
 * 自包含：统一收口全站复制逻辑（代码块 / 分享链接 / RSS 地址），
 * 避免三处各自维护一份降级代码。
 *
 * 【为什么保留旧式 textarea 降级，并手动恢复焦点】
 * navigator.clipboard 只在安全上下文（https / localhost）可用，
 * 局域网 IP 预览或权限受拒时会抛错。降级分支使用临时只读 textarea
 * 选中并调用 execCommand("copy")，且在 finally 中把焦点放回原元素
 * （带 preventScroll: true），避免复制后页面突然跳动或丢失键盘焦点。
 *
 * 想删掉？
 *   删掉本文件，在调用处直接改回 navigator.clipboard.writeText。
 * ============================================================
 */

function legacyCopyText(text: string): boolean {
  if (typeof document === "undefined") return false;

  const previousFocus =
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;

  const field = document.createElement("textarea");
  field.value = text;
  field.setAttribute("readonly", "");
  field.style.cssText =
    "position:fixed;inset-block-start:0;inset-inline-start:0;opacity:0;pointer-events:none;";
  document.body.append(field);
  field.select();

  try {
    // 窄化类型保留兼容调用，消除 TS 对过时 API 的提示；原生方法必须绑定 document 调用。
    const execCommand = (
      document as unknown as {
        execCommand?: (command: string) => boolean;
      }
    ).execCommand;
    return execCommand ? execCommand.call(document, "copy") : false;
  } catch {
    return false;
  } finally {
    field.remove();
    previousFocus?.focus({ preventScroll: true });
  }
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;

  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // 用户拒绝权限或非安全上下文，走下方兜底
    }
  }

  return legacyCopyText(text);
}
