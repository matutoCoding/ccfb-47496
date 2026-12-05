// WebGPU 仿真引擎：计算管线（自研 GPU DEM）+ 渲染管线（粒子公告板 + 仓型网格）
import { COMPUTE_WGSL, PARTICLE_RENDER_WGSL, MESH_RENDER_WGSL } from './shaders';
import { PHYS_DT, type SiloGeometry, type SimTuning } from './geometry';
import { OrbitCamera } from '../render/camera';
import {
  buildWallSurface, buildWallLines, buildValvePlate, buildValveRing,
  type MeshData,
} from '../render/mesh';
import { mat4Translation } from '../render/math3d';
import type { WallMaterialId } from '../core/types';

export interface EngineConfig {
  count: number;
  geo: SiloGeometry;
  tuning: SimTuning;
  materialColor: [number, number, number];
  canvas?: HTMLCanvasElement;
  wallMaterialId?: WallMaterialId;
}

const U_FLOATS = 64;
const CAM_FLOATS = 28;

export class Simulation {
  device!: GPUDevice;
  count: number;
  geo: SiloGeometry;
  tuning: SimTuning;
  materialColor: [number, number, number];
  canvas: HTMLCanvasElement | null;
  gpuBackend = 'WebGPU';
  readonly hasRender: boolean;
  wallMaterialId: WallMaterialId;

  // 缓冲
  private uniformBuf!: GPUBuffer;
  private u = new Float32Array(U_FLOATS);
  private camBuf!: GPUBuffer;
  private camArr = new Float32Array(CAM_FLOATS);
  private modelIdentityBuf!: GPUBuffer;
  private modelValveBuf!: GPUBuffer;
  private modelValveArr = new Float32Array(16);
  stateA!: GPUBuffer;
  stateB!: GPUBuffer;
  flagsBuf!: GPUBuffer;
  gridHead!: GPUBuffer;
  gridNext!: GPUBuffer;
  colorBuf!: GPUBuffer;
  statBuf!: GPUBuffer;
  private readbackBuf!: GPUBuffer;

  // 计算管线
  private computeModule!: GPUShaderModule;
  private cbg!: GPUBindGroup;
  private pipeClear!: GPUComputePipeline;
  private pipeBuild!: GPUComputePipeline;
  private pipeSpawn!: GPUComputePipeline;
  private pipeStep!: GPUComputePipeline;
  private pipeAnalyze!: GPUComputePipeline;

  // 渲染
  private context: GPUCanvasContext | null = null;
  private format: GPUTextureFormat = 'bgra8unorm';
  private depthTex: GPUTexture | null = null;
  private depthView: GPUTextureView | null = null;
  private particlePipe!: GPURenderPipeline;
  private particleBG!: GPUBindGroup;
  private linePipe!: GPURenderPipeline;
  private surfPipe!: GPURenderPipeline;
  private valvePipe!: GPURenderPipeline;
  private meshBGStatic!: GPUBindGroup;
  private meshBGValve!: GPUBindGroup;
  private meshSurface!: GPUBuffer;
  private meshLines!: GPUBuffer;
  private meshValve!: GPUBuffer;
  private meshValveLine!: GPUBuffer;
  private surfaceVerts = 0;
  private lineVerts = 0;
  private valveVerts = 0;
  private valveLineVerts = 0;

  // 运行状态
  cur: 0 | 1 = 0; // 当前最新状态所在缓冲（0=A,1=B）
  spawnCursor = 0;
  spawnStart = 0;
  spawnCount = 0;
  simTime = 0;
  valveT = 0;
  valveTarget = 0;
  colorMode: 0 | 1 | 2 = 1;
  archFlash = 0;
  discharging = 0;
  cannonPulse = 0;
  private cannonAge = 0;
  private cannonTimer = 0;
  private disposed = false;

  private constructor(cfg: EngineConfig) {
    this.count = cfg.count;
    this.geo = cfg.geo;
    this.tuning = cfg.tuning;
    this.materialColor = cfg.materialColor;
    this.canvas = cfg.canvas ?? null;
    this.hasRender = !!cfg.canvas;
    this.wallMaterialId = cfg.wallMaterialId ?? 'carbon-steel';
  }

  static async create(cfg: EngineConfig): Promise<Simulation> {
    if (!navigator.gpu) throw new Error('当前浏览器不支持 WebGPU，请使用 Chrome/Edge 113+ 并开启硬件加速');
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) throw new Error('未获取到 WebGPU 适配器（可能是无 GPU 或驱动过旧）');
    const device = await adapter.requestDevice({ label: 'feed-silo-dem' });
    const engine = new Simulation(cfg);
    engine.device = device;
    try {
      const info = (adapter as unknown as { info?: { description?: string; vendor?: string } }).info;
      engine.gpuBackend = info?.description || info?.vendor || 'WebGPU (Dawn)';
    } catch {
      engine.gpuBackend = 'WebGPU';
    }
    device.lost.then((info) => {
      if (info.reason !== 'destroyed') console.error('[WebGPU] device lost:', info.message, info.reason);
    });
    await engine.initResources();
    return engine;
  }

  private makeBuffer(size: number, usage: GPUBufferUsageFlags, label: string): GPUBuffer {
    return this.device.createBuffer({ size, usage, label });
  }

  private async initResources() {
    const d = this.device;
    const N = this.count;
    const stateSize = N * 32;

    this.uniformBuf = this.makeBuffer(U_FLOATS * 4, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, 'uniforms');
    this.camBuf = this.makeBuffer(CAM_FLOATS * 4, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, 'camera');
    this.modelIdentityBuf = this.makeBuffer(64, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, 'model-identity');
    this.modelValveBuf = this.makeBuffer(64, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, 'model-valve');
    d.queue.writeBuffer(this.modelIdentityBuf, 0, mat4Translation(0, 0, 0));
    d.queue.writeBuffer(this.modelValveBuf, 0, mat4Translation(0, -0.02, 0));
    this.modelValveArr.set(mat4Translation(0, -0.02, 0));

    this.stateA = this.makeBuffer(stateSize, GPUBufferUsage.STORAGE | GPUBufferUsage.VERTEX, 'stateA');
    this.stateB = this.makeBuffer(stateSize, GPUBufferUsage.STORAGE | GPUBufferUsage.VERTEX, 'stateB');
    this.flagsBuf = this.makeBuffer(N * 4, GPUBufferUsage.STORAGE, 'flags');
    this.gridHead = this.makeBuffer(this.geo.cellCount * 4, GPUBufferUsage.STORAGE, 'gridHead');
    this.gridNext = this.makeBuffer(N * 4, GPUBufferUsage.STORAGE, 'gridNext');
    this.colorBuf = this.makeBuffer(N * 16, GPUBufferUsage.STORAGE | GPUBufferUsage.VERTEX, 'color');
    this.statBuf = this.makeBuffer(N * 16, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC, 'stat');
    this.readbackBuf = this.makeBuffer(N * 16, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST, 'readback');

    // ---- 计算管线 ----
    this.computeModule = d.createShaderModule({ code: COMPUTE_WGSL, label: 'dem-compute' });
    const cLayout = d.createBindGroupLayout({
      label: 'compute-bgl',
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 5, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 6, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 7, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
      ],
    });
    const cPipelineLayout = d.createPipelineLayout({ bindGroupLayouts: [cLayout] });
    this.cbg = d.createBindGroup({
      layout: cLayout,
      entries: [
        { binding: 0, resource: { buffer: this.uniformBuf } },
        { binding: 1, resource: { buffer: this.stateA } },
        { binding: 2, resource: { buffer: this.stateB } },
        { binding: 3, resource: { buffer: this.flagsBuf } },
        { binding: 4, resource: { buffer: this.gridHead } },
        { binding: 5, resource: { buffer: this.gridNext } },
        { binding: 6, resource: { buffer: this.colorBuf } },
        { binding: 7, resource: { buffer: this.statBuf } },
      ],
    });
    const cp = (entryPoint: string) =>
      d.createComputePipeline({ layout: cPipelineLayout, compute: { module: this.computeModule, entryPoint } });
    this.pipeClear = cp('clearGrid');
    this.pipeBuild = cp('buildGrid');
    this.pipeSpawn = cp('spawnParticles');
    this.pipeStep = cp('stepMain');
    this.pipeAnalyze = cp('analyzeColor');

    if (this.hasRender && this.canvas) {
      await this.initRender();
    }
  }

  private uploadMesh(data: MeshData): GPUBuffer {
    const buf = this.makeBuffer(data.vertices.byteLength, GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST, 'mesh');
    this.device.queue.writeBuffer(buf, 0, data.vertices);
    return buf;
  }

  private async initRender() {
    const d = this.device;
    const canvas = this.canvas!;
    this.context = canvas.getContext('webgpu');
    if (!this.context) throw new Error('无法创建 WebGPU 画布上下文');
    this.format = navigator.gpu.getPreferredCanvasFormat();
    this.context.configure({ device: d, format: this.format, alphaMode: 'opaque' });

    const renderModule = d.createShaderModule({ code: PARTICLE_RENDER_WGSL, label: 'particle-render' });
    const meshModule = d.createShaderModule({ code: MESH_RENDER_WGSL, label: 'mesh-render' });

    // 相机 uniform 绑定布局
    const camBGL = d.createBindGroupLayout({
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } }],
    });
    const camLayout = d.createPipelineLayout({ bindGroupLayouts: [camBGL] });
    this.particleBG = d.createBindGroup({ layout: camBGL, entries: [{ binding: 0, resource: { buffer: this.camBuf } }] });

    this.particlePipe = d.createRenderPipeline({
      label: 'particles',
      layout: camLayout,
      vertex: {
        module: renderModule,
        entryPoint: 'vs',
        buffers: [
          { arrayStride: 32, stepMode: 'instance', attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x4' }] },
          { arrayStride: 16, stepMode: 'instance', attributes: [{ shaderLocation: 1, offset: 0, format: 'float32x4' }] },
        ],
      },
      fragment: { module: renderModule, entryPoint: 'fs', targets: [{ format: this.format }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
    });

    // 网格管线（相机 + 模型矩阵两个 uniform）
    const meshBGL = d.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } },
      ],
    });
    const meshLayout = d.createPipelineLayout({ bindGroupLayouts: [meshBGL] });
    this.meshBGStatic = d.createBindGroup({
      layout: meshBGL,
      entries: [
        { binding: 0, resource: { buffer: this.camBuf } },
        { binding: 1, resource: { buffer: this.modelIdentityBuf } },
      ],
    });
    this.meshBGValve = d.createBindGroup({
      layout: meshBGL,
      entries: [
        { binding: 0, resource: { buffer: this.camBuf } },
        { binding: 1, resource: { buffer: this.modelValveBuf } },
      ],
    });
    const meshVertex: GPUVertexBufferLayout = {
      arrayStride: 28,
      attributes: [
        { shaderLocation: 0, offset: 0, format: 'float32x3' },
        { shaderLocation: 1, offset: 12, format: 'float32x4' },
      ],
    };
    const blend: GPUBlendState = {
      color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
      alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
    };
    this.linePipe = d.createRenderPipeline({
      label: 'wall-lines',
      layout: meshLayout,
      vertex: { module: meshModule, entryPoint: 'vs', buffers: [meshVertex] },
      fragment: { module: meshModule, entryPoint: 'fs', targets: [{ format: this.format, blend }] },
      primitive: { topology: 'line-list', cullMode: 'none' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'less' },
    });
    this.surfPipe = d.createRenderPipeline({
      label: 'wall-surface',
      layout: meshLayout,
      vertex: { module: meshModule, entryPoint: 'vs', buffers: [meshVertex] },
      fragment: { module: meshModule, entryPoint: 'fs', targets: [{ format: this.format, blend }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'less' },
    });
    this.valvePipe = d.createRenderPipeline({
      label: 'valve',
      layout: meshLayout,
      vertex: { module: meshModule, entryPoint: 'vs', buffers: [meshVertex] },
      fragment: { module: meshModule, entryPoint: 'fs', targets: [{ format: this.format }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
    });

    // 网格几何
    const surface = buildWallSurface(this.geo, this.wallMaterialId);
    const lines = buildWallLines(this.geo);
    const valveR = this.geo.r0 + 0.05;
    const valvePlate = buildValvePlate(valveR);
    const valveRing = buildValveRing(valveR);
    this.meshSurface = this.uploadMesh(surface);
    this.meshLines = this.uploadMesh(lines);
    this.meshValve = this.uploadMesh(valvePlate);
    this.meshValveLine = this.uploadMesh(valveRing);
    this.surfaceVerts = surface.vertexCount;
    this.lineVerts = lines.vertexCount;
    this.valveVerts = valvePlate.vertexCount;
    this.valveLineVerts = valveRing.vertexCount;

    this.resize();
  }

  // ----------------  uniform 填充 ----------------
  private uploadUniforms() {
    const u = this.u;
    const g = this.geo;
    const t = this.tuning;
    u[0] = PHYS_DT; // 占位，stepOnce 会覆盖 dt
    u[1] = this.simTime;
    u[2] = 9.81;
    u[3] = t.rp;
    u[4] = t.muP;
    u[5] = t.muW;
    u[6] = t.cohesion;
    u[7] = t.cohAcc;
    u[8] = t.restitution;
    u[9] = t.drag;
    u[10] = g.R; u[11] = g.r0; u[12] = g.Hc; u[13] = g.yTop; u[14] = g.alphaRad;
    u[15] = g.coneTangent[0]; u[16] = g.coneTangent[1];
    u[17] = g.coneNormalIn[0]; u[18] = g.coneNormalIn[1];
    u[19] = g.cellSize;
    u[20] = g.gridMin[0]; u[21] = g.gridMin[1]; u[22] = g.gridMin[2];
    u[23] = g.gnx; u[24] = g.gny; u[25] = g.gnz; u[26] = g.cellCount;
    u[27] = this.count;
    u[28] = this.spawnStart; u[29] = this.spawnCount; u[30] = g.spawnY; u[31] = 1234.5;
    u[32] = this.cur;
    u[33] = this.valveT;
    u[34] = 0.045; // valveY
    u[35] = this.discharging;
    u[36] = this.archFlash;
    u[37] = this.colorMode;
    u[38] = t.vibAcc; u[39] = t.vibFreq; u[40] = t.vibT; u[41] = 0.24;
    u[42] = t.cannonAcc; u[43] = t.cannonRadius;
    u[44] = t.cannonPos[0]; u[45] = t.cannonPos[1]; u[46] = t.cannonPos[2];
    u[47] = t.cannonTarget[0]; u[48] = t.cannonTarget[1]; u[49] = t.cannonTarget[2];
    u[50] = this.cannonPulse;
    u[51] = this.materialColor[0]; u[52] = this.materialColor[1]; u[53] = this.materialColor[2];
    this.device.queue.writeBuffer(this.uniformBuf, 0, u);
  }

  // ---------------- 控制 ----------------
  setValve(open: boolean) {
    this.valveTarget = open ? 1 : 0;
    this.discharging = open ? 1 : 0;
  }
  setColorMode(m: 0 | 1 | 2) { this.colorMode = m; }
  setArchFlash(v: number) { this.archFlash = v; }
  applyTuning(t: SimTuning) { this.tuning = t; }
  fireCannon() { this.cannonPulse = 1; this.cannonAge = 0; }

  spawnBatch(n: number): number {
    const num = Math.min(n, this.count - this.spawnCursor);
    if (num <= 0) return 0;
    this.spawnStart = this.spawnCursor;
    this.spawnCount = num;
    this.uploadUniforms();
    const enc = this.device.createCommandEncoder({ label: 'spawn' });
    const pass = enc.beginComputePass();
    pass.setPipeline(this.pipeSpawn);
    pass.setBindGroup(0, this.cbg);
    pass.dispatchWorkgroups(Math.ceil(num / 256));
    pass.end();
    this.device.queue.submit([enc.finish()]);
    this.spawnCursor += num;
    return num;
  }

  /** 推进一个物理子步（240Hz），含阀/空气炮包络更新 */
  stepOnce(dt: number = PHYS_DT) {
    if (this.disposed) return;
    this.simTime += dt;
    // 闸阀平滑动作
    const dv = this.valveTarget - this.valveT;
    this.valveT += Math.max(-dt * 3.0, Math.min(dt * 3.0, dv));
    // 空气炮脉冲包络（0.3s 衰减）
    if (this.cannonPulse > 0) {
      this.cannonAge += dt;
      const k = Math.max(0, 1 - this.cannonAge / 0.42);
      this.cannonPulse = Math.pow(k, 1.4);
      if (this.cannonPulse <= 0.002) { this.cannonPulse = 0; this.cannonAge = 0; }
    }
    // 自动空气炮
    if (this.tuning.cannonInterval > 0) {
      this.cannonTimer += dt;
      if (this.cannonTimer >= this.tuning.cannonInterval) {
        this.cannonTimer = 0;
        this.fireCannon();
      }
    }

    this.u[0] = dt;
    this.uploadUniforms();

    const enc = this.device.createCommandEncoder({ label: 'dem-step' });
    const pass = enc.beginComputePass();
    pass.setBindGroup(0, this.cbg);
    pass.setPipeline(this.pipeClear);
    pass.dispatchWorkgroups(Math.ceil(this.geo.cellCount / 256));
    pass.setPipeline(this.pipeBuild);
    pass.dispatchWorkgroups(Math.ceil(this.count / 256));
    pass.setPipeline(this.pipeStep);
    pass.dispatchWorkgroups(Math.ceil(this.count / 256));
    pass.end();
    this.device.queue.submit([enc.finish()]);
    this.cur = this.cur === 0 ? 1 : 0;
  }

  /** 仅运行流型着色/统计 pass（基准用） */
  analyzeOnce() {
    if (this.disposed) return;
    this.uploadUniforms();
    const enc = this.device.createCommandEncoder({ label: 'analyze' });
    const pass = enc.beginComputePass();
    pass.setPipeline(this.pipeAnalyze);
    pass.setBindGroup(0, this.cbg);
    pass.dispatchWorkgroups(Math.ceil(this.count / 256));
    pass.end();
    this.device.queue.submit([enc.finish()]);
  }

  /** 回读统计缓冲（N*4 floats: rho, y, speed, down） */
  async readStats(): Promise<Float32Array> {
    const size = this.count * 16;
    const enc = this.device.createCommandEncoder({ label: 'readback' });
    enc.copyBufferToBuffer(this.statBuf, 0, this.readbackBuf, 0, size);
    this.device.queue.submit([enc.finish()]);
    await this.readbackBuf.mapAsync(GPUMapMode.READ);
    const range = this.readbackBuf.getMappedRange();
    const out = new Float32Array(this.count * 4);
    out.set(new Float32Array(range));
    this.readbackBuf.unmap();
    return out;
  }

  /** 统计 + 回读一体化（基准采样） */
  async sampleStats(): Promise<Float32Array> {
    this.analyzeOnce();
    return this.readStats();
  }

  resize() {
    if (!this.canvas || !this.context) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = Math.max(2, Math.floor(this.canvas.clientWidth * dpr));
    const h = Math.max(2, Math.floor(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h || !this.depthTex) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.depthTex?.destroy();
      this.depthTex = this.device.createTexture({
        size: [w, h, 1],
        format: 'depth24plus',
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
        label: 'depth',
      });
      this.depthView = this.depthTex.createView();
    }
  }

  /** 记录并提交一帧：analyze（流型着色/统计）+ 粒子 + 阀 + 仓壁 */
  renderFrame(camera: OrbitCamera, dtReal: number, runAnalyze = true) {
    if (!this.context || !this.canvas || !this.depthView) return;
    if (this.disposed) return;
    this.resize();
    const aspect = this.canvas.width / this.canvas.height;
    camera.fillUniforms(this.camArr, aspect, dtReal);
    this.device.queue.writeBuffer(this.camBuf, 0, this.camArr);

    // 闸阀滑出位移
    const slide = this.valveT * (this.geo.r0 + 0.55);
    const valveModel = mat4Translation(slide, -0.02, 0);
    this.modelValveArr.set(valveModel);
    this.device.queue.writeBuffer(this.modelValveBuf, 0, this.modelValveArr);

    const enc = this.device.createCommandEncoder({ label: 'frame' });
    if (runAnalyze) {
      // 着色/统计 pass（可隔帧调用以降低 GPU 负载）
      this.uploadUniforms();
      const cp = enc.beginComputePass();
      cp.setPipeline(this.pipeAnalyze);
      cp.setBindGroup(0, this.cbg);
      cp.dispatchWorkgroups(Math.ceil(this.count / 256));
      cp.end();
    }

    const view = this.context.getCurrentTexture().createView();
    const rp = enc.beginRenderPass({
      colorAttachments: [{
        view,
        clearValue: { r: 0.028, g: 0.043, b: 0.062, a: 1 },
        loadOp: 'clear',
        storeOp: 'store',
      }],
      depthStencilAttachment: {
        view: this.depthView,
        depthClearValue: 1,
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
      },
    });

    // 粒子（不透明，写深度）
    rp.setPipeline(this.particlePipe);
    rp.setBindGroup(0, this.particleBG);
    rp.setVertexBuffer(0, this.cur === 0 ? this.stateA : this.stateB);
    rp.setVertexBuffer(1, this.colorBuf);
    rp.draw(6, this.count, 0, 0);

    // 闸阀（不透明）
    rp.setPipeline(this.valvePipe);
    rp.setBindGroup(0, this.meshBGValve);
    rp.setVertexBuffer(0, this.meshValve);
    rp.draw(this.valveVerts, 1, 0, 0);
    rp.setBindGroup(0, this.meshBGValve);
    rp.setVertexBuffer(0, this.meshValveLine);
    rp.draw(this.valveLineVerts, 1, 0, 0);

    // 半透明仓壁面
    rp.setPipeline(this.surfPipe);
    rp.setBindGroup(0, this.meshBGStatic);
    rp.setVertexBuffer(0, this.meshSurface);
    rp.draw(this.surfaceVerts, 1, 0, 0);

    // 轮廓线
    rp.setPipeline(this.linePipe);
    rp.setBindGroup(0, this.meshBGStatic);
    rp.setVertexBuffer(0, this.meshLines);
    rp.draw(this.lineVerts, 1, 0, 0);

    rp.end();
    this.device.queue.submit([enc.finish()]);
  }

  get currentStateBuffer(): GPUBuffer {
    return this.cur === 0 ? this.stateA : this.stateB;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    try {
      this.depthTex?.destroy();
      this.device.destroy();
    } catch (e) {
      console.warn('dispose error', e);
    }
  }
}
