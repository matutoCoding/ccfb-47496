import './styles.css';
import { app } from './app/app';
import { h, clear } from './ui/widgets';
import { mountMaterials } from './ui/pages/materials';
import { mountSilo } from './ui/pages/silo';
import { mountSim } from './ui/pages/sim';
import { mountAnalysis } from './ui/pages/analysis';
import { mountAids } from './ui/pages/aids';
import { mountCompare } from './ui/pages/compare';
import { mountReport } from './ui/pages/report';
import { runTrial } from './sim/trials';
import { DemWorld, makePack } from './sim/gpu-engine';
import { buildGeometry } from './core/geometry';
import { derivePhysics } from './core/physics';
import { DEFAULT_AID } from './core/data';
import type { SiloParams } from './core/types';

interface Route {
  hash: string;
  label: string;
  icon: string;
  mount: (root: HTMLElement) => () => void;
}

const ROUTES: Route[] = [
  { hash: '#/materials', label: '物料', icon: '🌾', mount: mountMaterials },
  { hash: '#/silo', label: '仓型设计', icon: '🏗️', mount: mountSilo },
  { hash: '#/sim', label: '卸料仿真', icon: '⚙️', mount: mountSim },
  { hash: '#/analysis', label: '流型分析', icon: '📊', mount: mountAnalysis },
  { hash: '#/aids', label: '助流装置', icon: '💨', mount: mountAids },
  { hash: '#/compare', label: '方案对比', icon: '📈', mount: mountCompare },
  { hash: '#/report', label: '改造建议', icon: '📝', mount: mountReport },
];

const page = document.getElementById('app')!;

function shell(): { nav: HTMLElement; pageHost: HTMLElement; gpuDot: HTMLElement; gpuText: HTMLElement } {
  const gpuDot = h('span', { class: 'gpu-dot gpu-loading' });
  const gpuText = h('span', { class: 'gpu-text' }, 'WebGPU 初始化中…');
  const nav = h('nav', { class: 'main-nav' },
    ...ROUTES.map((r) => h('a', {
      class: 'nav-item', href: r.hash, 'data-hash': r.hash,
      onclick: () => { /* hashchange 统一处理 */ },
    }, h('span', { class: 'nav-icon' }, r.icon), h('span', {}, r.label))),
  );
  const header = h('header', { class: 'app-header' },
    h('div', { class: 'brand' },
      h('div', {
        class: 'brand-logo',
        html: `<svg viewBox="0 0 32 32" width="30" height="30" xmlns="http://www.w3.org/2000/svg">
          <path d="M5 3h22v7L18.5 27h-5L5 10z" fill="#38bdf8"/>
          <circle cx="13" cy="14" r="2.1" fill="#0b1220"/>
          <circle cx="19" cy="17.5" r="2.1" fill="#0b1220"/>
          <circle cx="16" cy="10.5" r="1.6" fill="#0b1220"/>
        </svg>`,
      }),
      h('div', { class: 'brand-text' },
        h('h1', {}, '饲料厂配料仓 · 卸料仿真系统'),
        h('p', {}, 'TypeScript + WebGPU 自研颗粒离散元 · 流型分析 · 助流改造决策'),
      ),
    ),
    h('div', { class: 'header-right' },
      h('div', { class: 'gpu-status' }, gpuDot, gpuText),
    ),
  );
  const pageHost = h('main', { class: 'page-host', id: 'page-host' });
  const footer = h('footer', { class: 'app-footer' },
    'WebGPU DEM · 200,000 颗粒目标 ≥30 FPS · 仓型方案与报告存储于浏览器 IndexedDB · 仅供工程改造参考');
  page.append(header, nav, pageHost, footer);
  return { nav, pageHost, gpuDot, gpuText };
}

const shellRefs = shell();
const pageHost = shellRefs.pageHost;

let cleanup: (() => void) | null = null;
let booted = false;

function setActiveNav(hash: string) {
  shellRefs.nav.querySelectorAll('.nav-item').forEach((a) => {
    a.classList.toggle('active', (a as HTMLElement).dataset.hash === hash);
  });
}

function route() {
  if (!booted) return;
  const hash = location.hash || '#/sim';
  const r = ROUTES.find((x) => x.hash === hash) ?? ROUTES[2];
  if (!location.hash) location.hash = r.hash;
  setActiveNav(r.hash);
  if (cleanup) { try { cleanup(); } catch (e) { console.error(e); } cleanup = null; }
  clear(pageHost);
  try {
    cleanup = r.mount(pageHost);
  } catch (e) {
    console.error('page mount failed', e);
    pageHost.append(h('div', { class: 'boot-error' },
      h('h2', {}, '页面加载失败'),
      h('pre', {}, e instanceof Error ? e.stack ?? e.message : String(e)),
      h('button', { class: 'btn btn-primary', onclick: () => location.reload() }, '刷新重试'),
    ));
  }
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', route);

// 启动
const loading = h('div', { class: 'boot-loading' },
  h('div', { class: 'spinner' }),
  h('p', {}, '正在初始化 WebGPU 计算设备与 20 万颗粒世界…'),
  h('small', {}, '首次加载需编译 WGSL 着色器，请稍候'),
);
pageHost.append(loading);

app.boot().then(() => {
  if (!app.session) {
    shellRefs.gpuDot.className = 'gpu-dot gpu-err';
    shellRefs.gpuText.textContent = 'WebGPU 初始化失败';
    clear(pageHost);
    pageHost.append(h('div', { class: 'boot-error' },
      h('h2', {}, '无法启动 WebGPU 仿真'),
      h('p', {}, app.bootError ?? '仿真会话创建失败'),
      h('div', { class: 'boot-hint' },
        '请使用最新版 Chrome / Edge（113+）并开启硬件加速；若刚修改过着色器，请刷新页面重试。',
      ),
      h('button', { class: 'btn btn-primary', onclick: () => location.reload() }, '重新尝试'),
    ));
    return;
  }
  booted = true;
  shellRefs.gpuDot.className = 'gpu-dot gpu-ok';
  shellRefs.gpuText.textContent = 'WebGPU 已就绪（GPU 加速）';
  // 暴露自动化测试钩子
  const w = window as unknown as Record<string, unknown>;
  w.__APP__ = app;
  w.__SMOKE__ = {
    async sweep(angles: number[], n = 20000, opts: { outletD?: number; wallId?: string; materialId?: string } = {}) {
      const session = app.session!;
      const gpu = session.gpu!;
      const wasPaused = session.paused;
      session.setPaused(true);
      const results = [];
      try {
        const material = opts.materialId ? (app.materials.find((m) => m.id === opts.materialId) ?? app.material()) : app.material();
        for (const alpha of angles) {
          const r = await runTrial({
            gpu, kind: 'angle', label: `锥角 ${alpha}°`,
            material,
            silo: { ...app.siloDraft, alpha, outletD: opts.outletD ?? app.siloDraft.outletD, wallId: (opts.wallId as SiloParams['wallId']) ?? app.siloDraft.wallId },
            aid: { ...DEFAULT_AID, vibOn: false, cannonAuto: false },
            n,
          });
          if (r) results.push(r);
        }
        app.sweep = results;
      } finally {
        session.setPaused(wasPaused);
      }
      return results.map((r) => ({
        alpha: r.silo.alpha, avgRate: r.avgRate, throughput: r.throughputTH,
        mfi: r.mfiEnd, stagnant: r.stagnantEnd, arch: r.archOccurred,
        archTime: r.archTime, broken: r.archBroken, breakTime: r.breakTime,
        regime: r.regime, drain90: r.drainTime90, points: r.series.length,
      }));
    },
    telemetry() {
      const t = app.session!.telemetry;
      return { ...t, events: app.session!.events.slice(-8), rateHistory: app.session!.rateHistory.slice(-20) };
    },
    async solverTest(opts: { n?: number; alpha?: number; k?: number; dDamp?: number; dTact?: number; coh?: number; muP?: number; muW?: number; open?: boolean; settleOpen?: boolean; mode?: 'packed' | 'fill' }) {
      const session = app.session!;
      const gpu = session.gpu!;
      session.setPaused(true);
      const n = opts.n ?? 4000;
      const alpha = opts.alpha ?? 45;
      const silo = { ...app.siloDraft, alpha, outletD: 300, wallId: 'carbon-steel' as const };
      const geo = buildGeometry(silo);
      const aid = { ...DEFAULT_AID, vibOn: false, cannonAuto: false };
      const phys = derivePhysics(app.material(), silo, aid);
      if (opts.k != null) phys.kStiff = opts.k;
      if (opts.dDamp != null) phys.dDamp = opts.dDamp;
      if (opts.dTact != null) phys.dTact = opts.dTact;
      if (opts.coh != null) phys.cohAcc = opts.coh;
      if (opts.muP != null) phys.muP = opts.muP;
      if (opts.muW != null) phys.muW = opts.muW;
      const world = new DemWorld(gpu, { n, geo, phys, mode: opts.mode ?? 'packed', seed: 7 });
      const H = phys.dt;
      const samples: unknown[] = [];
      let t = 0;
      const sample = async (label: string) => {
        const snap = await world.readSnapshot();
        let nan = 0, minY = 1e9, maxY = -1e9, maxSp = 0, outside = 0, sumY = 0;
        for (let i = 0; i < snap.n; i++) {
          const x = snap.pos[i * 2], y = snap.pos[i * 2 + 1];
          const sp = Math.hypot(snap.vel[i * 2], snap.vel[i * 2 + 1]);
          if (!Number.isFinite(x + y)) { nan++; continue; }
          minY = Math.min(minY, y); maxY = Math.max(maxY, y); maxSp = Math.max(maxSp, sp); sumY += y;
          if (y < geo.yMin || y > geo.yMax || x < geo.xMin || x > geo.xMax) outside++;
        }
        const c = await world.readCounters();
        samples.push({ label, t: +t.toFixed(3), nan, minY: +minY.toFixed(2), maxY: +maxY.toFixed(2), maxSp: +maxSp.toFixed(2), avgY: +(sumY / snap.n).toFixed(2), outside, exited: c[0] });
      };
      const runChunk = async (steps: number, valve: boolean) => {
        const pack = makePack({ world, simTime: t, dt: H, valveOpen: valve, colorMode: 1, aid, cannonOn: false });
        world.writeUniforms(pack);
        const enc = gpu.device.createCommandEncoder();
        for (let s = 0; s < steps; s++) world.recordSubstep(enc);
        gpu.device.queue.submit([enc.finish()]);
        t += steps * H;
      };
      await sample('init');
      // 细粒度：每 15 步(0.0625s)采样，settle 共 300 步
      for (let i = 0; i < 20; i++) {
        await runChunk(15, !!opts.settleOpen);
        await sample(`s${i}`);
      }
      if (opts.open !== false) {
        for (let i = 0; i < 16; i++) { await runChunk(15, true); await sample(`o${i}`); }
      }
      world.dispose();
      session.setPaused(false);
      return samples;
    },
    async uniformProbe() {
      const session = app.session!;
      const gpu = session.gpu!;
      const n = 16;
      const silo = { ...app.siloDraft, alpha: 45, outletD: 300, wallId: 'carbon-steel' as const };
      const geo = buildGeometry(silo);
      const aid = { ...DEFAULT_AID, vibOn: false, cannonAuto: false };
      const phys = derivePhysics(app.material(), silo, aid);
      const world = new DemWorld(gpu, { n, geo, phys, mode: 'packed', seed: 7 });
      const pack = makePack({ world, simTime: 1.5, dt: 1 / 120, valveOpen: true, colorMode: 2, aid, cannonOn: false });
      world.writeUniforms(pack);
      const enc = gpu.device.createCommandEncoder();
      const cp = enc.beginComputePass();
      cp.setPipeline(gpu.pipelines.debug);
      cp.setBindGroup(0, world.computeBG);
      cp.dispatchWorkgroups(1, 1, 1);
      cp.end();
      enc.copyBufferToBuffer(world.countersBuf, 0, world.counterStage, 0, 64);
      gpu.device.queue.submit([enc.finish()]);
      await world.counterStage.mapAsync(GPUMapMode.READ);
      const u = new Uint32Array(world.counterStage.getMappedRange());
      const f = new Float32Array(u.buffer);
      const out = {
        js: { dt: pack.dt, cell: pack.cell, gw: pack.gridW, gh: pack.gridH, cohPull: pack.cohPull, cells: pack.cells, p0x: 0, p0y: 0 },
        shader: {
          dt: f[8], cell: f[9], gw: f[10], gh: f[11], cohPull: f[12], cells: f[13], p0x: f[14], p0y: f[15],
        },
        raw: Array.from(u.slice(8, 16)),
      };
      world.counterStage.unmap();
      world.dispose();
      return out;
    },
    async waitFor(ms: number) { await new Promise((r) => setTimeout(r, ms)); },
  };
  route();
}).catch((e) => {
  shellRefs.gpuDot.className = 'gpu-dot gpu-err';
  shellRefs.gpuText.textContent = 'WebGPU 初始化失败';
  clear(pageHost);
  pageHost.append(h('div', { class: 'boot-error' },
    h('h2', {}, '无法启动 WebGPU 仿真'),
    h('p', {}, app.bootError ?? String(e)),
    h('div', { class: 'boot-hint' },
      '请使用最新版 Chrome / Edge（113+）并开启硬件加速；无头自动化需导航到 http://127.0.0.1 而非 about:blank。',
    ),
    h('button', { class: 'btn btn-primary', onclick: () => location.reload() }, '重新尝试'),
  ));
});

// 路由守卫：默认进入仿真页
if (!location.hash) location.hash = '#/sim';
