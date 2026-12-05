// 页面 3：卸料仿真 —— WebGPU 实时视口 + 装料堆积 + 开阀卸料 + 流型着色 + 起拱识别 + 助流控制
import type { AppContext } from '../app/context';
import type { AidDevice, DischargeSample, LiveStats, RunMetrics, SimEvent } from '../core/types';
import { h, icon, toast, regimeBadge, drawLineChart, fmtTime, type Child } from '../app/ui';
import { Simulation } from '../sim/engine';
import { OrbitCamera } from '../render/camera';
import { buildGeometry, buildTuning, PHYS_DT, massFlowScore } from '../sim/geometry';
import { reduceStats, buildSection, ArchMonitor } from '../sim/analysis';
import { materialById, siloById } from '../core/seed';

type Phase = 'boot' | 'loading' | 'ready' | 'discharging' | 'done';

interface SimController {
  fps: number;
  getLive: () => LiveStats | null;
  whenReady: Promise<void>;
  control: (action: 'load' | 'discharge' | 'pause' | 'resume' | 'reset' | 'fireCannon' | 'toggleVibrator') => void;
}

declare global {
  interface Window { __SIM__?: SimController }
}

export function renderPage(ctx: AppContext, root: HTMLElement): () => void {
  root.replaceChildren();
  const sel = ctx.selection;

  // ---------- 布局骨架 ----------
  const phaseBadgeHost = h('span', { class: 'hud-badge' }, h('span', { class: 'badge badge-unknown' }, h('span', { class: 'badge-dot' }), '初始化'));
  const regimeHost = h('span', { class: 'hud-badge' }, regimeBadge('unknown'));
  const fpsHost = h('span', { class: 'hud-fps' }, '— FPS');
  const backendHost = h('span', { class: 'hud-backend' }, 'WebGPU');
  const archBanner = h('div', { class: 'arch-banner', hidden: true },
    icon('warning', 18), h('span', null, '检测到出口起拱：料拱自持、出料停滞 —— 请启动空气炮 / 振动器'));

  const viewport = h('div', { class: 'sim-viewport' },
    h('div', { class: 'hud hud-top-left' }, phaseBadgeHost, regimeHost),
    h('div', { class: 'hud hud-top-right' }, fpsHost, backendHost),
    archBanner,
    h('div', { class: 'hud hud-bottom-left' }, '左键拖拽旋转 · 滚轮缩放 · 右键/Shift 拖拽平移'),
    h('div', { class: 'hud hud-bottom-right' },
      h('div', { class: 'seg' }, segBtn('速度着色', 0), segBtn('流型分区', 1), segBtn('接触应力', 2)),
      h('button', { class: 'icon-btn hud-btn', title: '重置视角', onClick: () => cameraRef.current?.reset(geoRef.current?.targetY ?? 2) }, icon('camera', 16)),
    ),
    h('div', { class: 'viewport-boot', id: 'viewport-boot' },
      h('div', { class: 'boot-ring' }), h('div', null, '正在初始化 WebGPU 离散元引擎…')),
  );

  function segBtn(label: string, mode: number): HTMLButtonElement {
    const isActive = sel.colorMode === mode;
    const b = h('button', { class: `seg-btn${isActive ? ' active' : ''}`, 'data-mode': String(mode) }, label) as HTMLButtonElement;
    b.addEventListener('click', () => {
      sel.colorMode = mode as 0 | 1 | 2;
      ctx.persistSelection();
      engineRef.current?.setColorMode(mode as 0 | 1 | 2);
      viewport.querySelectorAll('.seg-btn').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
    });
    return b;
  }

  // 指标瓦片
  const tiles: Record<string, HTMLElement> = {};
  const tile = (key: string, label: string, unit = '') => {
    const v = h('div', { class: 'tile-value' }, '—', h('span', { class: 'tile-unit' }, unit));
    const node = h('div', { class: 'tile' }, h('div', { class: 'tile-label' }, label), v);
    tiles[key] = v;
    return node;
  };
  const statsGrid = h('div', { class: 'stats-grid' },
    tile('fps', '渲染帧率', 'FPS'),
    tile('pct', '已卸料', '%'),
    tile('rate', '瞬时速率', 'kg/s'),
    tile('time', '仿真时间', 's'),
    tile('speed', '平均粒速', 'm/s'),
    tile('ratio', '壁/核速度比', ''),
    tile('score', '整体流评分', ''),
    tile('arch', '起拱次数', '次'),
  );

  const progFill = h('div', { class: 'progress-fill' });
  const progLabel = h('span', { class: 'progress-label' }, '待开始');
  const progress = h('div', { class: 'progress' }, progFill);

  const curveCanvas = h('canvas', { class: 'chart-canvas' });

  // 工况选择
  const matSel = h('select', { class: 'input' }, ...ctx.materials.map((m) =>
    h('option', { value: m.id, ...(sel.materialId === m.id ? { selected: true } : {}) }, m.name))) as HTMLSelectElement;
  const siloSel = h('select', { class: 'input' }, ...ctx.silos.map((s) =>
    h('option', { value: s.id, ...(sel.siloId === s.id ? { selected: true } : {}) }, s.name))) as HTMLSelectElement;
  const countSel = h('select', { class: 'input' },
    [50000, 100000, 200000].map((c) => h('option', { value: String(c), ...(sel.count === c ? { selected: true } : {}) }, `${c.toLocaleString()} 颗${c === 200000 ? '（目标性能）' : ''}`))) as HTMLSelectElement;
  const speedSel = h('select', { class: 'input' },
    [1, 2, 4].map((s) => h('option', { value: String(s), ...(sel.speedMul === s ? { selected: true } : {}) }, `${s}× 时间倍率`))) as HTMLSelectElement;

  // 流程按钮
  const btnLoad = h('button', { class: 'btn btn-ghost', onClick: () => void rebuild() }, icon('refresh', 15), '重新装料');
  const btnValve = h('button', { class: 'btn btn-primary', disabled: true, onClick: () => startDischarge() }, icon('sim', 15), '开阀卸料');
  const btnPause = h('button', { class: 'btn btn-ghost', onClick: () => togglePause() }, icon('pause', 15), '暂停');

  // 助流面板宿主
  const aidHost = h('div', { class: 'aid-list' });
  const cannonFireBtn = h('button', { class: 'btn btn-warn btn-sm', onClick: () => { engineRef.current?.fireCannon(); logEvent({ t: engineRef.current?.simTime ?? 0, kind: 'aid', text: '手动触发空气炮爆破' }); toast('空气炮已爆破', 'info', 1800); } }, icon('bolt', 14), '手动空气炮');

  const logHost = h('div', { class: 'sim-log' });
  const saveRunBtn = h('button', { class: 'btn btn-ghost btn-sm', onClick: () => void saveCurrentRun() }, icon('file', 14), '保存本次分析');

  const side = h('aside', { class: 'sim-side' },
    panel('工况选择', h('div', { class: 'form-stack' },
      labeled('物料', matSel), labeled('仓型方案', siloSel),
      h('div', { class: 'form-grid-2' }, labeled('颗粒数', countSel), labeled('时间倍率', speedSel)),
    )),
    panel('卸料流程', h('div', null,
      progress, progLabel,
      h('div', { class: 'btn-row' }, btnLoad, btnValve, btnPause),
    )),
    panel('实时流型指标', statsGrid, h('div', { class: 'chart-wrap' }, h('div', { class: 'chart-title' }, '卸料曲线（排出比例 vs 仿真时间）'), curveCanvas)),
    panel('助流装置', aidHost, h('div', { class: 'btn-row' }, cannonFireBtn, saveRunBtn)),
    panel('事件与起拱识别', logHost),
  );

  const layout = h('div', { class: 'sim-layout' },
    h('section', { class: 'card sim-viewport-card' }, viewport),
    side,
  );
  root.append(layout);

  function labeled(label: string, input: HTMLElement): HTMLElement {
    return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), input);
  }
  function panel(title: string, ...children: Child[]): HTMLElement {
    return h('section', { class: 'card sim-panel' }, h('h3', { class: 'panel-title' }, title), ...children);
  }

  // ---------- 运行时状态 ----------
  const engineRef: { current: Simulation | null } = { current: null };
  const cameraRef: { current: OrbitCamera | null } = { current: null };
  const geoRef: { current: ReturnType<typeof buildGeometry> | null } = { current: null };
  let phase: Phase = 'boot';
  let paused = false;
  let disposed = false;
  let raf = 0;
  let lastT = performance.now();
  let fpsEMA = 60;
  let sampleAcc = 0;
  let fpsUiAcc = 0;
  let spawnPerFrame = 800;
  let monitor = new ArchMonitor();
  let series: DischargeSample[] = [];
  let events: SimEvent[] = [];
  let live: LiveStats | null = null;
  let lastRaw: Float32Array | null = null;
  let tOpen = 0;
  let runSaved = false;
  let pollBusy = false;
  let frameCount = 0;
  // 自适应每帧物理子步数：按实测帧间隔调整，保证渲染帧率（200k 颗粒下 ≥30）
  let adaptiveSteps = 2;
  let intervalEmaMs = 16.7;
  let adaptCooldown = 0;
  let canvasEl: HTMLCanvasElement | null = null;
  let detachCam: (() => void) | null = null;
  // 帧耗时埋点（性能诊断，挂 window.__FRAME_TIMING__）
  const frameTiming = { stepMs: 0, renderMs: 0, spawnMs: 0, frameMs: 0, intervals: [] as number[], adaptiveSteps: 2, intervalEmaMs: 16.7 };
  (window as unknown as { __FRAME_TIMING__?: unknown }).__FRAME_TIMING__ = frameTiming;
  const readyDeferred: { promise: Promise<void>; resolve: () => void } = (() => {
    let resolve!: () => void;
    const promise = new Promise<void>((r) => { resolve = r; });
    return { promise, resolve };
  })();

  function currentMaterial() { return materialById(sel.materialId, ctx.materials); }
  function currentSilo() { return siloById(sel.siloId, ctx.silos); }
  function enabledAids(): AidDevice[] { return ctx.aids.filter((a) => a.enabled); }

  function logEvent(e: SimEvent) {
    events.push(e);
    if (events.length > 60) events.shift();
    const row = h('div', { class: `log-row log-${e.kind}` },
      h('span', { class: 'log-t' }, fmtTime(e.t)),
      h('span', { class: 'log-text' }, e.text),
    );
    logHost.append(row);
    while (logHost.children.length > 40) logHost.firstChild?.remove();
    logHost.scrollTop = logHost.scrollHeight;
  }

  function setPhaseBadge(p: Phase) {
    const map: Record<Phase, [string, string]> = {
      boot: ['初始化', 'badge-unknown'], loading: ['装料堆积中', 'badge-mixed'],
      ready: ['待开阀', 'badge-unknown'], discharging: paused ? ['已暂停', 'badge-mixed'] : ['卸料中', 'badge-mass'],
      done: ['卸料完成', 'badge-mass'],
    };
    const [label, cls] = map[p];
    phaseBadgeHost.replaceChildren(h('span', { class: `badge ${cls}` }, h('span', { class: 'badge-dot' }), label));
    btnValve.disabled = p !== 'ready' && p !== 'discharging' && p !== 'done';
    btnValve.textContent = p === 'done' ? '再次仿真' : p === 'discharging' ? '卸料中…' : '开阀卸料';
    btnValve.disabled = p === 'loading' || p === 'boot';
    progLabel.textContent = {
      boot: '初始化…', loading: '装料过程：颗粒自顶部落下堆积，形成自然休止角',
      ready: '装料完成，闸阀关闭 —— 点击「开阀卸料」', discharging: paused ? '已暂停' : '开阀卸料中：自动识别流型与起拱',
      done: '本次卸料完成，分析已可保存',
    }[p];
  }

  function renderAidRows() {
    aidHost.replaceChildren();
    for (const a of ctx.aids) {
      const sw = h('input', { type: 'checkbox', class: 'switch-input', checked: a.enabled }) as HTMLInputElement;
      const swLabel = h('label', { class: 'switch' }, sw, h('span', { class: 'switch-track' }));
      sw.addEventListener('change', async () => {
        a.enabled = sw.checked;
        await ctx.putAid({ ...a });
        engineRef.current?.applyTuning(buildTuning(currentMaterial(), currentSilo(), enabledAids()));
        logEvent({ t: engineRef.current?.simTime ?? 0, kind: 'aid', text: `${a.name} 已${a.enabled ? '启用' : '停用'}` });
        toast(`${a.name}：${a.enabled ? '已加入仿真' : '已停用'}`, a.enabled ? 'success' : 'info', 1800);
      });
      const desc = a.type === 'vibrator'
        ? `${a.frequencyHz} Hz · ${a.amplitudeMm} mm · 锥壁 ${Math.round((a.positionT ?? 0.32) * 100)}% 高度`
        : `${a.pressureMpa} MPa · 间隔 ${a.intervalSec ?? 0}s · 喷嘴 ${a.nozzleHeightMm}mm`;
      const row = h('div', { class: `aid-row ${a.enabled ? 'aid-on' : ''}` },
        h('div', { class: 'aid-ico' }, icon(a.type === 'vibrator' ? 'wave' : 'bolt', 18)),
        h('div', { class: 'aid-info' }, h('div', { class: 'aid-name' }, a.name), h('div', { class: 'aid-desc' }, desc)),
        swLabel,
      );
      aidHost.append(row);
    }
  }
  renderAidRows();

  // 选择变化 → 重建引擎
  matSel.addEventListener('change', () => { sel.materialId = matSel.value; ctx.persistSelection(); void rebuild(); });
  siloSel.addEventListener('change', () => { sel.siloId = siloSel.value; ctx.persistSelection(); void rebuild(); });
  countSel.addEventListener('change', () => { sel.count = Number(countSel.value); ctx.persistSelection(); void rebuild(); });
  speedSel.addEventListener('change', () => { sel.speedMul = Number(speedSel.value); ctx.persistSelection(); });

  function togglePause() {
    if (phase !== 'discharging' && phase !== 'ready') return;
    paused = !paused;
    btnPause.textContent = paused ? '继续' : '暂停';
    btnPause.innerHTML = '';
    btnPause.append(icon(paused ? 'play' : 'pause', 15), paused ? '继续' : '暂停');
    setPhaseBadge(phase);
  }

  function startDischarge() {
    const e = engineRef.current;
    if (!e) return;
    if (phase === 'done') { void rebuild(); return; }
    if (phase !== 'ready' && phase !== 'discharging') return;
    if (phase === 'ready') {
      phase = 'discharging';
      paused = false;
      monitor = new ArchMonitor();
      series = []; runSaved = false;
      tOpen = e.simTime;
      e.setValve(true);
      logEvent({ t: e.simTime, kind: 'valve', text: `开阀卸料（${currentSilo().coneAngleDeg}° 锥 · ${currentMaterial().name}）` });
      setPhaseBadge('discharging');
    } else {
      togglePause();
    }
  }

  async function rebuild() {
    if (disposed) return;
    // 销毁旧引擎与画布
    cancelAnimationFrame(raf);
    detachCam?.(); detachCam = null;
    engineRef.current?.dispose(); engineRef.current = null;
    canvasEl?.remove(); canvasEl = null;
    phase = 'boot'; paused = false; sampleAcc = 0;
    monitor = new ArchMonitor(); series = []; events = []; live = null; runSaved = false;
    archBanner.hidden = true;
    logHost.replaceChildren();
    curveCanvas.getContext('2d')?.clearRect(0, 0, curveCanvas.width, curveCanvas.height);
    setPhaseBadge('boot');
    viewport.querySelector('.viewport-boot')?.remove();
    const boot = h('div', { class: 'viewport-boot' }, h('div', { class: 'boot-ring' }), h('div', null, '正在初始化 WebGPU 离散元引擎…'));
    viewport.append(boot);

    canvasEl = h('canvas', { class: 'sim-canvas' });
    viewport.prepend(canvasEl);
    const camera = new OrbitCamera();
    detachCam = camera.attach(canvasEl);
    cameraRef.current = camera;

    try {
      const mat = currentMaterial();
      const silo = currentSilo();
      const geo = buildGeometry(silo);
      geoRef.current = geo;
      const tuning = buildTuning(mat, silo, enabledAids());
      const engine = await Simulation.create({
        canvas: canvasEl, count: sel.count, geo, tuning,
        materialColor: mat.color, wallMaterialId: silo.wallMaterialId,
      });
      if (disposed) { engine.dispose(); return; }
      engineRef.current = engine;
      (window as unknown as { __ENGINE__?: Simulation }).__ENGINE__ = engine;
      engine.setColorMode(sel.colorMode);
      camera.reset(geo.targetY);
      spawnPerFrame = Math.max(140, Math.ceil(sel.count / 260));
      boot.remove();
      phase = 'loading';
      setPhaseBadge('loading');
      logEvent({ t: 0, kind: 'load', text: `开始装料：${mat.name} × ${sel.count.toLocaleString()} 颗代表颗粒（粗粒化 DEM）` });
      logEvent({ t: 0, kind: 'info', text: `仓型：${silo.name}；锥角 ${silo.coneAngleDeg}°；出口 Φ${silo.outletDiameterMm}；壁材 ${silo.wallMaterialId}` });
      readyDeferred.resolve();
      lastT = performance.now();
      raf = requestAnimationFrame(frame);
    } catch (err) {
      console.error(err);
      boot.replaceChildren();
      boot.append(h('div', { class: 'boot-error' },
        h('b', null, 'WebGPU 引擎启动失败'),
        h('div', { class: 'field-hint' }, String((err as Error)?.message ?? err)),
        h('div', { class: 'btn-row', style: { justifyContent: 'center', marginTop: '10px' } },
          h('button', { class: 'btn btn-primary btn-sm', onClick: () => ctx.navigate('#/compare') }, '去方案对比（无头仿真仍可用）'),
          h('button', { class: 'btn btn-ghost btn-sm', onClick: () => void rebuild() }, '重试'),
        )));
      readyDeferred.resolve();
    }
  }

  // ---------- 主循环 ----------
  function frame(now: number) {
    if (disposed) return;
    raf = requestAnimationFrame(frame);
    const rawDt = Math.max(0.001, (now - lastT) / 1000);
    const dtReal = Math.min(0.1, rawDt); // 供相机/动画使用，避免切后台大跳
    lastT = now;
    // 诚实帧率（不用 50ms 钳制，否则慢帧会被显示成固定 20）
    fpsEMA = fpsEMA * 0.92 + (1 / rawDt) * 0.08;
    intervalEmaMs = intervalEmaMs * 0.95 + rawDt * 1000 * 0.05;
    frameTiming.frameMs = frameTiming.frameMs * 0.9 + rawDt * 1000 * 0.1;
    frameTiming.intervals.push(+(rawDt * 1000).toFixed(1));
    if (frameTiming.intervals.length > 60) frameTiming.intervals.shift();

    // 自适应子步：帧时间超 33ms（30FPS 预算）则快速减步，余量充足再加步（迟滞防振荡）
    adaptCooldown--;
    const maxSteps = sel.speedMul >= 4 ? 10 : sel.speedMul === 2 ? 6 : 4;
    if (adaptCooldown <= 0) {
      if (intervalEmaMs > 34 && adaptiveSteps > 1) { adaptiveSteps--; adaptCooldown = 12; }
      else if (intervalEmaMs < 22 && adaptiveSteps < maxSteps) { adaptiveSteps++; adaptCooldown = 45; }
    }
    frameTiming.adaptiveSteps = adaptiveSteps;
    frameTiming.intervalEmaMs = +intervalEmaMs.toFixed(1);

    const engine = engineRef.current;
    const camera = cameraRef.current;

    let tA = performance.now();
    if (phase === 'loading' && engine) {
      engine.spawnBatch(spawnPerFrame);
      progFill.style.width = `${Math.min(100, (engine.spawnCursor / sel.count) * 100)}%`;
      if (engine.spawnCursor >= sel.count) {
        phase = 'ready';
        progFill.style.width = '100%';
        setPhaseBadge('ready');
        logEvent({ t: engine.simTime, kind: 'load', text: '装料完成：颗粒堆积形成料堆，表面休止角由内摩擦角主导' });
      }
    }
    frameTiming.spawnMs = frameTiming.spawnMs * 0.9 + (performance.now() - tA) * 0.1;

    // 每帧固定推进自适应子步（240Hz 求解步长 PHYS_DT）；
    // 子步数随实测帧时间调整，保证 20 万颗粒下渲染帧率稳定 ≥30。
    const stepsPerFrame = Math.min(adaptiveSteps, sel.speedMul >= 4 ? 10 : sel.speedMul === 2 ? 6 : 4);
    tA = performance.now();
    if (!paused && engine) {
      for (let s = 0; s < stepsPerFrame; s++) engine.stepOnce(PHYS_DT);
    }
    frameTiming.stepMs = frameTiming.stepMs * 0.9 + (performance.now() - tA) * 0.1;

    tA = performance.now();
    frameCount++;
    // 流型着色/统计 pass 隔帧执行（着色 15~30Hz 足够，显著降低 GPU 负载）
    if (engine && camera) engine.renderFrame(camera, dtReal, frameCount % 2 === 0);
    frameTiming.renderMs = frameTiming.renderMs * 0.9 + (performance.now() - tA) * 0.1;

    fpsUiAcc += dtReal;
    if (fpsUiAcc >= 0.25) {
      fpsUiAcc = 0;
      fpsHost.textContent = `${Math.round(fpsEMA)} FPS`;
      fpsHost.classList.toggle('fps-good', fpsEMA >= 30);
      fpsHost.classList.toggle('fps-bad', fpsEMA < 30);
      backendHost.textContent = engine?.gpuBackend ?? 'WebGPU';
      if (tiles.fps.firstChild) (tiles.fps.firstChild as HTMLElement).textContent = String(Math.round(fpsEMA));
    }

    sampleAcc += dtReal;
    if (sampleAcc >= 0.25 && engine && !pollBusy) {
      sampleAcc = 0;
      void poll();
    }
  }

  async function poll() {
    const engine = engineRef.current;
    if (!engine || pollBusy || disposed) return;
    pollBusy = true;
    try {
      // renderFrame 每帧已运行 analyze 并写入 statBuf，这里只回读
      const raw = await engine.readStats();
      lastRaw = raw;
      const geo = geoRef.current!;
      const s = reduceStats(raw, sel.count, geo);
      const t = engine.simTime;
      const active = phase === 'discharging';
      const res = monitor.update(t, s.dead, s, active, sel.count);

      if (res.archStarted) {
        engine.setArchFlash(1);
        archBanner.hidden = false;
        logEvent({ t, kind: 'arch', text: `自动识别起拱：喉口 ${s.throatCount} 颗滞留、慢粒占比 ${(s.throatSlowFrac * 100).toFixed(0)}%、排出停滞` });
        toast('⚠ 出口起拱！试开空气炮或振动器', 'warn', 5200);
      }
      if (res.archBroken) {
        engine.setArchFlash(0);
        archBanner.hidden = true;
        logEvent({ t, kind: 'arch-broken', text: '料拱破裂，排出恢复（自动识别）' });
        toast('起拱已破除，卸料恢复', 'success');
      }
      if (!monitor.archActive) engine.setArchFlash(0);

      if (active) {
        const rate = res.pps * buildTuning(currentMaterial(), currentSilo(), enabledAids()).massPerParticle;
        series.push({
          t: +(t - tOpen).toFixed(2),
          pct: +(s.dead / sel.count).toFixed(4),
          rateKgS: +rate.toFixed(1),
          wallRatio: +s.wallCoreRatio.toFixed(3),
          regime: res.regime,
        });
        if (series.length > 240) series.shift();
      }

      const score = massFlowScore(s.wallCoreRatio, s.stagnantWallFrac);
      live = {
        fps: Math.round(fpsEMA), frameMs: +(1000 / Math.max(1, fpsEMA)).toFixed(1),
        phase: phase === 'boot' ? 'idle' : paused ? 'paused' : phase, total: sel.count, active: s.active, dead: s.dead, discharged: s.dead,
        dischargedPct: s.dead / sel.count, simTime: t,
        rateKgS: series.length ? series[series.length - 1].rateKgS : 0,
        meanSpeed: s.meanSpeed, wallSpeed: s.wallSpeed, coreSpeed: s.coreSpeed,
        wallCoreRatio: s.wallCoreRatio, massFlowScore: score,
        regime: monitor.archActive ? 'arch' : res.regime,
        archActive: monitor.archActive, archEpisodes: monitor.episodes, archDuration: monitor.totalArchSec,
        particlesPerFrame: sel.count, gpuBackend: engine.gpuBackend,
      };

      // HUD 数值
      setTile('pct', (s.dead / sel.count * 100).toFixed(1));
      setTile('rate', live.rateKgS.toFixed(1));
      setTile('time', t.toFixed(1));
      setTile('speed', s.meanSpeed.toFixed(2));
      setTile('ratio', s.wallCoreRatio.toFixed(2));
      setTile('score', score.toFixed(2));
      setTile('arch', String(monitor.episodes));
      regimeHost.replaceChildren(regimeBadge(live.regime));
      if (phase === 'discharging') progFill.style.width = `${Math.min(100, (s.dead / sel.count) * 100)}%`;

      drawCurve();

      if (phase === 'discharging' && s.dead >= sel.count * 0.985) {
        finishRun(raw, s);
      }
    } catch (e) {
      // 页面卸载时设备销毁会使在途 readback 拒绝，属正常生命周期
      if (!disposed) console.error('poll error', e);
    } finally {
      pollBusy = false;
    }
  }

  function setTile(key: string, text: string) {
    const v = tiles[key];
    if (v && v.firstChild) (v.firstChild as HTMLElement).textContent = text;
  }

  function drawCurve() {
    if (!series.length) return;
    const pts: [number, number][] = series.map((p) => [p.t, p.pct * 100]);
    drawLineChart(curveCanvas, [{ label: '排出比例 %', color: '#38bdf8', points: pts, yMin: 0, yMax: 100 }], {
      height: 150, yTicks: 4, legend: false, yFormatter: (v) => `${v.toFixed(0)}`, xLabel: '仿真时间 s',
    });
  }

  function buildRunRecord(raw: Float32Array, s: ReturnType<typeof reduceStats>): RunMetrics {
    const mat = currentMaterial();
    const silo = currentSilo();
    const tuning = buildTuning(mat, silo, enabledAids());
    const dur = Math.max(0.1, engineRef.current!.simTime - tOpen);
    const dead = s.dead;
    const rate = (dead * tuning.massPerParticle) / dur;
    const wallAvg = series.length ? series.reduce((a, p) => a + p.wallRatio, 0) / series.length : s.wallCoreRatio;
    const scoreAvg = massFlowScore(wallAvg, s.stagnantWallFrac);
    let t50: number | null = null;
    for (const p of series) if (p.pct >= 0.5) { t50 = p.t; break; }
    const regime: RunMetrics['regime'] = monitor.archActive || monitor.totalArchSec > 1.5 ? 'arch'
      : (() => { const votes = new Map<string, number>(); series.forEach((p) => votes.set(p.regime, (votes.get(p.regime) ?? 0) + 1));
        let best: RunMetrics['regime'] = 'mixed', bn = -1; votes.forEach((n, r) => { if (n > bn && r !== 'unknown') { bn = n; best = r as RunMetrics['regime']; } }); return best; })();
    return {
      id: `run-live-${Date.now().toString(36)}`,
      materialId: mat.id, siloId: silo.id,
      aidIds: enabledAids().map((a) => a.id),
      particleCount: sel.count, createdAt: Date.now(),
      simDurationSec: +engineRef.current!.simTime.toFixed(2),
      dischargedPct: +(dead / sel.count).toFixed(4),
      dischargeRateKgS: +rate.toFixed(2),
      dischargeRatePps: Math.round(dead / dur),
      timeTo50Sec: t50,
      wallCoreRatio: +wallAvg.toFixed(3),
      massFlowScore: +scoreAvg.toFixed(3),
      regime,
      archEpisodes: monitor.episodes,
      archTotalSec: +monitor.totalArchSec.toFixed(2),
      series: series.slice(-160),
      section: buildSection(raw, sel.count, geoRef.current!),
      avgFps: Math.round(fpsEMA),
    };
  }

  async function finishRun(raw: Float32Array, s: ReturnType<typeof reduceStats>) {
    if (runSaved) return;
    runSaved = true;
    phase = 'done';
    setPhaseBadge('done');
    const rec = buildRunRecord(raw, s);
    logEvent({ t: engineRef.current?.simTime ?? 0, kind: 'done', text: `卸料完成：平均 ${rec.dischargeRateKgS} kg/s，流型「${rec.regime}」，起拱 ${rec.archEpisodes} 次` });
    try {
      await ctx.saveRun(rec);
      toast('本次运行已保存，可在「流型分析」查看剖面与曲线', 'success', 5000);
    } catch (e) { console.error(e); }
  }

  async function saveCurrentRun() {
    if (!lastRaw || !geoRef.current) { toast('暂无统计数据，请先运行仿真', 'warn'); return; }
    const s = reduceStats(lastRaw, sel.count, geoRef.current);
    const rec = buildRunRecord(lastRaw, s);
    await ctx.saveRun(rec);
    toast('分析记录已保存到 IndexedDB', 'success');
  }

  // ---------- 调试/自动化接口 ----------
  const controller: SimController = {
    get fps() { return Math.round(fpsEMA); },
    getLive: () => live,
    whenReady: readyDeferred.promise,
    control(action) {
      if (action === 'discharge') startDischarge();
      else if (action === 'pause') togglePause();
      else if (action === 'resume') { if (paused) togglePause(); }
      else if (action === 'load' || action === 'reset') void rebuild();
      else if (action === 'fireCannon') { engineRef.current?.fireCannon(); logEvent({ t: engineRef.current?.simTime ?? 0, kind: 'aid', text: '手动触发空气炮' }); }
      else if (action === 'toggleVibrator') {
        const v = ctx.aids.find((a) => a.type === 'vibrator');
        if (v) { v.enabled = !v.enabled; void ctx.putAid({ ...v }).then(() => renderAidRows()); engineRef.current?.applyTuning(buildTuning(currentMaterial(), currentSilo(), enabledAids())); }
      }
    },
  };
  window.__SIM__ = controller;

  // 启动
  void rebuild();

  return () => {
    disposed = true;
    cancelAnimationFrame(raf);
    detachCam?.();
    engineRef.current?.dispose();
    if (window.__SIM__ === controller) delete window.__SIM__;
    delete (window as unknown as { __ENGINE__?: unknown }).__ENGINE__;
    delete (window as unknown as { __FRAME_TIMING__?: unknown }).__FRAME_TIMING__;
  };
}
