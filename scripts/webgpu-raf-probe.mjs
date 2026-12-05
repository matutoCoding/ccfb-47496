// 隔离测试：WebGPU 画布 + rAF 清屏循环的帧率（可叠加每帧重型 compute）
import puppeteer from 'puppeteer-core';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const heavy = process.argv[2] === 'heavy';
const browser = await puppeteer.launch({
  executablePath: CHROME, headless: true,
  args: ['--enable-unsafe-webgpu', '--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--ignore-gpu-blocklist', '--enable-features=Vulkan'],
  defaultViewport: { width: 1440, height: 900 },
});
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto('http://127.0.0.1:5173/__raf_probe_origin__', { waitUntil: 'domcontentloaded' }).catch(() => {});
await page.setContent(`<!doctype html><html><body style="margin:0"><canvas id="c" style="width:1440px;height:900px"></canvas></body></html>`);
const res = await page.evaluate(async (heavy) => {
  const canvas = document.getElementById('c');
  const ctx = canvas.getContext('webgpu');
  if (!navigator.gpu || !ctx) return { ok: false, reason: 'no webgpu' };
  const adapter = await navigator.gpu.requestAdapter();
  const device = await adapter.requestDevice();
  const format = navigator.gpu.getPreferredCanvasFormat();
  ctx.configure({ device, format, alphaMode: 'opaque' });
  canvas.width = 1440; canvas.height = 900;
  // 重型 compute：200k 粒子 × 27 邻域的合成开销（简单算术循环）
  const N = 200000;
  const buf = device.createBuffer({ size: N * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const code = heavy ? `
    struct U { a: u32 }
    @group(0) @binding(0) var<storage, read_write> data: array<vec4<f32>>;
    @compute @workgroup_size(256) fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
      var x = data[gid.x];
      for (var i = 0u; i < 60u; i = i + 1u) { x = x + vec4<f32>(sin(f32(i)+x.x), cos(f32(i)+x.y), x.z*0.999, x.w+0.001); }
      data[gid.x] = x;
    }` : null;
  let pipe = null, bg = null;
  if (heavy) {
    const mod = device.createShaderModule({ code });
    const layout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } }] });
    bg = device.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: buf } }] });
    pipe = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }), compute: { module: mod, entryPoint: 'main' } });
  }
  let frames = 0; const intervals = []; let last = performance.now();
  await new Promise((resolve) => {
    function tick(now) {
      intervals.push(now - last); last = now; frames++;
      const enc = device.createCommandEncoder();
      if (heavy && frames % 1 === 0) {
        const cp = enc.beginComputePass();
        cp.setPipeline(pipe); cp.setBindGroup(0, bg); cp.dispatchWorkgroups(Math.ceil(N / 256)); cp.end();
      }
      const view = ctx.getCurrentTexture().createView();
      const rp = enc.beginRenderPass({ colorAttachments: [{ view, clearValue: { r: 0.05, g: 0.08, b: 0.12, a: 1 }, loadOp: 'clear', storeOp: 'store' }] });
      rp.end();
      device.queue.submit([enc.finish()]);
      if (frames < 600) requestAnimationFrame(tick); else resolve();
    }
    requestAnimationFrame(tick);
  });
  intervals.sort((a, b) => a - b);
  return { ok: true, heavy, fps: +(frames / 10).toFixed(1), p50: intervals[300].toFixed(1), p90: intervals[540].toFixed(1), min: intervals[0].toFixed(1), max: intervals[599].toFixed(1), backend: adapter.info?.vendor };
}, heavy);
console.log('WEBGPU RAF PROBE', JSON.stringify(res));
await browser.close();
process.exit(0);
