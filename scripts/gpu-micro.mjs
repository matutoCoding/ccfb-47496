// WebGPU 基线微基准：200k 线程平凡内核，60 次派发 + 同步，测单次派发成本与适配器信息
import puppeteer from 'puppeteer-core';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const browser = await puppeteer.launch({
  executablePath: CHROME, headless: true,
  args: ['--enable-unsafe-webgpu', '--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--ignore-gpu-blocklist'],
  defaultViewport: { width: 800, height: 600 },
});
const page = await browser.newPage();
await page.goto('http://127.0.0.1:5173/__gpu_micro__', { waitUntil: 'domcontentloaded' }).catch(() => {});
await page.setContent('<html><body></body></html>');
const res = await page.evaluate(async () => {
  const adapter = await navigator.gpu.requestAdapter();
  const info = adapter.info ? { vendor: adapter.info.vendor, architecture: adapter.info.architecture, device: adapter.info.device, description: adapter.info.description } : null;
  const device = await adapter.requestDevice();
  const N = 200000;
  const buf = device.createBuffer({ size: N * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
  const rb = device.createBuffer({ size: 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const code = `
    @group(0) @binding(0) var<storage, read_write> data: array<vec4<f32>>;
    @compute @workgroup_size(256) fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
      let i = gid.x;
      data[i] = vec4<f32>(f32(i), 1.0, 2.0, 3.0);
    }`;
  const mod = device.createShaderModule({ code });
  const layout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } }] });
  const bg = device.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: buf } }] });
  const pipe = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }), compute: { module: mod, entryPoint: 'main' } });
  const dispatch = () => {
    const enc = device.createCommandEncoder();
    const cp = enc.beginComputePass();
    cp.setPipeline(pipe); cp.setBindGroup(0, bg); cp.dispatchWorkgroups(Math.ceil(N / 256)); cp.end();
    device.queue.submit([enc.finish()]);
  };
  for (let i = 0; i < 5; i++) dispatch();
  // 同步排空
  let enc = device.createCommandEncoder(); enc.copyBufferToBuffer(buf, 0, rb, 0, 16); device.queue.submit([enc.finish()]);
  await rb.mapAsync(GPUMapMode.READ); rb.unmap();
  const STEPS = 60;
  const t0 = performance.now();
  for (let i = 0; i < STEPS; i++) dispatch();
  enc = device.createCommandEncoder(); enc.copyBufferToBuffer(buf, 0, rb, 0, 16); device.queue.submit([enc.finish()]);
  await rb.mapAsync(GPUMapMode.READ); rb.unmap();
  const wall = performance.now() - t0;
  return { info, msPerDispatch: +(wall / STEPS).toFixed(2), perSec: Math.round(STEPS / wall * 1000) };
}, {});
console.log('GPU MICRO', JSON.stringify(res, null, 2));
await browser.close();
process.exit(0);
