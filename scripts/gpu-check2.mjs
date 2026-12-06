import puppeteer from 'puppeteer-core';
const exe = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const browser = await puppeteer.launch({
  executablePath: exe, headless: true,
  args: ['--enable-unsafe-webgpu', '--no-sandbox', '--disable-gpu-sandbox'],
});
const page = await browser.newPage();
const logs = [];
page.on('console', (m) => logs.push(`[console] ${m.text()}`));
await page.goto('https://example.com', { waitUntil: 'domcontentloaded', timeout: 30000 });
const r = await page.evaluate(async () => {
  const out = {
    url: location.href,
    secure: window.isSecureContext,
    ua: navigator.userAgent,
    gpuType: typeof navigator.gpu,
    wgsl: typeof window.GPUDevice,
  };
  if (navigator.gpu) {
    try {
      const ad = await navigator.gpu.requestAdapter();
      out.adapter = !!ad;
      if (ad) {
        out.info = { vendor: ad.info?.vendor, device: ad.info?.device, desc: ad.info?.description };
        const dev = await ad.requestDevice();
        out.device = !!dev;
        const m = dev.createShaderModule({ code: '@compute @workgroup_size(1) fn m(){}' });
        const ci = await m.getCompilationInfo();
        out.msgs = ci.messages.map((x) => `${x.type}:${x.message}`);
      }
    } catch (e) { out.err = String(e); }
  }
  return out;
});
console.log(JSON.stringify(r, null, 2));
console.log(logs.join('\n'));
await browser.close();
