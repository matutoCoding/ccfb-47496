import puppeteer from 'puppeteer-core';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const ANGLE = Number(process.env.Angle || 42);
const DOUT = Number(process.env.Dout || 200);
const NN = Number(process.env.N || 100000);
const browser = await puppeteer.launch({
  executablePath: CHROME, headless: true,
  args: ['--enable-unsafe-webgpu', '--no-sandbox', '--disable-gpu-sandbox', '--ignore-gpu-blocklist', '--disable-dev-shm-usage'],
});
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('PAGEERROR', String(e).slice(0, 1000)));
page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE.ERR', m.text().slice(0, 400)); });
await page.goto('http://127.0.0.1:5199/#/materials', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__APP__ && window.__APP__.booted === true, { timeout: 90000 });
await new Promise((r) => setTimeout(r, 2000));
console.log(`arch probe α=${ANGLE} D=${DOUT} bran n=${NN} (contact bond) ...`);
const t0 = Date.now();
const res = await page.evaluate(([a, d, n]) => window.__SMOKE__.sweep([a], n, { outletD: d, materialId: 'mat-bran' }), [ANGLE, DOUT, NN]);
console.log('elapsed', ((Date.now() - t0) / 1000).toFixed(1), 's');
console.log('SUMMARY', JSON.stringify(res));
const detail = await page.evaluate(() => (window.__APP__.sweep || []).map((r) => ({
  arch: r.archOccurred, archTime: r.archTime, broken: r.archBroken, breakTime: r.breakTime,
  regime: r.regime, mfiEnd: r.mfiEnd, drain90: r.drainTime90, avgRate: r.avgRate,
  series: r.series.map((p) => `${p.t}:ex${p.exited}/r${Math.round(p.rate)}/m${p.mfi.toFixed(2)}/b${p.arch ? 1 : 0}`),
})));
for (const d of detail) {
  console.log(`arch=${d.arch}@${d.archTime} broken=${d.broken}(${d.breakTime}) regime=${d.regime} mfi=${d.mfiEnd} drain90=${d.drain90} rate=${d.avgRate}`);
  console.log(d.series.join('  '));
}
await browser.close();
