// 轻量 DOM 构建 + 通用 UI 组件 + 自研 Canvas 图表（无第三方依赖）
import type { SectionSnapshot } from '../core/types';

export type Child = Node | string | number | boolean | false | null | undefined | Child[];
type Props = Record<string, unknown>;

const SVG_NS = 'http://www.w3.org/2000/svg';

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props | null = null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class' || k === 'className') el.className = String(v);
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v as CSSStyleDeclaration);
      else if (k === 'style' && typeof v === 'string') el.setAttribute('style', v);
      else if (k === 'html') el.innerHTML = String(v);
      else if (k === 'dataset' && typeof v === 'object') Object.assign(el.dataset, v);
      else if (k.startsWith('on') && typeof v === 'function') {
        el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
      } else if (k === 'value') {
        (el as HTMLInputElement).value = String(v);
      } else if (k === 'checked') {
        (el as HTMLInputElement).checked = !!v;
      } else if (k === 'disabled') {
        (el as HTMLButtonElement).disabled = !!v;
      } else if (k === 'type' || k === 'placeholder' || k === 'title' || k === 'href' || k === 'min' || k === 'max' || k === 'step' || k === 'for' || k === 'id' || k === 'name' || k === 'rows' || k === 'cols' || k === 'colspan' || k === 'rowspan') {
        el.setAttribute(k, String(v));
      } else {
        el.setAttribute(k, String(v));
      }
    }
  }
  for (const c of children.flat() as Child[]) {
    if (c === false || c === null || c === undefined || c === true) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function clear(node: HTMLElement) {
  node.replaceChildren();
}

// ---------------- 图标（内联 SVG，stroke 风格） ----------------
const PATHS: Record<string, string> = {
  materials: '<path d="M12 3 3 8v8l9 5 9-5V8l-9-5Z"/><path d="M3 8l9 5 9-5"/><path d="M12 13v8"/>',
  silo: '<path d="M7 3h10v6l3 8a3 3 0 0 1-3 4H7a3 3 0 0 1-3-4l3-8V3Z"/><path d="M7 9h10"/><path d="M9 21v-3h6v3"/>',
  sim: '<path d="M8 5v14l11-7L8 5Z"/>',
  analysis: '<path d="M4 20V10"/><path d="M10 20V4"/><path d="M16 20v-7"/><path d="M22 20H2"/>',
  aids: '<path d="M13 2 4 14h6l-1 8 9-12h-6l1-8Z"/>',
  compare: '<path d="M4 20V10h4v10"/><path d="M10 20V4h4v16"/><path d="M16 20v-7h4v7"/>',
  download: '<path d="M12 3v12"/><path d="m7 11 5 5 5-5"/><path d="M4 21h16"/>',
  trash: '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  play: '<path d="M7 4v16l13-8L7 4Z"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v12H4V8Z"/><circle cx="12" cy="14" r="4"/>',
  warning: '<path d="M12 3 2 20h20L12 3Z"/><path d="M12 10v5"/><path d="M12 18h.01"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
  bolt: '<path d="M13 2 4 14h6l-1 8 9-12h-6l1-8Z"/>',
  wave: '<path d="M2 12c2-4 4-4 6 0s4 4 6 0 4-4 6 0"/>',
  gauge: '<path d="M12 13l4-4"/><path d="M4 18a8 8 0 1 1 16 0"/>',
  cube: '<path d="M12 2 3 7v10l9 5 9-5V7l-9-5Z"/><path d="M3 7l9 5 9-5"/><path d="M12 12v10"/>',
  file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6Z"/><path d="M14 3v6h6"/>',
  spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18"/>',
};

export function iconSvg(name: string, size = 18): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.innerHTML = PATHS[name] ?? PATHS.cube;
  return svg;
}

export function icon(name: string, size = 18): HTMLElement {
  const span = h('span', { class: 'icon-ico' }, iconSvg(name, size));
  return span;
}

// ---------------- Toast ----------------
let toastRoot: HTMLElement | null = null;
function ensureToastRoot(): HTMLElement {
  if (!toastRoot) {
    toastRoot = h('div', { class: 'toast-root' });
    document.body.append(toastRoot);
  }
  return toastRoot;
}

export function toast(message: string, type: 'info' | 'success' | 'error' | 'warn' = 'info', ms = 3600) {
  const root = ensureToastRoot();
  const t = h('div', { class: `toast toast-${type}` },
    h('span', { class: 'toast-ico' }, iconSvg(type === 'success' ? 'check' : type === 'error' || type === 'warn' ? 'warning' : 'spark', 16)),
    h('span', { class: 'toast-msg' }, message),
  );
  root.append(t);
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => {
    t.classList.remove('show');
    setTimeout(() => t.remove(), 300);
  }, ms);
}

// ---------------- Modal ----------------
export function modal(opts: {
  title: string;
  body: Node | string;
  actions?: { label: string; kind?: 'primary' | 'ghost' | 'danger'; onClick?: (close: () => void) => void }[];
  width?: number;
}): () => void {
  const overlay = h('div', { class: 'modal-overlay' });
  const box = h('div', { class: 'modal-box', style: { maxWidth: `${opts.width ?? 560}px` } });
  const close = () => overlay.remove();
  box.append(
    h('div', { class: 'modal-head' },
      h('h3', null, opts.title),
      h('button', { class: 'icon-btn', title: '关闭', onClick: close }, iconSvg('close', 16)),
    ),
    h('div', { class: 'modal-body' }, opts.body),
    h('div', { class: 'modal-actions' },
      ...(opts.actions ?? [{ label: '关闭', kind: 'ghost', onClick: (c) => c() }]).map((a) =>
        h('button', {
          class: `btn btn-${a.kind ?? 'ghost'}`,
          onClick: () => a.onClick ? a.onClick(close) : close(),
        }, a.label),
      ),
    ),
  );
  overlay.append(box);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
  document.body.append(overlay);
  requestAnimationFrame(() => overlay.classList.add('show'));
  return close;
}

// ---------------- 格式化 ----------------
export function fmtNum(v: number, digits = 1): string {
  if (!isFinite(v)) return '—';
  return v.toFixed(digits);
}
export function fmtTime(sec: number): string {
  if (sec == null || !isFinite(sec)) return '—';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return m > 0 ? `${m}:${String(s).padStart(2, '0')}` : `${s}s`;
}
export function fmtKg(kg: number): string {
  if (kg >= 1000) return `${(kg / 1000).toFixed(2)} t`;
  return `${kg.toFixed(1)} kg`;
}

export function regimeBadge(regime: string): HTMLElement {
  const map: Record<string, [string, string]> = {
    mass: ['整体流', 'badge-mass'],
    mixed: ['混合流型', 'badge-mixed'],
    funnel: ['漏斗流', 'badge-funnel'],
    arch: ['起拱堵料', 'badge-arch'],
    unknown: ['待机', 'badge-unknown'],
  };
  const [label, cls] = map[regime] ?? map.unknown;
  return h('span', { class: `badge ${cls}` }, h('span', { class: 'badge-dot' }), label);
}

// ---------------- Canvas 图表 ----------------
function prepCanvas(canvas: HTMLCanvasElement, cssHeight = 220): { ctx: CanvasRenderingContext2D; w: number; h: number } {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth || canvas.parentElement?.clientWidth || 600;
  const h = cssHeight;
  canvas.style.height = `${h}px`;
  canvas.width = Math.floor(w * dpr);
  canvas.height = Math.floor(h * dpr);
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

export interface LineSeries {
  label: string;
  color: string;
  points: [number, number][];
  yMin?: number;
  yMax?: number;
  dashed?: boolean;
}

export function drawLineChart(canvas: HTMLCanvasElement, series: LineSeries[], opts: {
  xLabel?: string; yLabel?: string; height?: number; xMax?: number; yTicks?: number;
  yFormatter?: (v: number) => string; legend?: boolean;
} = {}) {
  const { ctx, w, h } = prepCanvas(canvas, opts.height ?? 240);
  const padL = 52, padR = 16, padT = 16, padB = 34;
  const pw = w - padL - padR, ph = h - padT - padB;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#0d141d';
  ctx.fillRect(0, 0, w, h);

  let xMin = Infinity, xMaxV = -Infinity, yMin = Infinity, yMaxV = -Infinity;
  for (const s of series) for (const [x, y] of s.points) {
    if (!isFinite(y)) continue;
    xMin = Math.min(xMin, x); xMaxV = Math.max(xMaxV, x);
    yMin = Math.min(yMin, y); yMaxV = Math.max(yMaxV, y);
  }
  if (!isFinite(xMin)) { xMin = 0; xMaxV = 1; yMin = 0; yMaxV = 1; }
  if (opts.xMax != null) xMaxV = opts.xMax;
  for (const s of series) {
    if (s.yMin != null) yMin = Math.min(yMin, s.yMin);
    if (s.yMax != null) yMaxV = Math.max(yMaxV, s.yMax);
  }
  if (yMaxV - yMin < 1e-6) { yMaxV += 1; yMin -= 1; }
  const yPad = (yMaxV - yMin) * 0.08;
  yMin -= yPad; yMaxV += yPad;
  if (xMaxV - xMin < 1e-6) xMaxV = xMin + 1;

  const X = (x: number) => padL + ((x - xMin) / (xMaxV - xMin)) * pw;
  const Y = (y: number) => padT + ph - ((y - yMin) / (yMaxV - yMin)) * ph;

  // 网格 + Y 刻度
  ctx.font = '11px "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  const ticks = opts.yTicks ?? 5;
  for (let i = 0; i <= ticks; i++) {
    const yv = yMin + ((yMaxV - yMin) * i) / ticks;
    const yy = Y(yv);
    ctx.strokeStyle = 'rgba(120,150,180,0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(padL, yy); ctx.lineTo(w - padR, yy); ctx.stroke();
    ctx.fillStyle = '#7d93a8';
    ctx.fillText(opts.yFormatter ? opts.yFormatter(yv) : yv.toFixed(1), padL - 8, yy);
  }
  // X 刻度
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  const xTicks = 6;
  for (let i = 0; i <= xTicks; i++) {
    const xv = xMin + ((xMaxV - xMin) * i) / xTicks;
    const xx = X(xv);
    ctx.strokeStyle = 'rgba(120,150,180,0.10)';
    ctx.beginPath(); ctx.moveTo(xx, padT); ctx.lineTo(xx, padT + ph); ctx.stroke();
    ctx.fillStyle = '#7d93a8';
    ctx.fillText(xv.toFixed(xMaxV > 20 ? 0 : 1), xx, padT + ph + 8);
  }
  // 轴标题
  if (opts.yLabel) {
    ctx.save();
    ctx.translate(14, padT + ph / 2); ctx.rotate(-Math.PI / 2);
    ctx.fillStyle = '#9fb4c8'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(opts.yLabel, 0, 0);
    ctx.restore();
  }
  if (opts.xLabel) {
    ctx.fillStyle = '#9fb4c8'; ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
    ctx.fillText(opts.xLabel, w - padR, h - 4);
  }

  // 曲线
  for (const s of series) {
    if (s.points.length < 2) continue;
    ctx.strokeStyle = s.color;
    ctx.lineWidth = 2.2;
    ctx.setLineDash(s.dashed ? [5, 4] : []);
    ctx.beginPath();
    let started = false;
    for (const [x, y] of s.points) {
      if (!isFinite(y)) continue;
      const px = X(x), py = Y(y);
      if (!started) { ctx.moveTo(px, py); started = true; } else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // 图例
  if (opts.legend !== false) {
    let lx = padL + 8;
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    for (const s of series) {
      ctx.strokeStyle = s.color; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(lx, 10); ctx.lineTo(lx + 18, 10); ctx.stroke();
      ctx.fillStyle = '#c4d4e4'; ctx.font = '11px "Segoe UI","Microsoft YaHei",sans-serif';
      ctx.fillText(s.label, lx + 24, 10);
      lx += 24 + ctx.measureText(s.label).width + 18;
    }
  }
}

export interface BarItem {
  label: string;
  value: number;
  color?: string;
  sub?: string;
  highlight?: boolean;
}

export function drawBarChart(canvas: HTMLCanvasElement, items: BarItem[], opts: {
  height?: number; yLabel?: string; yFormatter?: (v: number) => string; max?: number;
  reference?: { value: number; label: string; color: string };
} = {}) {
  const { ctx, w, h } = prepCanvas(canvas, opts.height ?? 260);
  const padL = 52, padR = 16, padT = 22, padB = 52;
  const pw = w - padL - padR, ph = h - padT - padB;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#0d141d'; ctx.fillRect(0, 0, w, h);
  const maxV = opts.max ?? Math.max(1, ...items.map((i) => i.value)) * 1.12;
  const Y = (v: number) => padT + ph - (v / maxV) * ph;

  ctx.font = '11px "Segoe UI","Microsoft YaHei",sans-serif';
  ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  for (let i = 0; i <= 5; i++) {
    const yv = (maxV * i) / 5;
    const yy = Y(yv);
    ctx.strokeStyle = 'rgba(120,150,180,0.14)';
    ctx.beginPath(); ctx.moveTo(padL, yy); ctx.lineTo(w - padR, yy); ctx.stroke();
    ctx.fillStyle = '#7d93a8';
    ctx.fillText(opts.yFormatter ? opts.yFormatter(yv) : yv.toFixed(1), padL - 8, yy);
  }
  if (opts.yLabel) {
    ctx.save(); ctx.translate(14, padT + ph / 2); ctx.rotate(-Math.PI / 2);
    ctx.fillStyle = '#9fb4c8'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(opts.yLabel, 0, 0); ctx.restore();
  }
  if (opts.reference) {
    const yy = Y(opts.reference.value);
    ctx.strokeStyle = opts.reference.color; ctx.lineWidth = 1.6; ctx.setLineDash([6, 4]);
    ctx.beginPath(); ctx.moveTo(padL, yy); ctx.lineTo(w - padR, yy); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = opts.reference.color; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
    ctx.fillText(opts.reference.label, padL + 6, yy - 3);
  }

  const slot = pw / Math.max(1, items.length);
  const bw = Math.min(64, slot * 0.56);
  items.forEach((it, idx) => {
    const cx = padL + slot * idx + slot / 2;
    const top = Y(it.value);
    const bh = padT + ph - top;
    const color = it.color ?? (it.highlight ? '#38bdf8' : '#2f7fb8');
    const grad = ctx.createLinearGradient(0, top, 0, padT + ph);
    grad.addColorStop(0, color);
    grad.addColorStop(1, `${color}55`);
    ctx.fillStyle = grad;
    const r = 5;
    const x = cx - bw / 2, y = top;
    ctx.beginPath();
    ctx.roundRect(x, y, bw, Math.max(2, bh), [r, r, 0, 0]);
    ctx.fill();
    // 数值
    ctx.fillStyle = '#e6f0fa'; ctx.font = 'bold 12px "Segoe UI","Microsoft YaHei",sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    ctx.fillText(opts.yFormatter ? opts.yFormatter(it.value) : it.value.toFixed(1), cx, y - 4);
    // 标签（两行）
    ctx.fillStyle = '#a9bfd4'; ctx.font = '11px "Segoe UI","Microsoft YaHei",sans-serif';
    ctx.textBaseline = 'top';
    const label = it.label.length > 10 ? `${it.label.slice(0, 10)}…` : it.label;
    ctx.fillText(label, cx, padT + ph + 8);
    if (it.sub) {
      ctx.fillStyle = '#6f869c'; ctx.font = '10px "Segoe UI","Microsoft YaHei",sans-serif';
      ctx.fillText(it.sub, cx, padT + ph + 24);
    }
  });
}

const SECTION_COLORS: Record<number, [number, number, number]> = {
  0: [13, 20, 29],
  1: [96, 90, 82],    // 停滞 灰褐
  2: [236, 110, 40],  // 漏斗核心 橙
  3: [34, 196, 150],  // 整体流 青绿
  4: [235, 45, 90],   // 拱 红
};

/** 轴向剖面流型热力图（含仓壁轮廓叠加） */
export function drawSectionHeatmap(canvas: HTMLCanvasElement, snap: SectionSnapshot) {
  const cssH = 380;
  const { ctx, w, h } = prepCanvas(canvas, cssH);
  ctx.fillStyle = '#0a0f16'; ctx.fillRect(0, 0, w, h);
  const padL = 46, padR = 18, padT = 14, padB = 30;
  const pw = w - padL - padR, ph = h - padT - padB;
  const yLo = snap.yMin, yHi = snap.yTop + 0.35;
  const rHi = snap.R + 0.08;
  const X = (r: number) => padL + (r / rHi) * pw;
  const Y = (y: number) => padT + ph - ((y - yLo) / (yHi - yLo)) * ph;

  const cw = pw / snap.nr, ch = ph / snap.ny;
  for (let iy = 0; iy < snap.ny; iy++) {
    for (let ir = 0; ir < snap.nr; ir++) {
      const idx = iy * snap.nr + ir;
      const cls = snap.cls[idx];
      if (cls === 0 && snap.count[idx] === 0) continue;
      const [r, g, b] = SECTION_COLORS[cls] ?? SECTION_COLORS[1];
      const density = Math.min(1, snap.count[idx] / 60);
      ctx.fillStyle = `rgba(${r},${g},${b},${cls === 0 ? 0.25 : 0.35 + 0.6 * density})`;
      // 镜像绘制左右两半（轴对称剖面）：ir 对应 0..rHi 的半径，画在中线两侧
      const xC = X(((ir + 0.5) / snap.nr) * rHi);
      const yC = Y(yLo + ((iy + 0.5) / snap.ny) * (yHi - yLo));
      ctx.fillRect(padL + (xC - padL) - cw / 2, yC - ch / 2, cw + 0.5, ch + 0.5);
      const mirrorX = padL + pw - (xC - padL);
      ctx.fillRect(mirrorX - cw / 2, yC - ch / 2, cw + 0.5, ch + 0.5);
    }
  }

  // 仓壁轮廓（左右）
  ctx.strokeStyle = 'rgba(180,210,240,0.9)'; ctx.lineWidth = 2;
  const wallPath = (side: 1 | -1) => {
    ctx.beginPath();
    const pts: [number, number][] = [
      [snap.r0, 0], [snap.R, snap.Hc], [snap.R, snap.yTop],
    ];
    pts.forEach(([r, y], i) => {
      const xx = side === 1 ? X(r) : padL + pw - (X(r) - padL);
      const yy = Y(y);
      if (i === 0) ctx.moveTo(xx, yy); else ctx.lineTo(xx, yy);
    });
    ctx.stroke();
  };
  wallPath(1); wallPath(-1);
  // 出口线
  ctx.strokeStyle = 'rgba(56,189,248,0.9)'; ctx.lineWidth = 2.5;
  for (const side of [1, -1] as const) {
    const x1 = side === 1 ? X(0) : padL + pw;
    const x2 = side === 1 ? X(snap.r0) : padL + pw - (X(snap.r0) - padL);
    ctx.beginPath(); ctx.moveTo(x1, Y(0)); ctx.lineTo(x2, Y(0)); ctx.stroke();
  }

  // 坐标标注
  ctx.fillStyle = '#7d93a8'; ctx.font = '11px "Segoe UI","Microsoft YaHei",sans-serif';
  ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  for (let y = 0; y <= snap.yTop; y += 1) {
    ctx.fillText(`${y.toFixed(0)}m`, padL - 6, Y(y));
  }
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  ctx.fillText('半径 (m) —— 轴对称剖面（左/右为同一径向位置镜像）', padL + pw / 2, h - 22);
}

/** 径向速度剖面（由 section 聚合：按径向格平均下行速度） */
export function drawRadialProfile(canvas: HTMLCanvasElement, snap: SectionSnapshot) {
  const pts: [number, number][] = [];
  for (let ir = 0; ir < snap.nr; ir++) {
    let sum = 0, n = 0;
    for (let iy = 0; iy < snap.ny; iy++) {
      const idx = iy * snap.nr + ir;
      if (snap.count[idx] > 0) { sum += snap.vdown[idx] * snap.count[idx]; n += snap.count[idx]; }
    }
    if (n > 20) {
      const r = ((ir + 0.5) / snap.nr) * (snap.R + 0.08);
      pts.push([+r.toFixed(3), +(sum / n).toFixed(3)]);
    }
  }
  drawLineChart(canvas, [{ label: '平均下行速度 m/s', color: '#38bdf8', points: pts, yMin: 0 }], {
    height: 220, xLabel: '距中心半径 r (m)', yLabel: 'v↓ (m/s)', legend: false,
  });
}

/** 下载文本文件 */
export function downloadText(filename: string, text: string, mime = 'text/markdown;charset=utf-8') {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
