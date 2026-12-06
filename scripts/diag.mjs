import puppeteer from 'puppeteer-core';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const browser = await puppeteer.launch({
  executablePath: CHROME, headless: true,
  args: ['--enable-unsafe-webgpu', '--no-sandbox', '--disable-gpu-sandbox', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('PAGEERROR', String(e)));
await page.goto('http://127.0.0.1:5199/#/sim', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__APP__ && window.__APP__.booted === true, { timeout: 90000 });
await new Promise((r) => setTimeout(r, 7000));
await page.evaluate(() => window.__APP__.session.setPaused(true));
await new Promise((r) => setTimeout(r, 500));

const liveStats = await page.evaluate(async () => {
  const s = window.__APP__.session;
  const snap = await s.world.readSnapshot();
  let nan = 0, minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, outside = 0, below = 0;
  const g = s.geo;
  for (let i = 0; i < snap.n; i++) {
    const x = snap.pos[i * 2], y = snap.pos[i * 2 + 1];
    if (!Number.isFinite(x) || !Number.isFinite(y)) { nan++; continue; }
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    if (x < g.xMin || x > g.xMax || y < g.yMin || y > g.yMax) outside++;
    if (y < -0.7) below++;
  }
  return {
    n: snap.n, nan, minX: +minX.toFixed(2), maxX: +maxX.toFixed(2), minY: +minY.toFixed(2), maxY: +maxY.toFixed(2),
    outside, below, simTime: +s.simTime.toFixed(2), fps: s.fps,
    tele: { phase: s.telemetry.phase, regime: s.telemetry.regime, mfi: s.telemetry.mfi, bridge: s.telemetry.bridgeScore, exited: s.exited },
  };
});
console.log('LIVE FILL STATS:', JSON.stringify(liveStats, null, 2));

// 开阀 9 秒后再看
await page.evaluate(() => { window.__APP__.session.setPaused(false); window.__APP__.session.openValve(); });
await new Promise((r) => setTimeout(r, 9000));
await page.evaluate(() => window.__APP__.session.setPaused(true));
await new Promise((r) => setTimeout(r, 500));
const liveStats2 = await page.evaluate(async () => {
  const s = window.__APP__.session;
  const snap = await s.world.readSnapshot();
  let nan = 0, minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, outside = 0;
  const g = s.geo;
  for (let i = 0; i < snap.n; i++) {
    const x = snap.pos[i * 2], y = snap.pos[i * 2 + 1];
    if (!Number.isFinite(x) || !Number.isFinite(y)) { nan++; continue; }
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    if (x < g.xMin || x > g.xMax || y < g.yMin || y > g.yMax) outside++;
  }
  return { nan, minX: +minX.toFixed(2), maxX: +maxX.toFixed(2), minY: +minY.toFixed(2), maxY: +maxY.toFixed(2), outside,
    tele: { phase: s.telemetry.phase, regime: s.telemetry.regime, rate: Math.round(s.telemetry.dischargeRate), exited: s.exited, mfi: +s.telemetry.mfi.toFixed(2), bridge: s.telemetry.bridgeScore } };
});
console.log('LIVE AFTER OPEN:', JSON.stringify(liveStats2, null, 2));

console.log('MINI SWEEP [42,60,75] n=6000 ...');
const sweep = await page.evaluate(() => window.__SMOKE__.sweep([42, 60, 75], 6000));
console.log('SWEEP:', JSON.stringify(sweep, null, 2));
await browser.close();
