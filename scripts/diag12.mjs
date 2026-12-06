import puppeteer from 'puppeteer-core';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const browser = await puppeteer.launch({
  executablePath: CHROME, headless: true,
  args: ['--enable-unsafe-webgpu', '--no-sandbox', '--disable-gpu-sandbox', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('PAGEERROR', String(e).slice(0, 800)));
await page.goto('http://127.0.0.1:5199/#/sim', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__APP__ && window.__APP__.booted === true, { timeout: 90000 });
await new Promise((r) => setTimeout(r, 6000));
const report = await page.evaluate(async () => {
  const s = window.__APP__.session;
  s.setPaused(true);
  await new Promise((r) => setTimeout(r, 300));
  const snap = await s.world.readSnapshot();
  const g = s.geo;
  const layerBelow = new Array(8).fill(0);
  const layerTotal = new Array(8).fill(0);
  let belowGate = 0, inChute = 0, inBin = 0, insideCone = 0, aboveCone = 0;
  let minY = 1e9;
  for (let i = 0; i < snap.n; i++) {
    const x = snap.pos[i*2], y = snap.pos[i*2+1];
    const layer = Math.round(snap.aux[i*4+2]);
    layerTotal[layer]++;
    minY = Math.min(minY, y);
    if (y < 0) { belowGate++; layerBelow[layer]++; }
    if (y < 0 && y > -0.42) inChute++;
    if (y <= -0.42) inBin++;
    if (y >= 0 && y <= g.Hc && Math.abs(x) <= g.a + (g.B-g.a)*(y/g.Hc) + 0.05) insideCone++;
    if (y > g.Hc) aboveCone++;
  }
  return { simTime: +s.simTime.toFixed(2), valve: s.valveOpen, belowGate, inChute, inBin, insideCone, aboveCone, minY: +minY.toFixed(2), layerBelow, layerTotal, gateWalls: s.geo.walls.filter(w=>w.kind==='gate').map(w=>[w.ax,w.ay,w.bx,w.by]) };
});
console.log(JSON.stringify(report, null, 2));
await browser.close();
