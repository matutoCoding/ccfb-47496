// 最小帧节拍探针：mode = raf(无WebGPU) | idle(有WebGPU画布不提交) | clear(每帧清屏提交)
import puppeteer from 'puppeteer-core';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const mode = process.argv[2] ?? 'clear';
const browser = await puppeteer.launch({
  executablePath: CHROME, headless: (process.argv[3] === "headed" ? false : true),
  args: ['--enable-unsafe-webgpu', '--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--ignore-gpu-blocklist', '--enable-features=Vulkan'],
  defaultViewport: { width: 1440, height: 900 },
});
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto('http://127.0.0.1:5173/__raf_probe__', { waitUntil: 'domcontentloaded' }).catch(() => {});
await page.setContent(`<!doctype html><html><body style="margin:0"><canvas id="c" style="width:1440px;height:900px"></canvas></body></html>`);
const res = await page.evaluate(async (mode) => {
  const FRAMES = 180;
  const canvas = document.getElementById('c');
  let device = null, ctx = null;
  if (mode !== 'raf') {
    if (!navigator.gpu) return { ok: false, reason: 'no gpu' };
    const adapter = await navigator.gpu.requestAdapter();
    device = await adapter.requestDevice();
    ctx = canvas.getContext('webgpu');
    ctx.configure({ device, format: navigator.gpu.getPreferredCanvasFormat(), alphaMode: 'opaque' });
    canvas.width = 1440; canvas.height = 900;
  }
  await new Promise((r) => setTimeout(r, 500));
  const t0 = performance.now();
  await new Promise((resolve) => {
    let n = 0;
    function tick() {
      n++;
      if (mode === 'clear') {
        const enc = device.createCommandEncoder();
        const view = ctx.getCurrentTexture().createView();
        const rp = enc.beginRenderPass({ colorAttachments: [{ view, clearValue: { r: 0.05, g: 0.08, b: 0.12, a: 1 }, loadOp: 'clear', storeOp: 'store' }] });
        rp.end();
        device.queue.submit([enc.finish()]);
      }
      if (n < FRAMES) requestAnimationFrame(tick); else resolve();
    }
    requestAnimationFrame(tick);
  });
  const elapsed = performance.now() - t0;
  return { ok: true, mode, frames: FRAMES, elapsedMs: Math.round(elapsed), fps: +(FRAMES / (elapsed / 1000)).toFixed(1), backend: device ? (await navigator.gpu.requestAdapter())?.info?.vendor : null };
}, mode);
console.log('RAF-PROBE', JSON.stringify(res));
await browser.close();
process.exit(0);
