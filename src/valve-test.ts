// 物理快速试验台（仅被 scripts/valve-check.mjs 驱动）
// 默认场景：装料→沉降→闭阀/开阀保持，报告死亡数与速度场
// trace=1：少量颗粒一次性落下，逐 0.1s 记录 y 分布，定位阀门穿透
import { Simulation } from './sim/engine';
import { buildGeometry, buildTuning, PHYS_DT } from './sim/geometry';
import { reduceStats } from './sim/analysis';
import { SEED_MATERIALS, SEED_SILOS } from './core/seed';

async function main() {
  const q = new URLSearchParams(location.search);
  const count = Number(q.get('count') ?? 40000);
  const angle = Number(q.get('angle') ?? 60);
  const materialId = q.get('mat') ?? 'mat-feed-pellet';
  const siloId = q.get('silo') ?? '';
  const holdSec = Number(q.get('hold') ?? 6);
  const openValve = q.get('valve') === 'open';
  const aid = q.get('aid') ?? '';
  const traceMode = q.get('trace') === '1';
  const benchMode = q.get('bench') === '1';

  const silo = SEED_SILOS.find((s) => s.id === siloId) ?? { ...SEED_SILOS[4], coneAngleDeg: angle, id: 'harness-silo' };
  const mat = SEED_MATERIALS.find((m) => m.id === materialId) ?? SEED_MATERIALS[1];
  const aids: Parameters<typeof buildTuning>[2] = [];
  if (aid === 'vib') aids.push({ id: 'v', type: 'vibrator', name: 'v', enabled: true, frequencyHz: 50, amplitudeMm: 1.2, positionT: 0.32 });
  if (aid === 'cannon') aids.push({ id: 'c', type: 'air-cannon', name: 'c', enabled: true, pressureMpa: 0.6, intervalSec: 6, nozzleHeightMm: 250 });

  const report: Record<string, unknown> = {
    params: { count, angle, materialId, silo: silo.name, holdSec, openValve, aid, traceMode },
  };
  const finish = () => {
    const el = document.getElementById('report');
    if (el) el.textContent = JSON.stringify(report, null, 2);
    document.title = 'VALVE_TEST_DONE';
  };

  try {
    const geo = buildGeometry(silo);
    const tuning = buildTuning(mat, silo, aids);
    const engine = await Simulation.create({
      count: benchMode ? 200000 : traceMode ? 2000 : count, geo, tuning, materialColor: mat.color, wallMaterialId: silo.wallMaterialId,
    });

    if (benchMode) {
      const N = 200000;
      engine.spawnBatch(N);
      // 预热 + 计时：提交 60 个物理子步，末尾一次回读强制 GPU 排空
      for (let i = 0; i < 10; i++) engine.stepOnce(PHYS_DT);
      await engine.sampleStats();
      const t0 = performance.now();
      const STEPS = 60;
      for (let i = 0; i < STEPS; i++) engine.stepOnce(PHYS_DT);
      await engine.sampleStats(); // 同步点：等待所有提交完成
      const wall = performance.now() - t0;
      report.bench = { N, steps: STEPS, wallMs: Math.round(wall), msPerStep: +(wall / STEPS).toFixed(2), stepsPerSec: Math.round((STEPS / wall) * 1000) };
      report.ok = true;
      engine.dispose();
      finish();
      return;
    }

    if (traceMode) {
      const N = 2000;
      engine.spawnBatch(N);
      const trace: unknown[] = [];
      for (let i = 0; i < 3600; i++) {
        engine.stepOnce(PHYS_DT);
        if (i % 24 === 23) {
          const raw = await engine.sampleStats();
          let dead = 0, minY = 1e9, maxY = -1e9, belowValve = 0, ySum = 0, alive = 0;
          for (let k = 0; k < N; k++) {
            const y = raw[k * 4 + 1];
            if (y < -9995) { dead++; continue; }
            if (y < -9000) continue;
            alive++; ySum += y;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
            if (y < 0.045) belowValve++;
          }
          trace.push({ t: +engine.simTime.toFixed(2), dead, alive, minY: +minY.toFixed(3), maxY: +maxY.toFixed(3), belowValve, avgY: +(ySum / Math.max(1, alive)).toFixed(3) });
        }
      }
      report.trace = trace;
      report.ok = true;
      engine.dispose();
      finish();
      return;
    }

    const batches = 120;
    const batchN = Math.ceil(count / batches);
    for (let b = 0; b < batches; b++) {
      engine.spawnBatch(batchN);
      for (let k = 0; k < 2; k++) engine.stepOnce(PHYS_DT);
    }
    for (let k = 0; k < 240; k++) engine.stepOnce(PHYS_DT);

    const s0 = reduceStats(await engine.sampleStats(), count, geo);
    report.afterLoad = { dead: s0.dead, inactive: s0.inactive, active: s0.active, meanSpeed: +s0.meanSpeed.toFixed(4), throatCount: s0.throatCount, throatSlow: +s0.throatSlowFrac.toFixed(3) };

    if (openValve) engine.setValve(true);

    const steps = Math.floor(holdSec / PHYS_DT);
    const samples: unknown[] = [];
    for (let i = 0; i < steps; i++) {
      engine.stepOnce(PHYS_DT);
      if (i % 120 === 119) {
        const s = reduceStats(await engine.sampleStats(), count, geo);
        samples.push({
          t: +engine.simTime.toFixed(2), dead: s.dead, active: s.active,
          meanSpeed: +s.meanSpeed.toFixed(3), wallRatio: +s.wallCoreRatio.toFixed(3),
          bandRatio: +s.bandRatio.toFixed(3), bandStag: +s.bandStagnant.toFixed(3),
          stagnantWall: +s.stagnantWallFrac.toFixed(3), throatSlow: +s.throatSlowFrac.toFixed(2),
        });
      }
    }
    report.samples = samples;
    const s1 = reduceStats(await engine.sampleStats(), count, geo);
    report.final = { dead: s1.dead, active: s1.active, meanSpeed: +s1.meanSpeed.toFixed(4), wallRatio: +s1.wallCoreRatio.toFixed(3) };
    report.ok = true;
    engine.dispose();
  } catch (e) {
    report.ok = false;
    report.error = String((e as Error)?.stack ?? e);
  }
  finish();
}

void main();
