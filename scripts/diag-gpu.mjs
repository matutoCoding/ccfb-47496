import puppeteer from 'puppeteer-core';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: false,
  dumpio: false,
  args: [
    '--enable-unsafe-webgpu',
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--ignore-gpu-blocklist',
    '--enable-features=Vulkan',
  ],
});
console.log('SPAWN ARGS:\n', (browser.process()?.spawnargs ?? []).join('\n  '));
const page = await browser.newPage();
page.on('console', (m) => console.log('[console]', m.text().slice(0, 200)));
await page.goto('chrome://gpu', { waitUntil: 'domcontentloaded', timeout: 30000 }).catch((e) => console.log('goto chrome://gpu failed:', e.message));
await new Promise((r) => setTimeout(r, 2500));
const gpuText = await page.evaluate(() => document.body.innerText).catch((e) => 'eval failed: ' + e.message);
const lines = gpuText.split('\n').filter((l) => /WebGPU|WebGL|Vulkan|Dawn|Graphics Feature|GPU|GL |DAWN|Adapter/i.test(l)).slice(0, 60);
console.log('=== chrome://gpu relevant lines ===');
console.log(lines.join('\n'));
const nav = await page.evaluate(() => ({ gpu: typeof navigator.gpu, ua: navigator.userAgent }));
console.log('=== navigator ===', JSON.stringify(nav));
await browser.close();
process.exit(0);
