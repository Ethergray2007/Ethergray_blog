/**
 * 0 KB 原生 Web Audio 触感音效引擎
 * ============================================================
 * 自包含模块：零音频资源、零网络请求，完全用浏览器原生 Web Audio API
 * 合成 5 种极克制的清脆微声，给主题切换、点赞、复制、揭幕与命令面板
 * 增加可选的物理触感反馈。
 *
 * 【为什么默认关闭且首次手势才懒初始化 AudioContext】
 *   1. 初次访客打开博客不应被突如其来的声音打扰，因此本地键默认 `"false"`
 *   2. 现代浏览器的自动播放策略禁止在无用户手势前激活 AudioContext；
 *      模块加载阶段不创建任何音频上下文，避免控制台报错或挂起警告
 *   3. 严格尊重 `prefers-reduced-motion: reduce` 与纯净阅读模式
 *      `html[data-calm-mode="true"]`，两者任一开启时自动静默
 *
 * 想删掉这个功能？
 *   1. 删掉本文件
 *   2. 删掉 CommandPalette.astro / PostMetrics.astro / theme.ts /
 *      CopyCodeButton.astro / EasterEggHost.astro 里对 soundEngine 的引用
 *   3. 删掉 practice/tests/delight.ts 里对应的音效单元测试
 * ============================================================
 */

export type SoundEffect = "tick" | "theme" | "copy" | "like" | "reveal";

export interface SoundGateOptions {
  enabled: boolean;
  calmMode: boolean;
  reducedMotion: boolean;
}

export interface SoundToneStep {
  /** 波形类型 */
  wave: OscillatorType;
  /** 起始频率（Hz） */
  startHz: number;
  /** 结束频率（Hz） */
  endHz: number;
  /** 相对触发时刻的延迟（秒） */
  delaySec: number;
  /** 持续时长（秒） */
  durationSec: number;
  /** 峰值增益（极克制，控制在 0.03~0.06 之间，避免刺耳） */
  gain: number;
}

export interface SoundPresetSpec {
  id: SoundEffect;
  steps: readonly SoundToneStep[];
}

/** 触感音效持久化键（默认缺省视为关闭） */
export const SOUND_MODE_STORAGE_KEY = "ethergray-sound-enabled";

/** 触感音效开关变化时派发的窗口事件名 */
export const SOUND_MODE_EVENT_NAME = "ethergray:sound-mode-change";

const SOUND_PRESETS: Record<SoundEffect, SoundPresetSpec> = {
  // 轻触机械微声：极短高频瞬态，适合命令面板与开关点击
  tick: {
    id: "tick",
    steps: [
      {
        wave: "triangle",
        startHz: 880,
        endHz: 560,
        delaySec: 0,
        durationSec: 0.036,
        gain: 0.038,
      },
    ],
  },
  // 主题切换软拨音：柔和上升滑音，带轻微泛音层次
  theme: {
    id: "theme",
    steps: [
      {
        wave: "sine",
        startHz: 420,
        endHz: 587.33,
        delaySec: 0,
        durationSec: 0.11,
        gain: 0.045,
      },
      {
        wave: "triangle",
        startHz: 840,
        endHz: 1174.66,
        delaySec: 0.012,
        durationSec: 0.085,
        gain: 0.018,
      },
    ],
  },
  // 复制成功轻叮：清澈的五度双音微铃
  copy: {
    id: "copy",
    steps: [
      {
        wave: "sine",
        startHz: 1046.5,
        endHz: 1046.5,
        delaySec: 0,
        durationSec: 0.095,
        gain: 0.038,
      },
      {
        wave: "sine",
        startHz: 1567.98,
        endHz: 1567.98,
        delaySec: 0.032,
        durationSec: 0.12,
        gain: 0.028,
      },
    ],
  },
  // 点赞温暖双音泛音：大三度上行 + 极轻五度微光
  like: {
    id: "like",
    steps: [
      {
        wave: "sine",
        startHz: 523.25,
        endHz: 523.25,
        delaySec: 0,
        durationSec: 0.14,
        gain: 0.048,
      },
      {
        wave: "sine",
        startHz: 659.25,
        endHz: 659.25,
        delaySec: 0.045,
        durationSec: 0.16,
        gain: 0.044,
      },
      {
        wave: "triangle",
        startHz: 783.99,
        endHz: 783.99,
        delaySec: 0.085,
        durationSec: 0.14,
        gain: 0.02,
      },
    ],
  },
  // 揭开黑幕轻拨：清脆柔和的拨弦上挑
  reveal: {
    id: "reveal",
    steps: [
      {
        wave: "triangle",
        startHz: 392,
        endHz: 523.25,
        delaySec: 0,
        durationSec: 0.095,
        gain: 0.04,
      },
    ],
  },
};

/**
 * 纯逻辑：解析本地存储中的音效开关值。
 * 只有显式存为 `"true"` 时才开启，其余（含 null / "false" / 非法值）一律默认关闭。
 */
export function parseSoundEnabled(stored: string | null | undefined): boolean {
  return stored === "true";
}

/**
 * 纯逻辑：综合用户开关、纯净阅读模式与系统减弱动效偏好，判断是否允许发声。
 */
export function shouldPlaySound(options: SoundGateOptions): boolean {
  return options.enabled && !options.calmMode && !options.reducedMotion;
}

/** 纯逻辑：读取指定微声的合成参数表，供运行时合成与测试校验共用。 */
export function getSoundPresetSpec(effect: SoundEffect): SoundPresetSpec {
  return SOUND_PRESETS[effect];
}

type AudioContextCtor = typeof AudioContext;

let cachedAudioCtx: AudioContext | null = null;

function resolveAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;

  if (cachedAudioCtx) {
    if (cachedAudioCtx.state === "closed") {
      cachedAudioCtx = null;
    } else {
      return cachedAudioCtx;
    }
  }

  const audioWindow = window as Window & {
    webkitAudioContext?: AudioContextCtor;
  };
  const Ctor = window.AudioContext ?? audioWindow.webkitAudioContext;
  if (!Ctor) return null;

  try {
    cachedAudioCtx = new Ctor();
    return cachedAudioCtx;
  } catch {
    return null;
  }
}

function isCalmModeActive(): boolean {
  if (typeof document === "undefined") return false;
  return document.documentElement.dataset.calmMode === "true";
}

function isReducedMotionPreferred(): boolean {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** 读取当前触感音效是否开启（无浏览器或存储受限时默认返回 false）。 */
export function isSoundEnabled(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return parseSoundEnabled(
      window.localStorage.getItem(SOUND_MODE_STORAGE_KEY)
    );
  } catch {
    return false;
  }
}

/** 写入触感音效开关并派发全局状态事件。 */
export function setSoundEnabled(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      SOUND_MODE_STORAGE_KEY,
      enabled ? "true" : "false"
    );
  } catch {
    // 忽略无痕模式或存储受限
  }

  window.dispatchEvent(
    new CustomEvent<{ enabled: boolean }>(SOUND_MODE_EVENT_NAME, {
      detail: { enabled },
    })
  );
}

/** 切换触感音效状态并返回切换后的布尔值。 */
export function toggleSoundEnabled(): boolean {
  const next = !isSoundEnabled();
  setSoundEnabled(next);
  return next;
}

/**
 * 合成并播放一次极克制的 Web Audio 微声。
 * 未开启、处于纯净模式/减弱动效、或浏览器不支持音频上下文时静默返回 false。
 */
export function playSound(effect: SoundEffect): boolean {
  if (typeof window === "undefined") return false;

  const allowed = shouldPlaySound({
    enabled: isSoundEnabled(),
    calmMode: isCalmModeActive(),
    reducedMotion: isReducedMotionPreferred(),
  });
  if (!allowed) return false;

  const ctx = resolveAudioContext();
  if (!ctx) return false;

  try {
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => undefined);
    }

    const now = ctx.currentTime;
    const spec = getSoundPresetSpec(effect);

    for (const step of spec.steps) {
      const startTime = now + step.delaySec;
      const endTime = startTime + step.durationSec;

      const osc = ctx.createOscillator();
      const gainNode = ctx.createGain();

      osc.type = step.wave;
      osc.frequency.setValueAtTime(step.startHz, startTime);
      if (step.endHz !== step.startHz) {
        osc.frequency.exponentialRampToValueAtTime(
          Math.max(20, step.endHz),
          endTime
        );
      }

      // 极短起音 + 指数衰减，避免方波切变引起的爆音（click artifact）
      const attackEnd = Math.min(startTime + 0.008, endTime);
      gainNode.gain.setValueAtTime(0.0001, startTime);
      gainNode.gain.linearRampToValueAtTime(step.gain, attackEnd);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, endTime);

      osc.connect(gainNode);
      gainNode.connect(ctx.destination);

      osc.start(startTime);
      osc.stop(endTime + 0.01);
    }

    return true;
  } catch {
    return false;
  }
}
