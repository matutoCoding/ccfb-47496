import { app } from '../../app/app';
import { h, card, btn, badge, clear } from '../widgets';
import { StageView } from '../stage';
import { lineChart, barChart, gauge, chartPlaceholder } from '../charts';
import type { ColorMode } from '../../core/types';

const REGIME_DESC: Record<string, { title: string; tone: string; rows: string[] }> = {
  mass: {
    title: '整体流 Mass Flow', tone: 'green',
    rows: ['全截面颗粒同步下行，仓壁与中心速度接近（MFI≈1）', '料层保持水平下降，示踪层不发生中心塌陷', '锥角陡、壁面光滑、物料干燥时出现，卸料稳定、不易起拱'],
  },
  transition: {
    title: '过渡流 Transitional', tone: 'amber',
    rows: ['近壁速度略低于中心，锥斗肩部出现缓慢移动区', 'MFI 约 0.45–0.72，示踪层开始轻微变形', '锥角/壁摩擦处于临界区间，建议加大锥角或加衬板'],
  },
  funnel: {
    title: '漏斗流 Funnel Flow', tone: 'red',
    rows: ['中心形成快速通道，近壁/肩部物料停滞（MFI<0.45）', '示踪层被中心通道拉成 V 形漏斗，先卸中心、后卸壁料', '浅锥、高壁摩擦、细湿物料典型表现，易残留、易起拱'],
  },
  arch: {
    title: '起拱堵料 Arching', tone: 'red',
    rows: ['出口上方颗粒形成力链拱/粘结拱，流量跌至近零', '桥接评分高、拱区颗粒低速且横向覆盖出口', '需振动器/空气炮破拱，或从锥角、出口、衬板、含水率改造'],
  },
};

export function mountAnalysis(root: HTMLElement): () => void {
  const session = app.session!;
  clear(root);

  // 模式切换
  const modeSeg = h('div', { class: 'seg' },
    ...(['layer', 'speed', 'flow'] as ColorMode[]).map((m) =>
      h('button', {
        class: `seg-btn${app.colorMode === m ? ' active' : ''}`,
        onclick: (e: MouseEvent) => {
          app.setColorMode(m);
          modeSeg.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
          (e.currentTarget as HTMLElement).classList.add('active');
        },
      }, m === 'layer' ? '层位示踪' : m === 'speed' ? '速度热力' : '流态分区'),
    ),
  );

  const stageView = new StageView(session);
  const stageFrame = h('div', { class: 'stage-frame stage-frame-tall' },
    stageView.wrap,
    h('div', { class: 'hud hud-tl' },
      badge('流型分析视图', 'blue'),
      h('span', { class: 'hud-fps' }, `${session.telemetry.fps} FPS`),
    ),
  );
  const stageCard = card('实时流型剖面（与卸料仿真同一 GPU 世界）', modeSeg, stageFrame);

  // 指标 + 仪表
  const gaugeCanvas = h('canvas', { class: 'gauge-canvas' });
  const mfiText = h('div', { class: 'big-metric' }, '—');
  const stagText = h('div', { class: 'big-metric' }, '—');
  const chanText = h('div', { class: 'big-metric' }, '—');
  const bridgeText = h('div', { class: 'big-metric' }, '—');
  const regimeBox = h('div', { class: 'regime-box' });

  const metricCard = card('流型量化指标',
    h('div', { class: 'analysis-metric-row' }, gaugeCanvas,
      h('div', { class: 'analysis-metric-list' },
        bigItem('MFI 质量流指数', mfiText, '近壁下行速度 / 中心下行速度'),
        bigItem('停滞区占比', stagText, '仓内速度 < 0.035 m/s 的颗粒比例'),
        bigItem('中心/壁面速度比', chanText, '>1.5 提示中心通道'),
        bigItem('出口桥接评分', bridgeText, '出口宽度低速覆盖度'),
      )),
    regimeBox,
  );

  // 速度剖面
  const profileCanvas = h('canvas', { class: 'chart-canvas' });
  const profileCard = card('锥段水平速度剖面（下行速度均值，按归一化位置 u=x/半宽）',
    profileCanvas,
    h('div', { class: 'chart-note' }, '三条曲线分别为锥斗下部(8–40% Hc)、中部(40–72%)、上部(72–98%)；整体流时三条曲线在 u∈[-1,1] 上近似平坦，漏斗流时中心(u≈0)尖峰、壁面(u≈±1)趋近 0。'),
  );

  // 判据说明
  const criterionCard = card('流型判据（自研分析）',
    h('div', { class: 'regime-cards' },
      ...Object.entries(REGIME_DESC).map(([key, d]) => regimeCard(key, d)),
    ),
  );

  // 锥角趋势（来自对比页扫描）
  const trendHost = h('div', {});
  const trendCard = card('锥角 → 流型转变趋势（方案对比实测）', trendHost);

  root.append(
    h('div', { class: 'page-head' },
      h('div', {}, h('h2', { class: 'page-title' }, '流型分析'),
        h('p', { class: 'page-desc' }, '基于 GPU 粒子快照实时计算速度场与空间分布，自动判别整体流 / 过渡流 / 漏斗流 / 起拱，并给出锥角转变趋势。')),
      btn('去跑锥角对比 →', () => { location.hash = '#/compare'; }, { variant: 'primary' }),
    ),
    h('div', { class: 'analysis-grid' }, stageCard, metricCard),
    profileCard,
    trendCard,
    criterionCard,
  );

  function drawTrend() {
    clear(trendHost);
    const sweep = app.sweep;
    if (!sweep || !sweep.length) {
      trendHost.append(chartPlaceholder('尚未运行锥角扫描 —— 请前往「方案对比」页运行 42°/52°/62°/72° 角度扫描，这里将绘制 MFI 与卸料速率随锥角的转变曲线。'));
      return;
    }
    const sorted = [...sweep].sort((a, b) => a.silo.alpha - b.silo.alpha);
    const c1 = h('canvas', { class: 'chart-canvas' });
    const c2 = h('canvas', { class: 'chart-canvas' });
    trendHost.append(h('div', { class: 'chart-grid-2' },
      h('div', {}, h('h4', { class: 'chart-sub' }, 'MFI 随锥角变化（流型转变）'), c1),
      h('div', {}, h('h4', { class: 'chart-sub' }, '平均卸料速率（粒/s）'), c2),
    ));
    requestAnimationFrame(() => {
      lineChart(c1, [{
        label: 'MFI', color: '#38bdf8',
        points: sorted.map((r) => [r.silo.alpha, r.mfiEnd] as [number, number]),
        fill: true,
      }], { height: 240, xLabel: '锥角 α (°)', yLabel: 'MFI', yMin: 0, yMax: 1 });
      barChart(c2, sorted.map((r) => ({
        label: `${r.silo.alpha}°`, value: r.avgRate,
        color: r.archOccurred ? '#f87171' : r.regime === 'mass' ? '#34d399' : '#fbbf24',
      })), { height: 240, yLabel: '粒/s', format: (v) => fmt(v) });
    });
  }
  drawTrend();

  const update = () => {
    const t = session.telemetry;
    gauge(gaugeCanvas, t.mfi, 'MFI 质量流指数');
    mfiText.textContent = t.mfi ? t.mfi.toFixed(2) : '—';
    stagText.textContent = `${(t.stagnantFrac * 100).toFixed(0)}%`;
    chanText.textContent = t.channelRatio > 5 ? '>5' : t.channelRatio.toFixed(2);
    bridgeText.textContent = `${Math.round(t.bridgeScore * 100)}%`;
    const d = REGIME_DESC[t.regime];
    regimeBox.innerHTML = '';
    regimeBox.append(
      h('div', { class: `regime-current regime-current-${t.regime}` },
        h('strong', {}, `当前判定：${d?.title ?? t.regime}`),
        h('span', {}, t.phase === 'arching' ? `起拱持续 ${t.archDuration.toFixed(1)}s` : `速率 ${t.dischargeRate.toFixed(0)} 粒/s · ${t.phase === 'filling' ? '装料阶段' : ''}`),
      ),
    );
    const p = session.profile;
    const pc = profileCanvas;
    if (p && p.xs.length) {
      lineChart(pc, [
        { label: '锥下部', color: '#f87171', points: p.xs.map((x, i) => [x, p.lower[i]] as [number, number]) },
        { label: '锥中部', color: '#fbbf24', points: p.xs.map((x, i) => [x, p.mid[i]] as [number, number]) },
        { label: '锥上部', color: '#38bdf8', points: p.xs.map((x, i) => [x, p.upper[i]] as [number, number]) },
      ], { height: 230, yLabel: '下行速度 m/s', xTicks: 4 });
    }
  };
  const unsub = session.subscribe(update);
  const unsubApp = app.subscribe(() => drawTrend());
  update();

  return () => {
    unsub();
    unsubApp();
    stageView.destroy();
  };
}

function bigItem(label: string, valueEl: HTMLElement, hint: string): HTMLElement {
  return h('div', { class: 'big-item' },
    h('div', { class: 'big-item-label' }, label),
    valueEl,
    h('div', { class: 'big-item-hint' }, hint),
  );
}

function regimeCard(key: string, d: { title: string; tone: string; rows: string[] }): HTMLElement {
  return h('div', { class: `regime-card regime-${key}` },
    h('div', { class: 'regime-card-head' },
      h('strong', {}, d.title),
      h('span', { class: `regime-dot regime-dot-${d.tone}`, title: d.tone }),
    ),
    h('ul', {}, ...d.rows.map((r) => h('li', {}, r))),
  );
}

function fmt(n: number): string {
  return n.toLocaleString('zh-CN');
}
