import { DemGpu, DemWorld, makePack } from './gpu-engine';
import { buildGeometry } from '../core/geometry';
import {
  derivePhysics, computeMetrics, classifyRegime, ArchDetector,
} from '../core/physics';
import { uid } from '../core/data';
import type {
  AidConfig, MaterialDef, SiloParams, TrialPoint, TrialResult,
} from '../core/types';

const H = 1 / 240;
const SETTLE_STEPS = 360;   // 1.5s 堆积稳定
const MAX_STEPS = 3360;      // 最长 14s 卸料
const CHUNK = 24;            // 每个编码器批次 0.1s
const ANA_EVERY = 3;         // 每 3 批（0.3s）分析一次

export interface RunTrialOptions {
  gpu: DemGpu;
  kind: 'angle' | 'aid';
  label: string;
  material: MaterialDef;
  silo: SiloParams;
  aid: AidConfig;
  n: number;
  /** 助流试验：起拱后启用的装置覆盖（angle 扫描传 null） */
  aidScenario?: 'none' | 'vibrator' | 'cannon' | 'both';
  onProgress?: (frac: number, label: string) => void;
  isCancelled?: () => boolean;
}

/** 以 60° 基准仓 85% 装料量标定单颗粒质量，保证跨方案 t/h 可比 */
function referenceKgPerParticle(m: MaterialDef, s: SiloParams, n: number): number {
  const ref = buildGeometry({ ...s, alpha: 60 });
  const yFill = ref.Hc + s.cylHeight * 0.85;
  const vCone = (Math.PI * ref.Hc) / 3 * (ref.B * ref.B + ref.B * ref.a + ref.a * ref.a);
  let vFill: number;
  if (yFill <= ref.Hc) {
    const ry = ref.a + (ref.B - ref.a) * (yFill / ref.Hc);
    vFill = (Math.PI * yFill) / 3 * (ref.a * ref.a + ref.a * ry + ry * ry);
  } else {
    vFill = vCone + Math.PI * ref.B * ref.B * (yFill - ref.Hc);
  }
  return (m.bulkDensity * vFill) / n;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function runTrial(o: RunTrialOptions): Promise<TrialResult | null> {
  const geo = buildGeometry(o.silo);
  const phys = derivePhysics(o.material, o.silo, o.aid);
  const world = new DemWorld(o.gpu, {
    n: o.n, geo, phys, mode: 'packed', seed: 1000 + Math.round(o.silo.alpha * 13) + o.n,
  });
  const detector = new ArchDetector();
  const series: TrialPoint[] = [];
  const kgPerParticle = referenceKgPerParticle(o.material, o.silo, world.activeN);

  let t = 0;
  let valveOpen = false;
  let cannonPulse = 0;
  let cannonCooldown = 0;
  let archOpenTime: number | null = null;
  let drain90T: number | null = null;
  let mfiEnd = 0.5;
  let stagEnd = 0;
  let regimeEnd: TrialResult['regime'] = 'mass';
  let avgRateSum = 0;
  let avgRateN = 0;
  let lastRate = 0;

  const applyAidScenario = (archNow: boolean) => {
    if (!o.aidScenario) return;
    if (o.aidScenario === 'vibrator' || o.aidScenario === 'both') {
      o.aid.vibOn = true;
    }
    if ((o.aidScenario === 'cannon' || o.aidScenario === 'both') && archNow && cannonCooldown <= 0) {
      cannonPulse = phys.cannonDur;
      cannonCooldown = phys.cannonCooldown;
    }
  };

  try {
    // —— 装料堆积稳定（阀关） ——
    for (let s = 0; s < SETTLE_STEPS; s += CHUNK) {
      if (o.isCancelled?.()) return null;
      const pack = makePack({
        world, simTime: t, dt: H, valveOpen: false, colorMode: 1,
        aid: o.aid, cannonOn: false,
      });
      world.writeUniforms(pack);
      const enc = o.gpu.device.createCommandEncoder();
      for (let k = 0; k < CHUNK && s + k < SETTLE_STEPS; k++) world.recordSubstep(enc);
      o.gpu.device.queue.submit([enc.finish()]);
      t += CHUNK * H;
      if (s % (CHUNK * 8) === 0) await sleep(0);
    }

    // —— 开阀卸料 ——
    valveOpen = true;
    detector.markOpen(t, 0);
    const openT = t;
    const totalChunks = Math.ceil(MAX_STEPS / CHUNK);

    for (let c = 0; c < totalChunks; c++) {
      if (o.isCancelled?.()) return null;
      const stepsThisChunk = Math.min(CHUNK, MAX_STEPS - c * CHUNK);
      if (c % ANA_EVERY === 0) {
        // 分析前先让本批物理跑完
      }
      if (c % 1 === 0) {
        cannonPulse = Math.max(0, cannonPulse - stepsThisChunk * H);
        cannonCooldown = Math.max(0, cannonCooldown - stepsThisChunk * H);
      }
      const pack = makePack({
        world, simTime: t, dt: H, valveOpen: true, colorMode: 1,
        aid: o.aid, cannonOn: cannonPulse > 0,
      });
      world.writeUniforms(pack);
      const enc = o.gpu.device.createCommandEncoder();
      for (let k = 0; k < stepsThisChunk; k++) world.recordSubstep(enc);
      o.gpu.device.queue.submit([enc.finish()]);
      t += stepsThisChunk * H;

      // 周期分析
      if (c % ANA_EVERY === ANA_EVERY - 1 || c === totalChunks - 1) {
        const [counters, snap] = await Promise.all([world.readCounters(), world.readSnapshot()]);
        const exited = counters[0];
        const m = computeMetrics(snap, geo);
        const dtAna = stepsThisChunk * H * ANA_EVERY;
        const res = detector.update(t, dtAna, exited, m, true);
        lastRate = res.rate;
        mfiEnd = m.mfi; stagEnd = m.stagnantFrac;
        regimeEnd = classifyRegime(m, detector.archActive);
        series.push({
          t: +(t - openT).toFixed(3),
          exited,
          rate: +res.rate.toFixed(1),
          mfi: +m.mfi.toFixed(3),
          stagnant: +m.stagnantFrac.toFixed(3),
          arch: detector.archActive,
        });
        if (t - openT > 0.6 && !detector.archActive) {
          avgRateSum += res.rate; avgRateN++;
        }
        if (detector.archActive && archOpenTime === null) archOpenTime = t;
        applyAidScenario(res.justArch || detector.archActive);
        if (exited >= world.activeN * 0.9 && drain90T === null) {
          drain90T = t - openT;
        }
        o.onProgress?.(Math.min(0.99, (SETTLE_STEPS + c * CHUNK) / (SETTLE_STEPS + MAX_STEPS)), o.label);
        await sleep(0); // 让出主线程，UI 可更新
        if (drain90T !== null && (detector.archActive === false)) {
          // 排空即结束（起拱场景会在 arch 状态继续跑满观察窗）
          if (exited >= world.activeN * 0.96) break;
        }
      } else {
        await sleep(0);
      }
    }

    const archOccurred = detector.archStart !== null;
    const archTime = detector.archStart !== null ? +(detector.archStart - openT).toFixed(2) : null;
    const archBroken = detector.brokenAt !== null;
    const breakTime = detector.brokenAt !== null && detector.archStart !== null
      ? +(detector.brokenAt - detector.archStart).toFixed(2) : null;
    const avgRate = avgRateN ? avgRateSum / avgRateN : lastRate;

    const result: TrialResult = {
      id: uid('trial'),
      kind: o.kind,
      label: o.label,
      silo: { ...o.silo },
      materialId: o.material.id,
      materialName: o.material.name,
      aid: o.aidScenario ? { ...o.aid } : undefined,
      particleCount: world.activeN,
      duration: +(t - openT).toFixed(2),
      avgRate: Math.round(avgRate),
      throughputTH: +(avgRate * kgPerParticle * 3.6).toFixed(1),
      exited: series.length ? series[series.length - 1].exited : 0,
      drainTime90: drain90T != null ? +drain90T.toFixed(2) : null,
      archOccurred,
      archTime,
      archBroken,
      breakTime,
      regime: regimeEnd,
      mfiEnd: +mfiEnd.toFixed(3),
      stagnantEnd: +stagEnd.toFixed(3),
      series,
      createdAt: Date.now(),
    };
    o.onProgress?.(1, o.label);
    return result;
  } finally {
    world.dispose();
  }
}
