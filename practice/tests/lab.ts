/**
 * 交互实验室数学核心与项目演进时间线单元测试
 * ============================================================
 * 自包含：零网络、零数据库、零 DOM，覆盖：
 *   1. 三角形重心坐标（顶点 / 质心 / 外部 / 顺逆绕序 / 共线退化）
 *   2. Blinn-Phong 光照与二次元赛璐璐色阶量化（色阶 / 描边 / 高光 / 边缘光）
 *   3. SDF 平滑并集 smin 与 Inigo Quilez 余弦调色盘 + GLSL 代码生成
 *   4. /lab 实验元数据目录与按类型/项目筛选
 *   5. /projects/[slug] 按项目标签大小写不敏感匹配长文与说说并组装时间线
 *
 * 跑法：npm run lab:test
 * 想删掉：删本文件，并移除 package.json 里的 lab:test。
 * ============================================================
 */
import assert from "node:assert/strict";

import {
  COSINE_PALETTE_PRESETS,
  LAB_DEMOS,
  computeBarycentric,
  computeBlinnPhong,
  computeToonShade,
  evalCosinePalette,
  filterLabDemos,
  generatePaletteGlsl,
  getLabDemoById,
  getLabDemosByProject,
  sdCircle,
  sdRoundedBox,
  smin,
} from "../../src/utils/labDemos.ts";
import {
  buildProjectTimeline,
  findMatchedProjectTags,
  normalizeProjectTagSet,
  type ProjectTimelineNoteInput,
  type ProjectTimelinePostInput,
} from "../../src/utils/projectTimeline.ts";

let passed = 0;

function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✅ ${name}`);
}

function approxEqual(actual: number, expected: number, eps = 1e-5): boolean {
  return Math.abs(actual - expected) <= eps;
}

/* ==================================================================
 * 1. 重心坐标（三角形光栅化核心）
 * ================================================================ */
console.log("\n=== 1. 重心坐标计算 ===");

check("顶点、质心与外部点的重心坐标及 inside 判定正确", () => {
  const a = { x: 0, y: 0 };
  const b = { x: 10, y: 0 };
  const c = { x: 0, y: 10 };

  const atA = computeBarycentric(0, 0, a, b, c);
  assert.ok(atA.inside);
  assert.ok(approxEqual(atA.u, 1) && approxEqual(atA.v, 0) && approxEqual(atA.w, 0));

  const atB = computeBarycentric(10, 0, a, b, c);
  assert.ok(atB.inside);
  assert.ok(approxEqual(atB.u, 0) && approxEqual(atB.v, 1) && approxEqual(atB.w, 0));

  const atC = computeBarycentric(0, 10, a, b, c);
  assert.ok(atC.inside);
  assert.ok(approxEqual(atC.u, 0) && approxEqual(atC.v, 0) && approxEqual(atC.w, 1));

  const centroid = computeBarycentric(10 / 3, 10 / 3, a, b, c);
  assert.ok(centroid.inside);
  assert.ok(approxEqual(centroid.u, 1 / 3));
  assert.ok(approxEqual(centroid.v, 1 / 3));
  assert.ok(approxEqual(centroid.w, 1 / 3));
  assert.ok(approxEqual(centroid.u + centroid.v + centroid.w, 1));

  const outside = computeBarycentric(8, 8, a, b, c);
  assert.equal(outside.inside, false);
  assert.ok(outside.u < 0);
});

check("翻转顶点绕序（CW ↔ CCW）结果一致，共线退化三角形安全拦截", () => {
  const a = { x: 2, y: 1 };
  const b = { x: 12, y: 3 };
  const c = { x: 5, y: 11 };

  const ccw = computeBarycentric(6, 5, a, b, c);
  const cw = computeBarycentric(6, 5, a, c, b);
  assert.equal(ccw.inside, true);
  assert.equal(cw.inside, true);
  assert.ok(approxEqual(ccw.u, cw.u));
  assert.ok(approxEqual(ccw.v, cw.w));
  assert.ok(approxEqual(ccw.w, cw.v));

  const degenerate = computeBarycentric(
    5,
    5,
    { x: 0, y: 0 },
    { x: 5, y: 5 },
    { x: 10, y: 10 }
  );
  assert.equal(degenerate.inside, false);
  assert.equal(degenerate.area2, 0);
});

/* ==================================================================
 * 2. Blinn-Phong 光照与 Toon 赛璐璐着色
 * ================================================================ */
console.log("\n=== 2. Blinn-Phong & Toon 赛璐璐着色 ===");

check("Blinn-Phong 正面受光、背面无高光且高光指数越大收束越紧", () => {
  const normal = { x: 0, y: 0, z: 1 };
  const viewDir = { x: 0, y: 0, z: 1 };

  const front = computeBlinnPhong({
    normal,
    lightDir: { x: 0, y: 0, z: 1 },
    viewDir,
    shininess: 32,
  });
  assert.ok(approxEqual(front.ndotl, 1));
  assert.ok(front.diffuse > 0.5);
  assert.ok(front.specular > 0.5);
  assert.ok(front.intensity >= 0 && front.intensity <= 1);

  const back = computeBlinnPhong({
    normal,
    lightDir: { x: 0, y: 0, z: -1 },
    viewDir,
    shininess: 32,
  });
  assert.equal(back.ndotl, 0);
  assert.equal(back.diffuse, 0);
  assert.equal(back.specular, 0);

  // 斜向光源下，更高的 shininess 会让高光迅速收窄
  const angledLight = { x: 0.6, y: 0, z: 0.8 };
  const softSpec = computeBlinnPhong({
    normal,
    lightDir: angledLight,
    viewDir,
    shininess: 8,
  });
  const sharpSpec = computeBlinnPhong({
    normal,
    lightDir: angledLight,
    viewDir,
    shininess: 64,
  });
  assert.ok(softSpec.specular > sharpSpec.specular);
});

check("Toon 色阶量化单调分层，边缘描边、硬高光与边缘光触发准确", () => {
  const viewDir = { x: 0, y: 0, z: 1 };

  const darkSide = computeToonShade({
    normal: { x: 0, y: 0, z: 1 },
    lightDir: { x: 0, y: 0, z: -1 },
    viewDir,
    bands: 4,
  });
  const midSide = computeToonShade({
    normal: { x: 0, y: 0, z: 1 },
    lightDir: { x: 0.85, y: 0, z: 0.52 },
    viewDir,
    bands: 4,
  });
  const brightSide = computeToonShade({
    normal: { x: 0, y: 0, z: 1 },
    lightDir: { x: 0, y: 0, z: 1 },
    viewDir,
    bands: 4,
  });

  assert.equal(darkSide.bandIndex, 0);
  assert.equal(brightSide.bandIndex, 3);
  assert.ok(darkSide.bandValue < midSide.bandValue);
  assert.ok(midSide.bandValue <= brightSide.bandValue);
  assert.equal(brightSide.isOutline, false);
  assert.equal(brightSide.hasSpecular, true);

  // 掠射视线角度触发外轮廓描边
  const silhouette = computeToonShade({
    normal: { x: 0.99, y: 0, z: 0.14 },
    lightDir: { x: 0, y: 0, z: 1 },
    viewDir,
    outlineThreshold: 0.25,
  });
  assert.equal(silhouette.isOutline, true);
  assert.equal(silhouette.hasSpecular, false);

  // 受光侧近边缘区域触发二次元边缘光
  const rimZone = computeToonShade({
    normal: { x: 0.94, y: 0, z: 0.34 },
    lightDir: { x: 0.5, y: 0.3, z: 0.8 },
    viewDir,
    outlineThreshold: 0.2,
    rimThreshold: 0.6,
  });
  assert.equal(rimZone.isOutline, false);
  assert.equal(rimZone.hasRim, true);
});

/* ==================================================================
 * 3. SDF 平滑并集 smin 与余弦调色盘 GLSL 生成
 * ================================================================ */
console.log("\n=== 3. SDF smin & 余弦调色盘 ===");

check("smin 满足对称性、k=0 退化为硬并集、交界平滑融合严格小于 min", () => {
  assert.equal(smin(0.2, 0.5, 0), 0.2);
  assert.equal(smin(0.2, 0.5, -0.1), 0.2);
  assert.ok(approxEqual(smin(0.2, 0.3, 0.4), smin(0.3, 0.2, 0.4)));

  // |a - b| = 0.1 < k = 0.4 时产生平滑过渡（比硬 min 更小）
  const blended = smin(0.2, 0.3, 0.4);
  assert.ok(blended < 0.2);

  // |a - b| = 0.6 >= k = 0.4 时完全等于 Math.min(a, b)
  assert.ok(approxEqual(smin(0.1, 0.7, 0.4), 0.1));

  // 基本图元距离场符号正确
  assert.ok(sdCircle(0, 0, 0, 0, 0.5) < 0);
  assert.ok(sdCircle(1, 0, 0, 0, 0.5) > 0);
  assert.ok(sdRoundedBox(0, 0, 0, 0, 0.4, 0.4, 0.08) < 0);
  assert.ok(sdRoundedBox(1, 1, 0, 0, 0.4, 0.4, 0.08) > 0);
});

check("余弦调色盘输出严格落在 [0, 1]，GLSL 生成格式合法且含 4 套预设", () => {
  assert.equal(COSINE_PALETTE_PRESETS.length, 4);

  for (const preset of COSINE_PALETTE_PRESETS) {
    for (const t of [-1.25, 0, 0.25, 0.5, 0.87, 2.3]) {
      const [r, g, b] = evalCosinePalette(
        t,
        preset.a,
        preset.b,
        preset.c,
        preset.d
      );
      assert.ok(r >= 0 && r <= 1);
      assert.ok(g >= 0 && g <= 1);
      assert.ok(b >= 0 && b <= 1);
    }
  }

  // 当频率 c 为整数 [1, 1, 1] 时，t 与 t + 1 周期无缝衔接
  const p0 = COSINE_PALETTE_PRESETS[0]!;
  const c0 = evalCosinePalette(0.37, p0.a, p0.b, p0.c, p0.d);
  const c1 = evalCosinePalette(1.37, p0.a, p0.b, p0.c, p0.d);
  assert.ok(approxEqual(c0[0], c1[0]));
  assert.ok(approxEqual(c0[1], c1[1]));
  assert.ok(approxEqual(c0[2], c1[2]));

  const glsl = generatePaletteGlsl(p0.a, p0.b, p0.c, p0.d);
  assert.match(glsl, /^vec3 palette\(float t\) \{/);
  assert.ok(glsl.includes("cos(6.28318 * (c * t + d))"));
  assert.ok(glsl.includes("vec3 a = vec3("));
  assert.ok(glsl.includes("vec3 d = vec3("));

  // 非法函数名回退为 palette
  const fallbackGlsl = generatePaletteGlsl(p0.a, p0.b, p0.c, p0.d, "123-bad");
  assert.match(fallbackGlsl, /^vec3 palette\(float t\) \{/);
});

/* ==================================================================
 * 4. /lab 实验目录与项目关联
 * ================================================================ */
console.log("\n=== 4. /lab 元数据与项目关联 ===");

check("首批 3 个签名实验目录完整，支持实验/草稿舱筛选与项目反查", () => {
  assert.equal(LAB_DEMOS.length, 3);
  assert.equal(filterLabDemos("all").length, 3);
  assert.equal(filterLabDemos("experiment").length, 2);
  assert.equal(filterLabDemos("draft").length, 1);

  assert.equal(getLabDemoById("rasterizer")?.projectSlug, "renderer");
  assert.equal(getLabDemosByProject("renderer").length, 1);
  assert.equal(getLabDemosByProject("GRAPHICS-LAB").length, 2);
  assert.equal(getLabDemosByProject("unknown").length, 0);
});

/* ==================================================================
 * 5. 项目标签关联文章/说说演进时间线
 * ================================================================ */
console.log("\n=== 5. 项目演进时间线匹配 ===");

check("按项目 tags 大小写不敏感匹配长文与说说，合并倒序输出", () => {
  const tagSet = normalizeProjectTagSet([" OpenGL ", "GLSL", "Graphics", ""]);
  assert.deepEqual([...tagSet], ["opengl", "glsl", "graphics"]);

  const matched = findMatchedProjectTags(
    ["glsl", "TypeScript", "GLSL", "opengl"],
    tagSet
  );
  assert.deepEqual(matched, ["glsl", "opengl"]);

  const posts: ProjectTimelinePostInput[] = [
    {
      id: "shader-intro",
      data: {
        title: "GLSL 着色器入门",
        description: "从片元着色器开始理解屏幕空间坐标。",
        tags: ["glsl", "Shader"],
        pubDatetime: new Date("2026-10-10T10:00:00Z"),
        modDatetime: null,
      },
    },
    {
      id: "unrelated-post",
      data: {
        title: "PostgreSQL 调优笔记",
        description: "与图形学无关的文章。",
        tags: ["PostgreSQL", "Backend"],
        pubDatetime: new Date("2026-11-01T10:00:00Z"),
      },
    },
    {
      id: "opengl-camera",
      data: {
        title: "OpenGL 相机矩阵推导",
        description: "LookAt 与透视投影矩阵。",
        tags: ["OPENGL", "Math"],
        pubDatetime: new Date("2026-11-15T10:00:00Z"),
      },
    },
  ];

  const notes: ProjectTimelineNoteInput[] = [
    {
      id: 11,
      body: "今晚调通了第一个 OpenGL 帧缓冲！",
      tags: ["opengl", "日常"],
      mood: "coding",
      publishedAt: new Date("2026-11-10T20:00:00Z"),
    },
    {
      id: 12,
      body: "今天去吃了拉面。",
      tags: ["生活"],
      mood: "happy",
      publishedAt: new Date("2026-11-20T12:00:00Z"),
    },
    {
      id: 13,
      body: "写了个 SDF 平滑融合草稿。",
      tags: ["Graphics"],
      mood: null,
      publishedAt: new Date("2026-11-15T10:00:00Z"),
    },
  ];

  const timeline = buildProjectTimeline(
    ["OpenGL", "GLSL", "Graphics"],
    posts,
    notes
  );

  assert.equal(timeline.postCount, 2);
  assert.equal(timeline.noteCount, 2);
  assert.equal(timeline.items.length, 4);

  // 同时间戳下长文排在说说之前，其余按最新在前倒序
  assert.deepEqual(
    timeline.items.map(item => `${item.kind}:${item.id}`),
    ["post:opengl-camera", "note:13", "note:11", "post:shader-intro"]
  );
});

check("项目无 tags 或无匹配内容时优雅返回空时间线", () => {
  const emptyTags = buildProjectTimeline([], [], []);
  assert.equal(emptyTags.items.length, 0);
  assert.equal(emptyTags.postCount, 0);
  assert.equal(emptyTags.noteCount, 0);

  const noMatch = buildProjectTimeline(
    ["Rust"],
    [
      {
        id: "astro-1",
        data: {
          title: "Astro 实践",
          description: "desc",
          tags: ["Astro"],
          pubDatetime: new Date("2026-10-01T00:00:00Z"),
        },
      },
    ],
    []
  );
  assert.equal(noMatch.items.length, 0);
});

console.log(`\n🎉 交互实验室与项目时间线测试：${passed} 项通过。`);
