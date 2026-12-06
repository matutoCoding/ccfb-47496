// 自研轻量 Canvas 图表（折线 / 柱状 / 仪表），随数据重绘
import { h } from './widgets';

function prep(canvas: HTMLCanvasElement, hCss: number): { ctx: CanvasRenderingContext2D; w: number; h: number } {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = canvas.clientWidth || canvas.parentElement?.clientWidth || 400;
  canvas.style.height = `${hCss}px`;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(hCss * dpr);
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, hCss);
  return { ctx, w, h: hCss };
}

const COLORS = ['#38bdf8', '#f59e0b', '#34d399', '#f87171', '#a78bfa', '#f472b6'];

export interface LineSeries {
  label: string;
  color?: string;
  points: [number, number][];
  fill?: boolean;
}

export function lineChart(canvas: HTMLCanvasElement, series: LineSeries[], opts: {
  height?: number; xLabel?: string; yLabel?: string; yMin?: number; yMax?: number;
  xTicks?: number; legend?: boolean;
} = {}) {
  const H = opts.height ?? 220;
  const { ctx, w, h } = prep(canvas, H);
  const padL = 52, padR = 14, padT = 14, padB = 30;
  const iw = w - padL - padR, ih = h - padT - padB;

  let xMin = Infinity, xMax = -Infinity, yMin = opts.yMin ?? Infinity, yMax = opts.yMax ?? -Infinity;
  for (const s of series) for (const [x, y] of s.points) {
    xMin = Math.min(xMin, x); xMax = Math.max(xMax, x);
    if (opts.yMin === undefined) yMin = Math.min(yMin, y);
    if (opts.yMax === undefined) yMax = Math.max(yMax, y);
  }
  if (!isFinite(xMin)) { xMin = 0; xMax = 1; yMin = 0; yMax = 1; }
  if (opts.yMin !== undefined) yMin = opts.yMin;
  if (opts.yMax !== undefined) yMax = opts.yMax;
  if (yMax - yMin < 1e-6) yMax = yMin + 1;
  if (xMax - xMin < 1e-6) xMax = xMin + 1;
  const X = (x: number) => padL + ((x - xMin) / (xMax - xMin)) * iw;
  const Y = (y: number) => padT + ih - ((y - yMin) / (yMax - yMin)) * ih;

  // 网格 + Y 刻度
  ctx.strokeStyle = 'rgba(148,163,184,0.18)';
  ctx.fillStyle = '#94a3b8';
  ctx.font = '11px system-ui, sans-serif';
  ctx.lineWidth = 1;
  for (let g = 0; g <= 4; g++) {
    const yv = yMin + ((yMax - yMin) * g) / 4;
    const yy = Y(yv);
    ctx.beginPath(); ctx.moveTo(padL, yy); ctx.lineTo(w - padR, yy); ctx.stroke();
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillText(formatTick(yv), padL - 6, yy);
  }
  // X 刻度
  const xt = opts.xTicks ?? 5;
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  for (let g = 0; g <= xt; g++) {
    const xv = xMin + ((xMax - xMin) * g) / xt;
    ctx.fillText(formatTick(xv), X(xv), h - padB + 8);
  }
  if (opts.yLabel) {
    ctx.save();
    ctx.translate(13, padT + ih / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center'; ctx.fillStyle = '#64748b';
    ctx.fillText(opts.yLabel, 0, 0);
    ctx.restore();
  }

  series.forEach((s, si) => {
    const color = s.color ?? COLORS[si % COLORS.length];
    if (s.fill && s.points.length > 1) {
      ctx.beginPath();
      s.points.forEach(([x, y], i) => (i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y))));
      ctx.lineTo(X(s.points[s.points.length - 1][0]), Y(yMin));
      ctx.lineTo(X(s.points[0][0]), Y(yMin));
      ctx.closePath();
      ctx.fillStyle = color + '22';
      ctx.fill();
    }
    ctx.beginPath();
    s.points.forEach(([x, y], i) => (i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y))));
    ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.lineJoin = 'round';
    ctx.stroke();
  });

  if (opts.legend !== false && series.length > 1) {
    let lx = padL + 6;
    ctx.font = '11px system-ui, sans-serif';
    series.forEach((s, si) => {
      const color = s.color ?? COLORS[si % COLORS.length];
      ctx.fillStyle = color;
      ctx.fillRect(lx, 6, 10, 3);
      ctx.fillStyle = '#cbd5e1'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(s.label, lx + 14, 8);
      lx += ctx.measureText(s.label).width + 34;
    });
  }
}

function formatTick(v: number): string {
  if (Math.abs(v) >= 1000) return (v / 1000).toFixed(1) + 'k';
  if (Math.abs(v) >= 10) return v.toFixed(0);
  return v.toFixed(1);
}

export interface BarItem { label: string; value: number; color?: string; sub?: string }

export function barChart(canvas: HTMLCanvasElement, items: BarItem[], opts: {
  height?: number; yLabel?: string; format?: (v: number) => string; highlightIndex?: number;
} = {}) {
  const H = opts.height ?? 240;
  const { ctx, w, h } = prep(canvas, H);
  const padL = 56, padR = 14, padT = 18, padB = 58;
  const iw = w - padL - padR, ih = h - padT - padB;
  const maxV = Math.max(1e-6, ...items.map((i) => i.value));
  const yMax = maxV * 1.12;
  const Y = (v: number) => padT + ih - (v / yMax) * ih;

  ctx.strokeStyle = 'rgba(148,163,184,0.18)';
  ctx.fillStyle = '#94a3b8';
  ctx.font = '11px system-ui, sans-serif';
  for (let g = 0; g <= 4; g++) {
    const yv = (yMax * g) / 4;
    const yy = Y(yv);
    ctx.beginPath(); ctx.moveTo(padL, yy); ctx.lineTo(w - padR, yy); ctx.stroke();
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillText(opts.format ? opts.format(yv) : formatTick(yv), padL - 6, yy);
  }

  const n = items.length;
  const slot = iw / n;
  const bw = Math.min(54, slot * 0.56);
  items.forEach((it, idx) => {
    const cx = padL + slot * idx + slot / 2;
    const yy = Y(it.value);
    const color = it.color ?? COLORS[idx % COLORS.length];
    const grad = ctx.createLinearGradient(0, yy, 0, padT + ih);
    grad.addColorStop(0, color);
    grad.addColorStop(1, color + '55');
    ctx.fillStyle = grad;
    const r = 5;
    const bx = cx - bw / 2;
    ctx.beginPath();
    ctx.roundRect(bx, yy, bw, padT + ih - yy, [r, r, 0, 0]);
    ctx.fill();
    if (opts.highlightIndex === idx) {
      ctx.strokeStyle = '#fde68a'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.roundRect(bx - 2, yy - 2, bw + 4, padT + ih - yy + 2, [r, r, 0, 0]); ctx.stroke();
    }
    // 数值
    ctx.fillStyle = '#e2e8f0';
    ctx.font = 'bold 12px system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    ctx.fillText(opts.format ? opts.format(it.value) : String(it.value), cx, yy - 4);
    // 标签（可换行）
    ctx.fillStyle = '#94a3b8';
    ctx.font = '11px system-ui, sans-serif';
    ctx.textBaseline = 'top';
    const labels = wrapLabel(it.label, 12);
    labels.forEach((ln, li) => ctx.fillText(ln, cx, h - padB + 10 + li * 14));
    if (it.sub) {
      ctx.fillStyle = '#64748b';
      ctx.font = '10px system-ui, sans-serif';
      ctx.fillText(it.sub, cx, h - 12);
    }
  });
  if (opts.yLabel) {
    ctx.save();
    ctx.translate(13, padT + ih / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center'; ctx.fillStyle = '#64748b';
    ctx.font = '11px system-ui, sans-serif';
    ctx.fillText(opts.yLabel, 0, 0);
    ctx.restore();
  }
}

function wrapLabel(text: string, maxChars: number): string[] {
  const out: string[] = [];
  let cur = '';
  for (const ch of text) {
    cur += ch;
    if (cur.length >= maxChars) { out.push(cur); cur = ''; }
  }
  if (cur) out.push(cur);
  return out.slice(0, 2);
}

/** 半圆/环形仪表 */
export function gauge(canvas: HTMLCanvasElement, value: number, label: string, tone?: string) {
  const H = 150;
  const { ctx, w, h } = prep(canvas, H);
  const cx = w / 2, cy = h - 26, R = Math.min(w / 2 - 20, 96);
  const v = Math.max(0, Math.min(1, value));
  const start = Math.PI, end = 2 * Math.PI;
  ctx.lineWidth = 14; ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(148,163,184,0.22)';
  ctx.beginPath(); ctx.arc(cx, cy, R, start, end); ctx.stroke();
  const color = tone ?? (v >= 0.72 ? '#34d399' : v >= 0.42 ? '#fbbf24' : '#f87171');
  const grad = ctx.createLinearGradient(cx - R, cy, cx + R, cy);
  grad.addColorStop(0, '#f87171'); grad.addColorStop(0.5, '#fbbf24'); grad.addColorStop(1, '#34d399');
  ctx.strokeStyle = grad;
  ctx.beginPath(); ctx.arc(cx, cy, R, start, start + (end - start) * v); ctx.stroke();
  ctx.fillStyle = '#f1f5f9';
  ctx.font = 'bold 30px system-ui, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(`${Math.round(v * 100)}`, cx, cy - 18);
  ctx.fillStyle = '#94a3b8';
  ctx.font = '12px system-ui, sans-serif';
  ctx.fillText(label, cx, cy + 8);
  void color;
}

export function sparkline(canvas: HTMLCanvasElement, data: number[], color = '#38bdf8') {
  const H = 44;
  const { ctx, w, h } = prep(canvas, H);
  if (data.length < 2) return;
  const max = Math.max(1, ...data);
  const min = Math.min(0, ...data);
  const X = (i: number) => (i / (data.length - 1)) * w;
  const Y = (v: number) => h - 4 - ((v - min) / (max - min + 1e-6)) * (h - 8);
  ctx.beginPath();
  data.forEach((v, i) => (i ? ctx.lineTo(X(i), Y(v)) : ctx.moveTo(X(i), Y(v))));
  ctx.strokeStyle = color; ctx.lineWidth = 1.6; ctx.stroke();
  ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.closePath();
  ctx.fillStyle = color + '18'; ctx.fill();
}

/** 空图表占位 */
export function chartPlaceholder(text: string): HTMLElement {
  return h('div', { class: 'chart-placeholder' }, text);
}
