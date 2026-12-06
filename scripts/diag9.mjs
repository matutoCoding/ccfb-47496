import puppeteer from 'puppeteer-core';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const browser = await puppeteer.launch({
  executablePath: CHROME, headless: true,
  args: ['--enable-unsafe-webgpu', '--no-sandbox', '--disable-gpu-sandbox', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('PAGEERROR', String(e).slice(0, 1500)));
page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE.ERR', m.text().slice(0, 800)); });
await page.goto('http://127.0.0.1:5199/#/materials', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__APP__ && window.__APP__.booted === true, { timeout: 90000 });
await new Promise((r) => setTimeout(r, 2000));
console.log('running sweep [42,55,68] n=20000 (PBD+CCD+thickwall) ...');
const t0 = Date.now();
const res = await page.evaluate(() => window.__SMOKE__.sweep([42, 55, 68], 20000));
console.log('elapsed', ((Date.now() - t0) / 1000).toFixed(1), 's');
for (const r of res) {
  console.log(JSON.stringify(r));
}
// 打印每个角度的时间序列关键点
const detail = await page.evaluate(async () => {
  const app = window.__APP__;
  return (app.sweep || []).map((r) => ({
    alpha: r.silo.alpha, label: r.label,
    series: r.series.map((p) => ({ t: p.t, ex: p.exited, rate: Math.round(p.rate), mfi: p.mfi, stag: p.stagnant, arch: p.arch })),
  }));
});
for (const d of detail) {
  console.log(`\n--- α=${d.alpha} series ---`);
  for (const p of d.series) console.log(JSON.stringify(p));
}
await browser.close();
