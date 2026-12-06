import { app } from '../../app/app';
import { h, btn, badge, sliderRow, selectRow, toggleRow, toast, clear, fmt } from '../widgets';
import { StageView } from '../stage';
import { sparkline } from '../charts';
import type { ColorMode, Telemetry } from '../../core/types';

const PHASE_UI: Record<Telemetry['phase'], { text: string; tone: 'blue' | 'gray' | 'green' | 'red' | 'purple' }> = {
  filling: { text: '装料堆积中', tone: 'blue' },
  ready: { text: '待卸料', tone: 'gray' },
  discharging: { text: '卸料中', tone: 'green' },
  arching: { text: '出口起拱堵料', tone: 'red' },
  drained: { text: '已基本排空', tone: 'purple' },
};
const REGIME_UI: Record<Telemetry['regime'], { text: string; tone: 'green' | 'amber' | 'red' | 'blue' }> = {
  mass: { text: '整体流', tone: 'green' },
  transition: { text: '过渡流', tone: 'amber' },
  funnel: { text: '漏斗流', tone: 'red' },
  arch: { text: '起拱', tone: 'red' },
};

export function mountSim(root: HTMLElement): () => void {
  const session = app.session!;
  clear(root);

  // ---------- 舞台 ----------
  const phaseBadge = badge('装料中', 'blue');
  const regimeBadge = badge('流型计算中', 'gray');
  const fpsEl = h('span', { class: 'hud-fps' }, '— FPS');
  const nEl = h('span', {}, `${fmt(session.particleCount)} 颗粒`);
  const timeEl = h('span', {}, 't=0.0s');

  const archBanner = h('div', { class: 'arch-banner', hidden: true },
    h('div', { class: 'arch-banner-text' },
      h('strong', {}, '⚠ 检测到出口起拱'),
      h('span', { id: 'arch-dur' }, '桥接结构已稳定，出料中断'),
    ),
    h('div', { class: 'arch-banner-actions' },
      btn('📳 开振动器', () => {
        app.updateAid({ vibOn: true });
        (vibToggle as unknown as { checkbox?: HTMLInputElement }).checkbox && ((vibToggle as unknown as { checkbox: HTMLInputElement }).checkbox.checked = true);
        toast('振动器已启动，观察拱区力链破坏', 'warn');
      }, { variant: 'warn' }),
      btn('💨 空气炮', () => { if (!session.fireCannon()) toast('空气炮冷却中', 'info'); }, { variant: 'danger' }),
    ),
  );

  const stageView = new StageView(session);
  const stageFrame = h('div', { class: 'stage-frame' },
    stageView.wrap,
    h('div', { class: 'hud hud-tl' }, phaseBadge, regimeBadge),
    h('div', { class: 'hud hud-tr' }, fpsEl, nEl, timeEl),
    archBanner,
    h('div', { class: 'stage-hint' }, '层位着色：8 色示踪层随料流运动 · 切换着色模式观察整体流/漏斗流'),
  );

  // ---------- 工具条 ----------
  const valveBtn = btn('开阀卸料', () => {
    if (!session.valveOpen) { session.openValve(); toast('闸板开启', 'success'); }
    else { session.closeValve(); toast('闸板关闭', 'info'); }
  }, { variant: 'primary' });
  const pauseBtn = btn('⏸ 暂停', () => {
    session.setPaused(!session.paused);
    pauseBtn.textContent = session.paused ? '▶ 继续' : '⏸ 暂停';
  });
  const refillBtn = btn('↻ 重新装料', () => { session.resetFill(); toast('重新装料：颗粒从装料口落入并堆积', 'info'); }, { variant: 'ghost' });

  const modeSeg = h('div', { class: 'seg' },
    ...(['layer', 'speed', 'flow'] as ColorMode[]).map((m) =>
      h('button', {
        class: `seg-btn${app.colorMode === m ? ' active' : ''}`,
        onclick: (e: MouseEvent) => {
          app.setColorMode(m);
          modeSeg.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
          (e.currentTarget as HTMLElement).classList.add('active');
        },
      }, m === 'layer' ? '层位着色' : m === 'speed' ? '速度热力' : '流态着色'),
    ),
  );

  const speedSeg = h('div', { class: 'seg seg-sm' },
    ...[0.6, 1.2, 2].map((v) => h('button', {
      class: `seg-btn${session.speed === v ? ' active' : ''}`,
      onclick: (e: MouseEvent) => {
        session.setSpeed(v);
        speedSeg.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
        (e.currentTarget as HTMLElement).classList.add('active');
      },
    }, `${v}×`)),
  );

  const toolbar = h('div', { class: 'stage-toolbar' }, valveBtn, pauseBtn, refillBtn, h('div', { class: 'toolbar-spacer' }), modeSeg, speedSeg);

  // ---------- 指标 ----------
  const rateEl = h('div', { class: 'metric-value accent-sky' }, '0');
  const kgEl = h('div', { class: 'metric-value' }, '0.0 kg');
  const mfiEl = h('div', { class: 'metric-value' }, '—');
  const stagEl = h('div', { class: 'metric-value' }, '—');
  const exitedEl = h('div', { class: 'metric-value' }, '0');
  const bridgeEl = h('div', { class: 'metric-value' }, '0%');
  const spark = h('canvas', { class: 'spark-canvas' });

  const metricsCard = h('section', { class: 'card' },
    h('div', { class: 'card-head' }, h('h3', { class: 'card-title' }, '实时遥测')),
    h('div', { class: 'metric-grid' },
      metric('出口速率', rateEl, '粒/s'),
      metric('估算卸料量', kgEl, ''),
      metric('累计出粒', exitedEl, '粒'),
      metric('质量流指数 MFI', mfiEl, '≥0.72 整体流'),
      metric('停滞区占比', stagEl, '<22% 良好'),
      metric('出口桥接评分', bridgeEl, '>0.42 预警'),
    ),
    h('div', { class: 'spark-wrap' }, h('div', { class: 'spark-label' }, '出口速率历史（粒/s）'), spark),
  );

  // ---------- 工况选择 ----------
  const matSelect = selectRow({
    label: '当前物料',
    value: app.materialId,
    options: app.materials.map((m) => ({ value: m.id, label: m.name })),
    onChange: (v) => { void app.selectMaterial(v); toast('物料切换，仿真重建', 'info'); },
  });
  const schemeSelect = selectRow({
    label: '载入仓型方案',
    value: app.siloDraft.alpha + '-' + app.siloDraft.outletD + '-' + app.siloDraft.wallId,
    options: [
      { value: 'custom', label: `当前表单 α=${app.siloDraft.alpha}° D=${app.siloDraft.outletD}` },
      ...app.schemes.map((s) => ({ value: s.id, label: s.name })),
    ],
    onChange: (v) => {
      if (v === 'custom') return;
      const s = app.schemes.find((x) => x.id === v);
      if (s) { app.applyScheme(s); toast(`已应用方案「${s.name}」`, 'success'); }
    },
  });
  const countSeg = h('div', { class: 'seg' },
    ...[50_000, 100_000, 200_000].map((n) => h('button', {
      class: `seg-btn${app.count === n ? ' active' : ''}`,
      onclick: (e: MouseEvent) => {
        app.setCount(n);
        countSeg.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
        (e.currentTarget as HTMLElement).classList.add('active');
        toast(`颗粒数设为 ${fmt(n)}，世界重建`, 'info');
      },
    }, `${n / 10000}万`)),
  );
  const setupCard = h('section', { class: 'card' },
    h('div', { class: 'card-head' }, h('h3', { class: 'card-title' }, '工况与精度')),
    h('div', { class: 'card-body' },
      matSelect,
      schemeSelect,
      h('div', { class: 'field' }, h('label', { class: 'field-label' }, 'DEM 颗粒数（性能档位）'), countSeg,
        h('div', { class: 'field-hint' }, '20 万颗粒为验收目标，实测帧率见左上角 FPS；帧率不足时可降档。')),
    ),
  );

  // ---------- 助流快捷 ----------
  const vibToggle = toggleRow({
    label: '振动器运行', checked: app.aid.vibOn,
    onChange: (v) => app.updateAid({ vibOn: v }),
  });
  const vibFreq = sliderRow({ label: '振动频率', min: 20, max: 80, step: 1, value: app.aid.vibFreq, unit: 'Hz',
    onChange: (v) => app.updateAid({ vibFreq: v }) });
  const vibAmp = sliderRow({ label: '振幅', min: 0.4, max: 3.0, step: 0.1, value: app.aid.vibAmpMm, unit: 'mm',
    format: (v) => `${v.toFixed(1)} mm`, onChange: (v) => app.updateAid({ vibAmpMm: v }) });
  const vibMount = sliderRow({ label: '安装高度（沿锥壁）', min: 0.1, max: 0.8, step: 0.05, value: app.aid.vibMountFrac,
    format: (v) => `${Math.round(v * 100)}%`, onChange: (v) => app.updateAid({ vibMountFrac: v }) });
  const cannonBtn = btn('💨 立即放炮', () => {
    if (!session.fireCannon()) toast('空气炮冷却中', 'info');
  }, { variant: 'danger' });
  const autoToggle = toggleRow({
    label: '起拱自动放炮', checked: app.aid.cannonAuto,
    hint: '实时检测到出口起拱且冷却结束时自动触发空气炮',
    onChange: (v) => app.updateAid({ cannonAuto: v }),
  });
  const aidsCard = h('section', { class: 'card' },
    h('div', { class: 'card-head' }, h('h3', { class: 'card-title' }, '助流装置（实时作用）'),
      btn('完整试验页 →', () => { location.hash = '#/aids'; }, { variant: 'ghost' })),
    h('div', { class: 'card-body' },
      vibToggle, vibFreq, vibAmp, vibMount,
      h('div', { class: 'aid-cannon-row' }, cannonBtn, h('span', { class: 'cannon-cd' }, '压力 ' + app.aid.cannonPressure.toFixed(1) + ' MPa')),
      sliderRow({ label: '空气炮压力', min: 0.4, max: 0.8, step: 0.05, value: app.aid.cannonPressure,
        format: (v) => `${v.toFixed(2)} MPa`, onChange: (v) => app.updateAid({ cannonPressure: v }) }),
      autoToggle,
    ),
  );

  // ---------- 事件日志 ----------
  const logList = h('div', { class: 'event-log' });
  const logCard = h('section', { class: 'card' },
    h('div', { class: 'card-head' }, h('h3', { class: 'card-title' }, '事件与识别日志')),
    h('div', { class: 'card-body' }, logList),
  );

  const controlCol = h('aside', { class: 'control-col' }, setupCard, metricsCard, aidsCard, logCard);
  const stageCol = h('div', { class: 'stage-col' }, stageFrame, toolbar);
  root.append(h('div', { class: 'sim-layout' }, stageCol, controlCol));

  // 状态刷新
  let lastLogSig = '';
  const update = (t: Telemetry) => {
    const p = PHASE_UI[t.phase];
    phaseBadge.textContent = p.text;
    phaseBadge.className = `badge badge-${p.tone}`;
    const r = REGIME_UI[t.regime];
    regimeBadge.textContent = `流型：${r.text}`;
    regimeBadge.className = `badge badge-${r.tone}`;
    fpsEl.textContent = `${t.fps} FPS`;
    fpsEl.className = `hud-fps ${t.fps >= 30 ? 'fps-ok' : t.fps >= 18 ? 'fps-warn' : 'fps-bad'}`;
    timeEl.textContent = `t=${t.simTime.toFixed(1)}s`;
    rateEl.textContent = fmt(t.dischargeRate);
    kgEl.textContent = `${t.dischargedKg.toFixed(1)} kg`;
    exitedEl.textContent = fmt(t.exited);
    mfiEl.textContent = t.mfi ? t.mfi.toFixed(2) : '—';
    stagEl.textContent = `${(t.stagnantFrac * 100).toFixed(0)}%`;
    bridgeEl.textContent = `${Math.round(t.bridgeScore * 100)}%`;
    archBanner.hidden = t.phase !== 'arching';
    const dur = archBanner.querySelector('#arch-dur');
    if (dur) dur.textContent = t.archDuration > 0 ? `已持续 ${t.archDuration.toFixed(1)}s · 可投入助流装置破拱` : '桥接结构已稳定，出料中断';
    valveBtn.textContent = session.valveOpen ? '关阀（停止卸料）' : '开阀卸料';
    valveBtn.classList.toggle('btn-primary', !session.valveOpen);
    valveBtn.classList.toggle('btn-warn', session.valveOpen);
    cannonBtn.disabled = t.cannonCooldown > 0;
    cannonBtn.textContent = t.cannonCooldown > 0 ? `空气炮冷却 ${t.cannonCooldown.toFixed(1)}s` : '💨 立即放炮';
    sparkline(spark, session.rateHistory.slice(-60), t.regime === 'arch' ? '#f87171' : '#38bdf8');
    const sig = session.events.length + ':' + (session.events[session.events.length - 1]?.id ?? 0);
    if (sig !== lastLogSig) {
      lastLogSig = sig;
      clear(logList);
      const evs = session.events.slice(-40).reverse();
      for (const e of evs) {
        logList.append(h('div', { class: `log-line log-${e.level}` },
          h('span', { class: 'log-t' }, `T+${e.t.toFixed(1)}s`),
          h('span', {}, e.text)));
      }
    }
  };
  const unsub = session.subscribe(() => update(session.telemetry));
  update(session.telemetry);

  return () => {
    unsub();
    stageView.destroy();
  };
}

function metric(label: string, valueEl: HTMLElement, unit: string): HTMLElement {
  return h('div', { class: 'metric-cell' },
    h('div', { class: 'metric-label' }, label),
    valueEl,
    h('div', { class: 'metric-unit' }, unit),
  );
}
