import { DemGpu, DemWorld, makePack } from './gpu-engine';
import {
  buildGeometry, computeCamera, viewUniform,
  type Camera, type SiloGeometry,
} from '../core/geometry';
import {
  derivePhysics, computeMetrics, classifyRegime, ArchDetector,
  type DerivedPhysics, type FlowMetrics, type ParticleSnapshot,
} from '../core/physics';
import { emptyTelemetry } from '../core/physics';
import { DEFAULT_AID } from '../core/data';
import type {
  AidConfig, ColorMode, FlowRegime, MaterialDef, SimEvent, SiloParams, Telemetry,
} from '../core/types';

export interface ProfileData {
  xs: number[];
  lower: number[];
  mid: number[];
  upper: number[];
}

/** 三个高度带的水平下行速度剖面（归一化 x ∈ [-1,1]，24 桶） */
export function computeProfile(snap: ParticleSnapshot, g: SiloGeometry, bins = 24): ProfileData {
  const xs: number[] = [];
  const bands = [
    { lo: 0.08 * g.Hc, hi: 0.4 * g.Hc, acc: new Array<number>(bins).fill(0), cnt: new Array<number>(bins).fill(0) },
    { lo: 0.4 * g.Hc, hi: 0.72 * g.Hc, acc: new Array<number>(bins).fill(0), cnt: new Array<number>(bins).fill(0) },
    { lo: 0.72 * g.Hc, hi: 0.98 * g.Hc, acc: new Array<number>(bins).fill(0), cnt: new Array<number>(bins).fill(0) },
  ];
  for (let b = 0; b < bins; b++) xs.push(-1 + (2 * b + 1) / bins);
  const { n, pos, vel } = snap;
  for (let i = 0; i < n; i++) {
    const x = pos[i * 2];
    const y = pos[i * 2 + 1];
    const vy = vel[i * 2 + 1];
    const down = Math.max(0, -vy);
    for (const band of bands) {
      if (y >= band.lo && y < band.hi) {
        const hw = Math.max(0.05, g.a + (g.B - g.a) * Math.min(1, Math.max(0, y / g.Hc)));
        const u = Math.max(-1, Math.min(1, x / hw));
        const b = Math.min(bins - 1, Math.floor(((u + 1) / 2) * bins));
        band.acc[b] += down;
        band.cnt[b]++;
      }
    }
  }
  const norm = (band: { acc: number[]; cnt: number[] }) =>
    band.acc.map((s, b) => (band.cnt[b] > 3 ? s / band.cnt[b] : 0));
  return { xs, lower: norm(bands[0]), mid: norm(bands[1]), upper: norm(bands[2]) };
}

const MODE_INDEX: Record<ColorMode, number> = { layer: 0, speed: 1, flow: 2 };

export class SimSession {
  gpu: DemGpu | null = null;
  world: DemWorld | null = null;
  geo: SiloGeometry;
  phys: DerivedPhysics;
  material: MaterialDef;
  silo: SiloParams;
  aid: AidConfig = { ...DEFAULT_AID };
  colorMode: ColorMode = 'layer';
  speed = 1.2;
  paused = false;
  particleCount = 200_000;

  telemetry: Telemetry = emptyTelemetry();
  events: SimEvent[] = [];
  detector = new ArchDetector();
  metrics: FlowMetrics | null = null;
  profile: ProfileData | null = null;
  rateHistory: number[] = [];

  simTime = 0;
  valveOpen = false;
  cannonTimer = 0;
  cannonCooldown = 0;
  fps = 0;
  exited = 0;
  kgPerParticle = 0.002;

  canvas: HTMLCanvasElement | null = null;
  ctx: GPUCanvasContext | null = null;
  camera: Camera | null = null;
  overlayCanvas: HTMLCanvasElement | null = null;

  private raf = 0;
  private lastT = 0;
  private anaTimer = 0;
  private analysisBusy = false;
  private lastAnaSimT = 0;
  private eventId = 1;
  private telListeners = new Set<() => void>();
  private resizeObs: ResizeObserver | null = null;
  private disposed = false;
  fillDuration = 4.0;

  constructor(material: MaterialDef, silo: SiloParams, count = 200_000) {
    this.material = material;
    this.silo = { ...silo };
    this.particleCount = count;
    this.geo = buildGeometry(this.silo);
    this.phys = derivePhysics(material, this.silo, this.aid);
    this.detector.onEvent = (e) => {
      if (e.type === 'arch') {
        this.addEvent('warn', `出口起拱自动识别：卸料速率跌至 ${e.rate.toFixed(0)} 粒/s，出口形成稳定拱`);
      } else {
        this.addEvent('success', `拱已破除，卸料恢复（速率 ${e.rate.toFixed(0)} 粒/s）`);
      }
      this.emit();
    };
  }

  static async create(material: MaterialDef, silo: SiloParams, count = 200_000): Promise<SimSession> {
    const s = new SimSession(material, silo, count);
    s.gpu = await DemGpu.create();
    await s.rebuildWorld();
    s.startLoop();
    return s;
  }

  subscribe(fn: () => void): () => void {
    this.telListeners.add(fn);
    return () => this.telListeners.delete(fn);
  }
  private emit() {
    this.telListeners.forEach((fn) => fn());
  }

  addEvent(level: SimEvent['level'], text: string) {
    this.events.push({ id: this.eventId++, t: this.simTime, realT: performance.now() / 1000, level, text });
    if (this.events.length > 120) this.events.shift();
  }

  /** 按当前物料/仓型/颗粒数重建 GPU 世界（装料动画从头播放） */
  async rebuildWorld() {
    if (!this.gpu) return;
    this.world?.dispose();
    this.geo = buildGeometry(this.silo);
    this.phys = derivePhysics(this.material, this.silo, this.aid);
    this.world = new DemWorld(this.gpu, {
      n: this.particleCount,
      geo: this.geo,
      phys: this.phys,
      mode: 'fill',
      fillDuration: this.fillDuration,
      seed: 20261207,
    });
    this.simTime = 0;
    this.simAcc = 0;
    this.anaTimer = 0;
    this.lastAnaSimT = 0;
    this.analysisBusy = false;
    this.valveOpen = false;
    this.cannonTimer = 0;
    this.cannonCooldown = 0;
    this.exited = 0;
    this.metrics = null;
    this.profile = null;
    this.rateHistory = [];
    this.detector.reset();
    this.kgPerParticle = this.calibrateKgPerParticle();
    this.addEvent('info', `已装料：${this.material.name} / ${this.silo.alpha}° 锥 / 出口 ${this.silo.outletD}mm / ${this.particleCount.toLocaleString()} 颗粒`);
  }

  /** 用公称装料量标定单颗粒等效质量（2D DEM → 真实料仓） */
  private calibrateKgPerParticle(): number {
    const m = this.material;
    const g = this.geo;
    const yFill = g.Hc + this.silo.cylHeight * 0.85;
    // 圆台锥斗体积
    const vCone = (Math.PI * g.Hc) / 3 * (g.B * g.B + g.B * g.a + g.a * g.a);
    let vFill: number;
    if (yFill <= g.Hc) {
      const ry = g.a + (g.B - g.a) * (yFill / g.Hc);
      vFill = (Math.PI * yFill) / 3 * (g.a * g.a + g.a * ry + ry * ry);
    } else {
      vFill = vCone + Math.PI * g.B * g.B * (yFill - g.Hc);
    }
    const chargeKg = m.bulkDensity * vFill;
    return chargeKg / this.particleCount;
  }

  setMaterial(m: MaterialDef) {
    this.material = m;
    void this.rebuildWorld();
  }
  setSilo(s: SiloParams) {
    this.silo = { ...s };
    void this.rebuildWorld();
  }
  setCount(n: number) {
    if (n === this.particleCount) return;
    this.particleCount = n;
    void this.rebuildWorld();
  }
  setAid(patch: Partial<AidConfig>) {
    Object.assign(this.aid, patch);
  }
  setColorMode(m: ColorMode) {
    this.colorMode = m;
  }
  setSpeed(v: number) {
    this.speed = v;
  }
  setPaused(p: boolean) {
    this.paused = p;
    this.lastT = 0;
  }
  resetFill() {
    void this.rebuildWorld();
  }
  openValve() {
    if (this.valveOpen || !this.world) return;
    this.valveOpen = true;
    this.detector.markOpen(this.simTime, this.exited);
    this.addEvent('info', '闸板开启，开始卸料');
    this.emit();
  }
  closeValve() {
    if (!this.valveOpen) return;
    this.valveOpen = false;
    this.addEvent('info', '闸板关闭');
    this.emit();
  }
  fireCannon(): boolean {
    if (this.cannonCooldown > 0 || !this.world) return false;
    this.cannonTimer = this.phys.cannonDur;
    this.cannonCooldown = this.phys.cannonCooldown;
    this.addEvent('warn', `空气炮触发（${this.aid.cannonPressure.toFixed(1)} MPa）：出口拱区脉冲冲击`);
    return true;
  }

  /** 页面挂载 WebGPU 画布 */
  attachCanvas(canvas: HTMLCanvasElement, overlay?: HTMLCanvasElement | null) {
    if (!this.gpu) return;
    this.canvas = canvas;
    this.overlayCanvas = overlay ?? null;
    const ctx = canvas.getContext('webgpu');
    if (!ctx) throw new Error('WebGPU 上下文创建失败');
    ctx.configure({ device: this.gpu.device, format: this.gpu.format, alphaMode: 'opaque' });
    this.ctx = ctx;
    const resize = () => this.resizeCanvas();
    this.resizeObs = new ResizeObserver(resize);
    this.resizeObs.observe(canvas.parentElement ?? canvas);
    resize();
  }

  detachCanvas() {
    this.resizeObs?.disconnect();
    this.resizeObs = null;
    this.ctx = null;
    this.canvas = null;
    this.overlayCanvas = null;
    this.camera = null;
  }

  private resizeCanvas() {
    if (!this.canvas || !this.ctx) return;
    const parent = this.canvas.parentElement;
    const w = Math.max(200, parent?.clientWidth ?? this.canvas.clientWidth);
    const h = Math.max(200, parent?.clientHeight ?? this.canvas.clientHeight);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const pw = Math.round(w * dpr);
    const ph = Math.round(h * dpr);
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw;
      this.canvas.height = ph;
    }
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    if (this.overlayCanvas) {
      this.overlayCanvas.width = pw;
      this.overlayCanvas.height = ph;
      this.overlayCanvas.style.width = `${w}px`;
      this.overlayCanvas.style.height = `${h}px`;
    }
    this.camera = computeCamera(this.geo, w, h, Math.min(64, w * 0.06));
  }

  private simAcc = 0;

  private cameraPack() {
    if (this.camera) {
      const v = viewUniform(this.camera);
      return { sx: v[0], sy: v[1], cx: v[2], cy: v[3], k: this.camera.k };
    }
    return { sx: 0.02, sy: 0.02, cx: 0, cy: this.geo.yTop / 2 };
  }

  private startLoop() {
    const loop = (now: number) => {
      if (this.disposed) return;
      this.raf = requestAnimationFrame(loop);
      this.tick(now);
    };
    this.raf = requestAnimationFrame(loop);
  }

  private async tick(now: number) {
    const world = this.world;
    const gpu = this.gpu;
    if (!world || !gpu) return;
    if (!this.lastT) this.lastT = now;
    let dtReal = (now - this.lastT) / 1000;
    this.lastT = now;
    dtReal = Math.min(dtReal, 0.05);
    if (dtReal > 0.0005) {
      const instFps = 1 / dtReal;
      this.fps = this.fps === 0 ? instFps : this.fps * 0.9 + instFps * 0.1;
    }

    this.resizeCanvas();

    if (!this.paused) {
      // 固定物理步长累加器，保证不同帧率/倍速下物理时间一致
      const h = this.phys.dt;
      this.simAcc += dtReal * this.speed;
      let steps = 0;
      const MAX_STEPS = 12;
      while (this.simAcc >= h && steps < MAX_STEPS) {
        this.simTime += h;
        if (this.cannonTimer > 0) this.cannonTimer = Math.max(0, this.cannonTimer - h);
        if (this.cannonCooldown > 0) this.cannonCooldown = Math.max(0, this.cannonCooldown - h);
        this.simAcc -= h;
        steps++;
      }
      if (steps >= MAX_STEPS) this.simAcc = 0;

      const pack = makePack({
        world,
        simTime: this.simTime,
        dt: h,
        valveOpen: this.valveOpen,
        colorMode: MODE_INDEX[this.colorMode],
        aid: this.aid,
        cannonOn: this.cannonTimer > 0,
        camera: this.cameraPack(),
      });
      world.writeUniforms(pack);

      const enc = gpu.device.createCommandEncoder();
      world.recordClearCounters(enc);
      for (let s = 0; s < steps; s++) world.recordSubstep(enc);
      world.recordStats(enc);

      // 渲染
      if (this.ctx && this.canvas) {
        const tex = this.ctx.getCurrentTexture();
        const pass = enc.beginRenderPass({
          colorAttachments: [{
            view: tex.createView(),
            clearValue: { r: 0.035, g: 0.055, b: 0.10, a: 1 },
            loadOp: 'clear',
            storeOp: 'store',
          }],
        });
        pass.setPipeline(world.gpu.renderPipeline);
        pass.setBindGroup(0, world.renderBG);
        pass.draw(6, world.activeN);
        pass.end();
      }
      gpu.device.queue.submit([enc.finish()]);

      // 周期分析回读（约 2Hz），加忙锁避免重叠
      this.anaTimer += dtReal;
      if (this.anaTimer >= 0.5 && !this.analysisBusy) {
        this.anaTimer = 0;
        this.analysisBusy = true;
        void this.runAnalysis(0.5).finally(() => { this.analysisBusy = false; });
      }
    } else if (this.ctx && this.canvas) {
      // 暂停时仍渲染一帧（保持画面）
      const pack = makePack({
        world, simTime: this.simTime, dt: this.phys.dt, valveOpen: this.valveOpen,
        colorMode: MODE_INDEX[this.colorMode], aid: this.aid, cannonOn: false,
        camera: this.cameraPack(),
      });
      world.writeUniforms(pack);
      const enc = gpu.device.createCommandEncoder();
      const tex = this.ctx.getCurrentTexture();
      const pass = enc.beginRenderPass({
        colorAttachments: [{
          view: tex.createView(),
          clearValue: { r: 0.035, g: 0.055, b: 0.10, a: 1 },
          loadOp: 'clear', storeOp: 'store',
        }],
      });
      pass.setPipeline(world.gpu.renderPipeline);
      pass.setBindGroup(0, world.renderBG);
      pass.draw(6, world.activeN);
      pass.end();
      gpu.device.queue.submit([enc.finish()]);
    }
  }

  private async runAnalysis(realDt: number) {
    const world = this.world;
    if (!world) return;
    try {
      const [counters, snap] = await Promise.all([world.readCounters(), world.readSnapshot()]);
      this.exited = counters[0];
      const m = computeMetrics(snap, this.geo);
      this.metrics = m;
      this.profile = computeProfile(snap, this.geo);
      const simDt = Math.max(0.05, this.simTime - this.lastAnaSimT);
      this.lastAnaSimT = this.simTime;
      const res = this.detector.update(this.simTime, simDt, this.exited, m, this.valveOpen);
      // 起拱自动空气炮联动
      if (this.detector.archActive && this.aid.cannonAuto && this.cannonCooldown <= 0 && this.cannonTimer <= 0) {
        this.fireCannon();
      }
      if (res.justArch || res.justBreak) {
        // 事件已由 detector.onEvent 记录
      }
      this.rateHistory.push(res.rate);
      if (this.rateHistory.length > 80) this.rateHistory.shift();

      const regime: FlowRegime = classifyRegime(m, this.detector.archActive);
      let phase: Telemetry['phase'];
      if (this.valveOpen) {
        if (this.detector.archActive) phase = 'arching';
        else if (this.exited >= world.activeN * 0.92) phase = 'drained';
        else phase = 'discharging';
      } else {
        phase = this.simTime < this.fillDuration + 1.0 ? 'filling' : 'ready';
      }
      this.telemetry = {
        fps: Math.round(this.fps),
        particleCount: world.n,
        activeCount: world.activeN,
        simTime: this.simTime,
        phase,
        regime,
        mfi: m.mfi,
        stagnantFrac: m.stagnantFrac,
        channelRatio: m.channelRatio,
        dischargeRate: res.rate,
        exited: this.exited,
        dischargedKg: this.exited * this.kgPerParticle,
        archDuration: this.detector.archActive ? this.detector.archDuration : 0,
        bridgeScore: m.bridgeScore,
        cannonCooldown: this.cannonCooldown,
        vibRunning: this.aid.vibOn,
      };
      void realDt;
      this.emit();
    } catch (e) {
      console.warn('analysis readback failed', e);
    }
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.detachCanvas();
    this.world?.dispose();
  }
}
