/**
 * 单共享离屏 WebGL2 实时 GLSL 沙盒引擎
 * ============================================================
 * 原生 TypeScript，零第三方框架依赖，按需懒加载。
 *
 * 【为什么只用 1 个共享离屏 WebGL2 Canvas】
 * 浏览器对单页并发 WebGL Context 有严格上限（通常 8~16 个），超出后最早的
 * 上下文会被静默回收成黑屏。本引擎全页仅维护 1 个离屏 WebGL2 <canvas>，
 * 每张可见沙盒卡片只持有轻量的 2D <canvas> 并通过 drawImage 拷帧；配合
 * IntersectionObserver 离屏自动暂停、无活跃卡片时彻底停掉 rAF，实现长文
 * 嵌入十余个 Shader 依然零掉帧、零黑屏。
 *
 * 想删掉这个功能？
 *   见 src/utils/markdown/remarkShaderEmbed.ts 头部说明。
 * ============================================================
 */

import { CALM_MODE_EVENT_NAME } from "../utils/commandPalette";
import {
  hexToNormalizedRgb,
  parseShaderSource,
  SHADER_DEFAULT_HEIGHT,
  SHADER_MAX_HEIGHT,
  SHADER_MIN_HEIGHT,
  type ShaderEmbedPayload,
  type ShaderUniformSpec,
} from "../utils/markdown/remarkShaderEmbed";

export type ShaderSandboxLabels = {
  defaultTitle: string;
  badgeLive: string;
  badgePaused: string;
  badgeError: string;
  play: string;
  pause: string;
  reset: string;
  showCode: string;
  hideCode: string;
  editorLabel: string;
  uniformsHint: string;
  compileErrorTitle: string;
  compileOk: string;
  webglUnsupported: string;
  contextLost: string;
  pausedForMotion: string;
};

const DEFAULT_LABELS: ShaderSandboxLabels = {
  defaultTitle: "实时 GLSL 着色器",
  badgeLive: "实时",
  badgePaused: "已暂停",
  badgeError: "编译错误",
  play: "播放",
  pause: "暂停",
  reset: "重置",
  showCode: "编辑 GLSL",
  hideCode: "收起代码",
  editorLabel: "GLSL 片段着色器源码",
  uniformsHint:
    "内置 Uniform：u_time、u_resolution、u_mouse、u_theme（0=浅色 / 1=深色）",
  compileErrorTitle: "着色器编译错误",
  compileOk: "编译通过",
  webglUnsupported: "当前浏览器不支持 WebGL2，已降级展示静态 GLSL 源码。",
  contextLost: "WebGL2 上下文暂时丢失，等待恢复中……",
  pausedForMotion: "已按减弱动效或纯净阅读模式暂停，已渲染静态首帧。",
};

const VERTEX_SHADER_SOURCE = `#version 300 es
layout(location = 0) in vec2 a_pos;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

/** 全屏大三角形，单次 drawArrays 覆盖 NDC [-1, 1] 无需索引缓冲 */
const FULLSCREEN_TRIANGLE = new Float32Array([-1, -1, 3, -1, -1, 3]);

const MAX_DPR = 2;
const MAX_BACKING_DIM = 1920;
const RECOMPILE_DEBOUNCE_MS = 280;

type UniformRuntimeValue = number | [number, number, number];

type UniformControlBinding = {
  spec: ShaderUniformSpec;
  input: HTMLInputElement;
  readout: HTMLSpanElement;
};

type CompiledShaderProgram = {
  program: WebGLProgram;
  builtinLocations: {
    u_time: WebGLUniformLocation | null;
    u_resolution: WebGLUniformLocation | null;
    u_mouse: WebGLUniformLocation | null;
    u_theme: WebGLUniformLocation | null;
  };
  customLocations: Map<string, WebGLUniformLocation | null>;
};

type SandboxInstance = {
  container: HTMLElement;
  initialPayload: ShaderEmbedPayload;
  currentSource: string;
  uniforms: ShaderUniformSpec[];
  uniformValues: Map<string, UniformRuntimeValue>;
  uniformBindings: UniformControlBinding[];
  labels: ShaderSandboxLabels;

  viewportEl: HTMLDivElement;
  canvas2d: HTMLCanvasElement;
  ctx2d: CanvasRenderingContext2D | null;
  badgeEl: HTMLSpanElement;
  playBtn: HTMLButtonElement;
  resetBtn: HTMLButtonElement;
  codeToggleBtn: HTMLButtonElement;
  editorPanelEl: HTMLDivElement;
  textareaEl: HTMLTextAreaElement;
  errorEl: HTMLPreElement;
  noticeEl: HTMLParagraphElement;

  compiled: CompiledShaderProgram | null;
  hasCompileError: boolean;
  playing: boolean;
  userPaused: boolean;
  visible: boolean;
  dirty: boolean;
  elapsedSec: number;
  mouse: [number, number];
  pixelWidth: number;
  pixelHeight: number;
  compileTimer: number | undefined;
  cleanups: Array<() => void>;
};

let sharedCanvas: HTMLCanvasElement | null = null;
let sharedGl: WebGL2RenderingContext | null = null;
let sharedVertexShader: WebGLShader | null = null;
let sharedVao: WebGLVertexArrayObject | null = null;
let sharedVbo: WebGLBuffer | null = null;
let webglSupported: boolean | null = null;
let contextLost = false;

let rafId: number | null = null;
let lastFrameTime = 0;
let cachedThemeValue = 0;

let intersectionObserver: IntersectionObserver | null = null;
let resizeObserver: ResizeObserver | null = null;
let themeObserver: MutationObserver | null = null;
let reducedMotionMql: MediaQueryList | null = null;
let globalsBound = false;
let nextControlId = 1;

const instances = new Map<HTMLElement, SandboxInstance>();

function readDocumentLabels(): Partial<ShaderSandboxLabels> {
  if (typeof document === "undefined") return {};
  const scriptEl = document.getElementById("shader-sandbox-i18n");
  if (!scriptEl?.textContent) return {};
  try {
    const parsed = JSON.parse(scriptEl.textContent) as unknown;
    if (parsed && typeof parsed === "object") {
      return parsed as Partial<ShaderSandboxLabels>;
    }
  } catch {
    // 忽略损坏的文案脚本，回退默认中文文案
  }
  return {};
}

function resolveLabels(
  override?: Partial<ShaderSandboxLabels>
): ShaderSandboxLabels {
  return {
    ...DEFAULT_LABELS,
    ...readDocumentLabels(),
    ...(override ?? {}),
  };
}

function readCurrentThemeValue(): number {
  if (typeof document === "undefined") return 0;
  return document.documentElement.dataset.theme === "dark" ? 1.0 : 0.0;
}

function isReducedMotionActive(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false
  );
}

function isCalmModeActive(): boolean {
  if (typeof document === "undefined") return false;
  return document.documentElement.dataset.calmMode === "true";
}

function shouldAutoPause(): boolean {
  return isReducedMotionActive() || isCalmModeActive();
}

function clampHeight(height: number): number {
  if (!Number.isFinite(height)) return SHADER_DEFAULT_HEIGHT;
  return Math.min(
    SHADER_MAX_HEIGHT,
    Math.max(SHADER_MIN_HEIGHT, Math.round(height))
  );
}

/**
 * 把用户编写的 GLSL 片段着色器包装为合法 WebGL2 (#version 300 es) 源码，
 * 同时返回前置注入行数以便将编译报错行号精准映射回编辑区。
 */
function buildFragmentSource(
  userSource: string,
  uniforms: readonly ShaderUniformSpec[]
): { source: string; preambleLines: number } {
  const normalized = userSource.replace(/\r\n?/g, "\n");
  const versionLineRe = /^[ \t]*#version\s+300\s+es\b[^\n]*/m;

  if (versionLineRe.test(normalized)) {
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

  for (const builtin of builtins) {
    const declRe = new RegExp(`\\buniform\\s+\\w+\\s+${builtin.name}\\b`);
    if (!declRe.test(normalized)) {
      preamble.push(`uniform ${builtin.type} ${builtin.name};`);
    }
  }

  for (const uniform of uniforms) {
    const declRe = new RegExp(`\\buniform\\s+\\w+\\s+${uniform.name}\\b`);
    if (!declRe.test(normalized)) {
      preamble.push(`uniform ${uniform.type} ${uniform.name};`);
    }
  }

  const hasOutVec4 = /\bout\s+(?:highp\s+|mediump\s+|lowp\s+)?vec4\b/.test(
    normalized
  );
  const usesGlFragColor = /\bgl_FragColor\b/.test(normalized);
  const hasMain = /\bvoid\s+main\s*\(/.test(normalized);
  const hasMainImage = /\bvoid\s+mainImage\s*\(/.test(normalized);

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

function remapCompileLog(rawLog: string, preambleLines: number): string {
  return rawLog
    .trim()
    .replace(
      /(ERROR|WARNING):\s*(\d+):(\d+):/g,
      (_full, level: string, col: string, lineStr: string) => {
        const mappedLine = Math.max(1, Number(lineStr) - preambleLines);
        return `${level}: L${mappedLine}:${col}:`;
      }
    );
}

function handleWebglContextLost(event: Event): void {
  event.preventDefault();
  contextLost = true;
  stopLoop();

  for (const instance of instances.values()) {
    instance.compiled = null;
    updateStatusBadge(instance);
    setNotice(instance, instance.labels.contextLost);
  }
}

function handleWebglContextRestored(): void {
  contextLost = false;
  if (!sharedGl) return;
  if (!initSharedPipeline(sharedGl)) {
    return;
  }

  for (const instance of instances.values()) {
    compileInstance(instance, instance.currentSource);
    setNotice(
      instance,
      !instance.playing && shouldAutoPause()
        ? instance.labels.pausedForMotion
        : ""
    );
    instance.dirty = true;
  }

  scheduleLoop();
}

function initSharedPipeline(gl: WebGL2RenderingContext): boolean {
  const vs = gl.createShader(gl.VERTEX_SHADER);
  if (!vs) return false;
  gl.shaderSource(vs, VERTEX_SHADER_SOURCE);
  gl.compileShader(vs);
  if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) {
    gl.deleteShader(vs);
    return false;
  }

  const vao = gl.createVertexArray();
  const vbo = gl.createBuffer();
  if (!vao || !vbo) {
    gl.deleteShader(vs);
    if (vao) gl.deleteVertexArray(vao);
    if (vbo) gl.deleteBuffer(vbo);
    return false;
  }

  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, FULLSCREEN_TRIANGLE, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);

  sharedVertexShader = vs;
  sharedVao = vao;
  sharedVbo = vbo;
  return true;
}

function ensureSharedWebgl(): WebGL2RenderingContext | null {
  if (typeof document === "undefined") return null;
  if (webglSupported === false) return null;
  if (sharedGl && !sharedGl.isContextLost()) {
    return sharedGl;
  }

  if (!sharedCanvas) {
    sharedCanvas = document.createElement("canvas");
    sharedCanvas.width = 2;
    sharedCanvas.height = 2;
    sharedCanvas.addEventListener(
      "webglcontextlost",
      handleWebglContextLost,
      false
    );
    sharedCanvas.addEventListener(
      "webglcontextrestored",
      handleWebglContextRestored,
      false
    );
  }

  const gl = sharedCanvas.getContext("webgl2", {
    alpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: false,
    powerPreference: "default",
  });

  if (!gl) {
    webglSupported = false;
    sharedCanvas.removeEventListener(
      "webglcontextlost",
      handleWebglContextLost,
      false
    );
    sharedCanvas.removeEventListener(
      "webglcontextrestored",
      handleWebglContextRestored,
      false
    );
    sharedCanvas = null;
    return null;
  }

  if (!initSharedPipeline(gl)) {
    webglSupported = false;
    return null;
  }

  webglSupported = true;
  contextLost = false;
  sharedGl = gl;
  return gl;
}

function destroySharedWebgl(): void {
  if (sharedGl) {
    for (const instance of instances.values()) {
      if (instance.compiled) {
        sharedGl.deleteProgram(instance.compiled.program);
        instance.compiled = null;
      }
    }
    if (sharedVertexShader) {
      sharedGl.deleteShader(sharedVertexShader);
      sharedVertexShader = null;
    }
    if (sharedVbo) {
      sharedGl.deleteBuffer(sharedVbo);
      sharedVbo = null;
    }
    if (sharedVao) {
      sharedGl.deleteVertexArray(sharedVao);
      sharedVao = null;
    }
  }

  if (sharedCanvas) {
    sharedCanvas.removeEventListener(
      "webglcontextlost",
      handleWebglContextLost,
      false
    );
    sharedCanvas.removeEventListener(
      "webglcontextrestored",
      handleWebglContextRestored,
      false
    );
  }

  if (sharedGl && !sharedGl.isContextLost()) {
    // 显式释放离屏 WebGL2 上下文，避免 View Transitions 多次切页等待 GC 占满上限
    sharedGl.getExtension("WEBGL_lose_context")?.loseContext();
  }

  sharedGl = null;
  sharedCanvas = null;
  contextLost = false;
  webglSupported = null;
}

function compileInstance(instance: SandboxInstance, source: string): boolean {
  const gl = ensureSharedWebgl();
  if (!gl || !sharedVertexShader || contextLost) {
    return false;
  }

  const { source: wrappedSource, preambleLines } = buildFragmentSource(
    source,
    instance.uniforms
  );

  const fs = gl.createShader(gl.FRAGMENT_SHADER);
  if (!fs) return false;
  gl.shaderSource(fs, wrappedSource);
  gl.compileShader(fs);

  if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
    const rawLog = gl.getShaderInfoLog(fs) ?? "Fragment shader compile failed";
    gl.deleteShader(fs);
    const formatted = remapCompileLog(rawLog, preambleLines);
    showCompileError(instance, formatted);
    return false;
  }

  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(fs);
    return false;
  }

  gl.attachShader(program, sharedVertexShader);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(fs);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const rawLog =
      gl.getProgramInfoLog(program) ?? "Shader program link failed";
    gl.deleteProgram(program);
    showCompileError(instance, remapCompileLog(rawLog, preambleLines));
    return false;
  }

  if (instance.compiled) {
    gl.deleteProgram(instance.compiled.program);
  }

  const customLocations = new Map<string, WebGLUniformLocation | null>();
  for (const spec of instance.uniforms) {
    customLocations.set(spec.name, gl.getUniformLocation(program, spec.name));
  }

  instance.compiled = {
    program,
    builtinLocations: {
      u_time: gl.getUniformLocation(program, "u_time"),
      u_resolution: gl.getUniformLocation(program, "u_resolution"),
      u_mouse: gl.getUniformLocation(program, "u_mouse"),
      u_theme: gl.getUniformLocation(program, "u_theme"),
    },
    customLocations,
  };
  instance.hasCompileError = false;
  instance.errorEl.textContent = "";
  instance.errorEl.hidden = true;
  instance.dirty = true;
  updateStatusBadge(instance);
  return true;
}

function showCompileError(instance: SandboxInstance, message: string): void {
  instance.hasCompileError = true;
  // 严格通过 textContent 渲染编译错误，绝不使用 innerHTML
  instance.errorEl.textContent = `${instance.labels.compileErrorTitle}\n${message}`;
  instance.errorEl.hidden = false;
  updateStatusBadge(instance);
}

function setNotice(instance: SandboxInstance, message: string): void {
  instance.noticeEl.textContent = message;
  instance.noticeEl.hidden = message.length === 0;
}

function updateStatusBadge(instance: SandboxInstance): void {
  const { badgeEl, labels } = instance;
  if (instance.hasCompileError || contextLost) {
    badgeEl.textContent = labels.badgeError;
    badgeEl.dataset.state = "error";
  } else if (instance.playing) {
    badgeEl.textContent = labels.badgeLive;
    badgeEl.dataset.state = "live";
  } else {
    badgeEl.textContent = labels.badgePaused;
    badgeEl.dataset.state = "paused";
  }

  instance.playBtn.textContent = instance.playing ? labels.pause : labels.play;
  instance.playBtn.setAttribute(
    "aria-pressed",
    instance.playing ? "true" : "false"
  );
}

function syncCanvasSize(instance: SandboxInstance): boolean {
  const rect = instance.viewportEl.getBoundingClientRect();
  const cssWidth = Math.round(rect.width);
  const cssHeight = Math.round(rect.height);
  if (cssWidth <= 0 || cssHeight <= 0) {
    return false;
  }

  const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
  const targetWidth = Math.min(
    MAX_BACKING_DIM,
    Math.max(1, Math.round(cssWidth * dpr))
  );
  const targetHeight = Math.min(
    MAX_BACKING_DIM,
    Math.max(1, Math.round(cssHeight * dpr))
  );

  if (
    instance.pixelWidth !== targetWidth ||
    instance.pixelHeight !== targetHeight
  ) {
    instance.pixelWidth = targetWidth;
    instance.pixelHeight = targetHeight;
    instance.canvas2d.width = targetWidth;
    instance.canvas2d.height = targetHeight;
    instance.dirty = true;
  }

  return true;
}

function renderInstance(instance: SandboxInstance): void {
  if (contextLost || !sharedGl || !sharedCanvas || !sharedVao) return;
  if (!instance.compiled || !instance.ctx2d) return;
  if (!syncCanvasSize(instance)) return;

  const width = instance.pixelWidth;
  const height = instance.pixelHeight;
  if (width <= 0 || height <= 0) return;

  if (sharedCanvas.width !== width || sharedCanvas.height !== height) {
    sharedCanvas.width = width;
    sharedCanvas.height = height;
  }

  const gl = sharedGl;
  const { program, builtinLocations, customLocations } = instance.compiled;

  gl.viewport(0, 0, width, height);
  gl.useProgram(program);

  if (builtinLocations.u_time) {
    gl.uniform1f(builtinLocations.u_time, instance.elapsedSec);
  }
  if (builtinLocations.u_resolution) {
    gl.uniform2f(builtinLocations.u_resolution, width, height);
  }
  if (builtinLocations.u_mouse) {
    gl.uniform2f(
      builtinLocations.u_mouse,
      instance.mouse[0],
      instance.mouse[1]
    );
  }
  if (builtinLocations.u_theme) {
    gl.uniform1f(builtinLocations.u_theme, cachedThemeValue);
  }

  for (const spec of instance.uniforms) {
    const loc = customLocations.get(spec.name);
    if (!loc) continue;
    const value = instance.uniformValues.get(spec.name);
    if (spec.type === "float" && typeof value === "number") {
      gl.uniform1f(loc, value);
    } else if (spec.type === "vec3" && Array.isArray(value)) {
      gl.uniform3f(loc, value[0], value[1], value[2]);
    }
  }

  gl.bindVertexArray(sharedVao);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.bindVertexArray(null);

  instance.ctx2d.clearRect(0, 0, width, height);
  instance.ctx2d.drawImage(
    sharedCanvas,
    0,
    0,
    width,
    height,
    0,
    0,
    width,
    height
  );
  instance.dirty = false;
}

function hasAnyPendingWork(): boolean {
  if (contextLost || webglSupported === false) return false;
  for (const instance of instances.values()) {
    if (!instance.compiled) continue;
    if (instance.dirty) return true;
    if (instance.visible && instance.playing) return true;
  }
  return false;
}

function tick(now: number): void {
  rafId = null;
  if (contextLost || instances.size === 0) return;

  const dt =
    lastFrameTime > 0
      ? Math.min(0.1, Math.max(0, (now - lastFrameTime) / 1000))
      : 0;
  lastFrameTime = now;

  let needsNextFrame = false;

  for (const instance of instances.values()) {
    if (!instance.container.isConnected) {
      destroyInstance(instance);
      continue;
    }
    if (!instance.compiled) continue;

    if (instance.visible && instance.playing) {
      instance.elapsedSec += dt;
      renderInstance(instance);
      needsNextFrame = true;
    } else if (instance.dirty) {
      renderInstance(instance);
    }
  }

  if (needsNextFrame) {
    rafId = window.requestAnimationFrame(tick);
  } else {
    lastFrameTime = 0;
  }
}

function scheduleLoop(): void {
  if (rafId !== null) return;
  if (!hasAnyPendingWork()) return;
  lastFrameTime = performance.now();
  rafId = window.requestAnimationFrame(tick);
}

function stopLoop(): void {
  if (rafId !== null) {
    window.cancelAnimationFrame(rafId);
    rafId = null;
  }
  lastFrameTime = 0;
}

function handleCalmModeChange(event: Event): void {
  const custom = event as CustomEvent<{ enabled?: boolean }>;
  const calm =
    typeof custom.detail?.enabled === "boolean"
      ? custom.detail.enabled
      : isCalmModeActive();

  for (const instance of instances.values()) {
    if (calm) {
      instance.playing = false;
      setNotice(instance, instance.labels.pausedForMotion);
      instance.dirty = true;
    } else if (!instance.userPaused && !isReducedMotionActive()) {
      instance.playing = true;
      setNotice(instance, "");
      instance.dirty = true;
    }
    updateStatusBadge(instance);
  }

  scheduleLoop();
}

function handleReducedMotionChange(): void {
  const autoPaused = shouldAutoPause();
  for (const instance of instances.values()) {
    if (autoPaused) {
      instance.playing = false;
      setNotice(instance, instance.labels.pausedForMotion);
      instance.dirty = true;
    } else if (!instance.userPaused) {
      instance.playing = true;
      setNotice(instance, "");
      instance.dirty = true;
    }
    updateStatusBadge(instance);
  }
  scheduleLoop();
}

function handleAstroBeforeSwap(): void {
  unmountShaderSandboxes();
}

function ensureGlobalObservers(): void {
  if (globalsBound || typeof window === "undefined") return;
  globalsBound = true;

  cachedThemeValue = readCurrentThemeValue();

  if (typeof IntersectionObserver !== "undefined") {
    intersectionObserver = new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          const instance = instances.get(entry.target as HTMLElement);
          if (!instance) continue;
          const nowVisible = entry.isIntersecting;
          if (instance.visible !== nowVisible) {
            instance.visible = nowVisible;
            if (nowVisible) {
              instance.dirty = true;
            }
          }
        }
        scheduleLoop();
      },
      { rootMargin: "120px 0px" }
    );
  }

  if (typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(entries => {
      for (const entry of entries) {
        const host = (entry.target as HTMLElement).closest<HTMLElement>(
          "[data-shader-embed]"
        );
        if (!host) continue;
        const instance = instances.get(host);
        if (!instance) continue;
        instance.dirty = true;
      }
      scheduleLoop();
    });
  }

  if (typeof MutationObserver !== "undefined") {
    themeObserver = new MutationObserver(() => {
      const nextTheme = readCurrentThemeValue();
      if (nextTheme === cachedThemeValue) return;
      cachedThemeValue = nextTheme;
      for (const instance of instances.values()) {
        instance.dirty = true;
      }
      scheduleLoop();
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
  }

  window.addEventListener(CALM_MODE_EVENT_NAME, handleCalmModeChange);
  document.addEventListener("astro:before-swap", handleAstroBeforeSwap);

  reducedMotionMql =
    window.matchMedia?.("(prefers-reduced-motion: reduce)") ?? null;
  reducedMotionMql?.addEventListener("change", handleReducedMotionChange);
}

function teardownGlobalObservers(): void {
  if (!globalsBound) return;
  globalsBound = false;

  intersectionObserver?.disconnect();
  intersectionObserver = null;

  resizeObserver?.disconnect();
  resizeObserver = null;

  themeObserver?.disconnect();
  themeObserver = null;

  window.removeEventListener(CALM_MODE_EVENT_NAME, handleCalmModeChange);
  document.removeEventListener("astro:before-swap", handleAstroBeforeSwap);
  reducedMotionMql?.removeEventListener("change", handleReducedMotionChange);
  reducedMotionMql = null;
}

function parseContainerPayload(
  container: HTMLElement
): ShaderEmbedPayload | null {
  const raw = container.dataset.shaderPayload;
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ShaderEmbedPayload>;
    if (!parsed || typeof parsed.source !== "string") {
      return null;
    }
    const reparsed = parseShaderSource(parsed.source);
    return {
      title: typeof parsed.title === "string" ? parsed.title : reparsed.title,
      height: clampHeight(
        typeof parsed.height === "number" ? parsed.height : reparsed.height
      ),
      uniforms: Array.isArray(parsed.uniforms)
        ? (parsed.uniforms as ShaderUniformSpec[])
        : reparsed.uniforms,
      source: parsed.source,
    };
  } catch {
    return null;
  }
}

function createInitialUniformMap(
  uniforms: readonly ShaderUniformSpec[]
): Map<string, UniformRuntimeValue> {
  const map = new Map<string, UniformRuntimeValue>();
  for (const spec of uniforms) {
    if (spec.type === "float") {
      map.set(spec.name, spec.defaultValue);
    } else {
      map.set(spec.name, [...spec.defaultValue]);
    }
  }
  return map;
}

function formatFloatValue(value: number): string {
  return Number.isInteger(value) ? value.toFixed(1) : value.toFixed(2);
}

function computeSliderStep(min: number, max: number): string {
  const span = Math.abs(max - min);
  if (span <= 0.1) return "0.001";
  if (span <= 2) return "0.01";
  if (span <= 20) return "0.05";
  return "0.1";
}

function mountUnsupportedFallback(
  container: HTMLElement,
  labels: ShaderSandboxLabels
): void {
  container.dataset.shaderMounted = "true";
  container.dataset.shaderDegraded = "true";

  const existingBanner = container.querySelector(
    ".ether-shader-embed__degraded-notice"
  );
  if (existingBanner) return;

  const banner = document.createElement("p");
  banner.className = "ether-shader-embed__degraded-notice";
  banner.setAttribute("role", "status");
  banner.textContent = labels.webglUnsupported;
  container.prepend(banner);
}

function mountSingleContainer(
  container: HTMLElement,
  labels: ShaderSandboxLabels
): void {
  if (container.dataset.shaderMounted === "true" && instances.has(container)) {
    return;
  }

  const payload = parseContainerPayload(container);
  if (!payload) return;

  const gl = ensureSharedWebgl();
  if (!gl) {
    mountUnsupportedFallback(container, labels);
    return;
  }

  container.dataset.shaderMounted = "true";

  const autoPaused = shouldAutoPause();
  const uniformValues = createInitialUniformMap(payload.uniforms);
  const uniformBindings: UniformControlBinding[] = [];
  const cleanups: Array<() => void> = [];

  const root = document.createElement("div");
  root.className = "ether-shader-embed__card";

  // 1. 顶部栏：标题 + 状态徽标 + 播放/重置/代码按钮
  const header = document.createElement("div");
  header.className = "ether-shader-embed__header";

  const titleGroup = document.createElement("div");
  titleGroup.className = "ether-shader-embed__title-group";

  const titleEl = document.createElement("span");
  titleEl.className = "ether-shader-embed__title";
  titleEl.textContent = payload.title || labels.defaultTitle;

  const badgeEl = document.createElement("span");
  badgeEl.className = "ether-shader-embed__badge";

  titleGroup.append(titleEl, badgeEl);

  const actionsEl = document.createElement("div");
  actionsEl.className = "ether-shader-embed__actions";

  const playBtn = document.createElement("button");
  playBtn.type = "button";
  playBtn.className = "ether-shader-embed__btn";

  const resetBtn = document.createElement("button");
  resetBtn.type = "button";
  resetBtn.className = "ether-shader-embed__btn";
  resetBtn.textContent = labels.reset;

  const codeToggleBtn = document.createElement("button");
  codeToggleBtn.type = "button";
  codeToggleBtn.className = "ether-shader-embed__btn";
  codeToggleBtn.textContent = labels.showCode;
  codeToggleBtn.setAttribute("aria-expanded", "false");

  actionsEl.append(playBtn, resetBtn, codeToggleBtn);
  header.append(titleGroup, actionsEl);

  // 2. 画布视口区（2D Canvas 接收共享离屏 WebGL2 帧）
  const viewportEl = document.createElement("div");
  viewportEl.className = "ether-shader-embed__viewport";
  viewportEl.style.height = `${payload.height}px`;

  const canvas2d = document.createElement("canvas");
  canvas2d.className = "ether-shader-embed__canvas";
  canvas2d.setAttribute("role", "img");
  canvas2d.setAttribute("aria-label", payload.title || labels.defaultTitle);
  viewportEl.append(canvas2d);

  // 3. 状态提示条（减弱动效/纯净模式暂停或上下文丢失提示）
  const noticeEl = document.createElement("p");
  noticeEl.className = "ether-shader-embed__notice";
  noticeEl.setAttribute("role", "status");
  noticeEl.hidden = !autoPaused;
  if (autoPaused) {
    noticeEl.textContent = labels.pausedForMotion;
  }

  // 4. Uniform 交互控制区（float 滑块 / vec3 取色器）
  let controlsEl: HTMLDivElement | null = null;
  if (payload.uniforms.length > 0) {
    controlsEl = document.createElement("div");
    controlsEl.className = "ether-shader-embed__controls";

    for (const spec of payload.uniforms) {
      const controlId = `ether-shader-u-${nextControlId++}`;
      const field = document.createElement("div");
      field.className = "ether-shader-embed__control";

      const metaRow = document.createElement("div");
      metaRow.className = "ether-shader-embed__control-meta";

      const labelEl = document.createElement("label");
      labelEl.className = "ether-shader-embed__control-label";
      labelEl.htmlFor = controlId;
      labelEl.textContent = spec.label;

      const readout = document.createElement("span");
      readout.className = "ether-shader-embed__control-value";

      const input = document.createElement("input");
      input.id = controlId;

      if (spec.type === "float") {
        input.type = "range";
        input.className = "ether-shader-embed__slider";
        input.min = String(spec.min);
        input.max = String(spec.max);
        input.step = computeSliderStep(spec.min, spec.max);
        input.value = String(spec.defaultValue);
        readout.textContent = formatFloatValue(spec.defaultValue);
      } else {
        input.type = "color";
        input.className = "ether-shader-embed__color";
        input.value = spec.defaultHex;
        readout.textContent = spec.defaultHex;
      }

      metaRow.append(labelEl, readout);
      field.append(metaRow, input);
      controlsEl.append(field);
      uniformBindings.push({ spec, input, readout });
    }
  }

  // 5. 可折叠在线 GLSL 编辑器与错误输出（不使用 <details> 避免命中 .app-prose details 规则）
  const editorPanelId = `ether-shader-editor-${nextControlId++}`;
  codeToggleBtn.setAttribute("aria-controls", editorPanelId);

  const editorPanelEl = document.createElement("div");
  editorPanelEl.id = editorPanelId;
  editorPanelEl.className = "ether-shader-embed__editor-panel";
  editorPanelEl.hidden = true;

  const hintEl = document.createElement("p");
  hintEl.className = "ether-shader-embed__hint";
  hintEl.textContent = labels.uniformsHint;

  const textareaEl = document.createElement("textarea");
  textareaEl.className = "ether-shader-embed__textarea";
  textareaEl.setAttribute("aria-label", labels.editorLabel);
  textareaEl.spellcheck = false;
  textareaEl.autocomplete = "off";
  textareaEl.autocapitalize = "off";
  textareaEl.rows = Math.min(
    18,
    Math.max(8, payload.source.split("\n").length + 1)
  );
  textareaEl.value = payload.source;

  const errorEl = document.createElement("pre");
  errorEl.className = "ether-shader-embed__error";
  errorEl.setAttribute("role", "alert");
  errorEl.hidden = true;

  editorPanelEl.append(hintEl, textareaEl, errorEl);

  root.append(header, viewportEl, noticeEl);
  if (controlsEl) {
    root.append(controlsEl);
  }
  root.append(editorPanelEl);

  // 替换无 JS 静态降级代码视图
  container.replaceChildren(root);

  const instance: SandboxInstance = {
    container,
    initialPayload: payload,
    currentSource: payload.source,
    uniforms: payload.uniforms,
    uniformValues,
    uniformBindings,
    labels,
    viewportEl,
    canvas2d,
    ctx2d: canvas2d.getContext("2d"),
    badgeEl,
    playBtn,
    resetBtn,
    codeToggleBtn,
    editorPanelEl,
    textareaEl,
    errorEl,
    noticeEl,
    compiled: null,
    hasCompileError: false,
    playing: !autoPaused,
    userPaused: false,
    visible: typeof IntersectionObserver === "undefined",
    dirty: true,
    elapsedSec: 0,
    mouse: [0.5, 0.5],
    pixelWidth: 0,
    pixelHeight: 0,
    compileTimer: undefined,
    cleanups,
  };

  // 绑定 Uniform 滑块 / 取色器事件
  for (const binding of uniformBindings) {
    const onUniformInput = () => {
      if (binding.spec.type === "float") {
        const val = Number(binding.input.value);
        if (!Number.isFinite(val)) return;
        instance.uniformValues.set(binding.spec.name, val);
        binding.readout.textContent = formatFloatValue(val);
      } else {
        const rgb = hexToNormalizedRgb(binding.input.value);
        if (!rgb) return;
        instance.uniformValues.set(binding.spec.name, rgb);
        binding.readout.textContent = binding.input.value.toLowerCase();
      }
      instance.dirty = true;
      scheduleLoop();
    };
    binding.input.addEventListener("input", onUniformInput);
    cleanups.push(() =>
      binding.input.removeEventListener("input", onUniformInput)
    );
  }

  // 鼠标 / 指针归一化坐标（左下角为 (0,0)，符合 GLSL 习惯）
  const onPointerMove = (event: PointerEvent) => {
    const rect = canvas2d.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = Math.min(
      1,
      Math.max(0, (event.clientX - rect.left) / rect.width)
    );
    const y = Math.min(
      1,
      Math.max(0, 1 - (event.clientY - rect.top) / rect.height)
    );
    instance.mouse = [x, y];
    if (!instance.playing) {
      instance.dirty = true;
      scheduleLoop();
    }
  };
  canvas2d.addEventListener("pointermove", onPointerMove, { passive: true });
  canvas2d.addEventListener("pointerdown", onPointerMove, { passive: true });
  cleanups.push(() => {
    canvas2d.removeEventListener("pointermove", onPointerMove);
    canvas2d.removeEventListener("pointerdown", onPointerMove);
  });

  // 播放 / 暂停按钮
  const onPlayToggle = () => {
    instance.playing = !instance.playing;
    instance.userPaused = !instance.playing;
    if (instance.playing) {
      setNotice(instance, "");
    }
    updateStatusBadge(instance);
    instance.dirty = true;
    scheduleLoop();
  };
  playBtn.addEventListener("click", onPlayToggle);
  cleanups.push(() => playBtn.removeEventListener("click", onPlayToggle));

  // 重置代码、参数与时间
  const onReset = () => {
    window.clearTimeout(instance.compileTimer);
    instance.currentSource = instance.initialPayload.source;
    textareaEl.value = instance.initialPayload.source;
    instance.elapsedSec = 0;
    instance.mouse = [0.5, 0.5];

    for (const binding of instance.uniformBindings) {
      if (binding.spec.type === "float") {
        instance.uniformValues.set(
          binding.spec.name,
          binding.spec.defaultValue
        );
        binding.input.value = String(binding.spec.defaultValue);
        binding.readout.textContent = formatFloatValue(
          binding.spec.defaultValue
        );
      } else {
        instance.uniformValues.set(binding.spec.name, [
          ...binding.spec.defaultValue,
        ]);
        binding.input.value = binding.spec.defaultHex;
        binding.readout.textContent = binding.spec.defaultHex;
      }
    }

    compileInstance(instance, instance.currentSource);
    renderInstance(instance);
    scheduleLoop();
  };
  resetBtn.addEventListener("click", onReset);
  cleanups.push(() => resetBtn.removeEventListener("click", onReset));

  // 展开 / 收起在线代码编辑器
  const onCodeToggle = () => {
    const willOpen = editorPanelEl.hidden;
    editorPanelEl.hidden = !willOpen;
    codeToggleBtn.setAttribute("aria-expanded", willOpen ? "true" : "false");
    codeToggleBtn.textContent = willOpen ? labels.hideCode : labels.showCode;
  };
  codeToggleBtn.addEventListener("click", onCodeToggle);
  cleanups.push(() => codeToggleBtn.removeEventListener("click", onCodeToggle));

  // 在线 GLSL 编辑器防抖重编译
  const onEditorInput = () => {
    window.clearTimeout(instance.compileTimer);
    instance.compileTimer = window.setTimeout(() => {
      instance.currentSource = textareaEl.value;
      if (compileInstance(instance, instance.currentSource)) {
        renderInstance(instance);
        scheduleLoop();
      }
    }, RECOMPILE_DEBOUNCE_MS);
  };
  textareaEl.addEventListener("input", onEditorInput);
  cleanups.push(() => textareaEl.removeEventListener("input", onEditorInput));

  instances.set(container, instance);
  intersectionObserver?.observe(container);
  resizeObserver?.observe(viewportEl);

  compileInstance(instance, instance.currentSource);
  // 首帧立即渲染第 0 帧：即使处于减弱动效或纯净阅读模式暂停状态，也保证画面不黑屏
  renderInstance(instance);
  scheduleLoop();
}

function destroyInstance(instance: SandboxInstance): void {
  window.clearTimeout(instance.compileTimer);
  intersectionObserver?.unobserve(instance.container);
  resizeObserver?.unobserve(instance.viewportEl);

  for (const cleanup of instance.cleanups) {
    cleanup();
  }
  instance.cleanups.length = 0;

  if (sharedGl && instance.compiled) {
    sharedGl.deleteProgram(instance.compiled.program);
    instance.compiled = null;
  }

  delete instance.container.dataset.shaderMounted;
  instances.delete(instance.container);
}

function pruneDisconnectedInstances(): void {
  for (const instance of instances.values()) {
    if (!instance.container.isConnected) {
      destroyInstance(instance);
    }
  }
}

/**
 * 在指定容器（默认整个 document）内挂载所有尚未初始化的 GLSL 沙盒占位节点。
 * 支持重复调用自动去重，并先清理已脱离 DOM 的旧实例（适配后台分屏预览刷新）。
 */
export function mountShaderSandboxes(
  root: ParentNode = document,
  labels?: Partial<ShaderSandboxLabels>
): void {
  if (typeof document === "undefined") return;

  pruneDisconnectedInstances();

  const targets = Array.from(
    root.querySelectorAll<HTMLElement>("[data-shader-embed]")
  );
  if (targets.length === 0) {
    if (instances.size === 0) {
      stopLoop();
    }
    return;
  }

  ensureGlobalObservers();
  const resolvedLabels = resolveLabels(labels);

  for (const target of targets) {
    mountSingleContainer(target, resolvedLabels);
  }
}

/**
 * 卸载指定子树内或全页的 GLSL 沙盒实例。
 * 不传 root 时执行彻底释放：停掉 rAF、断开所有 observer、移除全局事件并释放共享 WebGL2 上下文。
 */
export function unmountShaderSandboxes(root?: ParentNode): void {
  if (root) {
    for (const instance of [...instances.values()]) {
      if (
        !instance.container.isConnected ||
        (root instanceof Node && root.contains(instance.container))
      ) {
        destroyInstance(instance);
      }
    }
    if (instances.size === 0) {
      stopLoop();
    }
    return;
  }

  stopLoop();
  for (const instance of [...instances.values()]) {
    destroyInstance(instance);
  }
  teardownGlobalObservers();
  destroySharedWebgl();
}
