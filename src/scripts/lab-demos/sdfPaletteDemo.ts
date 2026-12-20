/**
 * 签名实验 3：SDF 平滑融合 & 余弦调色盘游乐场（Canvas 2D）
 * ============================================================
 * 自包含动态懒加载模块：展示二维圆形与圆角方块在 smin(a, b, k) 下的
 * 距离场平滑融合与等高线波纹，支持切换 4 套二次元/极光余弦调色盘，
 * 拖动画布圆体位置，并一键复制对应的 GLSL palette(float t) 代码弹 Toast。
 *
 * 纯净阅读模式或 prefers-reduced-motion 下保持静止构图，仍支持手动拖参与复制。
 *
 * 想删掉？
 *   1. 删掉本文件
 *   2. 在 src/utils/labDemos.ts 与 src/pages/lab/index.astro 移除 sdf-palette 项
 * ============================================================
 */
import { copyTextToClipboard } from "@/utils/clipboard";
import {
  COSINE_PALETTE_PRESETS,
  evalCosinePalette,
  generatePaletteGlsl,
  sdCircle,
  sdRoundedBox,
  smin,
  type CosinePalettePreset,
  type LabDemoCleanup,
  type LabDemoMountOptions,
} from "@/utils/labDemos";
import { showToast } from "@/utils/toast";
import {
  isCalmOrReduced,
  observeDemoEnvironment,
  readThemeColors,
  resizeCanvasToDisplay,
} from "./helpers";

export function mount(
  container: HTMLElement,
  options: LabDemoMountOptions = {}
): LabDemoCleanup {
  const labels = options.labels ?? {};
  const labelSmoothK = labels.smoothK ?? "平滑融合系数 k";
  const labelCopyGlsl = labels.copyGlsl ?? "复制 GLSL";
  const labelCopied = labels.glslCopied ?? "已复制 GLSL 调色盘代码";
  const labelCopyFailed = labels.glslCopyFailed ?? "复制失败，请手动复制代码";
  const labelAria = labels.sdfAria ?? "SDF 平滑融合与余弦调色盘画布";

  let kValue = 0.26;
  let presetIndex = 0;
  let circleX = 0.34;
  let circleY = -0.08;
  let manualCircle = false;
  let dragging = false;
  let phase = 0.45;
  let rafId = 0;
  let lastTick = 0;
  let destroyed = false;
  let colors = readThemeColors();

  const currentPreset = (): CosinePalettePreset =>
    COSINE_PALETTE_PRESETS[presetIndex] ?? COSINE_PALETTE_PRESETS[0]!;

  container.innerHTML = "";
  const root = document.createElement("div");
  root.className = "grid grid-cols-1 gap-4 lg:grid-cols-12";

  // 左侧：SDF 画布 + 色带预览
  const leftCol = document.createElement("div");
  leftCol.className = "flex flex-col gap-2.5 lg:col-span-7";

  const stage = document.createElement("div");
  stage.className =
    "border-base-300 bg-base-200/70 relative overflow-hidden rounded-xl border";

  const canvas = document.createElement("canvas");
  canvas.className = "block aspect-[16/10] w-full cursor-grab touch-none";
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", labelAria);
  stage.append(canvas);

  const formulaBadge = document.createElement("div");
  formulaBadge.className =
    "bg-base-100/80 border-base-300 text-base-content-muted pointer-events-none absolute bottom-2.5 left-2.5 rounded-lg border px-2.5 py-1 font-mono text-[11px] tabular-nums backdrop-blur-sm";
  stage.append(formulaBadge);

  // 一维余弦色带条
  const stripCanvas = document.createElement("canvas");
  stripCanvas.className =
    "border-base-300 block h-4 w-full rounded-full border";
  stripCanvas.width = 256;
  stripCanvas.height = 16;
  stripCanvas.setAttribute("aria-hidden", "true");

  leftCol.append(stage, stripCanvas);

  // 右侧：滑块 + 4 套调色盘 + GLSL 代码框 & 一键复制
  const rightCol = document.createElement("div");
  rightCol.className = "flex flex-col justify-between gap-3 lg:col-span-5";

  // 平滑系数 k 滑块
  const kWrap = document.createElement("label");
  kWrap.className = "flex flex-col gap-1.5 text-xs";

  const kHead = document.createElement("span");
  kHead.className = "flex items-center justify-between gap-2";

  const kTitle = document.createElement("span");
  kTitle.className = "text-base-content-strong font-medium";
  kTitle.textContent = labelSmoothK;

  const kValEl = document.createElement("span");
  kValEl.className = "text-primary font-mono font-semibold tabular-nums";
  kValEl.textContent = kValue.toFixed(2);
  kHead.append(kTitle, kValEl);

  const kInput = document.createElement("input");
  kInput.type = "range";
  kInput.min = "0";
  kInput.max = "0.6";
  kInput.step = "0.02";
  kInput.value = String(kValue);
  kInput.className = "range range-primary range-xs w-full";
  kWrap.append(kHead, kInput);

  // 4 套调色盘切换按钮
  const presetGrid = document.createElement("div");
  presetGrid.className = "grid grid-cols-2 gap-1.5";
  const presetButtons: HTMLButtonElement[] = [];

  COSINE_PALETTE_PRESETS.forEach((preset, index) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className =
      "border-base-300 bg-base-200/60 hover:border-primary/60 flex flex-col items-start rounded-lg border px-2.5 py-2 text-left transition-colors";
    btn.setAttribute("aria-pressed", String(index === presetIndex));

    const nameSpan = document.createElement("span");
    nameSpan.className = "text-base-content text-xs font-semibold";
    nameSpan.textContent = preset.name;

    const subSpan = document.createElement("span");
    subSpan.className = "text-base-content-faint mt-0.5 text-[11px] leading-4";
    subSpan.textContent = preset.subtitle;

    btn.append(nameSpan, subSpan);
    presetButtons.push(btn);
    presetGrid.append(btn);
  });

  // GLSL 代码预览 + 一键复制
  const codeCard = document.createElement("div");
  codeCard.className =
    "border-base-300 bg-base-200/70 flex flex-col overflow-hidden rounded-xl border";

  const codeHead = document.createElement("div");
  codeHead.className =
    "border-base-300 flex items-center justify-between gap-2 border-b px-3 py-1.5";

  const langTag = document.createElement("span");
  langTag.className = "text-base-content-faint font-mono text-[11px]";
  langTag.textContent = "GLSL · palette(float t)";

  const copyBtn = document.createElement("button");
  copyBtn.type = "button";
  copyBtn.className = "btn btn-xs btn-primary";
  copyBtn.textContent = labelCopyGlsl;

  codeHead.append(langTag, copyBtn);

  const codePre = document.createElement("pre");
  codePre.className =
    "text-base-content-strong overflow-x-auto p-3 font-mono text-[11px] leading-5";

  codeCard.append(codeHead, codePre);
  rightCol.append(kWrap, presetGrid, codeCard);

  root.append(leftCol, rightCol);
  container.append(root);

  const ctx = canvas.getContext("2d");
  const stripCtx = stripCanvas.getContext("2d");

  const offscreen = document.createElement("canvas");
  const bufW = 216;
  const bufH = 135;
  offscreen.width = bufW;
  offscreen.height = bufH;
  const offCtx = offscreen.getContext("2d");
  const imgData = offCtx?.createImageData(bufW, bufH) ?? null;

  function syncPresetUi(): void {
    const preset = currentPreset();
    presetButtons.forEach((btn, idx) => {
      const active = idx === presetIndex;
      btn.setAttribute("aria-pressed", String(active));
      btn.className = active
        ? "border-primary bg-primary/10 flex flex-col items-start rounded-lg border px-2.5 py-2 text-left transition-colors"
        : "border-base-300 bg-base-200/60 hover:border-primary/60 flex flex-col items-start rounded-lg border px-2.5 py-2 text-left transition-colors";
    });
    codePre.textContent = generatePaletteGlsl(
      preset.a,
      preset.b,
      preset.c,
      preset.d
    );
    renderPaletteStrip();
  }

  function renderPaletteStrip(): void {
    if (!stripCtx) return;
    const preset = currentPreset();
    const w = stripCanvas.width;
    const h = stripCanvas.height;
    for (let x = 0; x < w; x++) {
      const t = x / (w - 1);
      const [r, g, b] = evalCosinePalette(
        t,
        preset.a,
        preset.b,
        preset.c,
        preset.d
      );
      stripCtx.fillStyle = `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)})`;
      stripCtx.fillRect(x, 0, 1, h);
    }
  }

  function renderField(): void {
    if (!ctx || !offCtx || !imgData) return;
    const { width, height, dpr } = resizeCanvasToDisplay(canvas, 480, 300);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const preset = currentPreset();
    const data = imgData.data;
    const aspect = bufW / bufH;

    for (let py = 0; py < bufH; py++) {
      const y = (py / (bufH - 1)) * 2 - 1;
      for (let px = 0; px < bufW; px++) {
        const x = ((px / (bufW - 1)) * 2 - 1) * aspect;

        const dBox = sdRoundedBox(x, y, -0.34, 0.04, 0.34, 0.34, 0.1);
        const dCir = sdCircle(x, y, circleX, circleY, 0.32);
        const d = smin(dBox, dCir, kValue);

        // 余弦调色盘映射到距离场
        const t = Math.abs(d) * 1.15 + (d < 0 ? 0.08 : 0.42);
        const [pr, pg, pb] = evalCosinePalette(
          t,
          preset.a,
          preset.b,
          preset.c,
          preset.d
        );

        // 等高线波纹 + 0 等值面高亮轮廓
        const contour = 0.86 + 0.14 * Math.cos(d * 52);
        const isInside = d < 0;
        const borderGlow = Math.exp(-Math.abs(d) * 44);
        const shade = isInside
          ? (colors.isDark ? 0.96 : 0.92) * contour
          : (colors.isDark ? 0.42 : 0.72) * contour;

        const r = Math.min(1, pr * shade + borderGlow * 0.72);
        const g = Math.min(1, pg * shade + borderGlow * 0.68);
        const b = Math.min(1, pb * shade + borderGlow * 0.78);

        const idx = (py * bufW + px) * 4;
        data[idx] = Math.round(r * 255);
        data[idx + 1] = Math.round(g * 255);
        data[idx + 2] = Math.round(b * 255);
        data[idx + 3] = 255;
      }
    }

    offCtx.putImageData(imgData, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(offscreen, 0, 0, width, height);

    // 标出可拖拽圆心手柄
    const handleX = (circleX / aspect + 1) * 0.5 * width;
    const handleY = (circleY + 1) * 0.5 * height;
    ctx.save();
    ctx.beginPath();
    ctx.arc(handleX, handleY, 7, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
    ctx.fill();
    ctx.strokeStyle = colors.primary;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();

    formulaBadge.textContent = `smin(dBox, dCircle, k=${kValue.toFixed(2)})`;
  }

  function stopLoop(): void {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  function startLoopIfAllowed(): void {
    if (destroyed || rafId || manualCircle) return;
    if (isCalmOrReduced(options.reducedMotion)) return;

    lastTick = performance.now();
    const tick = (now: number) => {
      if (destroyed || manualCircle || isCalmOrReduced(options.reducedMotion)) {
        rafId = 0;
        return;
      }
      const dt = Math.min(0.05, (now - lastTick) / 1000);
      lastTick = now;
      phase += dt * 0.85;
      circleX = 0.24 + Math.cos(phase) * 0.34;
      circleY = Math.sin(phase * 1.2) * 0.22;
      renderField();
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  }

  function updateCircleFromPointer(event: PointerEvent): void {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const aspect = bufW / bufH;
    const nx = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((event.clientY - rect.top) / rect.height) * 2 - 1;
    circleX = Math.max(-aspect * 0.8, Math.min(aspect * 0.8, nx * aspect));
    circleY = Math.max(-0.78, Math.min(0.78, ny));
    renderField();
  }

  function onPointerDown(event: PointerEvent): void {
    dragging = true;
    manualCircle = true;
    stopLoop();
    canvas.style.cursor = "grabbing";
    canvas.setPointerCapture(event.pointerId);
    updateCircleFromPointer(event);
  }

  function onPointerMove(event: PointerEvent): void {
    if (!dragging) return;
    updateCircleFromPointer(event);
  }

  function onPointerUp(event: PointerEvent): void {
    if (!dragging) return;
    dragging = false;
    canvas.style.cursor = "grab";
    if (canvas.hasPointerCapture(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId);
    }
  }

  const onKInput = () => {
    kValue = Number(kInput.value);
    kValEl.textContent = kValue.toFixed(2);
    renderField();
  };

  const presetHandlers: Array<() => void> = [];
  presetButtons.forEach((btn, idx) => {
    const handler = () => {
      presetIndex = idx;
      syncPresetUi();
      renderField();
    };
    presetHandlers.push(handler);
    btn.addEventListener("click", handler);
  });

  const onCopy = async () => {
    const preset = currentPreset();
    const glsl = generatePaletteGlsl(preset.a, preset.b, preset.c, preset.d);
    const ok = await copyTextToClipboard(glsl);
    showToast(ok ? labelCopied : labelCopyFailed, {
      tone: ok ? "success" : "error",
    });
  };

  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerUp);
  kInput.addEventListener("input", onKInput);
  copyBtn.addEventListener("click", onCopy);

  const resizeObserver = new ResizeObserver(() => renderField());
  resizeObserver.observe(canvas);

  const stopEnv = observeDemoEnvironment(
    () => {
      colors = readThemeColors();
      renderField();
    },
    () => {
      if (isCalmOrReduced(options.reducedMotion)) {
        stopLoop();
        renderField();
      } else {
        startLoopIfAllowed();
      }
    }
  );

  syncPresetUi();
  renderField();
  startLoopIfAllowed();

  return () => {
    destroyed = true;
    stopLoop();
    resizeObserver.disconnect();
    stopEnv();
    canvas.removeEventListener("pointerdown", onPointerDown);
    canvas.removeEventListener("pointermove", onPointerMove);
    canvas.removeEventListener("pointerup", onPointerUp);
    canvas.removeEventListener("pointercancel", onPointerUp);
    kInput.removeEventListener("input", onKInput);
    copyBtn.removeEventListener("click", onCopy);
    presetButtons.forEach((btn, idx) => {
      const handler = presetHandlers[idx];
      if (handler) btn.removeEventListener("click", handler);
    });
    container.innerHTML = "";
  };
}
