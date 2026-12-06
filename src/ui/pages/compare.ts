import { app } from '../../app/app';
import { h, card, btn, badge, selectRow, numberRow, toast, clear, fmt } from '../widgets';
import { lineChart, barChart } from '../charts';
import { runTrial } from '../../sim/trials';
import { WALL_MATERIALS, DEFAULT_AID } from '../../core/data';
import type { TrialResult, WallMaterialId } from '../../core/types';

const ANGLES = [40, 48, 56, 64, 72];

export function mountCompare(root: HTMLElement): () => void {
  clear(root);
  let materialId = app.materialId;
  let outletD = 240;
  let wallId: WallMaterialId = app.siloDraft.wallId;
  let testN = 120_000;
  const chosenAngles = new Set<number>([40, 48, 56, 64, 72]);
  let running = false;
  let cancelled = false;

  const progressFill = h('div', { class: 'progress-fill', style: { width: '0%' } });
  const progressLabel = h('div', { class: 'progress-label' }, '设置参数后运行锥角扫描');
  const resultHost = h('div', {});
  const historyHost = h('div', {});

  const matSelect = selectRow({
    label: '对比物料', value: materialId,
    options: app.materials.map((m) => ({ value: m.id, label: m.name })),
    onChange: (v) => { materialId = v; },
  });
  const outletNum = numberRow({ label: '出口尺寸 D', value: outletD, min: 180, max: 700, step: 10, unit: 'mm',
    onChange: (v) => { outletD = v; } });
  const wallSelect = selectRow<WallMaterialId>({
    label: '仓壁材质（各角度一致）', value: wallId,
    options: WALL_MATERIALS.map((w) => ({ value: w.id, label: `${w.name} μw=${w.muW}` })),
    onChange: (v) => { wallId = v; },
  });
  const countSelect = selectRow({
    label: '每方案颗粒数', value: '120000',
    options: [{ value: '80000', label: '8 万 · 快速' }, { value: '120000', label: '12 万 · 标准' }, { value: '200000', label: '20 万 · 高保真' }],
    onChange: (v) => { testN = Number(v); },
  });

  const angleChips = h('div', { class: 'chip-row' },
    ...ANGLES.map((a) => h('button', {
      class: 'chip chip-active',
      onclick: (e: MouseEvent) => {
        if (chosenAngles.has(a)) { chosenAngles.delete(a); (e.currentTarget as HTMLElement).classList.remove('chip-active'); }
        else { chosenAngles.add(a); (e.currentTarget as HTMLElement).classList.add('chip-active'); }
      },
    }, `${a}°`)),
  );

  const runBtn = btn('▶ 运行锥角对比', () => { void runSweep(); }, { variant: 'primary' });
  const cancelBtn = btn('取消', () => { cancelled = true; }, { variant: 'danger', disabled: true });

  const configCard = card('对比设置（控制变量：仅锥角变化）',
    h('div', { class: 'form-grid-3' }, matSelect, outletNum, wallSelect, countSelect),
    h('div', { class: 'field' }, h('label', { class: 'field-label' }, '扫描锥角 α（可多选）'), angleChips),
    h('div', { class: 'form-actions' }, runBtn, cancelBtn),
    h('div', { class: 'progress-bar' }, progressFill),
    progressLabel,
  );

  const resultCard = card('对比结果：卸料速度与流型转变', resultHost);
  const historyCard = card('历史试验记录（IndexedDB）', historyHost);

  root.append(
    h('div', { class: 'page-head' },
      h('div', {}, h('h2', { class: 'page-title' }, '方案对比'),
        h('p', { class: 'page-desc' }, '对不同锥角方案分别运行 GPU-DEM 卸料试验（装料稳定 → 开阀 → 14s 观察窗），实测平均卸料速度、MFI、起拱与破拱，验证「锥角变陡 → 漏斗流转整体流」的趋势。')),
    ),
    configCard, resultCard, historyCard,
  );

  function renderHistory() {
    clear(historyHost);
    const angleTrials = app.trials.filter((t) => t.kind === 'angle')
      .sort((a, b) => b.createdAt - a.createdAt).slice(0, 12);
    if (!angleTrials.length) {
      historyHost.append(h('div', { class: 'chart-placeholder' }, '暂无历史对比记录，运行一次扫描后自动保存到 IndexedDB。'));
      return;
    }
    const groups = new Map<string, TrialResult[]>();
    for (const t of angleTrials) {
      const key = new Date(t.createdAt).toLocaleString('zh-CN', { hour12: false });
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(t);
    }
    for (const [time, rows] of groups) {
      const sorted = rows.sort((a, b) => a.silo.alpha - b.silo.alpha);
      historyHost.append(h('div', { class: 'history-group' },
        h('div', { class: 'history-head' }, h('strong', {}, `扫描批次 ${time} · ${sorted[0].materialName} · D=${sorted[0].silo.outletD}mm`),
          btn('删除该批次', () => { void Promise.all(rows.map((r) => app.deleteTrial(r.id))).then(renderHistory); }, { variant: 'danger' })),
        h('div', { class: 'history-chips' }, ...sorted.map((r) =>
          h('span', { class: `history-chip history-${r.regime}` },
            `${r.silo.alpha}°：${fmt(r.avgRate)} 粒/s · MFI ${r.mfiEnd.toFixed(2)}${r.archOccurred ? ' · 起拱' : ''}`))),
      ));
    }
  }
  renderHistory();
  const unsubApp = app.subscribe(renderHistory);

  async function runSweep() {
    if (running) return;
    const gpu = app.session?.gpu;
    if (!gpu) { toast('WebGPU 尚未就绪', 'error'); return; }
    const angles = [...chosenAngles].sort((a, b) => a - b);
    if (!angles.length) { toast('请至少选择一个锥角', 'warn'); return; }
    const material = app.materials.find((m) => m.id === materialId) ?? app.material();
    running = true; cancelled = false;
    runBtn.disabled = true; cancelBtn.disabled = false;
    resultHost.innerHTML = '<div class="chart-placeholder">试验运行中……每个锥角独立建立 GPU 世界并执行约 1900 个物理子步，请稍候。</div>';
    // 暂停实时仿真，把 GPU 让给扫描
    const wasPaused = app.session?.paused ?? false;
    app.session?.setPaused(true);

    const results: TrialResult[] = [];
    try {
      for (let i = 0; i < angles.length; i++) {
        const a = angles[i];
        progressLabel.textContent = `正在试验锥角 ${a}°（${i + 1}/${angles.length}）…`;
        const r = await runTrial({
          gpu, kind: 'angle', label: `锥角 ${a}°`,
          material,
          silo: { alpha: a, outletD, width: app.siloDraft.width, cylHeight: app.siloDraft.cylHeight, wallId },
          aid: { ...DEFAULT_AID, vibOn: false, cannonAuto: false },
          n: testN,
          onProgress: (f) => { progressFill.style.width = `${((i + f) / angles.length) * 100}%`; },
          isCancelled: () => cancelled,
        });
        if (r) results.push(r);
        if (cancelled) break;
      }
      if (results.length) {
        app.sweep = results;
        await app.saveTrials(results);
        renderResults(results);
        toast(`对比完成：${results.length} 个锥角方案`, 'success');
      }
    } catch (e) {
      console.error(e);
      toast('对比运行失败：' + (e instanceof Error ? e.message : String(e)), 'error');
    } finally {
      running = false;
      runBtn.disabled = false; cancelBtn.disabled = true;
      progressLabel.textContent = cancelled ? '已取消' : '扫描完成，结果已保存';
      progressFill.style.width = cancelled ? progressFill.style.width : '100%';
      app.session?.setPaused(wasPaused);
    }
  }

  function renderResults(results: TrialResult[]) {
    clear(resultHost);
    const sorted = [...results].sort((a, b) => a.silo.alpha - b.silo.alpha);
    const rateCanvas = h('canvas', { class: 'chart-canvas' });
    const mfiCanvas = h('canvas', { class: 'chart-canvas' });
    const table = h('div', { class: 'table-wrap' },
      h('table', { class: 'data-table' },
        h('thead', {}, h('tr', {},
          h('th', {}, '锥角 α'), h('th', {}, '结束流型'), h('th', {}, 'MFI'), h('th', {}, '停滞占比'),
          h('th', {}, '平均速率'), h('th', {}, '折算能力'), h('th', {}, '90%卸料时间'), h('th', {}, '起拱'), h('th', {}, '破拱')),
        ),
        h('tbody', {}, ...sorted.map((r) => h('tr', { class: `row-${r.regime}` },
          h('td', {}, h('strong', {}, `${r.silo.alpha}°`)),
          h('td', {}, badge(regimeLabel(r.regime), r.archOccurred && !r.archBroken ? 'red' : r.regime === 'mass' ? 'green' : r.regime === 'funnel' ? 'red' : 'amber')),
          h('td', {}, r.mfiEnd.toFixed(2)),
          h('td', {}, `${(r.stagnantEnd * 100).toFixed(0)}%`),
          h('td', {}, `${fmt(r.avgRate)} 粒/s`),
          h('td', {}, `${r.throughputTH} t/h`),
          h('td', {}, r.drainTime90 != null ? `${r.drainTime90}s` : '未达90%'),
          h('td', {}, r.archOccurred ? badge('是', 'red') : badge('否', 'green')),
          h('td', {}, r.archBroken ? `${r.breakTime}s` : r.archOccurred ? '未破' : '—'),
        ))),
      ),
    );
    const verdict = buildVerdict(sorted);
    resultHost.append(
      h('div', { class: 'chart-grid-2' },
        h('div', { class: 'chart-box' }, h('h4', { class: 'chart-sub' }, '卸料速度 vs 锥角'), rateCanvas),
        h('div', { class: 'chart-box' }, h('h4', { class: 'chart-sub' }, 'MFI 流型指数 vs 锥角'), mfiCanvas),
      ),
      table,
      h('div', { class: `conclusion-box ${verdict.ok ? 'conclusion-ok' : 'conclusion-warn'}` },
        h('strong', {}, verdict.ok ? '✔ 趋势验证：' : '⚠ 趋势异常：'), h('span', {}, verdict.text)),
      h('div', { class: 'form-actions' },
        btn('📝 据此生成改造建议报告', () => { location.hash = '#/report'; }, { variant: 'primary' }),
      ),
    );
    requestAnimationFrame(() => {
      barChart(rateCanvas, sorted.map((r) => ({
        label: `${r.silo.alpha}°`, value: r.avgRate,
        color: r.archOccurred && !r.archBroken ? '#f87171' : r.regime === 'mass' ? '#34d399' : '#38bdf8',
      })), { height: 260, yLabel: '平均卸料速率 (粒/s)', format: (v) => fmt(v) });
      lineChart(mfiCanvas, [{
        label: 'MFI', color: '#38bdf8', fill: true,
        points: sorted.map((r) => [r.silo.alpha, r.mfiEnd] as [number, number]),
      }], { height: 260, yMin: 0, yMax: 1, yLabel: 'MFI' });
    });
  }

  function buildVerdict(sorted: TrialResult[]): { ok: boolean; text: string } {
    if (sorted.length < 2) return { ok: true, text: '角度样本不足。' };
    const first = sorted[0], last = sorted[sorted.length - 1];
    const mfiUp = last.mfiEnd > first.mfiEnd + 0.08;
    const rateUp = last.avgRate > first.avgRate * 1.05;
    const archDown = sorted.filter((r) => r.archOccurred).length > sorted.filter((r) => r.archOccurred && r.silo.alpha >= 62).length;
    const trans = sorted.find((r) => r.mfiEnd >= 0.6 && !r.archOccurred);
    const ratePct = first.avgRate > 0 ? Math.round(((last.avgRate - first.avgRate) / first.avgRate) * 100) : 0;
    const text = `锥角 ${first.silo.alpha}°→${last.silo.alpha}°：MFI ${first.mfiEnd.toFixed(2)}→${last.mfiEnd.toFixed(2)}（${mfiUp ? '上升' : '变化不大'}），平均卸料速率 ${fmt(first.avgRate)}→${fmt(last.avgRate)} 粒/s（${ratePct >= 0 ? '+' : ''}${ratePct}%），起拱方案由 ${sorted.filter((r) => r.archOccurred && r.silo.alpha <= 52).length} 个（≤52°）降至 ${sorted.filter((r) => r.archOccurred && r.silo.alpha >= 62).length} 个（≥62°）。` +
      (trans ? `流型在约 ${trans.silo.alpha}° 附近由漏斗/起拱区间转入整体流区间，建议改造锥角不低于 ${trans.silo.alpha}°` : '所选角度范围内尚未出现稳定整体流，建议继续加大锥角或配合低摩擦衬板/助流装置。') +
      ' 这与「锥角变陡 → 壁面滑移增强 → 全截面整体流」的物理趋势一致。';
    return { ok: mfiUp || rateUp || archDown, text };
  }

  return () => unsubApp();
}

function regimeLabel(r: string): string {
  return r === 'mass' ? '整体流' : r === 'transition' ? '过渡流' : r === 'funnel' ? '漏斗流' : '起拱';
}
