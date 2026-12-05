// 从 src/sim/shaders.ts 抽取 WGSL 源码，交给本机 Chrome 的 WebGPU 编译器校验，输出精确错误
import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';

const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const src = readFileSync(new URL('../src/sim/shaders.ts', import.meta.url), 'utf8');

function extract(name) {
  const marker = `export const ${name}`;
  const i = src.indexOf(marker);
  if (i < 0) throw new Error('marker not found: ' + name);
  const start = src.indexOf('`', i) + 1;
  const end = src.indexOf('`;', start);
  return src.slice(start, end);
}
const shaders = {
  COMPUTE: extract('COMPUTE_WGSL'),
  PARTICLE: extract('PARTICLE_RENDER_WGSL'),
  MESH: extract('MESH_RENDER_WGSL'),
};
console.log('extracted lengths:', Object.fromEntries(Object.entries(shaders).map(([k, v]) => [k, v.length])));

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: true,
  args: ['--enable-unsafe-webgpu', '--no-sandbox', '--disable-setuid-sandbox', '--ignore-gpu-blocklist', '--enable-features=Vulkan'],
});
const page = await browser.newPage();
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'domcontentloaded' }).catch(() => {});
const report = await page.evaluate(async (shaders) => {
  const adapter = await navigator.gpu.requestAdapter();
  const device = await adapter.requestDevice();
  const out = {};
  for (const [name, code] of Object.entries(shaders)) {
    const mod = device.createShaderModule({ code, label: name });
    const info = await mod.getCompilationInfo();
    out[name] = info.messages.map((m) => ({ type: m.type, line: m.lineNum, col: m.linePos, msg: m.message }));
  }
  return out;
}, shaders);

for (const [name, msgs] of Object.entries(report)) {
  const errs = msgs.filter((m) => m.type === 'error');
  console.log(`\n===== ${name}: ${errs.length} errors / ${msgs.length} messages =====`);
  for (const m of msgs.slice(0, 30)) {
    console.log(`[${m.type}] line ${m.line}:${m.col} ${m.msg.split('\n').slice(0, 6).join(' | ')}`);
  }
}
await browser.close();
process.exit(Object.values(report).some((m) => m.some((x) => x.type === 'error')) ? 1 : 0);
