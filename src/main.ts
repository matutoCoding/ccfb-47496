// 应用入口：外壳 + Hash 路由 + 全局调试/自动化 API
import './styles.css';
import { AppContext } from './app/context';
import { h, icon } from './app/ui';
import { renderPage as renderMaterials } from './pages/materials';
import { renderPage as renderSilos } from './pages/silos';
import { renderPage as renderSimulation } from './pages/simulation';
import { renderPage as renderAnalysis } from './pages/analysis';
import { renderPage as renderAids } from './pages/aids';
import { renderPage as renderCompare } from './pages/compare';
import { runBenchmarkOne, type BenchProgress } from './sim/benchmark';
import { materialById, siloById } from './core/seed';

interface RouteDef {
  hash: string;
  label: string;
  icon: string;
  mount: (ctx: AppContext, root: HTMLElement) => () => void;
}

const ROUTES: RouteDef[] = [
  { hash: '#/materials', label: '物料库', icon: 'materials', mount: renderMaterials },
  { hash: '#/silos', label: '仓型设计', icon: 'silo', mount: renderSilos },
  { hash: '#/sim', label: '卸料仿真', icon: 'sim', mount: renderSimulation },
  { hash: '#/analysis', label: '流型分析', icon: 'analysis', mount: renderAnalysis },
  { hash: '#/aids', label: '助流装置', icon: 'aids', mount: renderAids },
  { hash: '#/compare', label: '方案对比', icon: 'compare', mount: renderCompare },
];

const appEl = document.getElementById('app')!;
appEl.replaceChildren();

// ---------- 顶栏 ----------
const gpuDot = h('span', { class: 'gpu-dot' });
const gpuText = h('span', null, 'WebGPU 检测中…');
const gpuPill = h('span', { class: 'gpu-pill' }, gpuDot, gpuText);

const brand = h('div', { class: 'brand' },
  h('div', { class: 'brand-mark' }, icon('silo', 24)),
  h('div', null,
    h('div', { class: 'brand-title' }, '饲料配料仓卸料仿真系统'),
    h('div', { class: 'brand-sub' }, 'TypeScript + WebGPU · 自研颗粒离散元 · 流型着色 · IndexedDB'),
  ),
);

const topbarInner = h('div', { class: 'topbar-inner' }, brand, h('div', { class: 'topbar-right' }, gpuPill));
const topbar = h('header', { class: 'topbar' }, topbarInner);

// ---------- 导航 ----------
const navTabs = h('div', { class: 'navtabs-inner' }, ...ROUTES.map((r) =>
  h('button', { class: 'nav-tab', 'data-hash': r.hash, onClick: () => { location.hash = r.hash; } },
    icon(r.icon, 17), h('span', null, r.label))));
const nav = h('nav', { class: 'navtabs' }, navTabs);

// ---------- 页面容器 ----------
const pageRoot = h('main', { id: 'page', class: 'page-root' });
const footer = h('footer', { class: 'footer' },
  '面向饲料厂配料仓起拱堵料治理的仿真工具 · 20 万颗粒 GPU DEM / ≥30 FPS 目标 · 所有仓型与物料数据保存在本机浏览器 IndexedDB',
  h('br'),
  '锥角 convention：α 为锥壁与水平面夹角，α 越大锥越陡、越趋向整体流',
);

appEl.append(topbar, nav, pageRoot, footer);

// WebGPU 状态检测
if (navigator.gpu) {
  navigator.gpu.requestAdapter({ powerPreference: 'high-performance' }).then((adapter) => {
    if (adapter) {
      gpuDot.style.background = 'var(--good)';
      gpuDot.style.boxShadow = '0 0 8px var(--good)';
      const info = (adapter as unknown as { info?: { description?: string; vendor?: string } }).info;
      gpuText.textContent = `WebGPU · ${(info?.description || info?.vendor || 'Dawn').slice(0, 28)}`;
    } else {
      gpuDot.style.background = 'var(--warn)';
      gpuText.textContent = 'WebGPU 无适配器（对比页无头仿真可能不可用）';
    }
  }).catch(() => {
    gpuDot.style.background = 'var(--danger)';
    gpuText.textContent = 'WebGPU 不可用';
  });
} else {
  gpuDot.style.background = 'var(--danger)';
  gpuText.textContent = '浏览器不支持 WebGPU（请用 Chrome/Edge）';
}

// ---------- 路由 ----------
const ctx = new AppContext(pageRoot);
let cleanup: (() => void) | null = null;

function currentRoute(): RouteDef {
  const hash = location.hash || '#/sim';
  return ROUTES.find((r) => r.hash === hash) ?? ROUTES[2];
}

function renderRoute() {
  const route = currentRoute();
  navTabs.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.classList.toggle('active', (btn as HTMLElement).dataset.hash === route.hash);
  });
  if (cleanup) { try { cleanup(); } catch (e) { console.error('cleanup error', e); } cleanup = null; }
  pageRoot.replaceChildren();
  try {
    cleanup = route.mount(ctx, pageRoot) ?? null;
  } catch (e) {
    console.error('page mount error', e);
    pageRoot.append(h('div', { class: 'card empty-state' }, h('h3', null, '页面渲染出错'), h('pre', null, String(e))));
  }
  window.scrollTo({ top: 0 });
}

window.addEventListener('hashchange', renderRoute);

// ---------- 全局调试 / 自动化验证 API ----------
const ready = ctx.init().then(() => {
  renderRoute();
  window.__SILO_READY__ = true;
  console.log('[SiloSim] ready — window.__SILO__ API available');
});

window.__SILO__ = {
  version: '1.0.0',
  ready,
  getFps: () => window.__SIM__?.fps ?? 0,
  getLive: () => window.__SIM__?.getLive() ?? null,
  navigate: (hash: string) => { location.hash = hash; },
  simControl: (action) => window.__SIM__?.control(action),
  async runBenchmark(opts) {
    await ready;
    const material = materialById(opts.materialId ?? ctx.selection.materialId, ctx.materials);
    const ids = opts.siloIds && opts.siloIds.length > 0
      ? opts.siloIds
      : ['silo-a45', 'silo-a55', 'silo-a65', 'silo-a75'].filter((id) => ctx.silos.some((s) => s.id === id));
    const silos = ids.map((id) => siloById(id, ctx.silos));
    const aids = (opts.aidIds ?? []).map((id) => ctx.aids.find((a) => a.id === id)).filter((a): a is NonNullable<typeof a> => !!a);
    const out: unknown[] = [];
    for (const silo of silos) {
      const run = await runBenchmarkOne({
        material, silo, aids,
        count: opts.count ?? 120000,
        maxSimSec: opts.maxSimSec ?? 40,
        onProgress: opts.onProgress ? (p: BenchProgress) => opts.onProgress?.(p) : undefined,
      });
      await ctx.saveRun(run);
      out.push(run);
    }
    return out;
  },
};

// 暴露给控制台的便捷句柄
(window as unknown as { siloApp: AppContext }).siloApp = ctx;
