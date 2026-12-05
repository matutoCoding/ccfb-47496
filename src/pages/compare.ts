// 页面 6：方案对比 —— 不同锥角方案在同一物料下的卸料速度/流型/起拱定量对比与报告导出
import type { AppContext } from '../app/context';
import type { RunMetrics, SiloSscheme } from '../core/types';
import { h, icon, toast, drawBarChart, drawLineChart, regimeBadge, fmtTime } from '../app/ui';
import { runBenchmarkOne } from '../sim/benchmark';
import { materialById } from '../core/seed';
import { exportReport } from '../app/report';

const DEFAULT_ANGLE_IDS = ['silo-a45', 'silo-a55', 'silo-a65', 'silo-a75'];

export function renderPage(ctx: AppContext, root: HTMLElement): () => void {
  root.replaceChildren();

  const matSel = h('select', { class: 'input' }, ...ctx.materials.map((m) =>
    h('option', { value: m.id, ...(ctx.selection.materialId === m.id ? { selected: true } : {}) }, m.name))) as HTMLSelectElement;
  const countSel = h('select', { class: 'input' },
    [60000, 120000, 200000].map((c) => h('option', { value: String(c), ...(c === 120000 ? { selected: true } : {}) }, `${c.toLocaleString()} 颗`))) as HTMLSelectElement;
  const runBtn = h('button', { class: 'btn btn-primary btn-lg' }, icon('compare', 17), '开始对比仿真');
  const selectAllBtn = h('button', { class: 'btn btn-ghost btn-sm' }, '全选');
  const clearBtn = h('button', { class: 'btn btn-ghost btn-sm' }, '清空');

  // 方案多选清单
  const checks = new Map<string, HTMLInputElement>();
  const schemeList = h('div', { class: 'scheme-check-list' }, ...ctx.silos.map((s) => {
    const chk = h('input', { type: 'checkbox', class: 'checkbox', checked: DEFAULT_ANGLE_IDS.includes(s.id) || !s.builtin ? true : false }) as HTMLInputElement;
    checks.set(s.id, chk);
    return h('label', { class: 'scheme-check' },
      chk,
      h('span', { class: 'scheme-check-angle', style: { color: angleColor(s.coneAngleDeg) } }, `${s.coneAngleDeg}°`),
      h('span', { class: 'scheme-check-name' }, s.name),
      h('span', { class: 'tag' }, `Φ${s.outletDiameterMm}`),
    );
  }));
  selectAllBtn.addEventListener('click', () => checks.forEach((c) => { c.checked = true; }));
  clearBtn.addEventListener('click', () => checks.forEach((c) => { c.checked = false; }));

  const progressHost = h('div', { class: 'compare-progress' });
  const resultHost = h('div');

  runBtn.addEventListener('click', async () => {
    const material = materialById(matSel.value, ctx.materials);
    const count = Number(countSel.value);
    const picked = ctx.silos.filter((s) => checks.get(s.id)?.checked);
    if (picked.length < 2) { toast('请至少选择两个仓型方案进行对比', 'warn'); return; }
    runBtn.disabled = true;
    resultHost.replaceChildren();
    progressHost.replaceChildren();
    const runs: RunMetrics[] = [];
    try {
      for (let i = 0; i < picked.length; i++) {
        const s = picked[i];
        const row = h('div', { class: 'compare-row', id: `cmp-${s.id}` },
          h('span', { class: 'compare-row-name' }, `${s.coneAngleDeg}° · ${s.name}`),
          h('span', { class: 'compare-row-status' }, '排队中…'),
          h('div', { class: 'progress compare-bar' }, h('div', { class: 'progress-fill', style: { width: '0%' } })),
        );
        progressHost.append(row);
        const status = row.querySelector('.compare-row-status') as HTMLElement;
        const fill = row.querySelector('.progress-fill') as HTMLElement;
        status.textContent = '仿真中…';
        const run = await runBenchmarkOne({
          material, silo: s, count, maxSimSec: 40,
          onProgress: (p) => { fill.style.width = `${Math.round(p.pct * 100)}%`; status.textContent = p.message; },
        });
        runs.push(run);
        fill.style.width = '100%';
        status.textContent = `完成：${run.dischargeRateKgS} kg/s · ${regimeLabel(run.regime)}`;
        await ctx.saveRun(run);
      }
      renderResults(runs, picked, material);
      toast(`已完成 ${runs.length} 个方案对比`, 'success');
    } catch (e) {
      console.error(e);
      toast(`对比失败：${(e as Error).message}`, 'error', 6000);
    } finally {
      runBtn.disabled = false;
    }
  });

  function renderResults(runs: RunMetrics[], schemes: SiloSscheme[], material: ReturnType<typeof materialById>) {
    const ordered = schemes
      .map((s) => ({ s, r: runs.find((x) => x.siloId === s.id) }))
      .filter((x): x is { s: SiloSscheme; r: RunMetrics } => !!x.r)
      .sort((a, b) => a.s.coneAngleDeg - b.s.coneAngleDeg);

    // 趋势结论
    const rates = ordered.map((x) => x.r.dischargeRateKgS);
    const angles = ordered.map((x) => x.s.coneAngleDeg);
    const ratioTrend = ordered.map((x) => x.r.wallCoreRatio);
    const monotonicRate = rates.every((v, i) => i === 0 || v >= rates[i - 1] * 0.92);
    const monotonicRatio = ratioTrend.every((v, i) => i === 0 || v >= ratioTrend[i - 1] - 0.06);
    const first = ordered[0], last = ordered[ordered.length - 1];
    const gain = first && last && first.r.dischargeRateKgS > 0
      ? ((last.r.dischargeRateKgS - first.r.dischargeRateKgS) / first.r.dischargeRateKgS) * 100 : 0;
    const trendOk = monotonicRate && monotonicRatio;

    const verdict = h('div', { class: `card trend-verdict ${trendOk ? 'trend-ok' : 'trend-warn'}` },
      h('div', { class: 'trend-ico' }, icon(trendOk ? 'check' : 'warning', 26)),
      h('div', null,
        h('h3', null, trendOk ? '锥角变陡 → 流型由漏斗流向整体流转变，卸料加快（趋势符合工程规律）' : '本次结果存在波动，可提高颗粒数或重跑确认'),
        h('p', null,
          `锥角 ${first?.s.coneAngleDeg ?? '—'}°→${last?.s.coneAngleDeg ?? '—'}°：卸料速率 ${first?.r.dischargeRateKgS ?? '—'} → ${last?.r.dischargeRateKgS ?? '—'} kg/s（${gain >= 0 ? '+' : ''}${gain.toFixed(1)}%）；壁/核速度比 ${first?.r.wallCoreRatio ?? '—'} → ${last?.r.wallCoreRatio ?? '—'}；流型 ${regimeLabel(first?.r.regime ?? 'unknown')} → ${regimeLabel(last?.r.regime ?? 'unknown')}。`,
        ),
        h('p', { class: 'muted' }, '注：对比固定同一物料、同一出口与壁材，仅改变锥角；指标来自 GPU DEM 实测统计，非解析估算。'),
      ),
    );

    const barCanvas = h('canvas', { class: 'chart-canvas' });
    const trendCanvas = h('canvas', { class: 'chart-canvas' });

    const table = h('div', { class: 'table-wrap' },
      h('table', { class: 'data-table data-table-wide' },
        h('thead', null, h('tr', null,
          h('th', null, '方案'), h('th', null, '锥角'), h('th', null, '壁材'), h('th', null, '流型'),
          h('th', null, '卸料速率'), h('th', null, '50%时间'), h('th', null, '壁/核比'),
          h('th', null, '整体流评分'), h('th', null, '起拱'),
        )),
        h('tbody', null, ...ordered.map(({ s, r }) => h('tr', { class: r.regime === 'arch' ? 'row-arch' : '' },
          h('td', null, s.name),
          h('td', { class: 'num strong', style: { color: angleColor(s.coneAngleDeg) } }, `${s.coneAngleDeg}°`),
          h('td', null, s.wallMaterialId),
          h('td', null, regimeBadge(r.regime)),
          h('td', { class: 'num strong' }, `${r.dischargeRateKgS} kg/s`),
          h('td', { class: 'num' }, r.timeTo50Sec != null ? fmtTime(r.timeTo50Sec) : '未达'),
          h('td', { class: 'num' }, r.wallCoreRatio.toFixed(2)),
          h('td', { class: 'num' }, r.massFlowScore.toFixed(2)),
          h('td', { class: 'num' }, `${r.archEpisodes} 次 / ${r.archTotalSec}s`),
        ))),
      ),
    );

    const actions = h('div', { class: 'btn-row' },
      h('button', {
        class: 'btn btn-primary',
        onClick: () => exportReport({ material, schemes: ordered.map((x) => x.s), metrics: runs, aids: ctx.aids }),
      }, icon('download', 16), '导出改造建议报告 (.md)'),
      h('button', { class: 'btn btn-ghost', onClick: () => ctx.navigate('#/analysis') }, icon('analysis', 15), '在流型分析中查看剖面'),
    );

    const chartsCard = h('div', { class: 'card' },
      h('h3', { class: 'panel-title' }, icon('compare', 17), '卸料速度 vs 锥角'),
      h('div', { class: 'chart-grid-2' },
        h('div', { class: 'chart-wrap' }, h('div', { class: 'chart-title' }, '平均卸料速率（柱状）'), barCanvas),
        h('div', { class: 'chart-wrap' }, h('div', { class: 'chart-title' }, '壁/核速度比与整体流评分（趋势线）'), trendCanvas),
      ),
    );

    resultHost.append(verdict, chartsCard, h('div', { class: 'card' }, h('h3', { class: 'panel-title' }, '详细指标'), table, actions));

    requestAnimationFrame(() => {
      drawBarChart(barCanvas, ordered.map(({ s, r }) => ({
        label: `${s.coneAngleDeg}°`, value: r.dischargeRateKgS,
        color: regimeColor(r.regime), sub: regimeLabel(r.regime), highlight: s.coneAngleDeg === 75,
      })), { height: 280, yLabel: 'kg/s', yFormatter: (v) => v.toFixed(0) });
      drawLineChart(trendCanvas, [
        { label: '壁/核速度比', color: '#38bdf8', points: ordered.map(({ s, r }) => [s.coneAngleDeg, r.wallCoreRatio] as [number, number]), yMin: 0, yMax: 1.2 },
        { label: '整体流评分', color: '#22c496', points: ordered.map(({ s, r }) => [s.coneAngleDeg, r.massFlowScore] as [number, number]), yMin: 0, yMax: 1 },
      ], { height: 280, xLabel: '锥角 α (°)', yTicks: 5 });
    });
  }

  const setupCard = h('div', { class: 'card compare-setup' },
    h('div', { class: 'form-row-wrap' },
      labeled('对比物料', matSel),
      labeled('颗粒规模', countSel),
      h('div', { class: 'field field-actions' }, h('span', { class: 'field-label' }, '操作'), h('div', { class: 'btn-row' }, runBtn, selectAllBtn, clearBtn)),
    ),
    h('div', { class: 'field' },
      h('span', { class: 'field-label' }, '选择参与对比的仓型方案（建议保留四个等出口/等壁材的锥角方案）'),
      schemeList,
    ),
  );

  root.append(
    h('div', { class: 'page-head' },
      h('div', null,
        h('h1', { class: 'page-title' }, icon('compare', 22), '方案对比'),
        h('p', { class: 'page-desc' }, '固定物料与出口，只改变锥角，批量运行 GPU DEM 卸料仿真，对比卸料速度、流型转变与起拱频次，并一键导出改造建议。'),
      ),
    ),
    setupCard,
    progressHost,
    resultHost,
  );
  return () => {};
}

function labeled(label: string, input: HTMLElement): HTMLElement {
  return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), input);
}

function regimeLabel(r: string): string {
  return { mass: '整体流', mixed: '混合流型', funnel: '漏斗流', arch: '起拱', unknown: '待机' }[r] ?? r;
}
function regimeColor(r: string): string {
  return { mass: '#22c496', mixed: '#f59e0b', funnel: '#f97316', arch: '#eb2d5a', unknown: '#64748b' }[r] ?? '#38bdf8';
}
function angleColor(a: number): string {
  if (a >= 68) return '#22c496';
  if (a >= 55) return '#38bdf8';
  if (a >= 48) return '#f59e0b';
  return '#f97316';
}
