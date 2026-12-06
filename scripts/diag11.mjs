import puppeteer from 'puppeteer-core';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const browser = await puppeteer.launch({
  executablePath: CHROME, headless: true,
  args: ['--enable-unsafe-webgpu', '--no-sandbox', '--disable-gpu-sandbox', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('PAGEERROR', String(e).slice(0, 1200)));
page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE.ERR', m.text().slice(0, 500)); });
await page.goto('http://127.0.0.1:5199/#/materials', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__APP__ && window.__APP__.booted === true, { timeout: 90000 });
await new Promise((r) => setTimeout(r, 2000));
const ANGLES = [40, 48, 56, 64, 72];
console.log(`strong-trend sweep ${ANGLES} n=150000 D=220 bran ...`);
const t0 = Date.now();
const res = await page.evaluate(([a, n]) => window.__SMOKE__.sweep(a, n, { outletD: 220, materialId: 'mat-bran' }), [ANGLES, 150000]);
console.log('elapsed', ((Date.now() - t0) / 1000).toFixed(1), 's');
for (const r of res) console.log('SUMMARY', JSON.stringify(r));
const detail = await page.evaluate(() => (window.__APP__.sweep || []).map((r) => ({
  alpha: r.silo.alpha, arch: r.archOccurred, archTime: r.archTime, broken: r.archBroken, breakTime: r.breakTime,
  regime: r.regime, mfiEnd: r.mfiEnd, stagEnd: r.stagnantEnd, drain90: r.drainTime90, avgRate: r.avgRate,
  series: r.series.map((p) => `${p.t}:ex${p.exited}/r${Math.round(p.rate)}/m${p.mfi.toFixed(2)}/s${p.stagnant.toFixed(2)}${p.arch ? '/ARCH' : ''}`),
})));
for (const d of detail) {
  console.log(`\n--- α=${d.alpha} arch=${d.arch}@${d.archTime} broken=${d.broken}(${d.breakTime}) regime=${d.regime} mfi=${d.mfiEnd} stag=${d.stagEnd} drain90=${d.drain90} rate=${d.avgRate}`);
  console.log(d.series.join('  '));
}
await browser.close();
