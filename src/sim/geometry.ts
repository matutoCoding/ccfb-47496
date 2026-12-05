// 仓型几何 + 物料/壁材 → 仿真物理参数 的映射（CPU 分析与 WGSL uniform 共用同一套定义）
import type { Material, SiloSscheme, WallMaterial, AidDevice } from '../core/types';
import { wallById } from '../core/seed';

export const GRAVITY = 9.81;
/** 物理子步长（s）。240Hz 保证软接触/冲量求解稳定 */
export const PHYS_DT = 1 / 240;
/** 默认仿真颗粒半径（m，粗粒化代表颗粒）。20 万颗可填满默认仓型约 75% */
export const DEFAULT_PARTICLE_RADIUS = 0.019;
export const PACKING_FRACTION = 0.62;
/** 达到该死区高度以下即视为已排出（出口 y=0，死区在出口下方） */
export const KILL_Y = -0.32;

export interface SiloGeometry {
  /** 圆柱段半径 m */
  R: number;
  /** 出口半径 m */
  r0: number;
  /** 锥段高度 m（由锥角决定） */
  Hc: number;
  /** 直筒段高度 m */
  Hcy: number;
  /** 锥-筒交界高度 y */
  yConeTop: number;
  /** 仓顶 y */
  yTop: number;
  /** 锥壁与水平面夹角 rad（= scheme.coneAngleDeg） */
  alphaRad: number;
  /** 锥壁单位切向量（沿壁上行，(rho-y 平面) 分量）：(rhoComp, yComp) */
  coneTangent: [number, number];
  /** 锥壁内法向（指向仓内）在 (rho, y) 平面分量 */
  coneNormalIn: [number, number];
  /** 网格边界 */
  gridMin: [number, number, number];
  gridMax: [number, number, number];
  cellSize: number;
  gnx: number;
  gny: number;
  gnz: number;
  cellCount: number;
  /** 装料生成高度 */
  spawnY: number;
  /** 相机注视点 */
  targetY: number;
}

export function coneRadiusAtY(y: number, g: SiloGeometry): number {
  if (y <= 0) return g.r0;
  if (y >= g.Hc) return g.R;
  return g.r0 + (g.R - g.r0) * (y / g.Hc);
}

export function buildGeometry(s: SiloSscheme, rp = DEFAULT_PARTICLE_RADIUS): SiloGeometry {
  const R = s.cylinderDiameterMm / 2000;
  const r0 = s.outletDiameterMm / 2000;
  const Hcy = s.cylinderHeightMm / 1000;
  const alphaRad = (s.coneAngleDeg * Math.PI) / 180;
  // 锥壁与水平面夹角 α：tan α = Hc / (R - r0)
  const Hc = Math.max(0.25, (R - r0) * Math.tan(alphaRad));
  const yConeTop = Hc;
  const yTop = Hc + Hcy;

  const cosA = Math.cos(alphaRad);
  const sinA = Math.sin(alphaRad);
  // 壁面切向（沿锥壁向上、向外）在 (径向 rho, 高度 y) 平面
  const coneTangent: [number, number] = [cosA, sinA];
  // 壁面内法向（指向仓内：径向减小、高度增大）
  const coneNormalIn: [number, number] = [-sinA, cosA];

  const cellSize = 2.35 * rp; // ≥ 最大接触搜索距离 2rp + 黏聚间隙，保证 27 邻域覆盖
  const xzBound = R + 0.35;
  const yMin = KILL_Y - 0.12;
  const yMax = yTop + 1.15;
  const gridMin: [number, number, number] = [-xzBound, yMin, -xzBound];
  const gridMax: [number, number, number] = [xzBound, yMax, xzBound];
  const gnx = Math.ceil((gridMax[0] - gridMin[0]) / cellSize);
  const gny = Math.ceil((gridMax[1] - gridMin[1]) / cellSize);
  const gnz = Math.ceil((gridMax[2] - gridMin[2]) / cellSize);

  return {
    R, r0, Hc, Hcy, yConeTop, yTop, alphaRad, coneTangent, coneNormalIn,
    gridMin, gridMax, cellSize, gnx, gny, gnz,
    cellCount: gnx * gny * gnz,
    spawnY: yTop + 0.55,
    targetY: Hc * 0.55 + Hcy * 0.35,
  };
}

/** 有效壁面摩擦系数：壁材基准 × 物料-钢摩擦相对系数 */
export function effectiveWallMu(m: Material, w: WallMaterial): number {
  return Math.min(0.95, Math.max(0.08, w.mu * (m.wallFrictionSteel / 0.32)));
}

export interface SimTuning {
  rp: number;
  /** 每颗仿真颗粒的等效质量 kg（用于 kg/s 换算，按堆积密度反标度） */
  massPerParticle: number;
  muP: number;          // 颗粒间摩擦
  muW: number;          // 有效壁面摩擦
  cohesion: number;     // 0..1
  cohAcc: number;       // 黏聚加速度 m/s^2（满强度）
  restitution: number;
  drag: number;         // 速度阻尼 1/s
  vibAcc: number;       // 振动器峰值加速度 m/s^2
  vibFreq: number;      // Hz
  vibAmp: number;       // m
  vibT: number;         // 安装位置比例
  cannonAcc: number;    // 空气炮峰值加速度
  cannonRadius: number;  // m
  cannonPos: [number, number, number];
  cannonTarget: [number, number, number];
  cannonInterval: number; // s（0 表示不自动）
  cannonPressure: number;
}

export function buildTuning(
  m: Material,
  s: SiloSscheme,
  aids: AidDevice[] = [],
  rp = DEFAULT_PARTICLE_RADIUS,
): SimTuning {
  const g = buildGeometry(s, rp);
  const w = wallById(s.wallMaterialId);
  const muW = effectiveWallMu(m, w);
  const phi = (m.frictionAngleDeg * Math.PI) / 180;
  const muP = Math.min(1.05, Math.tan(phi) * 0.82);

  const cohesion = Math.min(1, Math.max(0, m.cohesion));
  // 黏聚加速度标度：足以让高黏物料在浅锥形成稳定料拱，但不致焊死到助流无法破除
  const cohAcc = 12 + 42 * cohesion;

  const vib = aids.find((a) => a.type === 'vibrator' && a.enabled);
  let vibAcc = 0;
  let vibFreq = 50;
  let vibAmp = 0;
  let vibT = 0.32;
  if (vib) {
    vibFreq = vib.frequencyHz ?? 50;
    vibAmp = (vib.amplitudeMm ?? 1.2) / 1000;
    vibT = vib.positionT ?? 0.32;
    // 振幅×角频率² 得壁面峰值加速度，按颗粒耦合效率折减（取较强值以可靠破拱）
    vibAcc = Math.min(60, vibAmp * (2 * Math.PI * vibFreq) ** 2 * 0.32);
  }

  const cannon = aids.find((a) => a.type === 'air-cannon' && a.enabled);
  let cannonAcc = 0;
  let cannonInterval = 0;
  let cannonPressure = 0.6;
  let nozzleY = 0.25;
  if (cannon) {
    cannonPressure = cannon.pressureMpa ?? 0.6;
    cannonInterval = cannon.intervalSec ?? 0;
    nozzleY = (cannon.nozzleHeightMm ?? 250) / 1000;
    // 空气炮峰值脉冲加速度（强冲量，确保能击碎高黏料拱）
    cannonAcc = (170 + 280 * cannonPressure) * 2.6; // 0.6MPa → ~880 m/s²
  }
  const ny = Math.min(nozzleY, g.Hc * 0.8);
  const rc = coneRadiusAtY(ny, g);
  const cannonPos: [number, number, number] = [rc * 0.94, ny, 0];
  const cannonTarget: [number, number, number] = [0, 0.04, 0];

  // 等效颗粒质量：让 N 颗的堆积体积对应真实堆积密度
  const vp = (4 / 3) * Math.PI * rp ** 3;
  const massPerParticle = (m.bulkDensity * vp) / PACKING_FRACTION;

  return {
    rp,
    massPerParticle,
    muP,
    muW,
    cohesion,
    cohAcc,
    restitution: 0.12,
    drag: 0.28,
    vibAcc,
    vibFreq,
    vibAmp,
    vibT,
    cannonAcc,
    cannonRadius: 0.78,
    cannonPos,
    cannonTarget,
    cannonInterval,
    cannonPressure,
  };
}

/**
 * 工程经验临界锥角（仅用于报告文字建议，不参与仿真驱动）：
 * 基于物料内摩擦角、有效壁面摩擦与黏聚的简化 Jenike 式估计，
 * 返回“建议不低于”的锥壁-水平面夹角 α（度），合理区间 48..78。
 */
export function recommendedConeAngleDeg(m: Material, w: WallMaterial): number {
  const muW = effectiveWallMu(m, w);
  let a = 44 + 0.3 * (m.frictionAngleDeg - 28) + 12 * muW + 7 * m.cohesion;
  // 细粉/高含水额外加陡
  if (m.diameterMm < 1) a += 3;
  if (m.moisturePct > 14) a += 2;
  return Math.round(Math.min(78, Math.max(48, a)));
}

/** 确定性随机数（mulberry32），保证对比实验可复现 */
export function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 流型判定：由壁面/核心速度比 + 停滞比例 + 起拱状态映射 */
export function classifyRegime(opts: {
  wallCoreRatio: number;
  stagnantWallFrac: number;
  archActive: boolean;
  discharging: boolean;
}): import('../core/types').FlowRegime {
  const { wallCoreRatio: r, stagnantWallFrac: sw, archActive, discharging } = opts;
  if (archActive) return 'arch';
  if (!discharging) return 'unknown';
  if (r >= 0.62 && sw < 0.22) return 'mass';
  if (r >= 0.38) return 'mixed';
  return 'funnel';
}

/** 整体流评分 0..1（连续量，用于对比排序与着色阈值） */
export function massFlowScore(r: number, stagnantWallFrac: number): number {
  const s1 = Math.min(1, Math.max(0, (r - 0.15) / 0.75)); // 0.15→0, 0.9→1
  const s2 = 1 - Math.min(1, stagnantWallFrac / 0.6);
  return Math.round((0.65 * s1 + 0.35 * s2) * 1000) / 1000;
}
