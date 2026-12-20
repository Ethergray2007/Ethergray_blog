/**
 * 签名实验 2：Blinn-Phong vs 二次元赛璐璐卡通着色实时对比（Canvas 2D）
 * ============================================================
 * 自包含动态懒加载模块：用离屏像素缓冲实时逐像素评估球体光照，
 * 左侧呈现平滑写实的 Blinn-Phong 高光，右侧呈现离散色阶、边缘光与描边的
 * 二次元卡通着色；支持拖拽光源方向、拖拽分屏线、以及调节高光/色阶/描边阈值。
 *
 * 纯净阅读模式或 prefers-reduced-motion 下停止自动光源巡游、展示静止首帧，
 * 仍完整保留手动拖拽和滑块交互。
 *
 * 想删掉？
 *   1. 删掉本文件
 *   2. 移除 src/utils/labDemos.ts、src/pages/lab/index.astro、MotionShowcase.astro 中的引用
 * ============================================================
 */
import {
  clamp01,
  computeBlinnPhong,
  computeToonShade,
  normalizeVec3,
  type LabDemoCleanup,
  type LabDemoMountOptions,
  type Vec3,
} from "@/utils/labDemos";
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
  const compact = options.compact === true;
  const labels = options.labels ?? {};
  const labelLeft = labels.blinnPhong ?? "Blinn-Phong";
  const labelRight = labels.toonShading ?? "Toon 卡通";
  const labelShininess = labels.shininess ?? "高光锐度";
  const labelBands = labels.bands ?? "色阶数";
  const labelOutline = labels.outline ?? "描边阈值";
  const labelSplit = labels.split ?? "对比分屏";
  const labelAria = labels.toonAria ?? "Blinn-Phong 与卡通着色对比球体";

  let splitRatio = 0.5;
  let shininess = 36;
  let bands = 3;
  let outlineThreshold = 0.24;
  let lightAngle = 0.72;
  let lightElevation = 0.48;
  let manualLight = false;
  let dragMode: "none" | "split" | "light" = "none";
  let colors = readThemeColors();
  let rafId = 0;
  let lastTick = 0;
  let destroyed = false;

  container.innerHTML = "";
  const root = document.createElement("div");
  root.className = compact
    ? "flex h-full flex-col gap-2"
    : "flex h-full flex-col gap-3";

  const stage = document.createElement("div");
  stage.className =
    "border-base-300 bg-base-200/70 relative overflow-hidden rounded-xl border";

  const canvas = document.createElement("canvas");
  canvas.className = compact
    ? "block aspect-video w-full cursor-crosshair touch-none"
    : "block aspect-[16/10] w-full cursor-crosshair touch-none";
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", labelAria);
  stage.append(canvas);

  // 左右模式角标
  const leftTag = document.createElement("span");
  leftTag.className =
    "bg-base-100/80 border-base-300 text-base-content pointer-events-none absolute top-2.5 left-2.5 rounded-full border px-2 py-0.5 font-mono text-[11px] font-medium backdrop-blur-sm";
  leftTag.textContent = labelLeft;

  const rightTag = document.createElement("span");
  rightTag.className =
    "bg-primary/15 border-primary/40 text-primary pointer-events-none absolute top-2.5 right-2.5 rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold backdrop-blur-sm";
  rightTag.textContent = labelRight;

  stage.append(leftTag, rightTag);

  // 控制面板
  const controls = document.createElement("div");
  controls.className = compact
    ? "grid grid-cols-1 gap-1.5 sm:grid-cols-2"
    : "grid grid-cols-1 gap-2 sm:grid-cols-3";

  function createSlider(
    title: string,
    min: number,
    max: number,
    step: number,
    value: number,
    format: (v: number) => string,
    onChange: (v: number) => void
  ) {
    const wrap = document.createElement("label");
    wrap.className = "flex flex-col gap-1 text-xs";

    const head = document.createElement("span");
    head.className = "flex items-center justify-between gap-2";

    const nameEl = document.createElement("span");
    nameEl.className = "text-base-content-muted font-medium";
    nameEl.textContent = title;

    const valEl = document.createElement("span");
    valEl.className = "text-base-content-faint font-mono tabular-nums";
    valEl.textContent = format(value);

    head.append(nameEl, valEl);

    const input = document.createElement("input");
    input.type = "range";
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(value);
    input.className = "range range-primary range-xs w-full";
    input.addEventListener("input", () => {
      const next = Number(input.value);
      valEl.textContent = format(next);
      onChange(next);
    });

    wrap.append(head, input);
    return { wrap, input, valEl };
  }

  const sliderCleanupFns: Array<() => void> = [];

  if (compact) {
    const splitCtrl = createSlider(
      labelSplit,
      0.1,
      0.9,
      0.01,
      splitRatio,
      v => `${Math.round(v * 100)}%`,
      v => {
        splitRatio = v;
        renderFrame();
      }
    );
    const bandCtrl = createSlider(
      labelBands,
      2,
      6,
      1,
      bands,
      v => `${v}`,
      v => {
        bands = v;
        renderFrame();
      }
    );
    controls.append(splitCtrl.wrap, bandCtrl.wrap);
    sliderCleanupFns.push(
      () => splitCtrl.input.replaceWith(splitCtrl.input.cloneNode()),
      () => bandCtrl.input.replaceWith(bandCtrl.input.cloneNode())
    );
  } else {
    const shinyCtrl = createSlider(
      labelShininess,
      8,
      96,
      4,
      shininess,
      v => `${v}`,
      v => {
        shininess = v;
        renderFrame();
      }
    );
    const bandCtrl = createSlider(
      labelBands,
      2,
      6,
      1,
      bands,
      v => `${v}`,
      v => {
        bands = v;
        renderFrame();
      }
    );
    const outlineCtrl = createSlider(
      labelOutline,
      0.1,
      0.42,
      0.02,
      outlineThreshold,
      v => v.toFixed(2),
      v => {
        outlineThreshold = v;
        renderFrame();
      }
    );
    controls.append(shinyCtrl.wrap, bandCtrl.wrap, outlineCtrl.wrap);
  }

  root.append(stage, controls);
  container.append(root);

  const ctx = canvas.getContext("2d");

  // 离屏小画布逐像素渲染球体，再平滑放大到高分屏，保证全设备 60fps
  const offscreen = document.createElement("canvas");
  const bufW = 200;
  const bufH = 128;
  offscreen.width = bufW;
  offscreen.height = bufH;
  const offCtx = offscreen.getContext("2d");
  const imgData = offCtx?.createImageData(bufW, bufH) ?? null;

  function currentLightDir(): Vec3 {
    const cosEl = Math.cos(lightElevation);
    return normalizeVec3({
      x: Math.cos(lightAngle) * cosEl,
      y: Math.sin(lightElevation),
      z: Math.max(0.28, Math.sin(lightAngle) * cosEl * 0.55 + 0.65),
    });
  }

  function renderFrame(): void {
    if (!ctx || !offCtx || !imgData) return;

    const { width, height, dpr } = resizeCanvasToDisplay(canvas, 480, 300);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 渐变舞台背景
    const bgGrad = ctx.createRadialGradient(
      width * 0.5,
      height * 0.45,
      width * 0.08,
      width * 0.5,
      height * 0.5,
      width * 0.65
    );
    if (colors.isDark) {
      bgGrad.addColorStop(0, "#1c1f33");
      bgGrad.addColorStop(1, "#0d1018");
    } else {
      bgGrad.addColorStop(0, "#faf6ff");
      bgGrad.addColorStop(1, "#eeeef6");
    }
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);

    const data = imgData.data;
    const light = currentLightDir();
    const viewDir: Vec3 = { x: 0, y: 0, z: 1 };

    // 主体粉紫球体基色（左：柔和紫粉，右：赛璐璐饱和樱粉 + 紫罗兰冷调阴影）
    const [pR, pG, pB] = colors.primaryRgb;
    const [sR, sG, sB] = colors.secondaryRgb;
    const outlineR = colors.isDark ? 18 : 34;
    const outlineG = colors.isDark ? 14 : 24;
    const outlineB = colors.isDark ? 32 : 52;

    const cx = bufW * 0.5;
    const cy = bufH * 0.5;
    const radius = Math.min(bufW, bufH) * 0.37;
    const splitCol = Math.round(bufW * splitRatio);

    for (let y = 0; y < bufH; y++) {
      const ny = -(y - cy) / radius;
      for (let x = 0; x < bufW; x++) {
        const nx = (x - cx) / radius;
        const r2 = nx * nx + ny * ny;
        const idx = (y * bufW + x) * 4;

        if (r2 > 1) {
          data[idx + 3] = 0;
          continue;
        }

        const nz = Math.sqrt(Math.max(0, 1 - r2));
        const normal: Vec3 = { x: nx, y: ny, z: nz };

        let outR: number;
        let outG: number;
        let outB: number;

        if (x < splitCol) {
          // 左侧：Blinn-Phong 连续平滑光照
          const bp = computeBlinnPhong({
            normal,
            lightDir: light,
            viewDir,
            shininess,
            ambient: 0.16,
            diffuseStrength: 0.78,
            specularStrength: 0.72,
          });
          // 暗部混一点紫罗兰冷色，亮部呈主色，高光偏暖白
          const baseR = sR * 0.35 + pR * 0.65;
          const baseG = sG * 0.35 + pG * 0.65;
          const baseB = sB * 0.35 + pB * 0.65;
          const lit = 0.18 + bp.diffuse * 0.95;
          outR = clamp01((baseR / 255) * lit + bp.specular * 0.95) * 255;
          outG = clamp01((baseG / 255) * lit + bp.specular * 0.9) * 255;
          outB = clamp01((baseB / 255) * lit + bp.specular * 0.98) * 255;
        } else {
          // 右侧：二次元赛璐璐着色
          const toon = computeToonShade({
            normal,
            lightDir: light,
            viewDir,
            bands,
            outlineThreshold,
            shininess: Math.max(16, shininess),
          });

          if (toon.isOutline) {
            outR = outlineR;
            outG = outlineG;
            outB = outlineB;
          } else {
            // 暗部偏紫罗兰，受光部偏亮樱粉 —— 经典二次元冷阴影暖亮面配色
            const shadowMix = 1 - toon.bandValue;
            outR =
              pR * toon.bandValue + sR * 0.55 * shadowMix + 28 * toon.bandValue;
            outG =
              pG * toon.bandValue + sG * 0.42 * shadowMix + 14 * toon.bandValue;
            outB =
              pB * toon.bandValue + sB * 0.85 * shadowMix + 24 * toon.bandValue;

            if (toon.hasRim) {
              outR = outR * 0.45 + 255 * 0.55;
              outG = outG * 0.45 + 198 * 0.55;
              outB = outB * 0.45 + 242 * 0.55;
            }
            if (toon.hasSpecular) {
              outR = 255;
              outG = 246;
              outB = 252;
            }
          }
        }

        // 边缘 1px 抗锯齿柔化，消除圆周锯齿
        const edgeAlpha = clamp01((1 - Math.sqrt(r2)) * radius * 1.4);
        data[idx] = Math.min(255, Math.max(0, Math.round(outR)));
        data[idx + 1] = Math.min(255, Math.max(0, Math.round(outG)));
        data[idx + 2] = Math.min(255, Math.max(0, Math.round(outB)));
        data[idx + 3] = Math.round(edgeAlpha * 255);
      }
    }

    offCtx.putImageData(imgData, 0, 0);

    // 底部柔和落地投影
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(
      width * 0.5,
      height * 0.85,
      width * 0.19,
      height * 0.055,
      0,
      0,
      Math.PI * 2
    );
    ctx.fillStyle = colors.isDark
      ? "rgba(0, 0, 0, 0.42)"
      : "rgba(60, 40, 90, 0.12)";
    ctx.fill();
    ctx.restore();

    // 绘制球体
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(offscreen, 0, 0, width, height);

    // 光源指示点
    const lightX = width * (0.5 + light.x * 0.36);
    const lightY = height * (0.5 - light.y * 0.36);
    ctx.save();
    const glow = ctx.createRadialGradient(
      lightX,
      lightY,
      1,
      lightX,
      lightY,
      18
    );
    glow.addColorStop(0, "rgba(255, 244, 214, 0.95)");
    glow.addColorStop(0.4, "rgba(240, 98, 146, 0.35)");
    glow.addColorStop(1, "rgba(240, 98, 146, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(lightX, lightY, 18, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.arc(lightX, lightY, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = "#fff9e6";
    ctx.fill();
    ctx.strokeStyle = colors.primary;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();

    // 中间可拖拽分屏线 + 圆形手柄
    const splitX = Math.round(width * splitRatio) + 0.5;
    ctx.save();
    ctx.strokeStyle = colors.isDark
      ? "rgba(255, 255, 255, 0.72)"
      : "rgba(20, 20, 29, 0.45)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(splitX, 0);
    ctx.lineTo(splitX, height);
    ctx.stroke();

    const handleY = height * 0.5;
    ctx.beginPath();
    ctx.arc(splitX, handleY, 10, 0, Math.PI * 2);
    ctx.fillStyle = colors.surface;
    ctx.fill();
    ctx.strokeStyle = colors.primary;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = colors.primary;
    ctx.font = "700 10px ui-sans-serif, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("↔", splitX, handleY + 0.5);
    ctx.restore();
  }

  function stopLoop(): void {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  function startLoopIfAllowed(): void {
    if (destroyed || rafId || manualLight) return;
    if (isCalmOrReduced(options.reducedMotion)) return;

    lastTick = performance.now();
    const tick = (now: number) => {
      if (destroyed || manualLight || isCalmOrReduced(options.reducedMotion)) {
        rafId = 0;
        return;
      }
      const dt = Math.min(0.05, (now - lastTick) / 1000);
      lastTick = now;
      lightAngle += dt * 0.55;
      renderFrame();
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  }

  function updateLightFromPointer(clientX: number, clientY: number): void {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = clamp01((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = 1 - clamp01((clientY - rect.top) / rect.height) * 2;
    lightAngle = Math.atan2(0.8, nx);
    lightElevation = Math.max(-1.1, Math.min(1.1, ny * 1.15));
    renderFrame();
  }

  function onPointerDown(event: PointerEvent): void {
    const rect = canvas.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const splitPx = rect.width * splitRatio;

    if (Math.abs(px - splitPx) <= 18) {
      dragMode = "split";
      canvas.style.cursor = "ew-resize";
    } else {
      dragMode = "light";
      manualLight = true;
      stopLoop();
      updateLightFromPointer(event.clientX, event.clientY);
    }
    canvas.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event: PointerEvent): void {
    const rect = canvas.getBoundingClientRect();
    if (dragMode === "split" && rect.width > 0) {
      splitRatio = Math.min(
        0.9,
        Math.max(0.1, (event.clientX - rect.left) / rect.width)
      );
      renderFrame();
      return;
    }
    if (dragMode === "light") {
      updateLightFromPointer(event.clientX, event.clientY);
      return;
    }

    const px = event.clientX - rect.left;
    canvas.style.cursor =
      Math.abs(px - rect.width * splitRatio) <= 16 ? "ew-resize" : "crosshair";
  }

  function onPointerUp(event: PointerEvent): void {
    if (dragMode !== "none") {
      dragMode = "none";
      if (canvas.hasPointerCapture(event.pointerId)) {
        canvas.releasePointerCapture(event.pointerId);
      }
    }
  }

  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerUp);

  const resizeObserver = new ResizeObserver(() => renderFrame());
  resizeObserver.observe(canvas);

  const stopEnv = observeDemoEnvironment(
    () => {
      colors = readThemeColors();
      renderFrame();
    },
    () => {
      if (isCalmOrReduced(options.reducedMotion)) {
        stopLoop();
        renderFrame();
      } else {
        startLoopIfAllowed();
      }
    }
  );

  renderFrame();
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
    for (const fn of sliderCleanupFns) fn();
    container.innerHTML = "";
  };
}
