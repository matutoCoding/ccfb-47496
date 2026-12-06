import puppeteer from 'puppeteer-core';

const chromePaths = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
];
const exe = chromePaths[0];

const browser = await puppeteer.launch({
  executablePath: exe,
  headless: 'new',
  args: [
    '--enable-unsafe-webgpu',
    '--enable-features=Vulkan',
    '--use-angle=swiftshader',
    '--no-sandbox',
    '--disable-gpu-sandbox',
  ],
});
const page = await browser.newPage();
const result = await page.evaluate(async () => {
  const out = { hasGpu: !!navigator.gpu };
  try {
    const adapter = await navigator.gpu?.requestAdapter();
    out.adapter = !!adapter;
    out.info = adapter?.info ? {
      vendor: adapter.info.vendor,
      architecture: adapter.info.architecture,
      device: adapter.info.device,
      description: adapter.info.description,
    } : null;
    const device = await adapter?.requestDevice();
    out.device = !!device;
    // 试编译一个最简单的 compute shader
    if (device) {
      const m = device.createShaderModule({ code: `
        @compute @workgroup_size(1) fn main() {}
      ` });
      const info = await m.getCompilationInfo();
      out.shaderMessages = info.messages.map((x) => `${x.type}:${x.message}`);
      const buf = device.createBuffer({ size: 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
      out.buffer = buf.size;
    }
  } catch (e) {
    out.error = String(e && e.stack || e);
  }
  return out;
});
console.log(JSON.stringify(result, null, 2));
await browser.close();
