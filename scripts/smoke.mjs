import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE = process.env.SMOKE_URL ?? 'http://127.0.0.1:5199/';
const SHOT_DIR = path.join(process.cwd(), 'scripts', 'shots');
fs.mkdirSync(SHOT_DIR, { recursive: true });

const consoleErrors = [];
const pageErrors = [];

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: [
    '--enable-unsafe-webgpu',
    '--no-sandbox',
    '--disable-gpu-sandbox',
    '--ignore-gpu-blocklist',
    '--window-size=1600,1000',
  ],
});
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 1000, deviceScaleFactor: 1 });
page.on('console', (m) => {
  const txt = m.text();
  if (m.type() === 'error' || /WGSL|WebGPU|shader|Validation/i.test(txt)) consoleErrors.push(`[${m.type()}] ${txt}`);
});
page.on('pageerror', (e) => pageErrors.push(String(e.stack || e)));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = async (name) => {
  await page.screenshot({ path: path.join(SHOT_DIR, name) });
  console.log('shot:', name);
};

try {
  await page.goto(BASE + '#/sim', { waitUntil: 'domcontentloaded', timeout: 60000 });
  // 等待应用启动
  await page.waitForFunction(() => !!window.__APP__, { timeout: 60000 });
  await page.waitForFunction(() => window.__APP__ && window.__APP__.booted === true, { timeout: 90000 });
  const bootErr = await page.evaluate(() => window.__APP__.bootError);
  console.log('bootError:', bootErr);
  await sleep(8000); // 等装料动画与首批分析
  const tel0 = await page.evaluate(() => window.__SMOKE__.telemetry());
  console.log('T0 telemetry:', JSON.stringify({
    fps: tel0.fps, phase: tel0.phase, regime: tel0.regime, n: tel0.activeCount,
    simTime: tel0.simTime, mfi: tel0.mfi, stagnant: tel0.stagnantFrac, exited: tel0.exited,
  }));
  await shot('01-sim-filled.png');

  // IndexedDB 种子数据检查
  const dbInfo = await page.evaluate(async () => {
    const dbs = await indexedDB.databases?.() ?? [];
    return { dbs: dbs.map((d) => d.name) };
  });
  const appData = await page.evaluate(() => ({
    materials: window.__APP__.materials.map((m) => m.name),
    schemes: window.__APP__.schemes.map((s) => s.name),
    materialId: window.__APP__.materialId,
    count: window.__APP__.count,
  }));
  console.log('DB:', JSON.stringify(dbInfo), 'APP:', JSON.stringify(appData));

  // 开阀卸料，采样
  await page.evaluate(() => window.__APP__.session.openValve());
  const samples = [];
  for (let i = 0; i < 8; i++) {
    await sleep(3000);
    const t = await page.evaluate(() => window.__SMOKE__.telemetry());
    samples.push({
      t: +t.simTime.toFixed(1), phase: t.phase, regime: t.regime, fps: t.fps,
      rate: Math.round(t.dischargeRate), exited: t.exited, mfi: +t.mfi.toFixed(2),
      bridge: +t.bridgeScore.toFixed(2), archDur: +t.archDuration.toFixed(1),
    });
    console.log(`sample ${i}:`, JSON.stringify(samples[i]));
  }
  await shot('02-sim-discharging.png');
  const telEvents = await page.evaluate(() => window.__SMOKE__.telemetry());
  const events = (telEvents.events ?? []).map((e) => `T+${e.t.toFixed(1)} ${e.level}: ${e.text}`);
  console.log('events:\n' + events.join('\n'));

  // 真实 GPU 锥角扫描（2 万颗粒/方案）
  console.log('running sweep [42,60,75] n=20000 ...');
  const sweep = await page.evaluate(() => window.__SMOKE__.sweep([42, 60, 75], 20000));
  console.log('SWEEP:', JSON.stringify(sweep, null, 2));
  await page.evaluate(() => { location.hash = '#/analysis'; });
  await sleep(3500);
  await shot('03-analysis-trend.png');
  await page.evaluate(() => { location.hash = '#/compare'; });
  await sleep(1500);
  await shot('04-compare-page.png');
  await page.evaluate(() => { location.hash = '#/materials'; });
  await sleep(1200);
  await shot('05-materials-page.png');
  await page.evaluate(() => { location.hash = '#/report'; });
  await sleep(1500);
  await shot('06-report-page.png');

  fs.writeFileSync(path.join(SHOT_DIR, 'smoke-report.json'), JSON.stringify({
    tel0, samples, sweep, appData, consoleErrors, pageErrors,
  }, null, 2));

  const fatal = pageErrors.length > 0 || (bootErr && !window.__APP__?.session);
  console.log('\n=== SMOKE SUMMARY ===');
  console.log('pageErrors:', pageErrors.length);
  console.log('consoleErrors:', consoleErrors.length);
  console.log(fatal ? 'RESULT: FAIL' : 'RESULT: OK (critical checks passed; inspect trend/screenshots)');
  await browser.close();
  process.exit(fatal ? 1 : 0);
} catch (e) {
  console.error('SMOKE EXCEPTION:', e);
  await shot('99-error.png').catch(() => {});
  console.log('pageErrors:', pageErrors);
  console.log('consoleErrors:', consoleErrors.slice(0, 20));
  await browser.close();
  process.exit(2);
}
