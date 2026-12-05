import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';

const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE = process.env.BASE || 'http://127.0.0.1:5173';
const HEADLESS = process.env.HEADLESS !== '0';
mkdirSync('shots', { recursive: true });

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: HEADLESS,
  args: [
    '--enable-unsafe-webgpu',
    '--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage',
    '--ignore-gpu-blocklist',
    '--enable-features=Vulkan',
  ],
  defaultViewport: { width: 1440, height: 900, deviceScaleFactor: 1 },
});
const page = await browser.newPage();
const logs = [];
page.on('console', (m) => { const t = m.type(); if (t === 'error' || t === 'warning' || t === 'log') logs.push(`[${t}] ${m.text().slice(0, 500)}`); });
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.stack || e.message}`));

await page.goto(`${BASE}/#/sim`, { waitUntil: 'networkidle0', timeout: 60000 }).catch((e) => console.log('goto warn:', e.message));
await new Promise((r) => setTimeout(r, 12000));

const state = await page.evaluate(() => ({
  gpu: typeof navigator.gpu,
  ready: !!window.__SILO_READY__,
  sim: !!window.__SIM__,
  fps: window.__SIM__?.fps ?? null,
  live: window.__SIM__?.getLive?.() ?? null,
  bootError: document.querySelector('.boot-error')?.innerText ?? null,
  bodyHasCanvas: !!document.querySelector('.sim-canvas'),
  canvasSize: (() => { const c = document.querySelector('.sim-canvas'); return c ? [c.width, c.height] : null; })(),
}));
console.log('STATE:', JSON.stringify(state, null, 2));
console.log('--- LOGS (last 40) ---');
console.log(logs.slice(-40).join('\n'));
await page.screenshot({ path: 'shots/quick-sim.png' });
console.log('screenshot -> shots/quick-sim.png');
await browser.close();
process.exit(0);
