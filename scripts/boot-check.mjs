import puppeteer from 'puppeteer-core';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const browser = await puppeteer.launch({
  executablePath: CHROME, headless: true,
  args: ['--enable-unsafe-webgpu', '--no-sandbox', '--disable-gpu-sandbox', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('PAGEERROR:', String(e).slice(0, 2000)));
page.on('console', (m) => { const t = m.text(); if (m.type() === 'error' || /WGSL|shader|Compilation/i.test(t)) console.log('CONSOLE[' + m.type() + ']:', t.slice(0, 2000)); });
await page.goto('http://127.0.0.1:5199/#/sim', { waitUntil: 'domcontentloaded' });
await new Promise((r) => setTimeout(r, 25000));
const info = await page.evaluate(() => ({
  hasApp: !!window.__APP__,
  booted: window.__APP__?.booted,
  bootError: window.__APP__?.bootError,
  bodyText: document.body.innerText.slice(0, 600),
}));
console.log('INFO:', JSON.stringify(info, null, 2));
await browser.close();
