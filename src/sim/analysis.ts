// GPU 统计回读 → 流型量化 / 起拱识别 / 轴向剖面快照
import type { FlowRegime, SectionSnapshot } from '../core/types';
import { massFlowScore, type SiloGeometry } from './geometry';

export interface ReducedStats {
  dead: number;          // 已排出（含死亡标记）
  inactive: number;
  active: number;
  meanSpeed: number;
  wallSpeed: number;      // 锥壁附近平均下行速度 m/s
  coreSpeed: number;     // 中心核心区平均下行速度
  wallCount: number;
  coreCount: number;
  wallCoreRatio: number;
  stagnantWallFrac: number;
  throatCount: number;
  throatSlowFrac: number;
  maxSpeed: number;
  /** 中段锥面高度带内：壁面环带 / 中心带 的平均下行速度比（流型判据主指标） */
  bandRatio: number;
  /** 中段锥壁环带内慢粒（近停滞）比例 */
  bandStagnant: number;
  bandWallCount: number;
  bandCoreCount: number;
}

/** 从 statBuf（N*4: rho, y, speed, down）归约 */
export function reduceStats(raw: Float32Array, N: number, g: SiloGeometry): ReducedStats {
  let dead = 0, inactive = 0, active = 0;
  let sumSpeed = 0, maxSpeed = 0;
  let wallDownSum = 0, wallN = 0, wallSlow = 0;
  let coreDownSum = 0, coreN = 0;
  let throatN = 0, throatSlow = 0;
  // 中段锥面高度带（0.25Hc~0.6Hc）内的壁环/核心分区
  const bandYLo = g.Hc * 0.25;
  const bandYHi = g.Hc * 0.62;
  let bandWallDown = 0, bandWallN = 0, bandWallSlow = 0;
  let bandCoreDown = 0, bandCoreN = 0;

  const sinA = Math.sin(g.alphaRad);
  const cosA = Math.cos(g.alphaRad);
  const cNx = -sinA, cNy = cosA;

  for (let i = 0; i < N; i++) {
    const o = i * 4;
    const y = raw[o + 1];
    // 标记：死亡/排出 = -9999；未生成 = -9998（先判更负的死亡标记）
    if (y < -9995) { dead++; continue; }
    if (y < -9000) { inactive++; continue; }
    const rho = raw[o];
    const speed = raw[o + 2];
    const down = raw[o + 3];
    active++;
    sumSpeed += speed;
    if (speed > maxSpeed) maxSpeed = speed;

    // 锥壁邻近区（与 shader 中 wallNear 口径一致，略宽以保证统计稳定）
    if (y > -0.05 && y < g.Hc + 0.25) {
      const fWall = cNx * (rho - g.r0) + cNy * y;
      if (Math.abs(fWall) < 0.18) {
        wallN++;
        wallDownSum += down;
        if (speed < 0.08) wallSlow++;
      }
    }
    // 中心核心区
    if (y > 0.12 && y < g.yTop) {
      const rcy = y < g.Hc ? g.r0 + (g.R - g.r0) * (y / g.Hc) : g.R;
      if (rho < 0.46 * rcy) {
        coreN++;
        coreDownSum += down;
      }
    }
    // 出口喉口区
    if (y < 0.5 && rho < g.r0 * 1.25 + 0.05) {
      throatN++;
      if (speed < 0.10) throatSlow++;
    }
    // 中段锥带：按当地锥半径归一化径向位置分区
    if (y >= bandYLo && y <= bandYHi) {
      const rcy = g.r0 + (g.R - g.r0) * (y / g.Hc);
      const rn = rho / Math.max(rcy, 1e-4);
      if (rn > 0.68) {
        bandWallN++;
        bandWallDown += down;
        if (speed < 0.06) bandWallSlow++;
      } else if (rn < 0.4) {
        bandCoreN++;
        bandCoreDown += down;
      }
    }
  }

  const wallSpeed = wallN > 0 ? wallDownSum / wallN : 0;
  const coreSpeed = coreN > 0 ? coreDownSum / coreN : 0;
  const wallCoreRatio = coreSpeed > 0.02 ? Math.min(1.4, wallSpeed / coreSpeed) : (wallSpeed > 0.02 ? 0.2 : 0);

  const bandWallSpeed = bandWallN > 0 ? bandWallDown / bandWallN : 0;
  const bandCoreSpeed = bandCoreN > 0 ? bandCoreDown / bandCoreN : 0;
  const bandRatio = bandCoreSpeed > 0.03 ? Math.min(1.5, bandWallSpeed / bandCoreSpeed)
    : (bandWallSpeed > 0.03 ? 0.25 : wallCoreRatio);
  const bandStagnant = bandWallN > 0 ? bandWallSlow / bandWallN : 0;

  return {
    dead, inactive, active,
    meanSpeed: active > 0 ? sumSpeed / active : 0,
    wallSpeed, coreSpeed, wallCount: wallN, coreCount: coreN,
    wallCoreRatio,
    stagnantWallFrac: wallN > 0 ? wallSlow / wallN : 0,
    throatCount: throatN,
    throatSlowFrac: throatN > 0 ? throatSlow / throatN : 0,
    maxSpeed,
    bandRatio, bandStagnant, bandWallCount: bandWallN, bandCoreCount: bandCoreN,
  };
}

/** 基于中段锥带速度剖面 + 壁环停滞比例的流型分类（arch 由 ArchMonitor 状态优先） */
export function classifyFlow(s: ReducedStats, archActive: boolean, discharging: boolean): FlowRegime {
  if (archActive) return 'arch';
  if (!discharging) return 'unknown';
  const r = s.bandRatio;
  const sw = s.bandStagnant;
  const score = massFlowScore(r, sw);
  if (sw < 0.10 && (r >= 0.62 || score >= 0.72)) return 'mass';
  if (sw >= 0.20 || r < 0.50) return 'funnel';
  return 'mixed';
}

/** 构建轴向-径向剖面网格（供流型分析页 2D 剖面热力图） */
export function buildSection(raw: Float32Array, N: number, g: SiloGeometry): SectionSnapshot {
  const nr = 42;
  const ny = 76;
  const yLo = -0.25;
  const yHi = g.yTop + 0.35;
  const rHi = g.R + 0.08;
  const count = new Array<number>(nr * ny).fill(0);
  const vsum = new Array<number>(nr * ny).fill(0);

  for (let i = 0; i < N; i++) {
    const o = i * 4;
    const y = raw[o + 1];
    if (y < -999) continue;
    const rho = raw[o];
    const down = raw[o + 3];
    if (y < yLo || y > yHi || rho > rHi) continue;
    const ir = Math.min(nr - 1, Math.floor((rho / rHi) * nr));
    const iy = Math.min(ny - 1, Math.floor(((y - yLo) / (yHi - yLo)) * ny));
    const idx = iy * nr + ir;
    count[idx]++;
    vsum[idx] += down;
  }

  const cls = new Array<number>(nr * ny).fill(0);
  const sinA = Math.sin(g.alphaRad), cosA = Math.cos(g.alphaRad);
  for (let iy = 0; iy < ny; iy++) {
    const yc = yLo + ((iy + 0.5) / ny) * (yHi - yLo);
    const rcy = yc < g.Hc ? g.r0 + (g.R - g.r0) * Math.max(0, yc / g.Hc) : g.R;
    for (let ir = 0; ir < nr; ir++) {
      const idx = iy * nr + ir;
      if (count[idx] < 4) { cls[idx] = 0; continue; }
      const rc = count[idx];
      const vd = vsum[idx] / rc;
      const rhoc = ((ir + 0.5) / nr) * rHi;
      const fWall = -sinA * (rhoc - g.r0) + cosA * yc;
      const wallNear = yc > -0.05 && yc < g.Hc + 0.25 && Math.abs(fWall) < 0.16;
      const archZone = yc < 0.5 && rhoc < g.r0 * 1.25 + 0.05;
      if (archZone && vd < 0.12) cls[idx] = 4;
      else if (vd < 0.07) cls[idx] = 1;
      else if (wallNear && vd < 0.13) cls[idx] = 1;
      else if (rhoc < 0.46 * rcy && vd > 0.22) cls[idx] = 2;
      else if (vd > 0.10) cls[idx] = 3;
      else cls[idx] = 1;
    }
  }

  return { nr, ny, count, vdown: vsum.map((v, i) => (count[i] > 0 ? v / count[i] : 0)), cls, R: g.R, r0: g.r0, Hc: g.Hc, yTop: g.yTop, yMin: yLo };
}

export interface ArchEvent {
  t: number;
  brokenAt?: number;
  duration: number;
}

/**
 * 起拱自动识别状态机：
 * 开阀后持续低排出 + 喉口滞留 → 确认起拱；排出恢复 → 拱破。
 * 时间均为仿真秒。
 */
export class ArchMonitor {
  archActive = false;
  episodes = 0;
  totalArchSec = 0;
  events: ArchEvent[] = [];
  private candidateSince: number | null = null;
  private breakSince: number | null = null;
  private archStart = 0;
  private lastSampleT = 0;
  private lastDead = 0;
  private rateEma = 0;

  /**
   * @param t 当前仿真时间 s
   * @param dead 累计排出粒子数
   * @param stats 归约统计
   * @param valveOpen 阀是否开启
   * @param N 总粒子数
   */
  update(t: number, dead: number, s: ReducedStats, valveOpen: boolean, N: number): {
    archStarted: boolean; archBroken: boolean; regime: FlowRegime; pps: number;
  } {
    const dt = Math.max(1e-4, t - this.lastSampleT);
    const instPps = this.lastSampleT === 0 ? 0 : Math.max(0, (dead - this.lastDead) / dt);
    // 指数平滑排出速率（采样窗可能很短，差分噪声大）
    this.rateEma = this.rateEma === 0 ? instPps : this.rateEma * 0.75 + instPps * 0.25;
    const pps = this.rateEma;
    this.lastSampleT = t;
    this.lastDead = dead;

    let archStarted = false;
    let archBroken = false;

    if (valveOpen && t > 0.6 && dead < N * 0.97) {
      const stalled = pps < 150 && s.throatCount > 40 && s.throatSlowFrac > 0.4;
      if (!this.archActive) {
        if (stalled) {
          if (this.candidateSince === null) this.candidateSince = t;
          else if (t - this.candidateSince >= 0.9) {
            this.archActive = true;
            this.episodes++;
            this.archStart = t;
            this.events.push({ t, duration: 0 });
            archStarted = true;
          }
        } else {
          this.candidateSince = null;
        }
      } else {
        // 起拱中：累计时长
        this.totalArchSec += dt;
        const ev = this.events[this.events.length - 1];
        if (ev && ev.brokenAt === undefined) ev.duration = t - this.archStart;
        const recovered = pps > 320;
        if (recovered) {
          if (this.breakSince === null) this.breakSince = t;
          else if (t - this.breakSince >= 0.35) {
            this.archActive = false;
            this.breakSince = null;
            this.candidateSince = null;
            const e = this.events[this.events.length - 1];
            if (e) { e.brokenAt = t; e.duration = t - this.archStart; }
            archBroken = true;
          }
        } else {
          this.breakSince = null;
        }
      }
    }

    const regime = classifyFlow(s, this.archActive, valveOpen);
    return { archStarted, archBroken, regime, pps };
  }

  get archDurationNow(): number {
    return this.archActive ? this.totalArchSec : this.totalArchSec;
  }
}

export { massFlowScore };
