// 无头基准仿真：同一引擎跑完整 装料→沉降→开阀卸料 流程，产出 RunMetrics
// 对比页与 scripts/verify.mjs 自动化验证共用，保证“看到的趋势”来自真实 GPU 仿真。
import type { AidDevice, Material, RunMetrics, SiloSscheme, DischargeSample, FlowRegime } from '../core/types';
import { Simulation } from './engine';
import { buildGeometry, buildTuning, PHYS_DT, massFlowScore } from './geometry';
import { reduceStats, buildSection, ArchMonitor } from './analysis';

export interface BenchOptions {
  material: Material;
  silo: SiloSscheme;
  aids?: AidDevice[];
  count?: number;
  seed?: number;
  maxSimSec?: number;
  /** 达到该排出比例即结束 */
  targetPct?: number;
  onProgress?: (p: BenchProgress) => void;
}

export interface BenchProgress {
  siloId: string;
  stage: 'loading' | 'settle' | 'discharge' | 'done';
  pct: number; // 0..1 总进度
  message: string;
}

export async function runBenchmarkOne(opts: BenchOptions): Promise<RunMetrics> {
  const { material, silo, aids = [] } = opts;
  const count = opts.count ?? 120000;
  const maxSimSec = opts.maxSimSec ?? 42;
  const targetPct = opts.targetPct ?? 0.9;
  const onProgress = opts.onProgress;

  const geo = buildGeometry(silo);
  const tuning = buildTuning(material, silo, aids);
  const engine = await Simulation.create({
    count,
    geo,
    tuning,
    materialColor: material.color,
    wallMaterialId: silo.wallMaterialId,
  });

  const report = (stage: BenchProgress['stage'], pct: number, message: string) =>
    onProgress?.({ siloId: silo.id, stage, pct, message });

  try {
    // ---- 装料：分批从顶部生成，颗粒自由堆积成休止角 ----
    const loadBatches = 200;
    const batchN = Math.ceil(count / loadBatches);
    for (let b = 0; b < loadBatches; b++) {
      engine.spawnBatch(batchN);
      for (let k = 0; k < 3; k++) engine.stepOnce(PHYS_DT);
      if (b % 25 === 0) report('loading', (b / loadBatches) * 0.35, `装料堆积 ${Math.round(((b + 1) / loadBatches) * count)} 颗`);
      // 让浏览器有机会处理事件（基准在页面主线程运行时保持进度 UI 更新）
      if (b % 20 === 0) await yieldToUi();
    }
    // ---- 沉降稳定 ----
    for (let k = 0; k < 240; k++) {
      engine.stepOnce(PHYS_DT);
      if (k % 60 === 0) await yieldToUi();
    }
    report('settle', 0.4, '料堆沉降稳定');

    // ---- 开阀卸料 ----
    engine.setValve(true);
    const monitor = new ArchMonitor();
    const series: DischargeSample[] = [];
    const maxSteps = Math.floor(maxSimSec / PHYS_DT);
    const sampleEvery = 24; // 每 0.1s 采样一次（兼顾曲线密度与回读开销）
    const tOpen = engine.simTime;
    let prevDead = 0;
    let prevT = engine.simTime;
    let wallRatioSum = 0, wallRatioN = 0, scoreSum = 0;
    const regimeVotes = new Map<FlowRegime, number>();
    let finalRaw: Float32Array | null = null;
    let timeTo50: number | null = null;
    let stopped = false;

    for (let step = 0; step < maxSteps; step++) {
      engine.stepOnce(PHYS_DT);
      if (step % sampleEvery !== 0) continue;

      const raw = await engine.sampleStats();
      finalRaw = raw;
      const s = reduceStats(raw, count, geo);
      const t = engine.simTime;
      const dtS = Math.max(1e-4, t - prevT);
      const pps = (s.dead - prevDead) / dtS;
      const rateKgS = pps * tuning.massPerParticle;
      prevDead = s.dead;
      prevT = t;

      const { archStarted, archBroken, regime } = monitor.update(t, s.dead, s, true, count);
      // 起拱信号联锁：配置了空气炮时立即补一次爆破（定时爆破仍按 interval 执行）
      if (archStarted && aids.some((a) => a.type === 'air-cannon' && a.enabled)) engine.fireCannon();
      if (regime !== 'unknown') regimeVotes.set(regime, (regimeVotes.get(regime) ?? 0) + 1);

      const pct = s.dead / count;
      if (pct >= 0.5 && timeTo50 === null) timeTo50 = t - tOpen;
      if (pct > 0.05) {
        wallRatioSum += s.wallCoreRatio;
        wallRatioN++;
        scoreSum += massFlowScore(s.wallCoreRatio, s.stagnantWallFrac);
      }
      series.push({
        t: +(t - tOpen).toFixed(3),
        pct: +pct.toFixed(4),
        rateKgS: +rateKgS.toFixed(2),
        wallRatio: +s.wallCoreRatio.toFixed(3),
        regime,
      });

      if (step % (sampleEvery * 10) === 0) {
        const prog = 0.4 + 0.6 * Math.min(1, step / maxSteps);
        report('discharge', prog, `卸料 ${(pct * 100).toFixed(0)}% · ${rateKgS.toFixed(1)} kg/s · ${regimeLabel(regime)}${monitor.archActive ? ' · 起拱!' : ''}`);
        await yieldToUi();
      }
      if (pct >= targetPct) { stopped = true; break; }
    }

    if (!finalRaw) throw new Error('基准仿真未产生统计数据');
    const last = reduceStats(finalRaw, count, geo);
    const tEnd = engine.simTime;
    const dur = Math.max(0.1, tEnd - tOpen);
    const dischargedMass = last.dead * tuning.massPerParticle;
    const avgRate = dischargedMass / dur;
    const avgPps = last.dead / dur;
    const avgWallRatio = wallRatioN > 0 ? wallRatioSum / wallRatioN : last.wallCoreRatio;
    const avgScore = wallRatioN > 0 ? scoreSum / wallRatioN : massFlowScore(last.wallCoreRatio, last.stagnantWallFrac);

    // 流型总结：起拱持续较久优先判 arch；否则取采样投票
    let regime: FlowRegime;
    if (monitor.archActive || monitor.totalArchSec > 1.5) regime = 'arch';
    else {
      let best: FlowRegime = 'mixed';
      let bestN = -1;
      regimeVotes.forEach((n, r) => {
        if (r !== 'unknown' && n > bestN) { bestN = n; best = r; }
      });
      regime = best;
    }

    // 抽稀曲线到 ≤ 140 点
    const stride = Math.max(1, Math.ceil(series.length / 140));
    const seriesOut = series.filter((_, i) => i % stride === 0);
    const section = buildSection(finalRaw, count, geo);

    report('done', 1, `完成：${avgRate.toFixed(1)} kg/s，${regimeLabel(regime)}，起拱 ${monitor.episodes} 次`);

    return {
      id: `run-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`,
      materialId: material.id,
      siloId: silo.id,
      aidIds: aids.filter((a) => a.enabled).map((a) => a.id),
      particleCount: count,
      createdAt: Date.now(),
      simDurationSec: +(tEnd - 0).toFixed(2),
      dischargedPct: +(last.dead / count).toFixed(4),
      dischargeRateKgS: +avgRate.toFixed(2),
      dischargeRatePps: Math.round(avgPps),
      timeTo50Sec: timeTo50 != null ? +timeTo50.toFixed(2) : null,
      wallCoreRatio: +avgWallRatio.toFixed(3),
      massFlowScore: +avgScore.toFixed(3),
      regime,
      archEpisodes: monitor.episodes,
      archTotalSec: +monitor.totalArchSec.toFixed(2),
      series: seriesOut,
      section,
      ...(stopped ? {} : {}),
    };
  } finally {
    engine.dispose();
  }
}

function regimeLabel(r: FlowRegime): string {
  switch (r) {
    case 'mass': return '整体流';
    case 'mixed': return '混合流型';
    case 'funnel': return '漏斗流';
    case 'arch': return '起拱';
    default: return '未判定';
  }
}

function yieldToUi(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
