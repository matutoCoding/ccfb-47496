// 驱动 valve-test.html 物理试验台并打印 JSON 报告
import puppeteer from 'puppeteer-core';

const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const qs = process.argv.slice(2).join('&');
const url = `http://127.0.0.1:5173/valve-test.html${qs ? `?${qs}` : ''}`;
console.log('URL:', url);

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: process.env.HEADLESS !== '0',
  args: ['--enable-unsafe-webgpu', '--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--ignore-gpu-blocklist', ...(process.env.VULKAN === '1' ? ['--enable-features=Vulkan'] : [])],
  defaultViewport: { width: 1200, height: 800 },
});
const page = await browser.newPage();
page.on('console', (m) => { if (m.type() === 'error') console.log('[page-console.error]', m.text().slice(0, 600)); });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });

const deadline = Date.now() + 180000;
let reportText = null;
while (Date.now() < deadline) {
  await new Promise((r) => setTimeout(r, 1000));
  const title = await page.title();
  if (title === 'VALVE_TEST_DONE') {
    reportText = await page.$eval('#report', (el) => el.textContent);
    break;
  }
}
if (!reportText) {
  console.log('TIMEOUT waiting for harness');
  await page.screenshot({ path: 'shots/valve-timeout.png' }).catch(() => {});
} else {
  try {
    const r = JSON.parse(reportText);
    console.log(JSON.stringify(r, null, 2));
  } catch {
    console.log(reportText);
  }
}
await browser.close();
process.exit(0);
