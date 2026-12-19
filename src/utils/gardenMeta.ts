/**
 * 数字花园元数据字典（成熟度与说说心情纯函数）
 * ============================================================
 * 自包含模块：只放纯数据与文案查找函数，供前台页面与后台编辑器共用，
 * 避免心情预设和成熟度徽章样式散落在多个组件里各自维护。
 *
 * 想删掉这个功能？删除本文件并移除对应页面的引用即可。
 * ============================================================
 */

export type GardenStage = "seedling" | "budding" | "evergreen";

export type PresetMoodKey =
  | "coding"
  | "reading"
  | "watching"
  | "music"
  | "thinking"
  | "happy";

export const PRESET_MOOD_KEYS: readonly PresetMoodKey[] = [
  "coding",
  "reading",
  "watching",
  "music",
  "thinking",
  "happy",
] as const;

export const STAGE_ICONS: Record<GardenStage, string> = {
  seedling: "🌱",
  budding: "🌿",
  evergreen: "🌲",
};

export const MOOD_ICONS: Record<PresetMoodKey, string> = {
  coding: "💻",
  reading: "📖",
  watching: "🎬",
  music: "🎧",
  thinking: "💭",
  happy: "✨",
};

export function isGardenStage(value: unknown): value is GardenStage {
  return value === "seedling" || value === "budding" || value === "evergreen";
}

export function isPresetMoodKey(value: string): value is PresetMoodKey {
  return (PRESET_MOOD_KEYS as readonly string[]).includes(value);
}

/**
 * 成熟度语义色类：只使用 theme.css 定义的主题语义色（warning / accent / success），
 * 严禁写死色值，确保浅色/深色主题下都满足对比度要求。
 */
export function getStageBadgeClass(stage: GardenStage): string {
  switch (stage) {
    case "seedling":
      return "border-warning/40 bg-warning/10 text-warning";
    case "budding":
      return "border-accent/40 bg-accent/10 text-accent";
    case "evergreen":
      return "border-success/40 bg-success/10 text-success";
  }
}

export interface GardenStageTexts {
  stageSeedling: string;
  stageBudding: string;
  stageEvergreen: string;
  stageSeedlingDesc: string;
  stageBuddingDesc: string;
  stageEvergreenDesc: string;
}

export function resolveStageDisplay(
  stage: GardenStage,
  texts: GardenStageTexts
): { icon: string; label: string; desc: string; badgeClass: string } {
  switch (stage) {
    case "seedling":
      return {
        icon: STAGE_ICONS.seedling,
        label: texts.stageSeedling,
        desc: texts.stageSeedlingDesc,
        badgeClass: getStageBadgeClass("seedling"),
      };
    case "budding":
      return {
        icon: STAGE_ICONS.budding,
        label: texts.stageBudding,
        desc: texts.stageBuddingDesc,
        badgeClass: getStageBadgeClass("budding"),
      };
    case "evergreen":
      return {
        icon: STAGE_ICONS.evergreen,
        label: texts.stageEvergreen,
        desc: texts.stageEvergreenDesc,
        badgeClass: getStageBadgeClass("evergreen"),
      };
  }
}

export interface GardenMoodTexts {
  moodCoding: string;
  moodReading: string;
  moodWatching: string;
  moodMusic: string;
  moodThinking: string;
  moodHappy: string;
}

/**
 * 解析说说心情显示内容：
 *   · 预设枚举 key（如 "coding"）→ 图标 + 本地化文案
 *   · 自定义短中文标签（如 "调 Shader"）→ 保留原文直接展示
 */
export function resolveNoteMood(
  mood: string | null | undefined,
  texts: GardenMoodTexts
): { icon: string; label: string } | null {
  const clean = mood?.trim();
  if (!clean) return null;

  if (isPresetMoodKey(clean)) {
    const labelMap: Record<PresetMoodKey, string> = {
      coding: texts.moodCoding,
      reading: texts.moodReading,
      watching: texts.moodWatching,
      music: texts.moodMusic,
      thinking: texts.moodThinking,
      happy: texts.moodHappy,
    };
    return {
      icon: MOOD_ICONS[clean],
      label: labelMap[clean],
    };
  }

  return {
    icon: "🫧",
    label: clean,
  };
}
