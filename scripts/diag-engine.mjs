import puppeteer from 'puppeteer-core';

const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  dumpio: true,
  args: ['--enable-unsafe-webgpu', '--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--ignore-gpu-blocklist', '--enable-features=Vulkan'],
  defaultViewport: { width: 1440, height: 900 },
});
const page = await browser.newPage();
const pageLogs = [];
page.on('console', (m) => pageLogs.push(`[${m.type()}] ${m.text().slice(0, 800)}`));
page.on('pageerror', (e) => pageLogs.push(`[pageerror] ${e.stack || e.message}`));
await page.goto('http://127.0.0.1:5173/#/sim', { waitUntil: 'networkidle0', timeout: 60000 });
await new Promise((r) => setTimeout(r, 10000));

let diag;
try {
  diag = await page.evaluate(async () => {
  const e = window.__ENGINE__;
  if (!e) return { hasEngine: false, sim: !!window.__SIM__ };
  const out = { hasEngine: true, count: e.count, cur: e.cur, hasContext: !!e.context, backend: e.gpuBackend };
  // 抓取校验错误
  e.device.pushErrorScope('validation');
  e.analyzeOnce();
  await new Promise((r) => setTimeout(r, 400));
  const validationErr = await e.device.popErrorScope();
  out.validationErr = validationErr?.message ?? null;
  // 直接回读统计
  const stats = await e.readStats();
  let nonzero = 0, sample = [];
  for (let i = 0; i < e.count; i++) {
    const y = stats[i * 4 + 1];
    if (Math.abs(y) > 1e-6) nonzero++;
    if (i < 5) sample.push(Array.from(stats.slice(i * 4, i * 4 + 4)));
  }
  out.statNonzero = nonzero;
  out.statSample = sample;
  // 检查状态缓冲（通过 readStats 之外无法 map；用引擎内 device 做 copy 到新 readback 太重，跳过）
  return out;
  });
} catch (e) {
  console.log('EVAL FAILED:', e.message);
}
console.log('DIAG:', JSON.stringify(diag ?? null, null, 2));
console.log('=== PAGE LOGS ===');
console.log(pageLogs.join('\n').slice(-8000));
await page.screenshot({ path: 'shots/diag-sim.png' }).catch(() => {});
await browser.close();
process.exit(0);
