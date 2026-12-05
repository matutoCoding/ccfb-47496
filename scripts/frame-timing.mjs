import puppeteer from 'puppeteer-core';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const browser = await puppeteer.launch({
  executablePath: CHROME, headless: true,
  args: ['--enable-unsafe-webgpu', '--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--ignore-gpu-blocklist', '--enable-features=Vulkan'],
  defaultViewport: { width: 1440, height: 900 },
});
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto('http://127.0.0.1:5173/#/sim', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__SIM__?.getLive()?.phase === 'ready', { timeout: 150000, polling: 1000 });
console.log('ready');
await new Promise((r) => setTimeout(r, 2000));
await page.evaluate(() => window.__SIM__.control('discharge'));
await new Promise((r) => setTimeout(r, 8000));
const t = await page.evaluate(() => {
  const f = window.__FRAME_TIMING__;
  const iv = f.intervals;
  const sorted = [...iv].sort((a, b) => a - b);
  const p = (q) => sorted[Math.floor(sorted.length * q)];
  return { stepMs: +f.stepMs.toFixed(2), renderMs: +f.renderMs.toFixed(2), spawnMs: +f.spawnMs.toFixed(2), frameMs: +f.frameMs.toFixed(2), intervalP50: p(0.5), intervalP90: p(0.9), intervalMin: sorted[0], intervalMax: sorted[sorted.length - 1], fps: window.__SIM__.fps, adaptiveSteps: f.adaptiveSteps, intervalEmaMs: f.intervalEmaMs };
});
console.log('FRAME TIMING:', JSON.stringify(t, null, 2));
await browser.close();
process.exit(0);
