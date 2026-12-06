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

const tests = [
  ['gate-closed default', { n: 4000, alpha: 45 }],
  ['gate-open during settle', { n: 4000, alpha: 45, settleOpen: true }],
];
for (const [name, opts] of tests) {
  console.log(`\n===== ${name} =====`);
  const res = await page.evaluate((o) => window.__SMOKE__.solverTest(o), opts);
  for (const s of res) console.log(JSON.stringify(s));
}
await browser.close();
