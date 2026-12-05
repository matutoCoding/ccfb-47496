// 领域模型类型定义：物料 / 仓型 / 助流装置 / 仿真结果

/** 测试物料（五种，覆盖自由流动到强结拱粉料） */
export interface Material {
  id: string;
  name: string;
  kind: 'granule' | 'pellet' | 'powder' | 'meal';
  /** 代表粒径 mm（真实工艺粒径，用于工程映射与报告） */
  diameterMm: number;
  /** 含水率 % (wet basis) */
  moisturePct: number;
  /** 内摩擦角 ° */
  frictionAngleDeg: number;
  /** 堆积密度 kg/m^3 */
  bulkDensity: number;
  /** 颗粒（表观）密度 kg/m^3 */
  particleDensity: number;
  /** 物料-钢壁摩擦系数（基准，壁材再修正） */
  wallFrictionSteel: number;
  /** 黏聚强度相对值 0..1（由含水率+细粉决定，驱动结拱） */
  cohesion: number;
  /** 主题色（流型着色之外的物料本色，用于图例/卡片） */
  color: [number, number, number];
  builtin?: boolean;
  note?: string;
}

/** 仓壁材质 */
export type WallMaterialId =
  | 'polished-stainless' // 抛光不锈钢
  | 'brushed-stainless'  // 拉丝不锈钢
  | 'carbon-steel'       // 碳钢（锈蚀/粗糙）
  | 'concrete'           // 混凝土
  | 'uhmwpe';            // 超高分子量聚乙烯衬板

export interface WallMaterial {
  id: WallMaterialId;
  name: string;
  /** 壁面摩擦系数基准（对典型饲料） */
  mu: number;
  /** 粗糙/磨损系数 0..1（影响摩擦与挂壁） */
  roughness: number;
  color: string;
  note: string;
}

/** 仓型方案：锥角（壁面与水平面夹角）+ 出口 + 直径 + 壁材 */
export interface SiloSscheme {
  id: string;
  name: string;
  /** 锥壁与水平面的夹角 α（度）。越大越陡，越易整体流 */
  coneAngleDeg: number;
  /** 出口直径 mm */
  outletDiameterMm: number;
  /** 仓筒（圆柱段）直径 mm */
  cylinderDiameterMm: number;
  /** 直筒段高度 mm */
  cylinderHeightMm: number;
  wallMaterialId: WallMaterialId;
  note?: string;
  builtin?: boolean;
  createdAt: number;
  updatedAt: number;
}

export type AidType = 'vibrator' | 'air-cannon';

export interface AidDevice {
  id: string;
  type: AidType;
  name: string;
  enabled: boolean;
  /** 振动器：频率 Hz */
  frequencyHz?: number;
  /** 振动器：振幅 mm（仓壁法向/切向振动强度映射） */
  amplitudeMm?: number;
  /** 安装位置（距出口的锥壁高度比例 0..1） */
  positionT?: number;
  /** 空气炮：工作压力 MPa */
  pressureMpa?: number;
  /** 空气炮：自动爆破间隔 s（0 = 仅手动/起拱触发） */
  intervalSec?: number;
  /** 空气炮喷嘴距出口高度 mm */
  nozzleHeightMm?: number;
}

/** 仿真阶段 */
export type SimPhase = 'idle' | 'loading' | 'ready' | 'discharging' | 'paused' | 'done';

/** 流型分类 */
export type FlowRegime = 'unknown' | 'mass' | 'mixed' | 'funnel' | 'arch';

/** 单次（或对比）仿真指标 */
export interface RunMetrics {
  id: string;
  materialId: string;
  siloId: string;
  aidIds: string[];
  particleCount: number;
  createdAt: number;
  /** 仿真时长 s（物理时间） */
  simDurationSec: number;
  /** 卸料完成比例 0..1 */
  dischargedPct: number;
  /** 有效卸料窗口平均速率 kg/s */
  dischargeRateKgS: number;
  /** 粒子/s（等效） */
  dischargeRatePps: number;
  /** 到 50% 卸料的物理时间 s（未达成 null） */
  timeTo50Sec: number | null;
  /** 壁面区平均下行速度 / 核心区平均下行速度（0..~1.2） */
  wallCoreRatio: number;
  /** 整体流评分 0..1（越高越接近整体流） */
  massFlowScore: number;
  regime: FlowRegime;
  /** 起拱事件次数 */
  archEpisodes: number;
  /** 起拱累计持续 s */
  archTotalSec: number;
  /** 平均渲染 FPS（可视运行时） */
  avgFps?: number;
  /** 卸料曲线采样：{t, pct, rateKgS} */
  series: DischargeSample[];
  /** 轴向剖面网格快照（流型分析页用） */
  section?: SectionSnapshot;
}

export interface DischargeSample {
  t: number;
  pct: number;
  rateKgS: number;
  wallRatio: number;
  regime: FlowRegime;
}

/** 轴向-径向剖面网格快照（CPU 从 GPU 统计构建） */
export interface SectionSnapshot {
  /** 径向格数 */
  nr: number;
  /** 高度格数 */
  ny: number;
  /** 每格粒子数（Float32 也行，用 number[] 便于结构化） */
  count: number[];
  /** 每格平均下行速度 m/s */
  vdown: number[];
  /** 每格流型类别：0 空 1 停滞 2 漏斗核心 3 整体移动 4 拱区 */
  cls: number[];
  /** 几何参数（米） */
  R: number;
  r0: number;
  Hc: number;
  yTop: number;
  yMin: number;
}

export interface SimEvent {
  t: number;
  kind: 'info' | 'load' | 'valve' | 'arch' | 'arch-broken' | 'aid' | 'done' | 'warn';
  text: string;
}

export interface LiveStats {
  fps: number;
  frameMs: number;
  phase: SimPhase;
  total: number;
  active: number;
  dead: number;
  discharged: number;
  dischargedPct: number;
  simTime: number;
  rateKgS: number;
  meanSpeed: number;
  wallSpeed: number;
  coreSpeed: number;
  wallCoreRatio: number;
  massFlowScore: number;
  regime: FlowRegime;
  archActive: boolean;
  archEpisodes: number;
  archDuration: number;
  particlesPerFrame: number;
  gpuBackend: string;
}
