/**
 * “画一次即静止”生成式氛围背景纯逻辑
 * ============================================================
 * 自包含模块：不碰 DOM，不碰 Astro，仅负责：
 *   1. 氛围底纹预设（grid / sakura / contour）解析、持久化键与循环切换
 *   2. 淡樱枝分形生长（受控分支上限 + 最大深度，杜绝无限递归）
 *   3. 拓扑 SDF 等高线（平滑标量场 + Marching Squares 线段提取）
 *
 * 【为什么把几何计算拆成纯函数，而不是边画边随机递归】
 *   · 渲染层（GenerativeBg.astro）只需要按帧消费预规划的线段队列，
 *     队列消费完毕立刻停掉 requestAnimationFrame，零常驻 CPU 占用
 *   · 数学边界、分支总数上限、视口零尺寸兜底都可以在 Node 下离线单元测试
 *
 * 想删掉这个功能？
 *   1. 删掉本文件与 src/components/GenerativeBg.astro
 *   2. 删掉 Layout.astro 中的 <GenerativeBg /> 与 data-bg-preset 恢复逻辑
 *   3. 删掉 CommandPalette.astro 里 cycle-bg-preset 动作项与 atmosphere.css 里的对应规则
 * ============================================================
 */

export const BG_PRESETS = ["grid", "sakura", "contour"] as const;

export type BgPreset = (typeof BG_PRESETS)[number];

/** 氛围底纹预设持久化键 */
export const BG_PRESET_STORAGE_KEY = "ethergray-bg-preset";

/** 氛围底纹预设变更事件名 */
export const BG_PRESET_EVENT_NAME = "ethergray:bg-preset-change";

export interface BgRenderGateOptions {
  preset: BgPreset;
  calmMode: boolean;
  reducedMotion: boolean;
  width: number;
  height: number;
}

export interface SakuraSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  depth: number;
  /** 末端是否点缀一枚极淡樱花微点 */
  hasBlossom: boolean;
}

export interface SakuraPlanOptions {
  width: number;
  height: number;
  seed?: number;
  maxBranches?: number;
  maxDepth?: number;
}

export interface ContourSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  levelIndex: number;
}

export interface ContourPlanOptions {
  width: number;
  height: number;
  cols?: number;
  rows?: number;
  levels?: readonly number[];
  phase?: number;
}

/** 默认淡樱枝数量与深度硬上限，既保证四角饱满生长，又杜绝失控递归 */
export const DEFAULT_SAKURA_MAX_BRANCHES = 360;
export const HARD_SAKURA_MAX_BRANCHES = 900;
export const DEFAULT_SAKURA_MAX_DEPTH = 10;
export const HARD_SAKURA_MAX_DEPTH = 14;

/** 默认等高线层级与网格采样硬边界 */
export const DEFAULT_CONTOUR_LEVELS = [
  -0.42, -0.22, -0.04, 0.14, 0.32, 0.5, 0.68,
] as const;
export const MIN_CONTOUR_GRID = 8;
export const MAX_CONTOUR_COLS = 96;
export const MAX_CONTOUR_ROWS = 64;

/** 纯逻辑：解析存储的底纹预设，非法或缺失时一律回落为默认 `"grid"`。 */
export function parseBgPreset(raw: string | null | undefined): BgPreset {
  if (raw === "sakura" || raw === "contour" || raw === "grid") {
    return raw;
  }
  return "grid";
}

/** 纯逻辑：按 `grid → sakura → contour → grid` 顺序循环切换预设。 */
export function nextBgPreset(current: BgPreset): BgPreset {
  const index = BG_PRESETS.indexOf(current);
  return BG_PRESETS[(index + 1) % BG_PRESETS.length] ?? "grid";
}

/**
 * 纯逻辑：判断当前条件下是否需要启动 Canvas 2D 绘制。
 * 默认 `grid` 走现有纯 CSS 网格，零 Canvas 开销；纯净模式或减弱动效时一律不绘。
 */
export function shouldRenderGenerativeBg(
  options: BgRenderGateOptions
): boolean {
  if (options.preset === "grid") return false;
  if (options.calmMode || options.reducedMotion) return false;
  if (!Number.isFinite(options.width) || !Number.isFinite(options.height)) {
    return false;
  }
  return options.width >= 64 && options.height >= 64;
}

/**
 * Mulberry32 可复现伪随机数生成器。
 * 用于生成式底纹与单元测试，确保同一 seed 产出稳定自然的分支形态。
 */
export function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * 淡樱枝分形生长规划（借鉴 Anthony Fu Plum 思想）：
 * 从视口四角边缘轻柔向内伸展，通过广度优先队列 + 硬上限控制总段数与深度，
 * 保证有限步内必然收敛，且视觉重心避开页面中央正文阅读区。
 */
export function planSakuraBranches(
  options: SakuraPlanOptions
): SakuraSegment[] {
  const { width, height } = options;
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width < 64 ||
    height < 64
  ) {
    return [];
  }

  const maxBranches = Math.floor(
    clamp(
      options.maxBranches ?? DEFAULT_SAKURA_MAX_BRANCHES,
      0,
      HARD_SAKURA_MAX_BRANCHES
    )
  );
  const maxDepth = Math.floor(
    clamp(
      options.maxDepth ?? DEFAULT_SAKURA_MAX_DEPTH,
      0,
      HARD_SAKURA_MAX_DEPTH
    )
  );
  if (maxBranches === 0 || maxDepth === 0) return [];

  const rand = createSeededRandom(options.seed ?? 202604);
  const shortSide = Math.min(width, height);
  const baseStep = clamp(shortSide * 0.042, 16, 38);

  type BranchNode = {
    x: number;
    y: number;
    angle: number;
    length: number;
    depth: number;
  };

  // 从视口四角向内斜向发芽，避开正中央正文阅读带
  const queue: BranchNode[] = [
    {
      x: width * (0.04 + rand() * 0.12),
      y: -4,
      angle: Math.PI * (0.34 + rand() * 0.14),
      length: baseStep,
      depth: 0,
    },
    {
      x: width * (0.84 + rand() * 0.12),
      y: -4,
      angle: Math.PI * (0.52 + rand() * 0.14),
      length: baseStep,
      depth: 0,
    },
    {
      x: -4,
      y: height * (0.72 + rand() * 0.16),
      angle: -Math.PI * (0.14 + rand() * 0.14),
      length: baseStep * 0.92,
      depth: 0,
    },
    {
      x: width + 4,
      y: height * (0.68 + rand() * 0.18),
      angle: Math.PI + Math.PI * (0.14 + rand() * 0.14),
      length: baseStep * 0.92,
      depth: 0,
    },
  ];

  const segments: SakuraSegment[] = [];
  const margin = 48;
  let head = 0;

  while (head < queue.length && segments.length < maxBranches) {
    const node = queue[head++]!;
    if (node.depth >= maxDepth || node.length < 4) continue;

    const x2 = node.x + Math.cos(node.angle) * node.length;
    const y2 = node.y + Math.sin(node.angle) * node.length;

    // 已经彻底走出视口缓冲区的枝条不再继续延伸
    if (
      x2 < -margin ||
      x2 > width + margin ||
      y2 < -margin ||
      y2 > height + margin
    ) {
      continue;
    }

    const nextDepth = node.depth + 1;
    const isNearTip = nextDepth >= maxDepth - 2;
    const hasBlossom = isNearTip && rand() < 0.42;

    segments.push({
      x1: node.x,
      y1: node.y,
      x2,
      y2,
      depth: node.depth,
      hasBlossom,
    });

    if (nextDepth >= maxDepth) continue;

    // 前 3 级必然继续生长，之后按概率柔和分叉，呈现疏密有致的留白
    const spawnChance = node.depth < 3 ? 1 : 0.64;
    const shrink = 0.8 + rand() * 0.14;
    const spread = 0.22 + rand() * 0.22;

    if (rand() < spawnChance) {
      queue.push({
        x: x2,
        y: y2,
        angle: node.angle - spread * (0.65 + rand() * 0.55),
        length: node.length * shrink,
        depth: nextDepth,
      });
    }

    if (rand() < spawnChance * 0.82) {
      queue.push({
        x: x2,
        y: y2,
        angle: node.angle + spread * (0.65 + rand() * 0.55),
        length: node.length * (shrink * 0.96),
        depth: nextDepth,
      });
    }
  }

  return segments;
}

/**
 * 拓扑 SDF 标量场采样函数。
 * 由 3 组柔和径向高斯核叠加低频三角波构成，产生类似地形等高线与
 * 隐式曲面（Implicit Surface）切片的平滑曲线。
 */
export function sampleContourField(nx: number, ny: number, phase = 0): number {
  const x = Number.isFinite(nx) ? nx : 0;
  const y = Number.isFinite(ny) ? ny : 0;
  const p = Number.isFinite(phase) ? phase : 0;

  const dx1 = x - 0.18;
  const dy1 = y - 0.22;
  const blob1 = Math.exp(-(dx1 * dx1 + dy1 * dy1) * 7.5);

  const dx2 = x - 0.82;
  const dy2 = y - 0.76;
  const blob2 = Math.exp(-(dx2 * dx2 + dy2 * dy2) * 6.5);

  const dx3 = x - 0.78;
  const dy3 = y - 0.16;
  const blob3 = -0.75 * Math.exp(-(dx3 * dx3 + dy3 * dy3) * 9.0);

  const wave =
    0.26 *
      Math.sin(x * Math.PI * 2.4 + p) *
      Math.cos(y * Math.PI * 1.9 - p * 0.6) +
    0.14 * Math.sin((x + y) * Math.PI * 2.1 + p * 0.5);

  return blob1 + blob2 + blob3 + wave - 0.25;
}

function interpolateEdge(v1: number, v2: number, level: number): number {
  const denom = v2 - v1;
  if (Math.abs(denom) < 1e-6) return 0.5;
  return clamp((level - v1) / denom, 0, 1);
}

/**
 * Marching Squares 等高线线段提取器（纯数学计算，单帧绘制后彻底静止）。
 * 对每个网格单元的四条边（top / right / bottom / left）做线性插值求交点，
 * 输出平滑的零散线段列表。
 */
export function extractContourSegments(
  options: ContourPlanOptions
): ContourSegment[] {
  const { width, height } = options;
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width < 64 ||
    height < 64
  ) {
    return [];
  }

  const cols = Math.floor(
    clamp(options.cols ?? 56, MIN_CONTOUR_GRID, MAX_CONTOUR_COLS)
  );
  const rows = Math.floor(
    clamp(options.rows ?? 36, MIN_CONTOUR_GRID, MAX_CONTOUR_ROWS)
  );
  const levels = options.levels ?? DEFAULT_CONTOUR_LEVELS;
  const phase = options.phase ?? 0.35;

  if (levels.length === 0) return [];

  // 预采样标量场网格，避免每个等值面重复计算
  const grid = new Float64Array((cols + 1) * (rows + 1));
  for (let r = 0; r <= rows; r++) {
    const ny = r / rows;
    for (let c = 0; c <= cols; c++) {
      const nx = c / cols;
      grid[r * (cols + 1) + c] = sampleContourField(nx, ny, phase);
    }
  }

  const cellW = width / cols;
  const cellH = height / rows;
  const segments: ContourSegment[] = [];

  for (let levelIndex = 0; levelIndex < levels.length; levelIndex++) {
    const level = levels[levelIndex]!;

    for (let r = 0; r < rows; r++) {
      const rowOffset = r * (cols + 1);
      const nextRowOffset = (r + 1) * (cols + 1);
      const y0 = r * cellH;
      const y1 = y0 + cellH;

      for (let c = 0; c < cols; c++) {
        const tl = grid[rowOffset + c]!;
        const tr = grid[rowOffset + c + 1]!;
        const br = grid[nextRowOffset + c + 1]!;
        const bl = grid[nextRowOffset + c]!;

        const mask =
          (tl >= level ? 8 : 0) |
          (tr >= level ? 4 : 0) |
          (br >= level ? 2 : 0) |
          (bl >= level ? 1 : 0);

        if (mask === 0 || mask === 15) continue;

        const x0 = c * cellW;
        const x1 = x0 + cellW;

        const top: [number, number] = [
          x0 + interpolateEdge(tl, tr, level) * cellW,
          y0,
        ];
        const right: [number, number] = [
          x1,
          y0 + interpolateEdge(tr, br, level) * cellH,
        ];
        const bottom: [number, number] = [
          x0 + interpolateEdge(bl, br, level) * cellW,
          y1,
        ];
        const left: [number, number] = [
          x0,
          y0 + interpolateEdge(tl, bl, level) * cellH,
        ];

        const pushPair = (a: [number, number], b: [number, number]) => {
          segments.push({
            x1: a[0],
            y1: a[1],
            x2: b[0],
            y2: b[1],
            levelIndex,
          });
        };

        switch (mask) {
          case 1:
          case 14:
            pushPair(left, bottom);
            break;
          case 2:
          case 13:
            pushPair(bottom, right);
            break;
          case 3:
          case 12:
            pushPair(left, right);
            break;
          case 4:
          case 11:
            pushPair(top, right);
            break;
          case 5: {
            // 鞍点按中心均值消歧
            const center = (tl + tr + br + bl) * 0.25;
            if (center >= level) {
              pushPair(left, top);
              pushPair(bottom, right);
            } else {
              pushPair(left, bottom);
              pushPair(top, right);
            }
            break;
          }
          case 6:
          case 9:
            pushPair(top, bottom);
            break;
          case 7:
          case 8:
            pushPair(left, top);
            break;
          case 10: {
            const center = (tl + tr + br + bl) * 0.25;
            if (center >= level) {
              pushPair(left, bottom);
              pushPair(top, right);
            } else {
              pushPair(left, top);
              pushPair(bottom, right);
            }
            break;
          }
        }
      }
    }
  }

  return segments;
}

/** 浏览器侧读取氛围底纹预设（无窗口或存储受限时默认返回 `"grid"`）。 */
export function getStoredBgPreset(): BgPreset {
  if (typeof window === "undefined") return "grid";
  try {
    return parseBgPreset(window.localStorage.getItem(BG_PRESET_STORAGE_KEY));
  } catch {
    return "grid";
  }
}

/** 浏览器侧写入氛围底纹预设、同步 `data-bg-preset` 并派发全局事件。 */
export function setBgPreset(preset: BgPreset): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(BG_PRESET_STORAGE_KEY, preset);
  } catch {
    // 忽略无痕模式或存储受限
  }

  if (typeof document !== "undefined") {
    document.documentElement.setAttribute("data-bg-preset", preset);
  }

  window.dispatchEvent(
    new CustomEvent<{ preset: BgPreset }>(BG_PRESET_EVENT_NAME, {
      detail: { preset },
    })
  );
}

/** 浏览器侧循环切换氛围底纹预设并返回新预设。 */
export function cycleBgPreset(): BgPreset {
  const next = nextBgPreset(getStoredBgPreset());
  setBgPreset(next);
  return next;
}
