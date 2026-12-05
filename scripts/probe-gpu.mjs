// 早期探针：验证 puppeteer-core + 本机 Chrome 下 WebGPU 计算可用（多种启动配置）
import puppeteer from 'puppeteer-core';

const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const CONFIGS = [
  {
    name: 'headless-d3d',
    headless: true,
    args: ['--enable-unsafe-webgpu', '--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--ignore-gpu-blocklist'],
  },
  {
    name: 'headless-swiftshader',
    headless: true,
    args: ['--enable-unsafe-webgpu', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--use-gl=angle', '--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--ignore-gpu-blocklist'],
  },
  {
    name: 'headed',
    headless: false,
    args: ['--enable-unsafe-webgpu', '--enable-unsafe-swiftshader', '--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--ignore-gpu-blocklist'],
  },
];

async function tryConfig(cfg) {
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: cfg.headless,
    args: cfg.args,
    defaultViewport: { width: 1280, height: 800 },
  });
  const page = await browser.newPage();
  const logs = [];
  page.on('console', (m) => logs.push(`[console.${m.type()}] ${m.text().slice(0, 200)}`));
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
  await page.goto('about:blank');
  const result = await page.evaluate(async () => {
    try {
      if (!navigator.gpu) return { ok: false, stage: 'no-navigator-gpu', ua: navigator.userAgent };
      const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
      if (!adapter) return { ok: false, stage: 'no-adapter' };
      const info = adapter.info;
      const device = await adapter.requestDevice();
      const wgsl = `
        @group(0) @binding(0) var<storage, read_write> out: array<u32>;
        @compute @workgroup_size(64) fn main(@builtin(global_invocation_id) gid: vec3<u32>) { out[gid.x] = gid.x * 7u; }`;
      const mod = device.createShaderModule({ code: wgsl });
      const compile = await mod.getCompilationInfo();
      const errors = compile.messages.filter((m) => m.type === 'error');
      if (errors.length) return { ok: false, stage: 'wgsl-compile', errors: errors.map((e) => e.message) };
      const buf = device.createBuffer({ size: 64 * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
      const readback = device.createBuffer({ size: 64 * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
      const layout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } }] });
      const bg = device.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer: buf } }] });
      const pipe = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }), compute: { module: mod, entryPoint: 'main' } });
      const enc = device.createCommandEncoder();
      const pass = enc.beginComputePass();
      pass.setPipeline(pipe); pass.setBindGroup(0, bg); pass.dispatchWorkgroups(1); pass.end();
      enc.copyBufferToBuffer(buf, 0, readback, 0, 64 * 4);
      device.queue.submit([enc.finish()]);
      await readback.mapAsync(GPUMapMode.READ);
      const arr = new Uint32Array(readback.getMappedRange());
      const sample = [arr[0], arr[1], arr[63]];
      readback.unmap();
      return { ok: true, backend: info?.description || info?.vendor || 'unknown', sample };
    } catch (e) {
      return { ok: false, stage: 'exception', error: String(e && e.stack || e) };
    }
  });
  await browser.close();
  return { cfg: cfg.name, result, logs: logs.slice(0, 10) };
}

for (const cfg of CONFIGS) {
  try {
    const out = await tryConfig(cfg);
    console.log(`=== ${out.cfg} ===`);
    console.log(JSON.stringify(out.result, null, 2));
    if (out.logs.length) console.log(out.logs.join('\n'));
    if (out.result.ok) { console.log(`\n>>> CONFIG ${cfg.name} WORKS`); process.exit(0); }
  } catch (e) {
    console.log(`=== ${cfg.name} LAUNCH FAILED ===`, String(e).slice(0, 500));
  }
}
process.exit(1);
