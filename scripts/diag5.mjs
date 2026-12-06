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
await new Promise((r) => setTimeout(r, 2500));

const variants = [
  { name: 'default K42k D150', opts: { n: 4000, alpha: 45 } },
  { name: 'soft K6k D300', opts: { n: 4000, alpha: 45, k: 6000, dDamp: 300 } },
  { name: 'stiff-damped K42k D600', opts: { n: 4000, alpha: 45, dDamp: 600 } },
  { name: 'very-soft K2k D200', opts: { n: 4000, alpha: 45, k: 2000, dDamp: 200 } },
];
for (const v of variants) {
  const res = await page.evaluate((o) => window.__SMOKE__.solverTest(o), v.opts);
  const early = res.slice(0, 10).map((s) => `${s.label}:sp${s.maxSp}/y${s.minY}/out${s.outside}`);
  console.log(`\n== ${v.name} ==`);
  console.log(early.join('\n'));
}
await browser.close();
