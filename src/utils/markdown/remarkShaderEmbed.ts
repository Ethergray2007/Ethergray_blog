/**
 * 零 MDX 实时 GLSL 沙盒 AST 围栏插件（remarkShaderEmbed）
 * ============================================================
 * 自包含 AST 插件：纯计算，不碰 DOM，不碰 Astro，零 Node 依赖
 * （客户端沙盒引擎也复用本文件导出的类型与颜色/指令解析纯函数）。
 *
 * 支持围栏写法：
 *   - ```glsl-live
 *   - ```glsl live
 * 普通 ```glsl 代码块完全放行，继续走 Shiki 语法高亮。
 *
 * 支持着色器源码头部声明注释：
 *   - // @title 标题（可选，长度上限 80）
 *   - // @height 320（可选，自动限制在 180~560）
 *   - // @uniform float u_speed 1.0 [0.0, 3.0] 速度
 *   - // @uniform vec3 u_accent #f06292 主题色
 *
 * 安全边界：
 *   · 不使用 pre.astro-code 或 pre.mermaid，避免与 CopyCodeButton / astro-mermaid 冲突
 *   · data-shader-payload 与静态降级代码全部严格转义，阻断标题/源码中的 XSS 注入
 *   · 仅注册在文章管线（markdownConfig），绝不挂到说说轻量管线（noteMarkdownConfig）
 *
 * 想删掉这个功能？
 *   1. 删掉本文件、src/scripts/shaderSandbox.ts、src/styles/shader-sandbox.css
 *   2. 删掉 src/pages/posts/[...slug]/_components/ShaderSandboxHost.astro
 *   3. 移除 src/lib/markdownConfig.ts 里的 remarkShaderEmbed 导入与注册
 *   4. 移除文章页与后台预览页的挂载调用、src/i18n/ 的 shaderSandbox 段及测试文件
 * ============================================================
 */

export type ShaderMarkdownNode = {
  type: string;
  lang?: string | null;
  meta?: string | null;
  value?: string;
  children?: ShaderMarkdownNode[];
};

export type ShaderFloatUniform = {
  type: "float";
  name: string;
  defaultValue: number;
  min: number;
  max: number;
  label: string;
};

export type ShaderVec3Uniform = {
  type: "vec3";
  name: string;
  /** 标准化后的 7 位十六进制颜色，供 <input type="color"> 直接使用 */
  defaultHex: string;
  /** 归一化 RGB [0..1, 0..1, 0..1]，供 WebGL2 uniform3f 直接传参 */
  defaultValue: [number, number, number];
  label: string;
};

export type ShaderUniformSpec = ShaderFloatUniform | ShaderVec3Uniform;

export type ShaderEmbedPayload = {
  title: string;
  height: number;
  uniforms: ShaderUniformSpec[];
  source: string;
};

export const SHADER_TITLE_MAX_LENGTH = 80;
export const SHADER_LABEL_MAX_LENGTH = 40;
export const SHADER_DEFAULT_HEIGHT = 320;
export const SHADER_MIN_HEIGHT = 180;
export const SHADER_MAX_HEIGHT = 560;
export const SHADER_MAX_UNIFORMS = 12;

/** 沙盒引擎内置提供的 uniform 名称，避免自定义滑块与内置变量重名冲突 */
const BUILTIN_UNIFORM_NAMES = new Set([
  "u_time",
  "u_resolution",
  "u_mouse",
  "u_theme",
]);

const GLSL_IDENT_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const TITLE_DIRECTIVE_RE = /^\s*\/\/\s*@title(?:[ \t]+(.*))?$/;
const HEIGHT_DIRECTIVE_RE =
  /^\s*\/\/\s*@height[ \t]+(-?\d+(?:\.\d+)?)(?:px)?\s*$/i;
const FLOAT_UNIFORM_RE =
  /^\s*\/\/\s*@uniform[ \t]+float[ \t]+([a-zA-Z_][a-zA-Z0-9_]*)[ \t]+([+-]?(?:\d+\.?\d*|\.\d+))(?:\s*\[\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*,\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*\])?(?:[ \t]+(.*))?$/;
const VEC3_UNIFORM_RE =
  /^\s*\/\/\s*@uniform[ \t]+vec3[ \t]+([a-zA-Z_][a-zA-Z0-9_]*)[ \t]+(#[0-9a-fA-F]{3}|#[0-9a-fA-F]{6})(?:[ \t]+(.*))?$/;

export function escapeShaderHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    character =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[character]!
  );
}

/**
 * 判断某个 Markdown 代码围栏是否应被转换为实时 GLSL 沙盒。
 * 仅命中 ```glsl-live 或带独立词元 live 的 ```glsl live；普通 ```glsl 完全放行。
 */
export function isLiveGlslFence(
  lang?: string | null,
  meta?: string | null
): boolean {
  const normalizedLang = (lang ?? "").trim().toLowerCase();
  if (normalizedLang === "glsl-live") {
    return true;
  }
  if (normalizedLang === "glsl") {
    return /\blive\b/i.test(meta ?? "");
  }
  return false;
}

/**
 * 将 #RGB 或 #RRGGBB 规范化为小写 #rrggbb，非法输入返回 null。
 */
export function normalizeHexColor(raw: string): string | null {
  const trimmed = raw.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const r = trimmed[1]!;
    const g = trimmed[2]!;
    const b = trimmed[3]!;
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return null;
}

/**
 * 将 #RGB / #RRGGBB 转为归一化 RGB 元组 [0..1, 0..1, 0..1]。
 */
export function hexToNormalizedRgb(
  raw: string
): [number, number, number] | null {
  const hex = normalizeHexColor(raw);
  if (!hex) return null;
  const r = Number.parseInt(hex.slice(1, 3), 16) / 255;
  const g = Number.parseInt(hex.slice(3, 5), 16) / 255;
  const b = Number.parseInt(hex.slice(5, 7), 16) / 255;
  return [r, g, b];
}

function clampHeight(raw: number): number {
  if (!Number.isFinite(raw)) return SHADER_DEFAULT_HEIGHT;
  return Math.min(
    SHADER_MAX_HEIGHT,
    Math.max(SHADER_MIN_HEIGHT, Math.round(raw))
  );
}

/**
 * 校验并规范化 float uniform 的 min / max / defaultValue：
 *   · 若 min > max 自动交换
 *   · 若 min === max 扩展 max = min + 1，保证滑块拥有可拖动区间
 *   · 若 defaultValue 越界则自动夹紧到 [min, max]
 */
function normalizeFloatRange(
  rawDefault: number,
  rawMin?: number,
  rawMax?: number
): { min: number; max: number; defaultValue: number } | null {
  if (!Number.isFinite(rawDefault)) return null;

  let min =
    rawMin !== undefined && Number.isFinite(rawMin)
      ? rawMin
      : Math.min(0, rawDefault);
  let max =
    rawMax !== undefined && Number.isFinite(rawMax)
      ? rawMax
      : Math.max(1, rawDefault);

  if (min > max) {
    [min, max] = [max, min];
  }
  if (min === max) {
    max = min + 1;
  }

  const defaultValue = Math.min(max, Math.max(min, rawDefault));
  return { min, max, defaultValue };
}

/**
 * 解析着色器源码中的声明注释（@title / @height / @uniform）。
 * 导出为纯函数，便于单元测试及客户端编辑重编译复用。
 */
export function parseShaderSource(rawSource: string): ShaderEmbedPayload {
  const source = rawSource.replace(/\r\n?/g, "\n").replace(/\n+$/, "");
  const lines = source.split("\n");

  let title = "";
  let height = SHADER_DEFAULT_HEIGHT;
  const uniforms: ShaderUniformSpec[] = [];
  const seenUniforms = new Set<string>();

  for (const line of lines) {
    const titleMatch = TITLE_DIRECTIVE_RE.exec(line);
    if (titleMatch) {
      const candidate = (titleMatch[1] ?? "").trim();
      if (candidate) {
        title = candidate.slice(0, SHADER_TITLE_MAX_LENGTH);
      }
      continue;
    }

    const heightMatch = HEIGHT_DIRECTIVE_RE.exec(line);
    if (heightMatch) {
      height = clampHeight(Number(heightMatch[1]));
      continue;
    }

    if (uniforms.length >= SHADER_MAX_UNIFORMS) {
      continue;
    }

    const floatMatch = FLOAT_UNIFORM_RE.exec(line);
    if (floatMatch) {
      const name = floatMatch[1]!;
      if (
        !GLSL_IDENT_RE.test(name) ||
        BUILTIN_UNIFORM_NAMES.has(name) ||
        seenUniforms.has(name)
      ) {
        continue;
      }

      const rawDefault = Number(floatMatch[2]);
      const rawMin =
        floatMatch[3] !== undefined ? Number(floatMatch[3]) : undefined;
      const rawMax =
        floatMatch[4] !== undefined ? Number(floatMatch[4]) : undefined;
      const range = normalizeFloatRange(rawDefault, rawMin, rawMax);
      if (!range) continue;

      const label =
        (floatMatch[5] ?? "").trim().slice(0, SHADER_LABEL_MAX_LENGTH) || name;
      seenUniforms.add(name);
      uniforms.push({
        type: "float",
        name,
        defaultValue: range.defaultValue,
        min: range.min,
        max: range.max,
        label,
      });
      continue;
    }

    const vec3Match = VEC3_UNIFORM_RE.exec(line);
    if (vec3Match) {
      const name = vec3Match[1]!;
      if (
        !GLSL_IDENT_RE.test(name) ||
        BUILTIN_UNIFORM_NAMES.has(name) ||
        seenUniforms.has(name)
      ) {
        continue;
      }

      const defaultHex = normalizeHexColor(vec3Match[2]!);
      const defaultValue = defaultHex ? hexToNormalizedRgb(defaultHex) : null;
      if (!defaultHex || !defaultValue) continue;

      const label =
        (vec3Match[3] ?? "").trim().slice(0, SHADER_LABEL_MAX_LENGTH) || name;
      seenUniforms.add(name);
      uniforms.push({
        type: "vec3",
        name,
        defaultHex,
        defaultValue,
        label,
      });
    }
  }

  return {
    title,
    height,
    uniforms,
    source,
  };
}

/**
 * 将解析后的 ShaderEmbedPayload 渲染为语义占位容器与无 JS 静态降级源码块。
 * 绝不使用 pre.astro-code / pre.mermaid，避免被复制按钮或 Mermaid 误扫。
 */
export function renderShaderEmbedHtml(payload: ShaderEmbedPayload): string {
  // 把 JSON 中的 < / > / & 先写成 Unicode 转义：即使 rehype-raw 解析后由 rehype-stringify
  // 按 HTML5 规则在属性值内保留字面 < >，最终 HTML 源码中也绝不会出现裸 <script> 或 <img>。
  const safeJson = JSON.stringify(payload)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");
  const encodedPayload = escapeShaderHtml(safeJson);
  const fallbackTitle = escapeShaderHtml(payload.title || "GLSL Shader");
  const escapedSource = escapeShaderHtml(payload.source);

  return [
    `<div class="ether-shader-embed not-prose" data-shader-embed="true" data-shader-payload="${encodedPayload}">`,
    `<div class="ether-shader-embed__fallback">`,
    `<div class="ether-shader-embed__fallback-bar">`,
    `<span class="ether-shader-embed__fallback-title">${fallbackTitle}</span>`,
    `<span class="ether-shader-embed__fallback-badge">GLSL</span>`,
    `</div>`,
    `<pre class="ether-shader-embed__fallback-pre"><code class="ether-shader-embed__fallback-code">${escapedSource}</code></pre>`,
    `</div>`,
    `</div>`,
  ].join("");
}

/**
 * 剥离 GLSL 中的单行与多行注释（GLSL 无字符串字面量，正则剥离精确可靠）。
 * 仅用于存在性检测，避免 `// @uniform float u_speed` 等注释被误判为已声明的 GLSL 语句。
 */
export function stripGlslComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "");
}

/**
 * 把用户编写的 GLSL 片段着色器包装为合法 WebGL2 (#version 300 es) 源码，
 * 同时返回前置注入行数以便将编译报错行号精准映射回编辑区。
 */
export function buildFragmentSource(
  userSource: string,
  uniforms: readonly ShaderUniformSpec[]
): { source: string; preambleLines: number } {
  const normalized = userSource.replace(/\r\n?/g, "\n");
  const codeOnly = stripGlslComments(normalized);
  const versionLineRe = /^[ \t]*#version\s+300\s+es\b[^\n]*/m;

  if (versionLineRe.test(codeOnly)) {
    // WebGL2 要求 #version 300 es 位于首行；若前面有 // @title 注释则把 #version 提到最前，
    // 原位留空注释保持后续行号仅偏移 +1。
    const stripped = normalized.replace(
      versionLineRe,
      "// (version hoisted to line 1)"
    );
    return {
      source: `#version 300 es\n${stripped}`,
      preambleLines: 1,
    };
  }

  const preamble: string[] = ["#version 300 es", "precision highp float;"];

  const builtins: Array<{ type: string; name: string }> = [
    { type: "float", name: "u_time" },
    { type: "vec2", name: "u_resolution" },
    { type: "vec2", name: "u_mouse" },
    { type: "float", name: "u_theme" },
  ];

  const hasUniformDecl = (name: string): boolean =>
    new RegExp(
      `\\buniform\\s+(?:(?:highp|mediump|lowp)\\s+)?\\w+\\s+(?:\\w+\\s*,\\s*)*${name}\\b`
    ).test(codeOnly);

  for (const builtin of builtins) {
    if (!hasUniformDecl(builtin.name)) {
      preamble.push(`uniform ${builtin.type} ${builtin.name};`);
    }
  }

  for (const uniform of uniforms) {
    if (!hasUniformDecl(uniform.name)) {
      preamble.push(`uniform ${uniform.type} ${uniform.name};`);
    }
  }

  const hasOutVec4 = /\bout\s+(?:highp\s+|mediump\s+|lowp\s+)?vec4\b/.test(
    codeOnly
  );
  const usesGlFragColor = /\bgl_FragColor\b/.test(codeOnly);
  const hasMain = /\bvoid\s+main\s*\(/.test(codeOnly);
  const hasMainImage = /\bvoid\s+mainImage\s*\(/.test(codeOnly);

  let epilogue = "";
  if (!hasOutVec4) {
    if (usesGlFragColor) {
      preamble.push("out vec4 _ether_frag_color;");
      preamble.push("#define gl_FragColor _ether_frag_color");
    } else if (hasMainImage && !hasMain) {
      preamble.push("out vec4 _ether_frag_color;");
      epilogue =
        "\nvoid main() { mainImage(_ether_frag_color, gl_FragCoord.xy); }\n";
    } else {
      preamble.push("out vec4 fragColor;");
    }
  }

  return {
    source: `${preamble.join("\n")}\n${normalized}${epilogue}`,
    preambleLines: preamble.length,
  };
}

/**
 * Remark 插件入口：仅注册到文章管线（markdownConfig），放在 remarkMermaid 附近、Shiki 之前。
 */
export function remarkShaderEmbed() {
  return (tree: ShaderMarkdownNode) => {
    function visit(node: ShaderMarkdownNode): void {
      if (node.type === "code" && isLiveGlslFence(node.lang, node.meta)) {
        const payload = parseShaderSource(node.value ?? "");
        node.type = "html";
        node.value = renderShaderEmbedHtml(payload);
        delete node.lang;
        delete node.meta;
        return;
      }
      node.children?.forEach(visit);
    }

    visit(tree);
  };
}
