import puppeteer from 'puppeteer-core';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const headless = process.argv[2] !== 'headed';
const browser = await puppeteer.launch({
  executablePath: CHROME, headless,
  args: ['--enable-unsafe-webgpu', '--no-sandbox', '--ignore-gpu-blocklist', '--enable-features=Vulkan'],
  defaultViewport: { width: 1440, height: 900 },
});
const page = await browser.newPage();
await page.goto('about:blank');
const rate = await page.evaluate(async () => {
  let frames = 0;
  const t0 = performance.now();
  await new Promise((resolve) => {
    function tick() { frames++; if (performance.now() - t0 < 5000) requestAnimationFrame(tick); else resolve(); }
    requestAnimationFrame(tick);
  });
  return { frames, fps: +(frames / 5).toFixed(1), hidden: document.hidden, vis: document.visibilityState };
});
console.log('RAF BASELINE', headless ? 'headless' : 'headed', JSON.stringify(rate));
await browser.close();
process.exit(0);
