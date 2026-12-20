/**
 * 签名实验 1：三角形重心坐标光栅化（Canvas 2D）
 * ============================================================
 * 自包含动态懒加载模块：零框架、零 WebGL Context，支持鼠标/触摸拖拽三个顶点，
 * 调节低分辨率像素网格密度，并切换重心插值色 / 像素网格 / 边缘线框。
 * 核心数学调用 src/utils/labDemos.ts 中的 computeBarycentric。
 *
 * 想删掉？
 *   1. 删掉本文件
 *   2. 在 src/utils/labDemos.ts 与 src/pages/lab/index.astro 移除 rasterizer 项
 * ============================================================
 */
import {
  computeBarycentric,
  type LabDemoCleanup,
  type LabDemoMountOptions,
  type Vec2,
} from "@/utils/labDemos";
import {
  observeDemoEnvironment,
  readThemeColors,
  resizeCanvasToDisplay,
} from "./helpers";

interface VertexState {
  id: "A" | "B" | "C";
  /** 归一化画布坐标 [0, 1] */
  nx: number;
  ny: number;
}

export function mount(
  container: HTMLElement,
  options: LabDemoMountOptions = {}
): LabDemoCleanup {
  const labels = options.labels ?? {};
  const labelGridRes = labels.gridRes ?? "像素网格";
  const labelBary = labels.barycentric ?? "重心插值";
  const labelGrid = labels.showGrid ?? "网格线";
  const labelWire = labels.wireframe ?? "边缘线框";
  const labelReset = labels.reset ?? "重置";
  const labelPixels = labels.coveredPixels ?? "覆盖像素";
  const labelDragHint = labels.rasterHint ?? "拖拽 A / B / C 顶点";

  const initialVertices: VertexState[] = [
    { id: "A", nx: 0.5, ny: 0.16 },
    { id: "B", nx: 0.18, ny: 0.82 },
    { id: "C", nx: 0.84, ny: 0.74 },
  ];

  const vertices: VertexState[] = initialVertices.map(v => ({ ...v }));
  let cols = 24;
  let showBarycentric = true;
  let showGrid = true;
  let showWireframe = true;
  let activeVertexIndex = -1;
  let hoverVertexIndex = -1;
  let probeCoord: Vec2 | null = null;
  let colors = readThemeColors();

  container.innerHTML = "";
  const root = document.createElement("div");
  root.className = "flex h-full flex-col gap-3";

  // 画布舞台
  const stage = document.createElement("div");
  stage.className =
    "border-base-300 bg-base-200/70 relative overflow-hidden rounded-xl border";

  const canvas = document.createElement("canvas");
  canvas.className = "block aspect-[16/10] w-full cursor-grab touch-none";
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", labelDragHint);
  stage.append(canvas);

  const hud = document.createElement("div");
  hud.className =
    "bg-base-100/85 border-base-300 text-base-content-muted pointer-events-none absolute top-2.5 left-2.5 rounded-lg border px-2.5 py-1 font-mono text-[11px] tabular-nums backdrop-blur-sm";
  stage.append(hud);

  // 控件区
  const controls = document.createElement("div");
  controls.className = "flex flex-col gap-2.5";

  const sliderRow = document.createElement("div");
  sliderRow.className = "flex items-center gap-3 text-xs";

  const resLabel = document.createElement("label");
  resLabel.className = "text-base-content-muted shrink-0 font-medium";
  resLabel.textContent = labelGridRes;

  const resInput = document.createElement("input");
  resInput.type = "range";
  resInput.min = "10";
  resInput.max = "48";
  resInput.step = "2";
  resInput.value = String(cols);
  resInput.className = "range range-primary range-xs flex-1";
  resInput.setAttribute("aria-label", labelGridRes);

  const resValue = document.createElement("span");
  resValue.className =
    "text-base-content-faint w-14 text-right font-mono tabular-nums";

  sliderRow.append(resLabel, resInput, resValue);

  const buttonRow = document.createElement("div");
  buttonRow.className = "flex flex-wrap items-center gap-1.5";

  function makeToggleBtn(text: string, initial: boolean): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = text;
    btn.setAttribute("aria-pressed", String(initial));
    btn.className = initial
      ? "btn btn-xs btn-primary"
      : "btn btn-xs btn-ghost border-base-300 border";
    return btn;
  }

  function syncToggleBtn(btn: HTMLButtonElement, active: boolean) {
    btn.setAttribute("aria-pressed", String(active));
    btn.className = active
      ? "btn btn-xs btn-primary"
      : "btn btn-xs btn-ghost border-base-300 border";
  }

  const btnBary = makeToggleBtn(labelBary, showBarycentric);
  const btnGrid = makeToggleBtn(labelGrid, showGrid);
  const btnWire = makeToggleBtn(labelWire, showWireframe);

  const btnReset = document.createElement("button");
  btnReset.type = "button";
  btnReset.textContent = labelReset;
  btnReset.className = "btn btn-xs btn-ghost text-base-content-muted ml-auto";

  buttonRow.append(btnBary, btnGrid, btnWire, btnReset);
  controls.append(sliderRow, buttonRow);
  root.append(stage, controls);
  container.append(root);

  const ctx = canvas.getContext("2d");

  function render(): void {
    if (!ctx) return;
    const { width, height, dpr } = resizeCanvasToDisplay(canvas, 480, 300);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const rows = Math.max(6, Math.round((cols * height) / width));
    const cellW = width / cols;
    const cellH = height / rows;
    resValue.textContent = `${cols}×${rows}`;

    // 1. 清空画布背景
    ctx.fillStyle = colors.isDark ? "#121622" : "#f8f8fc";
    ctx.fillRect(0, 0, width, height);

    const pA: Vec2 = {
      x: vertices[0]!.nx * width,
      y: vertices[0]!.ny * height,
    };
    const pB: Vec2 = {
      x: vertices[1]!.nx * width,
      y: vertices[1]!.ny * height,
    };
    const pC: Vec2 = {
      x: vertices[2]!.nx * width,
      y: vertices[2]!.ny * height,
    };

    // 三个顶点色：品红、紫罗兰、极光青，均来自主题色板
    const [rA, gA, bA] = colors.primaryRgb;
    const [rB, gB, bB] = colors.secondaryRgb;
    const [rC, gC, bC] = colors.accentRgb;

    // 2. 光栅化遍历：只扫描三角形包围盒以提升帧率，同时展示真实管线优化思路
    const minCol = Math.max(0, Math.floor(Math.min(pA.x, pB.x, pC.x) / cellW));
    const maxCol = Math.min(
      cols - 1,
      Math.ceil(Math.max(pA.x, pB.x, pC.x) / cellW)
    );
    const minRow = Math.max(0, Math.floor(Math.min(pA.y, pB.y, pC.y) / cellH));
    const maxRow = Math.min(
      rows - 1,
      Math.ceil(Math.max(pA.y, pB.y, pC.y) / cellH)
    );

    let covered = 0;

    for (let row = minRow; row <= maxRow; row++) {
      const cy = (row + 0.5) * cellH;
      for (let col = minCol; col <= maxCol; col++) {
        const cx = (col + 0.5) * cellW;
        const bary = computeBarycentric(cx, cy, pA, pB, pC);
        if (!bary.inside) continue;

        covered++;
        if (showBarycentric) {
          const r = Math.round(bary.u * rA + bary.v * rB + bary.w * rC);
          const g = Math.round(bary.u * gA + bary.v * gB + bary.w * gC);
          const b = Math.round(bary.u * bA + bary.v * bB + bary.w * bC);
          ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
        } else {
          ctx.fillStyle = colors.primary;
        }

        const pad = showGrid && cellW > 8 ? 0.75 : 0;
        ctx.fillRect(
          col * cellW + pad,
          row * cellH + pad,
          Math.max(1, cellW - pad * 2),
          Math.max(1, cellH - pad * 2)
        );
      }
    }

    // 3. 像素网格线与采样中心点
    if (showGrid) {
      ctx.strokeStyle = colors.isDark
        ? "rgba(232, 233, 240, 0.08)"
        : "rgba(20, 20, 29, 0.08)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let c = 1; c < cols; c++) {
        const x = Math.round(c * cellW) + 0.5;
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
      }
      for (let r = 1; r < rows; r++) {
        const y = Math.round(r * cellH) + 0.5;
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
      }
      ctx.stroke();

      // 网格较疏时标出采样点中心，直观体现"像素中心判定"
      if (cols <= 28) {
        ctx.fillStyle = colors.isDark
          ? "rgba(232, 233, 240, 0.16)"
          : "rgba(20, 20, 29, 0.14)";
        for (let r = minRow; r <= maxRow; r++) {
          const cy = (r + 0.5) * cellH;
          for (let c = minCol; c <= maxCol; c++) {
            const cx = (c + 0.5) * cellW;
            ctx.fillRect(cx - 1, cy - 1, 2, 2);
          }
        }
      }
    }

    // 4. 几何真实边缘线框（对照像素锯齿）
    if (showWireframe) {
      ctx.save();
      ctx.strokeStyle = colors.isDark
        ? "rgba(255, 255, 255, 0.85)"
        : "rgba(20, 20, 29, 0.78)";
      ctx.lineWidth = 1.75;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(pA.x, pA.y);
      ctx.lineTo(pB.x, pB.y);
      ctx.lineTo(pC.x, pC.y);
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
    }

    // 5. 可拖拽顶点手柄
    const pts = [pA, pB, pC];
    const vColors = [colors.primary, colors.secondary, colors.accent];
    for (let i = 0; i < vertices.length; i++) {
      const pt = pts[i]!;
      const isFocused = i === activeVertexIndex || i === hoverVertexIndex;

      if (isFocused) {
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 16, 0, Math.PI * 2);
        ctx.fillStyle = colors.isDark
          ? "rgba(240, 98, 146, 0.24)"
          : "rgba(214, 51, 108, 0.18)";
        ctx.fill();
      }

      ctx.beginPath();
      ctx.arc(pt.x, pt.y, isFocused ? 11 : 9.5, 0, Math.PI * 2);
      ctx.fillStyle = vColors[i]!;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = colors.surface;
      ctx.stroke();

      ctx.fillStyle = "#ffffff";
      ctx.font = "700 10px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(vertices[i]!.id, pt.x, pt.y + 0.5);
    }

    // 6. 更新 HUD 读数
    const samplePt = probeCoord ?? {
      x: (pA.x + pB.x + pC.x) / 3,
      y: (pA.y + pB.y + pC.y) / 3,
    };
    const sampleBary = computeBarycentric(samplePt.x, samplePt.y, pA, pB, pC);
    const uStr = sampleBary.u.toFixed(2);
    const vStr = sampleBary.v.toFixed(2);
    const wStr = sampleBary.w.toFixed(2);
    hud.textContent = `${labelPixels}: ${covered} · (u:${uStr}, v:${vStr}, w:${wStr})`;
  }

  function getPointerPos(event: PointerEvent): Vec2 {
    const rect = canvas.getBoundingClientRect();
    return {
      x: Math.min(rect.width, Math.max(0, event.clientX - rect.left)),
      y: Math.min(rect.height, Math.max(0, event.clientY - rect.top)),
    };
  }

  function hitTestVertex(pos: Vec2): number {
    const rect = canvas.getBoundingClientRect();
    const hitRadius = 24;
    let closest = -1;
    let bestDist = hitRadius;
    for (let i = 0; i < vertices.length; i++) {
      const vx = vertices[i]!.nx * rect.width;
      const vy = vertices[i]!.ny * rect.height;
      const d = Math.hypot(pos.x - vx, pos.y - vy);
      if (d <= bestDist) {
        bestDist = d;
        closest = i;
      }
    }
    return closest;
  }

  function onPointerDown(event: PointerEvent): void {
    const pos = getPointerPos(event);
    const hit = hitTestVertex(pos);
    if (hit < 0) return;
    activeVertexIndex = hit;
    canvas.style.cursor = "grabbing";
    canvas.setPointerCapture(event.pointerId);
    render();
  }

  function onPointerMove(event: PointerEvent): void {
    const pos = getPointerPos(event);
    probeCoord = pos;
    const rect = canvas.getBoundingClientRect();

    if (activeVertexIndex >= 0 && rect.width > 0 && rect.height > 0) {
      vertices[activeVertexIndex]!.nx = Math.min(
        0.96,
        Math.max(0.04, pos.x / rect.width)
      );
      vertices[activeVertexIndex]!.ny = Math.min(
        0.94,
        Math.max(0.06, pos.y / rect.height)
      );
      render();
      return;
    }

    const hit = hitTestVertex(pos);
    if (hit !== hoverVertexIndex) {
      hoverVertexIndex = hit;
      canvas.style.cursor = hit >= 0 ? "grab" : "crosshair";
    }
    render();
  }

  function onPointerUp(event: PointerEvent): void {
    if (activeVertexIndex >= 0) {
      activeVertexIndex = -1;
      canvas.style.cursor = hoverVertexIndex >= 0 ? "grab" : "crosshair";
      if (canvas.hasPointerCapture(event.pointerId)) {
        canvas.releasePointerCapture(event.pointerId);
      }
      render();
    }
  }

  function onPointerLeave(): void {
    if (activeVertexIndex < 0) {
      hoverVertexIndex = -1;
      probeCoord = null;
      render();
    }
  }

  const onResInput = () => {
    cols = Number(resInput.value);
    render();
  };

  const onToggleBary = () => {
    showBarycentric = !showBarycentric;
    syncToggleBtn(btnBary, showBarycentric);
    render();
  };

  const onToggleGrid = () => {
    showGrid = !showGrid;
    syncToggleBtn(btnGrid, showGrid);
    render();
  };

  const onToggleWire = () => {
    showWireframe = !showWireframe;
    syncToggleBtn(btnWire, showWireframe);
    render();
  };

  const onReset = () => {
    for (let i = 0; i < initialVertices.length; i++) {
      vertices[i]!.nx = initialVertices[i]!.nx;
      vertices[i]!.ny = initialVertices[i]!.ny;
    }
    cols = 24;
    resInput.value = "24";
    showBarycentric = true;
    showGrid = true;
    showWireframe = true;
    syncToggleBtn(btnBary, true);
    syncToggleBtn(btnGrid, true);
    syncToggleBtn(btnWire, true);
    render();
  };

  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerUp);
  canvas.addEventListener("pointerleave", onPointerLeave);
  resInput.addEventListener("input", onResInput);
  btnBary.addEventListener("click", onToggleBary);
  btnGrid.addEventListener("click", onToggleGrid);
  btnWire.addEventListener("click", onToggleWire);
  btnReset.addEventListener("click", onReset);

  const resizeObserver = new ResizeObserver(() => render());
  resizeObserver.observe(canvas);

  const stopEnv = observeDemoEnvironment(
    () => {
      colors = readThemeColors();
      render();
    },
    () => {
      render();
    }
  );

  render();

  return () => {
    resizeObserver.disconnect();
    stopEnv();
    canvas.removeEventListener("pointerdown", onPointerDown);
    canvas.removeEventListener("pointermove", onPointerMove);
    canvas.removeEventListener("pointerup", onPointerUp);
    canvas.removeEventListener("pointercancel", onPointerUp);
    canvas.removeEventListener("pointerleave", onPointerLeave);
    resInput.removeEventListener("input", onResInput);
    btnBary.removeEventListener("click", onToggleBary);
    btnGrid.removeEventListener("click", onToggleGrid);
    btnWire.removeEventListener("click", onToggleWire);
    btnReset.removeEventListener("click", onReset);
    container.innerHTML = "";
  };
}
