// 200k 颗粒 FPS 专项复测：加载仿真页 → 等装料完成 → 开阀 → 采样 FPS
// 用法：node scripts/fps-check.mjs [headless|headed]
import puppeteer from 'puppeteer-core';

const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const HEADLESS = (process.argv[2] ?? 'headless') !== 'headed';
const vulkan = process.env.VULKAN === '1';
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: HEADLESS,
  args: [
    '--enable-unsafe-webgpu', '--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage',
    '--ignore-gpu-blocklist', ...(vulkan ? ['--enable-features=Vulkan'] : []),
  ],
  defaultViewport: { width: 1440, height: 900 },
});
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto('http://127.0.0.1:5173/#/sim', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => window.__SIM__ && window.__SIM__.getLive()?.phase === 'ready', { timeout: 150000, polling: 1000 });
console.log('loading complete');
await new Promise((r) => setTimeout(r, 2000));
await page.evaluate(() => window.__SIM__.control('discharge'));
await new Promise((r) => setTimeout(r, 3000));
const samples = [];
const lives = [];
for (let i = 0; i < 24; i++) {
  const s = await page.evaluate(() => ({ fps: window.__SIM__.fps, live: window.__SIM__.getLive() }));
  samples.push(s.fps); lives.push(s.live);
  await new Promise((r) => setTimeout(r, 500));
}
const valid = samples.filter((f) => f > 0);
console.log('FPS samples:', samples.join(','));
console.log(`AVG ${(valid.reduce((a, b) => a + b, 0) / valid.length).toFixed(1)}  MIN ${Math.min(...valid)}  MAX ${Math.max(...valid)}`);
const last = lives[lives.length - 1];
console.log('last live:', JSON.stringify({ phase: last.phase, fps: last.fps, pct: +last.dischargedPct.toFixed(3), rate: last.rateKgS, regime: last.regime, arch: last.archEpisodes, backend: last.gpuBackend }));
await page.screenshot({ path: `shots/fps-200k-${HEADLESS ? 'headless' : 'headed'}.png` });
await browser.close();
process.exit(0);
