import type { AidConfig, FlowRegime, MaterialDef, SiloParams, Telemetry } from './types';
import { wallMaterial } from './data';
import { halfWidthAt, type SiloGeometry } from './geometry';

/** 送入 GPU 的物理/工况参数（同时用于 CPU 探针，保证判据一致） */
export interface DerivedPhysics {
  /** DEM 代表颗粒半径 m（粗粒化，全场统一，少量多分散在 shader 内） */
  r: number;
  /** 颗粒-颗粒摩擦系数 μp = tan φ */
  muP: number;
  /** 仓壁-颗粒摩擦系数 μw */
  muW: number;
  /** 粘结加速度上限 m/s²（含水率+细径驱动） */
  cohAcc: number;
  /** 粘结作用间隙倍数（相对接触距） */
  cohGap: number;
  /** 法向接触刚度 K（加速度形式，1/s²） */
  kStiff: number;
  /** 法向阻尼系数 D（1/s） */
  dDamp: number;
  /** 切向摩擦速率系数 Dt（1/s） */
  dTact: number;
  /** 振动加速度幅值 m/s² */
  vibAcc: number;
  /** 振动角频率 rad/s */
  vibOmega: number;
  /** 振动影响半径 m */
  vibRadius: number;
  /** 空气炮脉冲加速度 m/s² */
  cannonAcc: number;
  /** 空气炮脉冲时长 s */
  cannonDur: number;
  /** 空气炮冷却 s */
  cannonCooldown: number;
  /** 速度阻尼（1/s） */
  drag: number;
  /** 物理子步长 s */
  dt: number;
  /** 每帧子步数（实时） */
  substeps: number;
  /** 单颗粒等效质量（kg，用于质量估算，由装料量标定后覆盖） */
  kgPerParticle: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** 由物料物性推导 DEM 参数 —— 趋势正确性的核心映射 */
export function derivePhysics(m: MaterialDef, s: SiloParams, aid: AidConfig): DerivedPhysics {
  const muP = clamp(Math.tan((m.phi * Math.PI) / 180), 0.25, 1.25);
  const muW = wallMaterial(s.wallId).muW;

  // 含水率因子：<=9% 干，>=18% 饱和湿
  const wet = clamp((m.moisture - 9) / 9, 0, 1);
  // 细径因子：d50<=0.3mm 为 1，>=2mm 为 0
  const fine = clamp((2.0 - m.d50mm) / 1.7, 0, 1);
  // 粘结：水分毛细管力（随含水非线性增强）+ 细粉范德华/压实
  const cohAcc =
    0.12 +
    11.5 * wet * wet * (0.25 + 0.75 * fine) +
    2.6 * fine * fine;

  // DEM 代表半径：统一取 ~3mm 量级保证 20 万颗粒填满仓体截面；
  // 物料真实粒径通过 coh / 报告中的 D/d 指标体现
  const r = 0.0031 * (0.9 + 0.2 * clamp(m.d50mm / 6, 0, 1));

  const omega = 2 * Math.PI * aid.vibFreq;
  const ampM = aid.vibAmpMm / 1000;
  const vibAcc = ampM * omega * omega * 0.055; // 粗粒化等效增益

  const cannonAcc = 26 + aid.cannonPressure * 34;

  // 由堆积密度估计单颗粒等效质量（2D 切片标定系数，UI 会按装料量重标定）
  const kgPerParticle = m.bulkDensity * Math.PI * r * r * 0.12;

  return {
    r,
    muP,
    muW,
    cohAcc: clamp(cohAcc, 0.05, 14),
    cohGap: 0.5,
    kStiff: 42000,
    dDamp: 150,
    dTact: 70,
    vibAcc: clamp(vibAcc, 0, 26),
    vibOmega: omega,
    vibRadius: 0.5,
    cannonAcc,
    cannonDur: 0.22,
    cannonCooldown: 9,
    drag: 0.15,
    dt: 1 / 240,
    substeps: 4,
    kgPerParticle,
  };
}

/** 相机/分析用快照 */
export interface ParticleSnapshot {
  n: number;
  pos: Float32Array; // n*2
  vel: Float32Array; // n*2
  aux: Float32Array; // n*4: r, mass, layer, spawnAt
  /** 最高颗粒 y（装料高度估计） */
  fillTopY: number;
}

export interface FlowMetrics {
  mfi: number;          // 质量流指数 0..1
  stagnantFrac: number; // 停滞占比
  channelRatio: number; // 中心/壁面速度比
  bridgeScore: number;  // 出口桥接评分 0..1
  archZoneN: number;
  centerDown: number;
  wallDown: number;
  speedP50: number;
}

function median(arr: number[]): number {
  if (!arr.length) return 0;
  arr.sort((a, b) => a - b);
  const mid = arr.length >> 1;
  return arr.length % 2 ? arr[mid] : (arr[mid - 1] + arr[mid]) / 2;
}

/** 从粒子快照计算流型指标（与 WGSL 中着色/统计口径一致） */
export function computeMetrics(snap: ParticleSnapshot, g: SiloGeometry): FlowMetrics {
  const { n, pos, vel } = snap;
  const centerSpeeds: number[] = [];
  const wallSpeeds: number[] = [];
  let stagnant = 0;
  let inSilo = 0;
  let archZoneN = 0;
  let archCovered = 0;
  const xBins = new Array(12).fill(0);
  const xBinN = new Array(12).fill(0);
  const speeds: number[] = [];

  const yLo = 0.0;
  const yHi = g.yConeTop; // 锥段分层
  const layers = 6;
  const buckets = Array.from({ length: layers }, () => ({ c: [] as number[], w: [] as number[] }));

  for (let i = 0; i < n; i++) {
    const x = pos[i * 2];
    const y = pos[i * 2 + 1];
    const vx = vel[i * 2];
    const vy = vel[i * 2 + 1];
    const sp = Math.hypot(vx, vy);
    speeds.push(sp);
    if (y > 0.05 && y < g.yTop + 0.2) {
      inSilo++;
      if (sp < 0.035) stagnant++;
    }
    // 拱区
    if (y >= 0.0 && y <= 0.55 && Math.abs(x) <= g.a + 0.18) {
      archZoneN++;
      const bi = clamp(Math.floor(((x + g.a) / (2 * g.a)) * 12), 0, 11);
      xBinN[bi]++;
      if (y < 0.38 && sp < 0.22) xBins[bi]++;
    }
    // 锥段速度剖面分层（中心带 vs 近壁带）
    if (y > yLo + 0.05 && y < yHi - 0.05) {
      const hw = halfWidthAt(g, y);
      const down = Math.max(0, -vy);
      const u = Math.abs(x) / Math.max(hw, 1e-4);
      if (u < 0.3) centerSpeeds.push(down);
      else if (u > 0.62) wallSpeeds.push(down);
      const li = clamp(Math.floor(((y - yLo) / (yHi - yLo)) * layers), 0, layers - 1);
      if (u < 0.3) buckets[li].c.push(down);
      else if (u > 0.62) buckets[li].w.push(down);
    }
  }

  // 汇总分层 MFI
  const mfiVals: number[] = [];
  for (const bk of buckets) {
    if (bk.c.length > 20 && bk.w.length > 20) {
      const cm = median(bk.c);
      const wm = median(bk.w);
      if (cm > 1e-4) mfiVals.push(clamp(wm / cm, 0, 1.4));
    }
  }
  const mfi = mfiVals.length ? clamp(median(mfiVals), 0, 1) : 0.5;
  const centerDown = median(centerSpeeds);
  const wallDown = median(wallSpeeds);
  const channelRatio = wallDown > 1e-4 ? clamp(centerDown / wallDown, 0, 6) : 9;

  // 桥接评分：出口宽度方向低速颗粒覆盖 + 拱区颗粒量
  let coveredBins = 0;
  for (let b = 0; b < 12; b++) {
    if (xBinN[b] > 0 && xBins[b] / xBinN[b] > 0.5) coveredBins++;
  }
  const coverage = coveredBins / 12;
  const bridgeScore = clamp(coverage * clamp(archZoneN / 300, 0, 1), 0, 1);

  speeds.sort((a, b) => a - b);
  const speedP50 = speeds[Math.floor(speeds.length / 2)] ?? 0;

  return {
    mfi,
    stagnantFrac: inSilo ? stagnant / inSilo : 0,
    channelRatio,
    bridgeScore,
    archZoneN,
    centerDown,
    wallDown,
    speedP50,
  };
}

/** 流型分类（带迟滞由调用方维护时可直接用本函数） */
export function classifyRegime(m: FlowMetrics, archActive: boolean): FlowRegime {
  if (archActive) return 'arch';
  if (m.mfi >= 0.72 && m.stagnantFrac < 0.22) return 'mass';
  if (m.mfi <= 0.42 || m.stagnantFrac > 0.4) return 'funnel';
  return 'transition';
}

/**
 * 起拱检测状态机 —— 实时会话与对比试验共用。
 * 基于出口瞬时速率相对开阀后峰值基线的跌落 + 桥接评分 + 持续时间。
 */
export class ArchDetector {
  private prevExited = 0;
  private rateEma = 0;
  private refRate = 0;
  private openTime = -1; // 开阀后的 sim 时间起点（外部传 simTime）
  archActive = false;
  archStart: number | null = null;
  archDuration = 0;
  brokenAt: number | null = null;
  private lowSince: number | null = null;
  private recoverSince: number | null = null;
  /** 事件回调（状态翻转时） */
  onEvent: ((e: { type: 'arch' | 'break'; t: number; rate: number }) => void) | null = null;

  reset() {
    this.prevExited = 0;
    this.rateEma = 0;
    this.refRate = 0;
    this.openTime = -1;
    this.archActive = false;
    this.archStart = null;
    this.archDuration = 0;
    this.brokenAt = null;
    this.lowSince = null;
    this.recoverSince = null;
  }

  /** 开阀时调用，t 为当前 simTime */
  markOpen(t: number, exited: number) {
    this.openTime = t;
    this.prevExited = exited;
    this.rateEma = 0;
    this.refRate = 0;
    this.archActive = false;
    this.archStart = null;
    this.brokenAt = null;
    this.lowSince = null;
    this.recoverSince = null;
  }

  update(
    t: number,
    dt: number,
    exitedCum: number,
    m: FlowMetrics,
    valveOpen: boolean,
  ): { rate: number; arch: boolean; justArch: boolean; justBreak: boolean } {
    let justArch = false;
    let justBreak = false;
    if (!valveOpen || this.openTime < 0) {
      return { rate: this.rateEma, arch: this.archActive, justArch, justBreak };
    }
    const dtSafe = Math.max(dt, 1e-3);
    const inst = Math.max(0, (exitedCum - this.prevExited) / dtSafe);
    this.prevExited = exitedCum;
    const alpha = 1 - Math.exp(-dtSafe / 0.4);
    this.rateEma = this.rateEma === 0 ? inst : this.rateEma * (1 - alpha) + inst * alpha;

    const sinceOpen = t - this.openTime;
    // 开阀初期建立基线（取前 1.2s 的较高流速作为自由流参考）
    if (sinceOpen < 1.6) {
      this.refRate = Math.max(this.refRate, this.rateEma);
    } else if (this.refRate < 1e-3) {
      this.refRate = Math.max(this.rateEma, 1);
    }

    const deadThreshold = Math.max(4, this.refRate * 0.07);
    const aliveThreshold = Math.max(8, this.refRate * 0.22);

    if (!this.archActive) {
      const low = this.rateEma < deadThreshold && m.bridgeScore > 0.3;
      if (low) {
        if (this.lowSince === null) this.lowSince = t;
        if (t - this.lowSince > 0.45) {
          this.archActive = true;
          this.archStart = t;
          justArch = true;
          this.onEvent?.({ type: 'arch', t, rate: this.rateEma });
        }
      } else {
        this.lowSince = null;
      }
    } else {
      this.archDuration = t - (this.archStart ?? t);
      const recovered = this.rateEma > aliveThreshold && m.bridgeScore < 0.55;
      if (recovered) {
        if (this.recoverSince === null) this.recoverSince = t;
        if (t - this.recoverSince > 0.35) {
          this.archActive = false;
          this.brokenAt = t;
          justBreak = true;
          this.onEvent?.({ type: 'break', t, rate: this.rateEma });
          this.recoverSince = null;
          this.lowSince = null;
        }
      } else {
        this.recoverSince = null;
      }
    }
    return { rate: this.rateEma, arch: this.archActive, justArch, justBreak };
  }

  /** 助流装置强制破拱后的外部通知（空气炮/振动持续生效时也可靠速率恢复自动判定） */
  forceBreak(t: number) {
    if (this.archActive) {
      this.archActive = false;
      this.brokenAt = t;
    }
  }
}

export function emptyTelemetry(): Telemetry {
  return {
    fps: 0, particleCount: 0, activeCount: 0, simTime: 0,
    phase: 'filling', regime: 'mass', mfi: 0.5, stagnantFrac: 0,
    channelRatio: 1, dischargeRate: 0, exited: 0, dischargedKg: 0,
    archDuration: 0, bridgeScore: 0, cannonCooldown: 0, vibRunning: false,
  };
}

/** 工程经验：出口/粒径比 D/d（用于报告中的起拱风险判据） */
export function outletSizeRatio(s: SiloParams, m: MaterialDef): number {
  return s.outletD / m.d50mm;
}
