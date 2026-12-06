import { h } from './widgets';
import { project, vibratorMounts, type Camera } from '../core/geometry';
import type { SimSession } from '../sim/session';
import { wallMaterial } from '../core/data';

/** 仿真舞台：WebGPU 粒子画布 + 2D 工程标注叠加层 */
export class StageView {
  wrap: HTMLElement;
  canvas: HTMLCanvasElement;
  overlay: HTMLCanvasElement;
  private octx: CanvasRenderingContext2D;
  private raf = 0;
  private dead = false;
  private session: SimSession;
  private showAnnotations: boolean;

  constructor(session: SimSession, opts: { annotations?: boolean } = {}) {
    this.session = session;
    this.showAnnotations = opts.annotations ?? true;
    this.wrap = h('div', { class: 'stage-wrap' });
    this.canvas = h('canvas', { class: 'stage-canvas' }) as HTMLCanvasElement;
    this.overlay = h('canvas', { class: 'stage-overlay' }) as HTMLCanvasElement;
    this.wrap.append(this.canvas, this.overlay);
    this.octx = this.overlay.getContext('2d')!;
    session.attachCanvas(this.canvas, this.overlay);
    const loop = () => {
      if (this.dead) return;
      this.raf = requestAnimationFrame(loop);
      this.draw();
    };
    this.raf = requestAnimationFrame(loop);
  }

  destroy() {
    this.dead = true;
    cancelAnimationFrame(this.raf);
    this.session.detachCanvas();
    this.wrap.remove();
  }

  private draw() {
    const s = this.session;
    const cam: Camera | null = s.camera;
    const oc = this.octx;
    const cw = this.overlay.clientWidth || this.wrap.clientWidth;
    const ch = this.overlay.clientHeight || this.wrap.clientHeight;
    if (!cam || cw < 10 || ch < 10) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (this.overlay.width !== Math.round(cw * dpr)) {
      this.overlay.width = Math.round(cw * dpr);
      this.overlay.height = Math.round(ch * dpr);
    }
    oc.setTransform(dpr, 0, 0, dpr, 0, 0);
    oc.clearRect(0, 0, cw, ch);
    if (!this.showAnnotations) return;

    const g = s.geo;
    const P = (x: number, y: number) => project(cam, x, y);
    const wallColor = wallMaterial(s.silo.wallId).color;
    const now = performance.now() / 1000;

    //  faint 工程网格
    oc.strokeStyle = 'rgba(148,163,184,0.06)';
    oc.lineWidth = 1;
    oc.font = '10px system-ui';
    for (let gx = Math.ceil(g.xMin * 2) / 2; gx <= g.xMax; gx += 0.5) {
      const a = P(gx, g.yMin), b = P(gx, g.yMax);
      oc.beginPath(); oc.moveTo(a.x, a.y); oc.lineTo(b.x, b.y); oc.stroke();
    }
    for (let gy = Math.ceil(g.yMin * 2) / 2; gy <= g.yMax; gy += 0.5) {
      const a = P(g.xMin, gy), b = P(g.xMax, gy);
      oc.beginPath(); oc.moveTo(a.x, a.y); oc.lineTo(b.x, b.y); oc.stroke();
    }

    const strokeSeg = (ax: number, ay: number, bx: number, by: number, width: number, color: string, dash?: number[]) => {
      const a = P(ax, ay), b = P(bx, by);
      oc.lineCap = 'round';
      oc.setLineDash(dash ?? []);
      oc.strokeStyle = 'rgba(2,6,23,0.85)';
      oc.lineWidth = width + 4;
      oc.beginPath(); oc.moveTo(a.x, a.y); oc.lineTo(b.x, b.y); oc.stroke();
      oc.strokeStyle = color;
      oc.lineWidth = width;
      oc.beginPath(); oc.moveTo(a.x, a.y); oc.lineTo(b.x, b.y); oc.stroke();
      oc.setLineDash([]);
    };

    // 固定墙段
    for (const w of g.staticWalls) {
      const width = w.kind === 'main' ? 6 : w.kind === 'bin' ? 5 : 4;
      const color = w.kind === 'main' ? wallColor : w.kind === 'gate' ? '#f59e0b' : '#7c8aa5';
      strokeSeg(w.ax, w.ay, w.bx, w.by, width, color);
    }
    // 闸板
    if (!s.valveOpen) {
      const a = P(-g.a, 0), b = P(g.a, 0);
      oc.lineCap = 'round';
      oc.strokeStyle = 'rgba(2,6,23,0.9)'; oc.lineWidth = 12;
      oc.beginPath(); oc.moveTo(a.x, a.y); oc.lineTo(b.x, b.y); oc.stroke();
      oc.strokeStyle = '#f59e0b'; oc.lineWidth = 7;
      oc.beginPath(); oc.moveTo(a.x, a.y); oc.lineTo(b.x, b.y); oc.stroke();
      oc.strokeStyle = '#fde68a'; oc.lineWidth = 2;
      oc.setLineDash([6, 5]);
      oc.beginPath(); oc.moveTo(a.x, a.y); oc.lineTo(b.x, b.y); oc.stroke();
      oc.setLineDash([]);
      this.label(P(0, -0.28), '闸板关闭', '#fbbf24', 11);
    } else {
      this.label(P(0, -0.28), '闸板开启 · 卸料中', '#34d399', 11);
    }

    // 锥角弧（右脚）
    const alpha = g.alphaRad;
    const foot = P(g.a, 0);
    const rArc = Math.max(26, Math.min(52, cam.k * Math.min(0.5, g.Hc * 0.22, (g.B - g.a) * 0.5)));
    oc.strokeStyle = '#7dd3fc'; oc.lineWidth = 1.6;
    oc.beginPath(); oc.arc(foot.x, foot.y, rArc, -alpha, 0, false); oc.stroke();
    const midA = -alpha / 2;
    this.label({ x: foot.x + (rArc + 18) * Math.cos(midA), y: foot.y + (rArc + 18) * Math.sin(midA) },
      `α=${s.silo.alpha}°`, '#7dd3fc', 12, 'bold');

    // 出口尺寸标注
    const dA = P(-g.a, -0.52), dB = P(g.a, -0.52);
    oc.strokeStyle = '#cbd5e1'; oc.lineWidth = 1.2;
    oc.beginPath(); oc.moveTo(dA.x, dA.y); oc.lineTo(dB.x, dB.y); oc.stroke();
    for (const p of [dA, dB]) {
      oc.beginPath(); oc.moveTo(p.x - 5, p.y - 5); oc.lineTo(p.x + 5, p.y + 5); oc.stroke();
    }
    this.label({ x: (dA.x + dB.x) / 2, y: dA.y + 14 }, `D = ${s.silo.outletD} mm`, '#e2e8f0', 11);

    // 装料口
    const inP = P(g.inlet.x, g.inlet.y + 0.15);
    this.label(inP, '装料口', '#94a3b8', 11);
    oc.strokeStyle = '#64748b'; oc.lineWidth = 2;
    const i0 = P(0, g.inlet.y + 0.05), i1 = P(0, g.inlet.y - 0.22);
    oc.beginPath(); oc.moveTo(i0.x, i0.y); oc.lineTo(i1.x, i1.y); oc.stroke();
    oc.beginPath(); oc.moveTo(i1.x - 5, i1.y - 6); oc.lineTo(i1.x, i1.y); oc.lineTo(i1.x + 5, i1.y - 6); oc.stroke();

    // 振动器
    const mounts = vibratorMounts(g, s.aid.vibMountFrac);
    const drawVib = (m: { x: number; y: number }, side: number) => {
      const p = P(m.x, m.y);
      const shake = s.aid.vibOn ? Math.sin(now * 40) * 1.6 : 0;
      oc.save();
      oc.translate(p.x + shake * side, p.y);
      oc.fillStyle = '#b45309'; oc.strokeStyle = '#fcd34d'; oc.lineWidth = 1.5;
      roundRect(oc, -9, -7, 18, 14, 3); oc.fill(); oc.stroke();
      oc.fillStyle = '#fde68a';
      oc.beginPath(); oc.arc(0, 0, 3, 0, Math.PI * 2); oc.fill();
      if (s.aid.vibOn) {
        oc.strokeStyle = `rgba(125,211,252,${0.7 - 0.2 * (Math.sin(now * 12) + 1) / 2})`;
        oc.lineWidth = 1.6;
        for (let i = 1; i <= 2; i++) {
          const rr = 12 + i * 5 + ((now * 30) % 5);
          oc.beginPath(); oc.arc(0, 0, rr, -0.9, 0.9); oc.stroke();
        }
      }
      oc.restore();
    };
    drawVib(mounts.vibL, -1);
    drawVib(mounts.vibR, 1);
    if (s.aid.vibOn) this.label(P(mounts.vibR.x, mounts.vibR.y + 0.12), `振动器 ${s.aid.vibFreq}Hz`, '#7dd3fc', 10);

    // 空气炮
    const c = P(g.mounts.cannon.x, g.mounts.cannon.y);
    oc.save(); oc.translate(c.x, c.y);
    oc.fillStyle = '#334155'; oc.strokeStyle = '#94a3b8'; oc.lineWidth = 1.5;
    roundRect(oc, -10, -6, 20, 12, 4); oc.fill(); oc.stroke();
    oc.fillStyle = '#94a3b8'; oc.fillRect(6, -2.5, 8, 5);
    oc.restore();
    if (s.cannonTimer > 0) {
      const intensity = s.cannonTimer / s.phys.cannonDur;
      const tip = P(g.mounts.cannon.x + g.mounts.cannonDir.x * 1.25, g.mounts.cannon.y + g.mounts.cannonDir.y * 1.25);
      const base = P(g.mounts.cannon.x + g.mounts.cannonDir.x * 0.1, g.mounts.cannon.y + g.mounts.cannonDir.y * 0.1);
      const perp = { x: -g.mounts.cannonDir.y, y: g.mounts.cannonDir.x };
      const hw = 0.42;
      const p1 = P(g.mounts.cannon.x + g.mounts.cannonDir.x * 1.25 + perp.x * hw,
        g.mounts.cannon.y + g.mounts.cannonDir.y * 1.25 + perp.y * hw);
      const p2 = P(g.mounts.cannon.x + g.mounts.cannonDir.x * 1.25 - perp.x * hw,
        g.mounts.cannon.y + g.mounts.cannonDir.y * 1.25 - perp.y * hw);
      const grad = oc.createLinearGradient(base.x, base.y, tip.x, tip.y);
      grad.addColorStop(0, `rgba(254,240,138,${0.55 * intensity})`);
      grad.addColorStop(1, 'rgba(251,146,60,0)');
      oc.fillStyle = grad;
      oc.beginPath(); oc.moveTo(base.x, base.y); oc.lineTo(p1.x, p1.y); oc.lineTo(p2.x, p2.y); oc.closePath(); oc.fill();
    }
    this.label(P(g.mounts.cannon.x + 0.1, g.mounts.cannon.y - 0.18), `空气炮 ${s.aid.cannonPressure.toFixed(1)}MPa`, '#fca5a5', 10);

    // 起拱标记
    const arching = s.telemetry.phase === 'arching';
    const bridge = s.telemetry.bridgeScore;
    if (arching || bridge > 0.42) {
      const pulse = 0.55 + 0.45 * Math.sin(now * 6);
      const z0 = P(-g.a - 0.08, 0.02), z1 = P(g.a + 0.08, 0.52);
      oc.strokeStyle = `rgba(248,113,113,${arching ? 0.5 + 0.5 * pulse : 0.5})`;
      oc.lineWidth = 2; oc.setLineDash([7, 5]);
      roundRect(oc, z0.x, z1.y, z1.x - z0.x, z0.y - z1.y, 8); oc.stroke();
      oc.setLineDash([]);
      if (arching) {
        this.label({ x: (z0.x + z1.x) / 2, y: z1.y - 12 },
          `⚠ 出口起拱 · 持续 ${s.telemetry.archDuration.toFixed(1)}s`, '#fca5a5', 13, 'bold');
      }
    }
  }

  private label(p: { x: number; y: number }, text: string, color: string, size = 11, weight = 'normal') {
    const oc = this.octx;
    oc.font = `${weight} ${size}px "Microsoft YaHei", system-ui, sans-serif`;
    oc.textAlign = 'center'; oc.textBaseline = 'bottom';
    oc.lineWidth = 3; oc.strokeStyle = 'rgba(2,6,23,0.85)';
    oc.strokeText(text, p.x, p.y);
    oc.fillStyle = color;
    oc.fillText(text, p.x, p.y);
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, hgt: number, r: number) {
  const rr = Math.min(r, w / 2, hgt / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + hgt, rr);
  ctx.arcTo(x + w, y + hgt, x, y + hgt, rr);
  ctx.arcTo(x, y + hgt, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}
