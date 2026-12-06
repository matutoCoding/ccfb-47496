/// <reference types="@webgpu/types" />
import { COMPUTE_SHADER, RENDER_SHADER } from './wgsl';
import type { SiloGeometry, WallSeg } from '../core/geometry';
import type { DerivedPhysics, ParticleSnapshot } from '../core/physics';

export const MAX_PARTICLES = 200_000;
const UNIFORM_FLOATS = 100; // 13 个 vec4 参数 + 12 段墙 vec4
/** 墙体碰撞皮肤厚度（米），与渲染最小点径匹配，防止大步长隧穿 */
export const WALL_SKIN = 0.035;

export interface UniformPack {
  dt: number; simTime: number; gravity: number; activeN: number;
  a: number; B: number; Hc: number; yTop: number;
  cell: number; ox: number; oy: number; gridW: number; gridH: number; cells: number;
  valveOpen: number; colorMode: number; minR: number;
  muP: number; muW: number; cohAcc: number; cohGap: number;
  vibOn: number; vibOmega: number; vibAcc: number; vibRadius: number;
  vibLX: number; vibLY: number; vibRX: number; vibRY: number;
  cannonOn: number; cannonAcc: number; cannonX: number; cannonY: number;
  cannonDX: number; cannonDY: number; cannonRange: number; cannonConeCos: number;
  viewSX: number; viewSY: number; camCX: number; camCY: number;
  maxSpeed: number; drag: number; relax: number;
  nLX: number; nLY: number; nRX: number; nRY: number;
  cohPull: number; wallSkin: number; cohBond: number;
  walls: WallSeg[];
}

function packUniforms(p: UniformPack): Float32Array {
  const d = new Float32Array(UNIFORM_FLOATS);
  const set4 = (o: number, a: number, b: number, c: number, e: number) => {
    d[o] = a; d[o + 1] = b; d[o + 2] = c; d[o + 3] = e;
  };
  set4(0, p.dt, p.simTime, p.gravity, p.activeN);
  set4(4, p.a, p.B, p.Hc, p.yTop);
  set4(8, p.cell, p.ox, p.oy, p.gridW);
  set4(12, p.gridH, p.valveOpen, p.colorMode, p.minR);
  set4(16, p.muP, p.muW, p.cohAcc, p.cohGap);
  set4(20, p.vibOn, p.vibOmega, p.vibAcc, p.vibRadius);
  set4(24, p.vibLX, p.vibLY, p.vibRX, p.vibRY);
  set4(28, p.cannonOn, p.cannonAcc, p.cannonX, p.cannonY);
  set4(32, p.cannonDX, p.cannonDY, p.cannonRange, p.cannonConeCos);
  set4(36, p.viewSX, p.viewSY, p.camCX, p.camCY);
  set4(40, p.maxSpeed, p.drag, p.relax, p.cells);
  set4(44, p.nLX, p.nLY, p.nRX, p.nRY);
  set4(48, p.cohPull, p.wallSkin, p.cohBond, 0);
  for (let k = 0; k < 12; k++) {
    const w = p.walls[k];
    const o = 52 + k * 4;
    if (w) {
      d[o] = w.ax; d[o + 1] = w.ay; d[o + 2] = w.bx; d[o + 3] = w.by;
    } else {
      d[o] = 0; d[o + 1] = 0; d[o + 2] = 0; d[o + 3] = 0;
    }
  }
  return d;
}

export class DemGpu {
  device!: GPUDevice;
  format!: GPUTextureFormat;
  computeModule!: GPUShaderModule;
  renderModule!: GPUShaderModule;
  bgl!: GPUBindGroupLayout;
  private pipelineLayout!: GPUPipelineLayout;
  pipelines!: {
    clearCounters: GPUComputePipeline;
    clearGrid: GPUComputePipeline;
    buildGrid: GPUComputePipeline;
    predict: GPUComputePipeline;
    projectA: GPUComputePipeline;
    projectB: GPUComputePipeline;
    finalize: GPUComputePipeline;
    stats: GPUComputePipeline;
    debug: GPUComputePipeline;
  };
  renderPipeline!: GPURenderPipeline;

  static async create(): Promise<DemGpu> {
    if (!navigator.gpu) throw new Error('当前浏览器不支持 WebGPU（需要 Chrome/Edge 113+ 或开启硬件加速）');
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) throw new Error('未获取到 WebGPU 适配器（可能显卡驱动过旧或被策略禁用）');
    const device = await adapter.requestDevice();
    const g = new DemGpu();
    g.device = device;
    g.format = navigator.gpu.getPreferredCanvasFormat();

    g.computeModule = device.createShaderModule({ code: COMPUTE_SHADER, label: 'dem-compute' });
    g.renderModule = device.createShaderModule({ code: RENDER_SHADER, label: 'dem-render' });

    // 着色器编译错误尽早暴露
    const ci = await g.computeModule.getCompilationInfo();
    const errs = ci.messages.filter((m) => m.type === 'error');
    if (errs.length) throw new Error('WGSL 编译失败: ' + errs.map((e) => e.message).join('; '));
    const ri = await g.renderModule.getCompilationInfo();
    const rerrs = ri.messages.filter((m) => m.type === 'error');
    if (rerrs.length) throw new Error('渲染 WGSL 编译失败: ' + rerrs.map((e) => e.message).join('; '));

    g.bgl = device.createBindGroupLayout({
      label: 'dem-compute-bgl',
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 5, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 6, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 7, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 8, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
      ],
    });
    g.pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [g.bgl] });

    const cp = (entryPoint: string) =>
      device.createComputePipeline({
        layout: g.pipelineLayout,
        compute: { module: g.computeModule, entryPoint },
      });
    g.pipelines = {
      clearCounters: await cp('csClearCounters'),
      clearGrid: await cp('csClearGrid'),
      buildGrid: await cp('csBuildGrid'),
      predict: await cp('csPredict'),
      projectA: await cp('csProjectA'),
      projectB: await cp('csProjectB'),
      finalize: await cp('csFinalize'),
      stats: await cp('csStats'),
      debug: await cp('csDebugUniform'),
    };

    g.renderPipeline = await device.createRenderPipelineAsync({
      label: 'dem-particles',
      layout: 'auto',
      vertex: { module: g.renderModule, entryPoint: 'vsMain' },
      fragment: {
        module: g.renderModule,
        entryPoint: 'fsMain',
        targets: [{
          format: g.format,
          blend: {
            color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
            alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
          },
        }],
      },
      primitive: { topology: 'triangle-list' },
    });

    device.lost.then((info) => {
      // 设备丢失时由上层提示
      console.warn('[WebGPU] device lost:', info.message, info.reason);
    });
    return g;
  }
}

export interface WorldInitOptions {
  n: number;
  geo: SiloGeometry;
  phys: DerivedPhysics;
  /** fill=顶部流入逐步生成；packed=仓内网格堆积（试验用） */
  mode: 'fill' | 'packed';
  fillDuration?: number;
  seed?: number;
}

let worldSeq = 0;

export class DemWorld {
  gpu: DemGpu;
  device: GPUDevice;
  readonly id = ++worldSeq;
  n: number;
  activeN: number;
  geo: SiloGeometry;
  phys: DerivedPhysics;
  r: number;
  grid: { cell: number; ox: number; oy: number; gw: number; gh: number; cells: number };

  uniformBuf!: GPUBuffer;
  posBuf!: GPUBuffer;
  velBuf!: GPUBuffer;
  auxBuf!: GPUBuffer;
  workABuf!: GPUBuffer;
  workBBuf!: GPUBuffer;
  nextBuf!: GPUBuffer;
  cellHeadBuf!: GPUBuffer;
  countersBuf!: GPUBuffer;
  counterStage!: GPUBuffer;
  private snapPos!: GPUBuffer;
  private snapVel!: GPUBuffer;
  private snapAux!: GPUBuffer;

  computeBG!: GPUBindGroup;
  renderBG!: GPUBindGroup;

  constructor(gpu: DemGpu, opts: WorldInitOptions) {
    this.gpu = gpu;
    this.device = gpu.device;
    this.n = opts.n;
    this.geo = opts.geo;
    this.phys = opts.phys;
    this.r = opts.phys.r;
    this.activeN = opts.n;

    const cell = this.r * 2.2;
    // 网格覆盖整个活动域（仓体 + 装料口 + 溜管 + 接收料斗）
    const ox = opts.geo.xMin - cell;
    const oy = opts.geo.yMin - cell;
    const gw = Math.ceil((opts.geo.xMax - ox) / cell) + 1;
    const gh = Math.ceil((opts.geo.yMax - oy) / cell) + 1;
    this.grid = { cell, ox, oy, gw, gh, cells: gw * gh };

    const d = this.device;
    this.uniformBuf = d.createBuffer({ size: UNIFORM_FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: `u${this.id}` });
    this.posBuf = d.createBuffer({ size: this.n * 2 * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
    this.velBuf = d.createBuffer({ size: this.n * 2 * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
    this.auxBuf = d.createBuffer({ size: this.n * 4 * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
    this.workABuf = d.createBuffer({ size: this.n * 2 * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    this.workBBuf = d.createBuffer({ size: this.n * 2 * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    this.nextBuf = d.createBuffer({ size: this.n * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.cellHeadBuf = d.createBuffer({ size: this.grid.cells * 4, usage: GPUBufferUsage.STORAGE });
    this.countersBuf = d.createBuffer({ size: 16 * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    this.counterStage = d.createBuffer({ size: 16 * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    this.snapPos = d.createBuffer({ size: this.n * 2 * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    this.snapVel = d.createBuffer({ size: this.n * 2 * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    this.snapAux = d.createBuffer({ size: this.n * 4 * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });

    // 初始化粒子数据
    const data = opts.mode === 'fill'
      ? this.buildFillData(opts.fillDuration ?? 2.8, opts.seed ?? 7)
      : this.buildPackedData(opts.seed ?? 11);
    this.activeN = data.placed;
    this.upload(this.posBuf, data.pos);
    this.upload(this.velBuf, data.vel);
    this.upload(this.auxBuf, data.aux);

    this.computeBG = d.createBindGroup({
      layout: gpu.bgl,
      entries: [
        { binding: 0, resource: { buffer: this.uniformBuf } },
        { binding: 1, resource: { buffer: this.posBuf } },
        { binding: 2, resource: { buffer: this.velBuf } },
        { binding: 3, resource: { buffer: this.auxBuf } },
        { binding: 4, resource: { buffer: this.nextBuf } },
        { binding: 5, resource: { buffer: this.cellHeadBuf } },
        { binding: 6, resource: { buffer: this.countersBuf } },
        { binding: 7, resource: { buffer: this.workABuf } },
        { binding: 8, resource: { buffer: this.workBBuf } },
      ],
    });
    this.renderBG = d.createBindGroup({
      layout: gpu.renderPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.uniformBuf } },
        { binding: 1, resource: { buffer: this.posBuf } },
        { binding: 2, resource: { buffer: this.velBuf } },
        { binding: 3, resource: { buffer: this.auxBuf } },
      ],
    });
  }

  private rand(seed: { v: number }): number {
    // 确定性 LCG，避免 Math.random 导致试验不可复现
    seed.v = (seed.v * 1664525 + 1013904223) >>> 0;
    return seed.v / 4294967296;
  }

  /** 顶部流入：粒子在入口待命，按 spawnAt 陆续生成 */
  private buildFillData(fillDuration: number, seed: number) {
    const n = this.n;
    const pos = new Float32Array(n * 2);
    const vel = new Float32Array(n * 2);
    const aux = new Float32Array(n * 4);
    const rng = { v: seed * 2654435761 >>> 0 };
    const { inlet } = this.geo;
    for (let i = 0; i < n; i++) {
      const ri = this.r * (0.9 + 0.2 * this.rand(rng));
      const layer = Math.min(7, Math.floor((i / n) * 8));
      const spawnAt = (i / n) * fillDuration + this.rand(rng) * 0.05;
      aux[i * 4] = ri;
      aux[i * 4 + 1] = ri * ri;
      aux[i * 4 + 2] = layer;
      aux[i * 4 + 3] = spawnAt;
      pos[i * 2] = inlet.x + (this.rand(rng) - 0.5) * 0.3;
      pos[i * 2 + 1] = inlet.y + this.rand(rng) * 0.35;
    }
    return { pos, vel, aux, placed: n };
  }

  /** 仓内网格堆积（试验）：自下而上布点，层号按高度 */
  private buildPackedData(seed: number) {
    const n = this.n;
    const pos = new Float32Array(n * 2);
    const vel = new Float32Array(n * 2);
    const aux = new Float32Array(n * 4);
    const rng = { v: (seed * 40503 + 12345) >>> 0 };
    const ds = this.r * 1.92;
    let placed = 0;
    for (let y = WALL_SKIN + this.r; y < this.geo.yTop - 0.15 && placed < n; y += ds * 0.94) {
      const hw = this.halfWidth(y) - this.r * 0.4;
      for (let x = -hw; x <= hw && placed < n; x += ds) {
        if (placed >= n) break;
        const ri = this.r * (0.92 + 0.16 * this.rand(rng));
        const px = x + (this.rand(rng) - 0.5) * this.r * 0.5;
        const py = y + (this.rand(rng) - 0.5) * this.r * 0.5;
        pos[placed * 2] = px;
        pos[placed * 2 + 1] = py;
        aux[placed * 4] = ri;
        aux[placed * 4 + 1] = ri * ri;
        aux[placed * 4 + 2] = Math.min(7, Math.floor((py / this.geo.yTop) * 8));
        aux[placed * 4 + 3] = 0;
        placed++;
      }
    }
    return { pos, vel, aux, placed };
  }

  private halfWidth(y: number): number {
    const g = this.geo;
    if (y <= 0) return g.a;
    if (y >= g.Hc) return g.B;
    return g.a + (g.B - g.a) * (y / g.Hc);
  }

  /** 兼容 TS 新版 TypedArray 泛型的上传 */
  private upload(buf: GPUBuffer, arr: Float32Array) {
    this.device.queue.writeBuffer(buf, 0, arr.buffer as ArrayBuffer, arr.byteOffset, arr.byteLength);
  }

  writeUniforms(p: UniformPack) {
    const arr = packUniforms(p);
    this.device.queue.writeBuffer(this.uniformBuf, 0, arr.buffer as ArrayBuffer, arr.byteOffset, arr.byteLength);
  }

  /** 在给定 encoder 上记录一个完整 PBD 子步（预测→网格→两次投影→反推速度→回写 pos） */
  recordSubstep(enc: GPUCommandEncoder) {
    const p = this.gpu.pipelines;
    const nwg = Math.ceil(this.activeN / 256);
    const cwg = Math.ceil(this.grid.cells / 256);
    const cp = enc.beginComputePass();
    cp.setBindGroup(0, this.computeBG);
    cp.setPipeline(p.predict);
    cp.dispatchWorkgroups(nwg, 1, 1);
    cp.setPipeline(p.clearGrid);
    cp.dispatchWorkgroups(cwg, 1, 1);
    cp.setPipeline(p.buildGrid);
    cp.dispatchWorkgroups(nwg, 1, 1);
    cp.setPipeline(p.projectA);
    cp.dispatchWorkgroups(nwg, 1, 1);
    cp.setPipeline(p.projectB);
    cp.dispatchWorkgroups(nwg, 1, 1);
    cp.setPipeline(p.finalize);
    cp.dispatchWorkgroups(nwg, 1, 1);
    cp.end();
    // 两次 Jacobi 后最终位置在 workA，回写到 pos 供下一步/渲染/统计
    enc.copyBufferToBuffer(this.workABuf, 0, this.posBuf, 0, this.n * 2 * 4);
  }

  recordClearCounters(enc: GPUCommandEncoder) {
    const cp = enc.beginComputePass();
    cp.setPipeline(this.gpu.pipelines.clearCounters);
    cp.setBindGroup(0, this.computeBG);
    cp.dispatchWorkgroups(1, 1, 1);
    cp.end();
  }

  recordStats(enc: GPUCommandEncoder) {
    const cp = enc.beginComputePass();
    cp.setPipeline(this.gpu.pipelines.stats);
    cp.setBindGroup(0, this.computeBG);
    cp.dispatchWorkgroups(Math.ceil(this.activeN / 256), 1, 1);
    cp.end();
  }

  private readChain: Promise<unknown> = Promise.resolve();
  /** 串行化回读，避免同一 staging 缓冲并发 map */
  private serialized<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.readChain.then(fn, fn);
    this.readChain = run.then(() => undefined, () => undefined);
    return run;
  }

  async readCounters(): Promise<Uint32Array> {
    return this.serialized(async () => {
      const enc = this.device.createCommandEncoder();
      enc.copyBufferToBuffer(this.countersBuf, 0, this.counterStage, 0, 64);
      this.device.queue.submit([enc.finish()]);
      await this.counterStage.mapAsync(GPUMapMode.READ);
      const out = new Uint32Array(16);
      out.set(new Uint32Array(this.counterStage.getMappedRange()));
      this.counterStage.unmap();
      return out;
    });
  }

  async readSnapshot(): Promise<ParticleSnapshot> {
    return this.serialized(async () => {
      const enc = this.device.createCommandEncoder();
      enc.copyBufferToBuffer(this.posBuf, 0, this.snapPos, 0, this.n * 2 * 4);
      enc.copyBufferToBuffer(this.velBuf, 0, this.snapVel, 0, this.n * 2 * 4);
      enc.copyBufferToBuffer(this.auxBuf, 0, this.snapAux, 0, this.n * 4 * 4);
      this.device.queue.submit([enc.finish()]);
      await Promise.all([
        this.snapPos.mapAsync(GPUMapMode.READ),
        this.snapVel.mapAsync(GPUMapMode.READ),
        this.snapAux.mapAsync(GPUMapMode.READ),
      ]);
      const pos = new Float32Array(this.activeN * 2);
      const vel = new Float32Array(this.activeN * 2);
      const aux = new Float32Array(this.activeN * 4);
      pos.set(new Float32Array(this.snapPos.getMappedRange(), 0, this.activeN * 2));
      vel.set(new Float32Array(this.snapVel.getMappedRange(), 0, this.activeN * 2));
      aux.set(new Float32Array(this.snapAux.getMappedRange(), 0, this.activeN * 4));
      this.snapPos.unmap();
      this.snapVel.unmap();
      this.snapAux.unmap();
      let fillTopY = 0;
      for (let i = 0; i < this.activeN; i++) fillTopY = Math.max(fillTopY, pos[i * 2 + 1]);
      return { n: this.activeN, pos, vel, aux, fillTopY };
    });
  }

  dispose() {
    for (const b of [
      this.uniformBuf, this.posBuf, this.velBuf, this.auxBuf,
      this.workABuf, this.workBBuf, this.nextBuf,
      this.cellHeadBuf, this.countersBuf, this.counterStage,
      this.snapPos, this.snapVel, this.snapAux,
    ]) {
      try { b.destroy(); } catch { /* noop */ }
    }
  }
}

/** 构造一帧的 UniformPack（会话与试验共用） */
export function makePack(args: {
  world: DemWorld;
  simTime: number;
  dt: number;
  valveOpen: boolean;
  colorMode: number;
  aid: {
    vibOn: boolean; vibFreq: number; vibAmpMm: number; vibMountFrac: number;
    cannonPressure: number;
  };
  cannonOn: boolean;
  camera?: { sx: number; sy: number; cx: number; cy: number; k?: number };
  walls?: WallSeg[];
}): UniformPack {
  const w = args.world;
  const g = w.geo;
  const ph = w.phys;
  const omega = 2 * Math.PI * args.aid.vibFreq;
  const ampM = args.aid.vibAmpMm / 1000;
  const vibAcc = Math.min(26, ampM * omega * omega * 0.055);
  const mounts = g.mounts;
  // 振动点随安装高度变化
  const f = Math.min(0.95, Math.max(0.05, args.aid.vibMountFrac));
  const vibLX = -g.a + (-g.B + g.a) * f - mounts.normalL.x * 0.06;
  const vibLY = g.Hc * f - mounts.normalL.y * 0.06;
  const vibRX = g.a + (g.B - g.a) * f - mounts.normalR.x * 0.06;
  const vibRY = g.Hc * f - mounts.normalR.y * 0.06;
  const cam = args.camera ?? { sx: 0.02, sy: 0.02, cx: 0, cy: g.yTop / 2 };
  const minR = cam.k ? 1.7 / cam.k : 0.016;
  return {
    dt: args.dt,
    simTime: args.simTime,
    gravity: 9.81,
    activeN: w.activeN,
    a: g.a, B: g.B, Hc: g.Hc, yTop: g.yTop,
    cell: w.grid.cell, ox: w.grid.ox, oy: w.grid.oy,
    gridW: w.grid.gw, gridH: w.grid.gh, cells: w.grid.cells,
    valveOpen: args.valveOpen ? 1 : 0,
    colorMode: args.colorMode,
    minR,
    muP: ph.muP, muW: ph.muW, cohAcc: ph.cohAcc, cohGap: ph.cohGap,
    vibOn: args.aid.vibOn ? 1 : 0,
    vibOmega: omega, vibAcc: args.aid.vibOn ? vibAcc : 0, vibRadius: ph.vibRadius,
    vibLX, vibLY, vibRX, vibRY,
    cannonOn: args.cannonOn ? 1 : 0,
    cannonAcc: 26 + args.aid.cannonPressure * 34,
    cannonX: mounts.cannon.x, cannonY: mounts.cannon.y,
    cannonDX: mounts.cannonDir.x, cannonDY: mounts.cannonDir.y,
    cannonRange: 1.5, cannonConeCos: Math.cos(0.5),
    viewSX: cam.sx, viewSY: cam.sy, camCX: cam.cx, camCY: cam.cy,
    maxSpeed: 3.5, drag: ph.drag, relax: 0.9,
    nLX: mounts.normalL.x, nLY: mounts.normalL.y,
    nRX: mounts.normalR.x, nRY: mounts.normalR.y,
    cohPull: Math.min(w.r * 0.9, Math.max(0, (ph.cohAcc / 14) * w.r * 0.9)),
    wallSkin: WALL_SKIN,
    cohBond: Math.min(w.r * 1.1, Math.max(0, (ph.cohAcc / 14) * w.r * 1.0)),
    walls: args.walls ?? g.walls,
  };
}
