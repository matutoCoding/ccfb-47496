import { app } from '../../app/app';
import { h, card, btn, badge, sliderRow, toggleRow, selectRow, toast, clear, fmt } from '../widgets';
import { barChart } from '../charts';
import { runTrial } from '../../sim/trials';
import { DEFAULT_AID } from '../../core/data';
import type { AidConfig, TrialResult } from '../../core/types';

const TEST_SILO = { ...app.siloDraft, alpha: 42, outletD: 200, wallId: 'carbon-steel' as const };

export function mountAids(root: HTMLElement): () => void {
  const session = app.session!;
  clear(root);

  // ---- 装置参数（与实时仿真共享 app.aid） ----
  const vibToggle = toggleRow({ label: '振动器启用（实时仿真）', checked: app.aid.vibOn,
    onChange: (v) => app.updateAid({ vibOn: v }) });
  const freq = sliderRow({ label: '振动频率', min: 20, max: 80, step: 1, value: app.aid.vibFreq, unit: 'Hz',
    onChange: (v) => app.updateAid({ vibFreq: v }) });
  const amp = sliderRow({ label: '振幅', min: 0.4, max: 3.0, step: 0.1, value: app.aid.vibAmpMm, unit: 'mm',
    format: (v) => `${v.toFixed(1)} mm`, onChange: (v) => app.updateAid({ vibAmpMm: v }) });
  const mount = sliderRow({ label: '安装高度（沿锥壁自出口起）', min: 0.1, max: 0.8, step: 0.05, value: app.aid.vibMountFrac,
    format: (v) => `${Math.round(v * 100)}%`, onChange: (v) => app.updateAid({ vibMountFrac: v }) });
  const pressure = sliderRow({ label: '空气炮压力', min: 0.4, max: 0.8, step: 0.05, value: app.aid.cannonPressure,
    format: (v) => `${v.toFixed(2)} MPa`, onChange: (v) => app.updateAid({ cannonPressure: v }) });
  const autoToggle = toggleRow({ label: '起拱自动触发空气炮（实时仿真）', checked: app.aid.cannonAuto,
    onChange: (v) => app.updateAid({ cannonAuto: v }) });
  const fireBtn = btn('💨 立即对当前仿真放炮', () => {
    if (!session.fireCannon()) toast('空气炮冷却中，请稍候', 'info');
    else toast('空气炮已触发，观察拱区冲击', 'warn');
  }, { variant: 'danger' });

  const liveStatus = h('div', { class: 'aid-live-status' });
  const configCard = card('助流装置配置（作用于卸料仿真页）',
    h('div', { class: 'form-grid' },
      vibToggle, freq, amp, mount, pressure, autoToggle,
      h('div', { class: 'form-actions' }, fireBtn,
        btn('前往仿真页观察 →', () => { location.hash = '#/sim'; }, { variant: 'primary' })),
      liveStatus,
    ),
    h('div', { class: 'chart-note' }, '作用机理：振动器在锥壁安装点附近施加高频交变加速度，破坏颗粒力链与拱的应力平衡；空气炮在出口上方拱区形成锥形高压脉冲，直接冲垮粘结拱。参数同时用于下方 A/B 效果试验。'),
  );

  // ---- A/B 试验 ----
  const progressBar = h('div', { class: 'progress-bar' }, h('div', { class: 'progress-fill', style: { width: '0%' } }));
  const progressLabel = h('div', { class: 'progress-label' }, '选择工况后运行四种助流方案对比');
  const resultHost = h('div', {});
  const countSel = selectRow({
    label: '试验颗粒数', value: '80000',
    options: [{ value: '40000', label: '4 万（快速）' }, { value: '80000', label: '8 万（标准）' }, { value: '150000', label: '15 万（高保真）' }],
    onChange: () => { /* 读取时取当前值 */ },
  });
  let testN = 80_000;
  (countSel.querySelector('select') as HTMLSelectElement).addEventListener('change', (e) => {
    testN = Number((e.target as HTMLSelectElement).value);
  });

  const runBtn = btn('▶ 运行助流效果对比（4 方案）', () => { void runAidExperiment(); }, { variant: 'primary' });
  const experimentCard = card('助流装置效果试验（标准起拱工况：麸皮 · α=42° 浅锥 · D=200mm · 碳钢壁）',
    h('div', { class: 'experiment-controls' }, countSel, runBtn),
    progressBar, progressLabel, resultHost,
  );

  root.append(
    h('div', { class: 'page-head' },
      h('div', {}, h('h2', { class: 'page-title' }, '助流装置'),
        h('p', { class: 'page-desc' }, '振动器与空气炮已在 GPU-DEM 中建模为作用于颗粒场的交变力/锥形脉冲；可在实时仿真中直接使用，也可运行标准化 A/B 试验量化破拱效果。')),
    ),
    h('div', { class: 'two-col' }, configCard, experimentCard),
  );

  const updateLive = () => {
    const t = session.telemetry;
    liveStatus.innerHTML = '';
    liveStatus.append(
      badge(`实时：${t.regime === 'arch' ? '起拱中' : t.phase}`, t.regime === 'arch' ? 'red' : 'green'),
      h('span', { class: 'aid-live-text' },
        `速率 ${t.dischargeRate.toFixed(0)} 粒/s · MFI ${t.mfi.toFixed(2)} · 炮冷却 ${t.cannonCooldown.toFixed(1)}s · 振动器 ${app.aid.vibOn ? '运行' : '停止'}`),
    );
    fireBtn.disabled = t.cannonCooldown > 0;
    fireBtn.textContent = t.cannonCooldown > 0 ? `💨 冷却 ${t.cannonCooldown.toFixed(1)}s` : '💨 立即对当前仿真放炮';
  };
  const unsub = session.subscribe(updateLive);
  updateLive();

  async function runAidExperiment() {
    const gpu = app.session?.gpu;
    if (!gpu) { toast('WebGPU 尚未就绪', 'error'); return; }
    runBtn.disabled = true;
    resultHost.innerHTML = '';
    const fill = progressBar.querySelector('.progress-fill') as HTMLElement;
    const variants: { key: 'none' | 'vibrator' | 'cannon' | 'both'; label: string }[] = [
      { key: 'none', label: '无装置（对照）' },
      { key: 'vibrator', label: '振动器' },
      { key: 'cannon', label: '空气炮' },
      { key: 'both', label: '振动器+空气炮' },
    ];
    const results: TrialResult[] = [];
    try {
      for (let i = 0; i < variants.length; i++) {
        const v = variants[i];
        progressLabel.textContent = `正在运行 ${v.label}（${i + 1}/4）…`;
        const aid: AidConfig = { ...app.aid, ...DEFAULT_AID, vibOn: false, cannonAuto: false };
        // 保留用户设定的频率/振幅/压力/安装高度
        aid.vibFreq = app.aid.vibFreq; aid.vibAmpMm = app.aid.vibAmpMm;
        aid.vibMountFrac = app.aid.vibMountFrac; aid.cannonPressure = app.aid.cannonPressure;
        const r = await runTrial({
          gpu, kind: 'aid', label: v.label,
          material: app.materials.find((m) => m.id === 'mat-bran') ?? app.material(),
          silo: TEST_SILO, aid, n: testN, aidScenario: v.key,
          onProgress: (f) => { fill.style.width = `${((i + f) / variants.length) * 100}%`; },
        });
        if (r) results.push(r);
      }
      fill.style.width = '100%';
      progressLabel.textContent = '试验完成';
      app.aidTrials = results;
      await app.saveTrials(results);
      renderResults(results);
      toast('助流对比试验完成，结果已存入 IndexedDB', 'success');
    } catch (e) {
      console.error(e);
      toast('试验运行失败：' + (e instanceof Error ? e.message : String(e)), 'error');
    } finally {
      runBtn.disabled = false;
    }
  }

  function renderResults(results: TrialResult[]) {
    clear(resultHost);
    const chartCanvas = h('canvas', { class: 'chart-canvas' });
    resultHost.append(
      h('h4', { class: 'chart-sub' }, '各方案平均卸料速率（粒/s，红色=仍起拱）'),
      chartCanvas,
      h('div', { class: 'table-wrap' },
        h('table', { class: 'data-table' },
          h('thead', {}, h('tr', {}, h('th', {}, '方案'), h('th', {}, '起拱'), h('th', {}, '破拱耗时'), h('th', {}, '平均速率'), h('th', {}, '折算能力'), h('th', {}, '结束流型 MFI'))),
          h('tbody', {}, ...results.map((r) => h('tr', {},
            h('td', {}, h('strong', {}, r.label)),
            h('td', {}, r.archOccurred ? badge('是', 'red') : badge('否', 'green')),
            h('td', {}, r.breakTime != null ? `${r.breakTime} s` : r.archOccurred ? '观察窗内未破' : '—'),
            h('td', {}, fmt(r.avgRate)),
            h('td', {}, `${r.throughputTH} t/h`),
            h('td', {}, r.mfiEnd.toFixed(2)),
          ))),
        ),
      ),
      h('div', { class: 'conclusion-box' },
        h('strong', {}, '结论：'),
        bestConclusion(results),
      ),
    );
    requestAnimationFrame(() => {
      barChart(chartCanvas, results.map((r) => ({
        label: r.label, value: r.avgRate,
        color: r.archOccurred && !r.archBroken ? '#f87171' : r.archBroken ? '#34d399' : '#38bdf8',
      })), { height: 230, yLabel: '粒/s', format: (v) => fmt(v) });
    });
  }

  // 若已有本次会话结果（从报告页返回等），直接展示
  if (app.aidTrials?.length) renderResults(app.aidTrials);

  return () => unsub();
}

function bestConclusion(results: TrialResult[]): HTMLElement {
  const broken = results.filter((r) => r.archBroken);
  const best = [...results].sort((a, b) => (a.breakTime ?? 999) - (b.breakTime ?? 999) || b.avgRate - a.avgRate)[0];
  if (broken.length) {
    return h('span', {}, `「${best.label}」综合效果最优：破拱耗时 ${best.breakTime}s、平均速率 ${fmt(best.avgRate)} 粒/s；建议现场采用振动器+空气炮组合并设置起拱自动联锁。`);
  }
  return h('span', {}, '各装置在当前工况下均未能在观察窗内完全破拱，建议提高振动频率/振幅或空气炮压力，并优先从锥角与出口尺寸改造。');
}
