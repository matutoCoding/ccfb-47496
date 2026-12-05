// 页面 4：流型分析 —— 运行/查看分析记录：轴向剖面着色、径向速度、卸料曲线、流型判读
import type { AppContext } from '../app/context';
import type { RunMetrics } from '../core/types';
import { h, icon, toast, regimeBadge, drawLineChart, drawSectionHeatmap, drawRadialProfile, modal, fmtTime } from '../app/ui';
import { runBenchmarkOne } from '../sim/benchmark';
import { materialById, siloById } from '../core/seed';
import { recommendedConeAngleDeg } from '../sim/geometry';
import { wallById } from '../core/seed';
import { exportReport } from '../app/report';

export function renderPage(ctx: AppContext, root: HTMLElement): () => void {
  root.replaceChildren();

  const runSel = h('select', { class: 'input' }) as HTMLSelectElement;
  const matSel = h('select', { class: 'input' }, ...ctx.materials.map((m) => h('option', { value: m.id, ...(ctx.selection.materialId === m.id ? { selected: true } : {}) }, m.name))) as HTMLSelectElement;
  const siloSel = h('select', { class: 'input' }, ...ctx.silos.map((s) => h('option', { value: s.id, ...(ctx.selection.siloId === s.id ? { selected: true } : {}) }, s.name))) as HTMLSelectElement;
  const countSel = h('select', { class: 'input' },
    [60000, 120000, 200000].map((c) => h('option', { value: String(c), ...(c === 120000 ? { selected: true } : {}) }, `${c.toLocaleString()} 颗`))) as HTMLSelectElement;
  const aidsChk = h('input', { type: 'checkbox', class: 'checkbox' }) as HTMLInputElement;
  const runBtn = h('button', { class: 'btn btn-primary' }, icon('analysis', 16), '运行流型分析');
  const progressHost = h('div', { class: 'bench-progress', hidden: true },
    h('div', { class: 'progress' }, h('div', { class: 'progress-fill', id: 'bench-fill', style: { width: '0%' } })),
    h('div', { class: 'progress-label', id: 'bench-msg' }, '准备中…'),
  );
  const resultHost = h('div', { class: 'analysis-result' });

  function fillRunOptions(selectedId?: string) {
    runSel.replaceChildren();
    if (ctx.runs.length === 0) {
      runSel.append(h('option', { value: '' }, '（暂无记录 —— 运行一次分析，或在仿真页保存）'));
      return;
    }
    for (const r of ctx.runs) {
      const m = ctx.materials.find((x) => x.id === r.materialId)?.name ?? r.materialId;
      const s = ctx.silos.find((x) => x.id === r.siloId)?.name ?? r.siloId;
      const d = new Date(r.createdAt);
      const label = `${m} × ${s} · ${r.regime} · ${d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}`;
      runSel.append(h('option', { value: r.id, ...(r.id === selectedId ? { selected: true } : {}) }, label));
    }
  }

  function currentRun(): RunMetrics | null {
    const id = runSel.value;
    return ctx.runs.find((r) => r.id === id) ?? ctx.runs[0] ?? null;
  }

  runSel.addEventListener('change', () => renderResult(currentRun()));

  runBtn.addEventListener('click', async () => {
    const material = materialById(matSel.value, ctx.materials);
    const silo = siloById(siloSel.value, ctx.silos);
    const count = Number(countSel.value);
    const aids = aidsChk.checked ? ctx.aids.filter((a) => a.enabled) : [];
    runBtn.disabled = true;
    progressHost.hidden = false;
    const fill = progressHost.querySelector('#bench-fill') as HTMLElement;
    const msg = progressHost.querySelector('#bench-msg') as HTMLElement;
    try {
      const run = await runBenchmarkOne({
        material, silo, aids, count,
        onProgress: (p) => {
          fill.style.width = `${Math.round(p.pct * 100)}%`;
          msg.textContent = p.message;
        },
      });
      await ctx.saveRun(run);
      fillRunOptions(run.id);
      renderResult(run);
      toast('流型分析完成，记录已保存', 'success');
    } catch (e) {
      console.error(e);
      toast(`分析失败：${(e as Error).message}`, 'error', 6000);
      msg.textContent = `失败：${(e as Error).message}`;
    } finally {
      runBtn.disabled = false;
    }
  });

  function renderResult(run: RunMetrics | null) {
    resultHost.replaceChildren();
    if (!run) {
      resultHost.append(h('div', { class: 'card empty-state' },
        icon('analysis', 40),
        h('h3', null, '还没有流型分析记录'),
        h('p', { class: 'muted' }, '选择物料与仓型后点击「运行流型分析」，引擎将完成装料堆积、开阀卸料全过程并输出流型判定、剖面与曲线；也可以在「卸料仿真」页跑完后自动保存。'),
        h('div', { class: 'btn-row', style: { justifyContent: 'center' } },
          h('button', { class: 'btn btn-primary', onClick: () => ctx.navigate('#/sim') }, icon('sim', 15), '去实时仿真'),
        )));
      return;
    }
    const material = materialById(run.materialId, ctx.materials);
    const silo = siloById(run.siloId, ctx.silos);
    const wall = wallById(silo.wallMaterialId);
    const recAngle = recommendedConeAngleDeg(material, wall);

    // 判读文案
    const verdictText = interpret(run, silo.coneAngleDeg, recAngle);

    const scorePct = Math.round(run.massFlowScore * 100);
    const verdictCard = h('div', { class: 'card verdict-card' },
      h('div', { class: 'verdict-head' },
        h('div', null,
          h('div', { class: 'verdict-sub' }, `${material.name} · ${silo.name}`),
          h('div', { class: 'verdict-badge' }, regimeBadge(run.regime)),
        ),
        h('div', { class: 'score-gauge' },
          h('div', { class: 'score-ring', style: { background: `conic-gradient(${scoreColor(run.massFlowScore)} ${scorePct * 3.6}deg, #1c2836 0deg)` } },
            h('div', { class: 'score-ring-inner' }, h('b', null, `${scorePct}`), h('span', null, '整体流评分'))),
        ),
      ),
      h('p', { class: 'verdict-text' }, verdictText),
      h('div', { class: 'metric-grid' },
        m('卸料速率', `${run.dischargeRateKgS}`, 'kg/s'),
        m('等效粒子速率', run.dischargeRatePps.toLocaleString(), '颗/s'),
        m('到 50% 卸料', run.timeTo50Sec != null ? fmtTime(run.timeTo50Sec) : '未达成', ''),
        m('壁/核速度比', run.wallCoreRatio.toFixed(2), ''),
        m('起拱事件', String(run.archEpisodes), `累计 ${run.archTotalSec}s`),
        m('排出比例', `${(run.dischargedPct * 100).toFixed(0)}`, '%'),
      ),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn btn-primary', onClick: () => exportReport({ material, schemes: [silo], metrics: [run], aids: ctx.aids }) }, icon('download', 15), '导出改造建议 (.md)'),
        h('button', {
          class: 'btn btn-ghost',
          onClick: () => modal({
            title: '删除分析记录',
            body: h('p', null, '确定删除这条运行记录？'),
            actions: [{ label: '取消', kind: 'ghost' }, { label: '删除', kind: 'danger', onClick: async (c) => { await ctx.deleteRun(run.id); fillRunOptions(); renderResult(currentRun()); c(); } }],
          }),
        }, icon('trash', 14), '删除记录'),
      ),
    );

    // 剖面
    const sectionCard = h('div', { class: 'card' },
      h('h3', { class: 'panel-title' }, icon('cube', 17), '轴向剖面流型图（仿真末态）'),
      h('div', { class: 'chart-wrap' }, h('canvas', { class: 'chart-canvas section-canvas' })),
      legend(),
      h('p', { class: 'field-hint' }, '颜色由每颗粒的瞬时速度、贴壁距离与喉口位置实时分类：灰褐=停滞区，橙=漏斗流核心通道，青绿=整体流下行，红=起拱区。'),
    );

    // 曲线
    const curveCard = h('div', { class: 'card' },
      h('h3', { class: 'panel-title' }, icon('analysis', 17), '卸料过程曲线'),
      h('div', { class: 'chart-grid-2' },
        h('div', { class: 'chart-wrap' }, h('div', { class: 'chart-title' }, '排出比例'), h('canvas', { class: 'chart-canvas', id: 'an-pct' })),
        h('div', { class: 'chart-wrap' }, h('div', { class: 'chart-title' }, '瞬时卸料速率'), h('canvas', { class: 'chart-canvas', id: 'an-rate' })),
      ),
      h('div', { class: 'chart-wrap' }, h('div', { class: 'chart-title' }, '径向平均下行速度剖面（末态）'), h('canvas', { class: 'chart-canvas', id: 'an-radial' })),
    );

    const criterionCard = h('div', { class: 'card info-card' },
      h('h3', null, icon('warning', 18), '流型判据（本平台量化口径）'),
      h('ul', { class: 'info-list' },
        h('li', null, h('b', null, '整体流 mass'), '：壁面区/核心区下行速度比 r≥0.62，且贴壁慢粒占比<22% —— 全截面同步流动，无死区。'),
        h('li', null, h('b', null, '混合流型 mixed'), '：0.38≤r<0.62 —— 壁面滞后但仍有下行，锥角接近临界。'),
        h('li', null, h('b', null, '漏斗流 funnel'), '：r<0.38 —— 中心形成快速通道，锥壁/仓肩物料滞留，是结拱与离析的温床。'),
        h('li', null, h('b', null, '起拱 arch'), '：开阀后喉口慢粒占比>55%、排出速率<140 颗/s 持续 0.9s 仿真时间即自动确认；速率恢复持续 0.35s 判定拱破。'),
      ),
    );

    resultHost.append(verdictCard, sectionCard, curveCard, criterionCard);

    // 绘制图表（等待挂载后取尺寸）
    requestAnimationFrame(() => {
      const secCanvas = sectionCard.querySelector('.section-canvas') as HTMLCanvasElement;
      if (run.section) drawSectionHeatmap(secCanvas, run.section);
      const pctCanvas = resultHost.querySelector('#an-pct') as HTMLCanvasElement;
      const rateCanvas = resultHost.querySelector('#an-rate') as HTMLCanvasElement;
      const radCanvas = resultHost.querySelector('#an-radial') as HTMLCanvasElement;
      drawLineChart(pctCanvas, [{
        label: '排出 %', color: '#38bdf8',
        points: run.series.map((p) => [p.t, p.pct * 100] as [number, number]), yMin: 0, yMax: 100,
      }], { height: 210, yTicks: 4, legend: false, yFormatter: (v) => `${v.toFixed(0)}`, xLabel: 's' });
      drawLineChart(rateCanvas, [{
        label: 'kg/s', color: '#f59e0b',
        points: run.series.map((p) => [p.t, p.rateKgS] as [number, number]),
      }], { height: 210, yTicks: 4, legend: false, yFormatter: (v) => v.toFixed(0), xLabel: 's' });
      if (run.section) drawRadialProfile(radCanvas, run.section);
    });
  }

  function m(label: string, value: string, unit: string): HTMLElement {
    return h('div', { class: 'metric' }, h('div', { class: 'metric-label' }, label), h('div', { class: 'metric-value' }, value, unit ? h('span', { class: 'metric-unit' }, unit) : null));
  }

  function legend(): HTMLElement {
    const items: [string, string][] = [
      ['停滞区', '#605a52'], ['漏斗核心', '#ec6e28'], ['整体流', '#22c496'], ['起拱区', '#eb2d5a'],
    ];
    return h('div', { class: 'legend-row' }, ...items.map(([label, color]) =>
      h('span', { class: 'legend-item' }, h('span', { class: 'legend-swatch', style: { background: color } }), label)));
  }

  const controls = h('div', { class: 'card analysis-controls' },
    h('div', { class: 'form-row-wrap' },
      labeled('分析记录', runSel),
      labeled('物料', matSel),
      labeled('仓型', siloSel),
      labeled('颗粒数', countSel),
      h('label', { class: 'field field-check' }, aidsChk, h('span', null, '含已启用助流装置')),
      runBtn,
    ),
    progressHost,
  );

  root.append(
    h('div', { class: 'page-head' },
      h('div', null,
        h('h1', { class: 'page-title' }, icon('analysis', 22), '流型分析'),
        h('p', { class: 'page-desc' }, '基于 GPU 仿真的速度场与接触统计，自动判定整体流 / 漏斗流 / 起拱，输出轴向剖面、径向速度与卸料曲线。'),
      ),
    ),
    controls,
    resultHost,
  );

  fillRunOptions(ctx.runs[0]?.id);
  renderResult(currentRun());

  return () => { /* 无定时器/订阅 */ };
}

function labeled(label: string, input: HTMLElement): HTMLElement {
  return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), input);
}

function scoreColor(score: number): string {
  if (score >= 0.7) return '#22c496';
  if (score >= 0.45) return '#f59e0b';
  return '#eb2d5a';
}

function interpret(run: RunMetrics, angle: number, recAngle: number): string {
  const parts: string[] = [];
  const scorePct = Math.round(run.massFlowScore * 100);
  if (run.regime === 'arch') {
    parts.push(`本次工况自动识别到 ${run.archEpisodes} 次出口起拱（累计 ${run.archTotalSec}s）：喉口颗粒力链自持、排出近乎停滞，是典型的结拱堵料，应优先启用空气炮/振动器并加大出口或加陡锥角。`);
  } else if (run.regime === 'funnel') {
    parts.push(`流型判定为漏斗流（整体流评分 ${scorePct}/100）：中心形成快速下行通道，锥壁与仓肩物料滞后、出现停滞区，卸料速率随料位下降而衰减，是结拱与物料离析的温床。`);
  } else if (run.regime === 'mixed') {
    parts.push(`流型处于混合/过渡状态（整体流评分 ${scorePct}/100）：壁面物料部分滞后、局部停滞，锥角 ${angle}° 接近该物料与壁材组合的流型转变临界，加陡 5°–10° 或更换减摩衬板即可转入整体流。`);
  } else {
    parts.push(`流型判定为整体流（整体流评分 ${scorePct}/100）：中段锥带壁面环与中心带下行速度接近、壁面停滞比例很低，整个截面同步流动，无明显死区。`);
  }
  parts.push(`对该物料与壁材组合，工程经验建议锥壁-水平面夹角不低于约 ${recAngle}°；当前方案为 ${angle}°，${angle >= recAngle ? '已达到建议区间，若仍偶发起拱应重点核查出口尺寸与助流装置' : '低于建议值，宜加陡锥角，或内衬 UHMWPE/抛光不锈钢以降低壁面摩擦'}`);
  if (run.aidIds.length > 0) parts.push('本次运行包含助流装置，可在「助流装置」页对照无助流工况评估破拱与提速效果。');
  return parts.join(' ');
}
