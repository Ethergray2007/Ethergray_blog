/**
 * 交互实验室元数据与纯图形学数学核心
 * ============================================================
 * 自包含纯计算模块：不碰 DOM，不碰 Astro，不依赖浏览器 API，
 * 供 /lab 画廊页、3 个 Canvas 2D 签名实验、/projects/[slug] 与离线单测共用。
 *
 * 想删掉交互实验室功能？
 *   1. 删掉本文件与 src/scripts/lab-demos/ 目录
 *   2. 删掉 src/pages/lab/index.astro
 *   3. 删掉 Header.astro 与 Breadcrumb.astro 里的 lab 入口
 *   4. 恢复 MotionShowcase.astro 与 projects/[slug].astro 中对本模块的引用
 *   5. 删掉 i18n 里的 lab 命名空间与 practice/tests/lab.ts
 * ============================================================
 */

export type LabDemoKind = "experiment" | "draft";

export type LabDemoId = "rasterizer" | "toon-shading" | "sdf-palette";

export interface LabDemoMeta {
  id: LabDemoId;
  /** 用于 /lab 顶部的「交互实验 / /x/ 草稿舱」筛选 */
  kind: LabDemoKind;
  /** 关联的 /projects/[slug] 项目标识 */
  projectSlug: string;
  tags: readonly string[];
  title: string;
  summary: string;
  /** 简短交互提示，显示在画布工具栏 */
  hint: string;
  /** 是否在 Bento 网格中占据通栏 */
  wide?: boolean;
}

export interface LabDemoMountOptions {
  /** 紧凑模式（如首页双窗预览），收起部分进阶滑块以保持画面呼吸感 */
  compact?: boolean;
  /** 外部显式要求禁用自动动画（尊重 prefers-reduced-motion 或纯净阅读模式） */
  reducedMotion?: boolean;
  /** 由服务端透传的本地化按钮/提示文案 */
  labels?: Record<string, string>;
}

export type LabDemoCleanup = () => void;

export interface LabDemoModule {
  mount: (
    container: HTMLElement,
    options?: LabDemoMountOptions
  ) => LabDemoCleanup;
}

/**
 * /lab 首批 3 个签名交互实验目录。
 * 顺序即画廊默认展示顺序：先两张交互实验并排，再一张 /x/ 草稿舱通栏收尾。
 */
export const LAB_DEMOS: readonly LabDemoMeta[] = [
  {
    id: "rasterizer",
    kind: "experiment",
    projectSlug: "renderer",
    tags: ["C++", "Rendering", "3D Math", "光栅化"],
    title: "三角形重心坐标光栅化",
    summary:
      "拖动三角形的三个顶点并调节像素网格密度，直观观察软件渲染管线如何通过重心坐标完成覆盖测试与颜色插值。",
    hint: "拖拽任意顶点或调节网格分辨率",
  },
  {
    id: "toon-shading",
    kind: "experiment",
    projectSlug: "graphics-lab",
    tags: ["GLSL", "Graphics", "Toon", "Blinn-Phong"],
    title: "Blinn-Phong × 赛璐璐卡通着色",
    summary:
      "在球体表面拖动光源方向与分屏对比线，实时对照写实高光模型与二次元离散色阶、边缘光及描边阈值。",
    hint: "拖动画布移动光源，拖动中线对比着色",
  },
  {
    id: "sdf-palette",
    kind: "draft",
    projectSlug: "graphics-lab",
    tags: ["GLSL", "SDF", "Shader", "Palette"],
    title: "SDF 平滑融合 × 余弦调色盘",
    summary:
      "/x/ 周末草稿舱：调节圆与圆角方块的平滑并集系数 k，探索等高线距离场，并一键复制 Inigo Quilez 余弦调色盘 GLSL 代码。",
    hint: "拖动画布中的圆体，或滑动 k 值观察平滑融合",
    wide: true,
  },
];

export function filterLabDemos(
  kind: "all" | LabDemoKind = "all"
): LabDemoMeta[] {
  if (kind === "all") return [...LAB_DEMOS];
  return LAB_DEMOS.filter(demo => demo.kind === kind);
}

export function getLabDemoById(id: string): LabDemoMeta | undefined {
  return LAB_DEMOS.find(demo => demo.id === id);
}

export function getLabDemosByProject(projectSlug: string): LabDemoMeta[] {
  const normalized = projectSlug.trim().toLowerCase();
  if (!normalized) return [];
  return LAB_DEMOS.filter(
    demo => demo.projectSlug.toLowerCase() === normalized
  );
}

/* ==================================================================
 * 1. 二维重心坐标计算（三角形光栅化核心）
 * ================================================================ */

export interface Vec2 {
  x: number;
  y: number;
}

export interface BarycentricResult {
  /** 顶点 A 对应的权重 */
  u: number;
  /** 顶点 B 对应的权重 */
  v: number;
  /** 顶点 C 对应的权重（u + v + w = 1） */
  w: number;
  /** 点是否位于三角形内部或边界上 */
  inside: boolean;
  /** 有向双倍面积，等于 0 表示三点共线退化 */
  area2: number;
}

/**
 * 计算二维平面上点 (px, py) 相对于三角形 (a, b, c) 的重心坐标。
 *
 * 【为什么用有向双倍面积（叉积比值）而不是先强制排顶点顺逆时针】
 * 用户在画布上自由拖拽顶点时，三角形随时会翻转绕序（CW ↔ CCW）。
 * 分子和分母同时使用同向叉积，绕序符号会自然约掉，无需额外重排顶点，
 * 且退化共线时 |area2| 趋近 0 可以直接拦截，避免除零产生 NaN。
 */
export function computeBarycentric(
  px: number,
  py: number,
  a: Vec2,
  b: Vec2,
  c: Vec2
): BarycentricResult {
  const area2 = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  if (Math.abs(area2) < 1e-9) {
    return { u: 0, v: 0, w: 0, inside: false, area2: 0 };
  }

  const w0 = (b.x - px) * (c.y - py) - (b.y - py) * (c.x - px);
  const w1 = (c.x - px) * (a.y - py) - (c.y - py) * (a.x - px);

  const u = w0 / area2;
  const v = w1 / area2;
  const w = 1 - u - v;

  // 允许极小负容差，避免浮点误差导致精确落在边上的像素闪烁漏点
  const epsilon = -1e-6;
  const inside = u >= epsilon && v >= epsilon && w >= epsilon;

  return { u, v, w, inside, area2 };
}

/* ==================================================================
 * 2. Blinn-Phong 光照 & 二次元赛璐璐（Toon / Cel）着色
 * ================================================================ */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

export function dotVec3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function normalizeVec3(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-9) return { x: 0, y: 0, z: 1 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

export interface BlinnPhongInput {
  normal: Vec3;
  lightDir: Vec3;
  viewDir: Vec3;
  /** 高光指数，越大高光越锐利（常用 8~128） */
  shininess?: number;
  ambient?: number;
  diffuseStrength?: number;
  specularStrength?: number;
}

export interface BlinnPhongResult {
  ndotl: number;
  diffuse: number;
  specular: number;
  intensity: number;
}

/**
 * 标准 Blinn-Phong 光照计算（基于半程向量 H = normalize(L + V)）。
 * 相比 Phong 反射向量，半程向量在大角度掠射时不会出现高光突然截断的伪影。
 */
export function computeBlinnPhong(input: BlinnPhongInput): BlinnPhongResult {
  const n = normalizeVec3(input.normal);
  const l = normalizeVec3(input.lightDir);
  const v = normalizeVec3(input.viewDir);

  const shininess = Math.max(1, input.shininess ?? 32);
  const ambient = clamp01(input.ambient ?? 0.14);
  const diffuseStrength = Math.max(0, input.diffuseStrength ?? 0.76);
  const specularStrength = Math.max(0, input.specularStrength ?? 0.65);

  const ndotl = Math.max(0, dotVec3(n, l));
  const diffuse = ndotl * diffuseStrength;

  let specular = 0;
  if (ndotl > 0) {
    const halfRaw = { x: l.x + v.x, y: l.y + v.y, z: l.z + v.z };
    const halfLen = Math.hypot(halfRaw.x, halfRaw.y, halfRaw.z);
    if (halfLen > 1e-9) {
      const h = {
        x: halfRaw.x / halfLen,
        y: halfRaw.y / halfLen,
        z: halfRaw.z / halfLen,
      };
      const ndoth = Math.max(0, dotVec3(n, h));
      specular = Math.pow(ndoth, shininess) * specularStrength;
    }
  }

  return {
    ndotl,
    diffuse,
    specular,
    intensity: clamp01(ambient + diffuse + specular),
  };
}

export interface ToonShadeInput {
  normal: Vec3;
  lightDir: Vec3;
  viewDir: Vec3;
  /** 赛璐璐色阶数（2~6） */
  bands?: number;
  /** 视线与法线夹角余弦低于该值时判定为外轮廓描边 */
  outlineThreshold?: number;
  /** 边缘光阈值（1 - N·V >= rimThreshold 且受光面触发） */
  rimThreshold?: number;
  /** 硬边高光阈值 */
  specularThreshold?: number;
  shininess?: number;
}

export interface ToonShadeResult {
  /** 离散色阶索引：0 为最暗阴影层，bands - 1 为最亮受光层 */
  bandIndex: number;
  /** 归一化阶梯亮度（保留暗部层次，不会压成死黑） */
  bandValue: number;
  /** 是否触发外轮廓描边 */
  isOutline: boolean;
  /** 是否触发硬边高光斑 */
  hasSpecular: boolean;
  /** 是否触发二次元逆光边缘光 */
  hasRim: boolean;
}

/**
 * 二次元赛璐璐（Cel / Toon）着色量化：
 * 把连续的 N·L 压成离散阶梯色块，叠加硬边高光斑、边缘光与基于 N·V 的轮廓描边。
 */
export function computeToonShade(input: ToonShadeInput): ToonShadeResult {
  const n = normalizeVec3(input.normal);
  const l = normalizeVec3(input.lightDir);
  const v = normalizeVec3(input.viewDir);

  const bands = Math.max(2, Math.min(8, Math.round(input.bands ?? 3)));
  const outlineThreshold = clamp01(input.outlineThreshold ?? 0.24);
  const rimThreshold = clamp01(input.rimThreshold ?? 0.64);
  const specularThreshold = clamp01(input.specularThreshold ?? 0.55);
  const shininess = Math.max(2, input.shininess ?? 40);

  const ndotl = Math.max(0, dotVec3(n, l));
  const ndotv = Math.max(0, dotVec3(n, v));

  // 用半兰伯特略微抬升暗部过渡感，让色阶分布更贴近动画赛璐璐分层
  const wrapped = clamp01(ndotl * 0.88 + 0.08);
  const bandIndex = Math.min(bands - 1, Math.floor(wrapped * bands));
  const bandValue = 0.24 + (bandIndex / (bands - 1)) * 0.76;

  const isOutline = ndotv < outlineThreshold;

  let hasSpecular = false;
  if (!isOutline && ndotl > 0.05) {
    const halfRaw = { x: l.x + v.x, y: l.y + v.y, z: l.z + v.z };
    const halfLen = Math.hypot(halfRaw.x, halfRaw.y, halfRaw.z);
    if (halfLen > 1e-9) {
      const h = {
        x: halfRaw.x / halfLen,
        y: halfRaw.y / halfLen,
        z: halfRaw.z / halfLen,
      };
      const ndoth = Math.max(0, dotVec3(n, h));
      hasSpecular = Math.pow(ndoth, shininess) >= specularThreshold;
    }
  }

  const hasRim = !isOutline && ndotl > 0.15 && 1 - ndotv >= rimThreshold;

  return {
    bandIndex,
    bandValue,
    isOutline,
    hasSpecular,
    hasRim,
  };
}

/* ==================================================================
 * 3. SDF 平滑并集 & Inigo Quilez 余弦调色盘
 * ================================================================ */

/**
 * 二次多项式平滑并集（Inigo Quilez polynomial smooth min）。
 *
 * k <= 0 时退化为普通硬并集 Math.min(a, b)；
 * 当 |a - b| < k 时，在交界处产生平滑圆角融合，结果严格小于等于 min(a, b)。
 */
export function smin(a: number, b: number, k: number): number {
  if (!Number.isFinite(k) || k <= 1e-6) {
    return Math.min(a, b);
  }
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

/** 二维圆的有向距离场（内部为负、边界为 0、外部为正） */
export function sdCircle(
  px: number,
  py: number,
  cx: number,
  cy: number,
  radius: number
): number {
  return Math.hypot(px - cx, py - cy) - radius;
}

/** 二维圆角矩形的有向距离场 */
export function sdRoundedBox(
  px: number,
  py: number,
  cx: number,
  cy: number,
  halfW: number,
  halfH: number,
  radius: number
): number {
  const qx = Math.abs(px - cx) - halfW + radius;
  const qy = Math.abs(py - cy) - halfH + radius;
  return (
    Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) +
    Math.min(Math.max(qx, qy), 0) -
    radius
  );
}

export type RgbTuple = readonly [number, number, number];

export interface CosinePalettePreset {
  id: string;
  name: string;
  subtitle: string;
  a: RgbTuple;
  b: RgbTuple;
  c: RgbTuple;
  d: RgbTuple;
}

/**
 * 4 套预设余弦调色盘（贴合本站粉紫主题与二次元/极光审美）。
 */
export const COSINE_PALETTE_PRESETS: readonly CosinePalettePreset[] = [
  {
    id: "neon-sakura",
    name: "霓虹樱紫",
    subtitle: "品红 · 紫罗兰 · 暖粉高光",
    a: [0.56, 0.42, 0.62],
    b: [0.42, 0.34, 0.36],
    c: [1.0, 1.0, 1.0],
    d: [0.02, 0.22, 0.38],
  },
  {
    id: "aurora-cyber",
    name: "极光青岚",
    subtitle: "极光青 · 靛蓝 · 霓虹紫",
    a: [0.42, 0.54, 0.64],
    b: [0.38, 0.4, 0.34],
    c: [1.0, 1.0, 1.0],
    d: [0.45, 0.18, 0.08],
  },
  {
    id: "twilight-anime",
    name: "黄昏魔术",
    subtitle: "晚霞橘 · 樱红 · 暮蓝",
    a: [0.62, 0.48, 0.52],
    b: [0.36, 0.32, 0.42],
    c: [1.0, 0.85, 0.7],
    d: [0.0, 0.14, 0.42],
  },
  {
    id: "starlight-ice",
    name: "星海冰晶",
    subtitle: "深空蓝 · 冰青 · 淡薰衣草",
    a: [0.48, 0.56, 0.72],
    b: [0.34, 0.32, 0.26],
    c: [1.0, 1.0, 0.85],
    d: [0.58, 0.32, 0.12],
  },
];

/**
 * Inigo Quilez 余弦调色盘公式：
 *   color(t) = a + b * cos(2π * (c * t + d))
 * 四个三维向量就能生成无限平滑且可无缝循环的色带，非常适合距离场着色。
 */
export function evalCosinePalette(
  t: number,
  a: RgbTuple,
  b: RgbTuple,
  c: RgbTuple,
  d: RgbTuple
): [number, number, number] {
  const tau = Math.PI * 2;
  return [
    clamp01(a[0] + b[0] * Math.cos(tau * (c[0] * t + d[0]))),
    clamp01(a[1] + b[1] * Math.cos(tau * (c[1] * t + d[1]))),
    clamp01(a[2] + b[2] * Math.cos(tau * (c[2] * t + d[2]))),
  ];
}

function formatGlslVec3(v: RgbTuple): string {
  const f = (n: number) => (Number.isFinite(n) ? n : 0).toFixed(3);
  return `vec3(${f(v[0])}, ${f(v[1])}, ${f(v[2])})`;
}

/**
 * 生成可直接粘贴进 ShaderToy / WebGL Fragment Shader 的 GLSL 调色盘函数。
 */
export function generatePaletteGlsl(
  a: RgbTuple,
  b: RgbTuple,
  c: RgbTuple,
  d: RgbTuple,
  fnName = "palette"
): string {
  const safeName = /^[A-Za-z_]\w*$/.test(fnName) ? fnName : "palette";
  return [
    `vec3 ${safeName}(float t) {`,
    `  vec3 a = ${formatGlslVec3(a)};`,
    `  vec3 b = ${formatGlslVec3(b)};`,
    `  vec3 c = ${formatGlslVec3(c)};`,
    `  vec3 d = ${formatGlslVec3(d)};`,
    `  return a + b * cos(6.28318 * (c * t + d));`,
    `}`,
  ].join("\n");
}
