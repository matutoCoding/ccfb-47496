import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const SHOT = 'scripts/shots';
fs.mkdirSync(SHOT, { recursive: true });
const browser = await puppeteer.launch({
  executablePath: CHROME, headless: true,
  args: ['--enable-unsafe-webgpu', '--no-sandbox', '--disable-gpu-sandbox', '--ignore-gpu-blocklist', '--window-size=1600,1000'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 1000 });
const errs = [];
page.on('pageerror', (e) => errs.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE: ' + m.text()); });
await page.goto('http://127.0.0.1:5199/#/sim', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__APP__ && window.__APP__.booted === true, { timeout: 90000 });
await new Promise((r) => setTimeout(r, 7000));
await page.screenshot({ path: `${SHOT}/pbd-01-fill.png` });
const stat1 = await page.evaluate(async () => {
  const s = window.__APP__.session;
  const snap = await s.world.readSnapshot();
  let nan = 0, minY = 1e9, maxY = -1e9, out = 0, vMax = 0;
  for (let i = 0; i < snap.n; i++) {
    const x = snap.pos[i*2], y = snap.pos[i*2+1];
    if (!Number.isFinite(x+y)) { nan++; continue; }
    minY = Math.min(minY,y); maxY = Math.max(maxY,y);
    vMax = Math.max(vMax, Math.hypot(snap.vel[i*2], snap.vel[i*2+1]));
    if (y < s.geo.yMin || y > s.geo.yMax || Math.abs(x) > s.geo.B+0.3) out++;
  }
  return { simTime: +s.simTime.toFixed(2), fps: Math.round(s.fps), nan, minY:+minY.toFixed(2), maxY:+maxY.toFixed(2), out, vMax:+vMax.toFixed(2), tele: s.telemetry.phase + '/' + s.telemetry.regime + ' mfi=' + s.telemetry.mfi.toFixed(2) };
});
console.log('FILL:', JSON.stringify(stat1));

await page.evaluate(() => window.__APP__.session.openValve());
await new Promise((r) => setTimeout(r, 10000));
await page.screenshot({ path: `${SHOT}/pbd-02-open.png` });
const stat2 = await page.evaluate(async () => {
  const s = window.__APP__.session;
  const snap = await s.world.readSnapshot();
  let nan = 0, minY = 1e9, out = 0;
  for (let i = 0; i < snap.n; i++) {
    const y = snap.pos[i*2+1];
    if (!Number.isFinite(snap.pos[i*2]+y)) { nan++; continue; }
    minY = Math.min(minY,y);
    if (y < s.geo.yMin) out++;
  }
  return { simTime: +s.simTime.toFixed(2), fps: Math.round(s.fps), nan, minY:+minY.toFixed(2), belowGrid: out, exited: s.exited,
    tele: { phase: s.telemetry.phase, regime: s.telemetry.regime, rate: Math.round(s.telemetry.dischargeRate), mfi: +s.telemetry.mfi.toFixed(2), bridge: s.telemetry.bridgeScore, archDur: +s.telemetry.archDuration.toFixed(1) } };
});
console.log('OPEN:', JSON.stringify(stat2));
console.log('ERRORS:', errs.slice(0, 10));
await browser.close();
