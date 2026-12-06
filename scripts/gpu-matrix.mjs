import puppeteer from 'puppeteer-core';

const browsers = [
  ['chrome', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'],
  ['edge', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'],
];
const argSets = [
  ['minimal', ['--enable-unsafe-webgpu', '--no-sandbox']],
  ['swift', ['--enable-unsafe-webgpu', '--no-sandbox', '--enable-features=Vulkan', '--use-angle=swiftshader', '--disable-gpu-sandbox']],
  ['gpu', ['--enable-unsafe-webgpu', '--no-sandbox', '--disable-gpu-sandbox', '--ignore-gpu-blocklist']],
];

for (const [bname, exe] of browsers) {
  for (const [aname, args] of argSets) {
    let browser;
    try {
      browser = await puppeteer.launch({ executablePath: exe, headless: true, args });
      const page = await browser.newPage();
      const r = await page.evaluate(async () => {
        const out = { gpu: !!navigator.gpu };
        if (navigator.gpu) {
          try {
            const ad = await navigator.gpu.requestAdapter();
            out.adapter = !!ad;
            if (ad) {
              const dev = await ad.requestDevice();
              out.device = !!dev;
            }
          } catch (e) { out.err = String(e); }
        }
        return out;
      });
      console.log(`${bname}/${aname}:`, JSON.stringify(r));
    } catch (e) {
      console.log(`${bname}/${aname}: LAUNCH FAIL ${String(e).slice(0, 160)}`);
    } finally {
      await browser?.close().catch(() => {});
    }
  }
}
