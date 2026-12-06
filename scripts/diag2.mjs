import puppeteer from 'puppeteer-core';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const browser = await puppeteer.launch({
  executablePath: CHROME, headless: true,
  args: ['--enable-unsafe-webgpu', '--no-sandbox', '--disable-gpu-sandbox', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('PAGEERROR', String(e)));
page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE.ERR', m.text()); });
await page.goto('http://127.0.0.1:5199/#/sim', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__APP__ && window.__APP__.booted === true, { timeout: 90000 });
await new Promise((r) => setTimeout(r, 3000));

for (const k of [undefined, 12000, 30000]) {
  console.log(`\n===== solverTest n=4000 alpha=45 k=${k ?? 'default(42000)'} =====`);
  const res = await page.evaluate((kk) => window.__SMOKE__.solverTest({ n: 4000, alpha: 45, k: kk ?? undefined }), k);
  for (const s of res) console.log(JSON.stringify(s));
}
await browser.close();
