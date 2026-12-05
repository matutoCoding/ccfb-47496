// 端到端验证：六页面渲染 / 200k FPS / 锥角趋势 / 助流对比 / IndexedDB 持久化
// 用法：node scripts/verify.mjs   （需先启动 npm run dev）
import puppeteer from 'puppeteer-core';
import { writeFileSync, mkdirSync } from 'node:fs';

const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE = process.env.BASE || 'http://127.0.0.1:5173';
const HEADLESS = process.env.HEADLESS !== '0';
const OUT = 'scripts/verify-result.json';
mkdirSync('shots', { recursive: true });

const result = {
  startedAt: new Date().toISOString(),
  headless: HEADLESS,
  routes: {},
  fps200k: null,
  trend: null,
  aidsE2e: null,
  persistence: null,
  pageErrors: [],
  consoleErrors: [],
};

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: HEADLESS,
  args: [
    '--enable-unsafe-webgpu', '--no-sandbox', '--disable-setuid-sandbox',
    '--disable-dev-shm-usage', '--ignore-gpu-blocklist', '--enable-features=Vulkan',
  ],
  defaultViewport: { width: 1440, height: 900, deviceScaleFactor: 1 },
});
const page = await browser.newPage();
page.on('pageerror', (e) => result.pageErrors.push(String(e.stack || e.message).slice(0, 800)));
page.on('console', (m) => {
  if (m.type() === 'error') {
    const t = m.text();
    if (!t.includes('favicon') && !t.includes('404')) result.consoleErrors.push(t.slice(0, 500));
  }
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const evalJson = async (fn, ...args) => page.evaluate(fn, ...args);

try {
  // ---------- Stage 1：六页面冒烟 ----------
  const routes = ['#/materials', '#/silos', '#/sim', '#/analysis', '#/aids', '#/compare'];
  for (const hash of routes) {
    await page.goto(`${BASE}/${hash}`, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch((e) => console.log('goto', hash, e.message));
    await sleep(3200);
    const info = await evalJson(() => ({
      h1: document.querySelector('.page-title')?.innerText?.trim() ?? null,
      cards: document.querySelectorAll('.card').length,
      tables: document.querySelectorAll('table').length,
      selects: document.querySelectorAll('select').length,
      buttons: document.querySelectorAll('button').length,
      canvas: document.querySelectorAll('canvas').length,
      hasErrorCard: !!document.querySelector('.modal-overlay'),
      textSample: document.querySelector('main')?.innerText?.slice(0, 120) ?? '',
    }));
    result.routes[hash] = info;
    await page.screenshot({ path: `shots/route-${hash.replace('#/', '')}.png` });
    console.log(`[route] ${hash}`, JSON.stringify(info));
  }

  // ---------- Stage 2：仿真页 200k FPS + 卸料 ----------
  console.log('[stage2] sim 200k fps test…');
  await page.goto(`${BASE}/#/sim`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(
    () => !!window.__SIM__ && !!window.__SIM__.getLive() &&
      ['ready', 'discharging', 'done'].includes(window.__SIM__.getLive().phase),
    { timeout: 120000, polling: 1000 },
  );
  // 等装料真正完成（phase=ready）
  await page.waitForFunction(() => window.__SIM__?.getLive()?.phase === 'ready', { timeout: 120000, polling: 1000 }).catch(() => {});
  await sleep(1500);
  await evalJson(() => window.__SIM__.control('discharge'));
  await sleep(2000);
  const fpsSamples = [];
  const liveSamples = [];
  for (let i = 0; i < 16; i++) {
    const s = await evalJson(() => ({ fps: window.__SIM__.fps, live: window.__SIM__.getLive() }));
    fpsSamples.push(s.fps);
    liveSamples.push(s.live);
    await sleep(500);
  }
  const validFps = fpsSamples.filter((f) => f > 0);
  result.fps200k = {
    samples: fpsSamples,
    avgFps: +(validFps.reduce((a, b) => a + b, 0) / Math.max(1, validFps.length)).toFixed(1),
    minFps: Math.min(...validFps),
    maxFps: Math.max(...validFps),
    lastLive: liveSamples[liveSamples.length - 1],
  };
  await page.screenshot({ path: 'shots/sim-discharge-200k.png' });
  console.log('[stage2] fps', result.fps200k.avgFps, 'min', result.fps200k.minFps, 'phase', result.fps200k.lastLive?.phase, 'pct', result.fps200k.lastLive?.dischargedPct);

  // 离开仿真页以释放其 WebGPU 设备
  await page.goto(`${BASE}/#/compare`, { waitUntil: 'domcontentloaded' });
  await sleep(2000);

  // ---------- Stage 3：四锥角趋势基准（120k） ----------
  console.log('[stage3] cone-angle trend benchmark (4 schemes × 120k)…');
  await evalJson(() => {
    window.__TREND_P__ = null;
    window.__TREND_RESULT__ = null;
    window.__TREND_STATE__ = 'running';
    window.__SILO__.runBenchmark({
      materialId: 'mat-feed-pellet',
      siloIds: ['silo-a45', 'silo-a55', 'silo-a65', 'silo-a75'],
      count: 120000,
      maxSimSec: 40,
      onProgress: (p) => { window.__TREND_P__ = p; },
    }).then(
      (r) => { window.__TREND_RESULT__ = { ok: true, r }; window.__TREND_STATE__ = 'done'; },
      (e) => { window.__TREND_RESULT__ = { ok: false, e: String(e.stack || e) }; window.__TREND_STATE__ = 'error'; },
    );
  });
  const trendDeadline = Date.now() + 900000;
  let trendDone = null;
  let lastP = '';
  while (Date.now() < trendDeadline) {
    await sleep(5000);
    const st = await evalJson(() => ({ state: window.__TREND_STATE__, p: window.__TREND_P__ }));
    const pkey = st.p ? `${st.p.siloId}:${st.p.stage}:${Math.round(st.p.pct * 100)}` : '';
    if (pkey !== lastP) { console.log('[trend]', pkey, st.p?.message?.slice(0, 70) ?? ''); lastP = pkey; }
    if (st.state === 'done' || st.state === 'error') {
      trendDone = await evalJson(() => window.__TREND_RESULT__);
      break;
    }
  }
  result.trend = trendDone;
  console.log('[stage3] trend result:', JSON.stringify((trendDone?.r ?? trendDone ?? []).map((r) => ({
    silo: r.siloId, angle: r.series?.length ? null : null, rate: r.dischargeRateKgS, regime: r.regime, arch: r.archEpisodes, score: r.massFlowScore, ratio: r.wallCoreRatio, t50: r.timeTo50Sec,
  })), null, 1));
  await page.screenshot({ path: 'shots/compare-after-trend.png' });

  // ---------- Stage 4：助流装置 E2E（麸皮 + 45° + 60k，三组） ----------
  console.log('[stage4] aids E2E…');
  await page.goto(`${BASE}/#/aids`, { waitUntil: 'domcontentloaded' });
  await sleep(2500);
  // 选择麸皮与 a45（页面默认即 bran / a45，显式设置一次）
  await page.evaluate(() => {
    const selects = document.querySelectorAll('.sim-side select, .card select');
    const mats = [...document.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === 'mat-bran'));
    if (mats) mats.value = 'mat-bran', mats.dispatchEvent(new Event('change', { bubbles: true }));
    const silos = [...document.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === 'silo-a45'));
    if (silos) silos.value = 'silo-a45', silos.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await sleep(500);
  const trialBtn = await page.waitForSelector('button', { timeout: 10000 });
  const clicked = await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('运行三组对比试验'));
    if (b) { b.click(); return true; }
    return false;
  });
  console.log('[stage4] trial clicked:', clicked);
  try {
    await page.waitForFunction(() => document.querySelectorAll('.data-table tbody tr').length >= 3, { timeout: 600000, polling: 2000 });
    await sleep(1500);
    result.aidsE2e = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('.data-table tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.innerText.trim()));
      const canvases = document.querySelectorAll('canvas').length;
      return { rows, canvases };
    });
    await page.screenshot({ path: 'shots/aids-trial.png', fullPage: false });
    console.log('[stage4] rows:', JSON.stringify(result.aidsE2e.rows));
  } catch (e) {
    result.aidsE2e = { error: String(e.message) };
    await page.screenshot({ path: 'shots/aids-timeout.png' }).catch(() => {});
  }

  // ---------- Stage 5：IndexedDB 持久化（ reload 后分析页记录数 ） ----------
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(3000);
  await page.goto(`${BASE}/#/analysis`, { waitUntil: 'domcontentloaded' });
  await sleep(2500);
  result.persistence = await page.evaluate(() => ({
    runOptions: document.querySelectorAll('select option').length,
    runSelectText: document.querySelector('select')?.innerText?.slice(0, 300) ?? null,
    verdict: document.querySelector('.verdict-text')?.innerText?.slice(0, 300) ?? null,
  }));
  await page.screenshot({ path: 'shots/analysis-persisted.png' });
  console.log('[stage5] persistence:', JSON.stringify(result.persistence).slice(0, 400));
} catch (e) {
  result.fatal = String(e.stack || e);
  console.log('FATAL', e);
  await page.screenshot({ path: 'shots/verify-fatal.png' }).catch(() => {});
} finally {
  writeFileSync(OUT, JSON.stringify(result, null, 2, (k, v) => (k === 'section' || k === 'series') ? undefined : v));
  console.log('result written to', OUT);
  await browser.close();
  process.exit(result.fatal ? 1 : 0);
}
