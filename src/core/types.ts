// 全局领域类型定义

/** 物料（饲料原料 / 成品） */
export interface MaterialDef {
  id: string;
  name: string;
  /** 粒径 d50，mm */
  d50mm: number;
  /** 含水率，% */
  moisture: number;
  /** 内摩擦角，° */
  phi: number;
  /** 堆积密度 kg/m³ */
  bulkDensity: number;
  /** 颗粒密度 kg/m³（用于质量估算） */
  particleDensity: number;
  /** UI 主题色 */
  accent: string;
  /** 是否内置测试物料 */
  builtin?: boolean;
  note?: string;
}

/** 仓壁材质 */
export interface WallMaterial {
  id: WallMaterialId;
  name: string;
  /** 仓壁-物料摩擦系数 μw */
  muW: number;
  /** 等效壁面摩擦角 ° */
  phiW: number;
  color: string;
  note: string;
}

export type WallMaterialId =
  | 'carbon-steel'
  | 'galvanized'
  | 'stainless'
  | 'uhmwpe'
  | 'concrete';

/** 仓型参数（二维纵截面） */
export interface SiloParams {
  /** 锥壁与水平面夹角 α，°（越大越陡） */
  alpha: number;
  /** 出口尺寸 D（出口宽度/直径），mm */
  outletD: number;
  /** 仓体（直筒）宽度，m */
  width: number;
  /** 直筒段高度，m */
  cylHeight: number;
  /** 仓壁材质 id */
  wallId: WallMaterialId;
}

/** 已保存的仓型方案 */
export interface SiloScheme extends SiloParams {
  id: string;
  name: string;
  createdAt: number;
  builtin?: boolean;
  remark?: string;
}

/** 助流装置配置 */
export interface AidConfig {
  /** 振动器开关 */
  vibOn: boolean;
  /** 振动频率 Hz */
  vibFreq: number;
  /** 振幅 mm（位移幅值） */
  vibAmpMm: number;
  /** 安装高度：沿锥壁从出口(0)到锥顶(1) */
  vibMountFrac: number;
  /** 空气炮压力 MPa */
  cannonPressure: number;
  /** 起拱后自动放炮 */
  cannonAuto: boolean;
}

export type ColorMode = 'layer' | 'speed' | 'flow';

export type SimPhase =
  | 'filling'   // 装料堆积中
  | 'ready'     // 装料完成、阀门关闭待卸料
  | 'discharging'
  | 'arching'   // 出口起拱堵料
  | 'drained';  // 基本排空

export type FlowRegime = 'mass' | 'transition' | 'funnel' | 'arch';

/** 遥测快照（CPU 侧分析用） */
export interface Telemetry {
  fps: number;
  particleCount: number;
  activeCount: number;
  simTime: number;
  phase: SimPhase;
  regime: FlowRegime;
  /** 质量流指数 MFI：近壁下行速度 / 中心下行速度，≈1 整体流，≈0.2 漏斗流 */
  mfi: number;
  /** 停滞区颗粒占比 */
  stagnantFrac: number;
  /** 中心/壁面速度比 */
  channelRatio: number;
  /** 瞬时卸料速率，粒/s（滑动窗口） */
  dischargeRate: number;
  /** 累计通过出口颗粒数 */
  exited: number;
  /** 估算卸料质量 kg */
  dischargedKg: number;
  /** 起拱持续时间 s */
  archDuration: number;
  /** 桥接评分 0..1 */
  bridgeScore: number;
  /** 空气炮冷却剩余 s */
  cannonCooldown: number;
  /** 振动器是否运行 */
  vibRunning: boolean;
}

export interface SimEvent {
  id: number;
  t: number; // sim time
  realT: number;
  level: 'info' | 'warn' | 'success' | 'error';
  text: string;
}

/** 单角度 / 单方案试验结果（方案对比 & 助流试验共用） */
export interface TrialPoint {
  t: number;
  exited: number;
  rate: number;
  mfi: number;
  stagnant: number;
  arch: boolean;
}

export interface TrialResult {
  id: string;
  kind: 'angle' | 'aid';
  label: string;
  /** 关键参数快照 */
  silo: SiloParams;
  materialId: string;
  materialName: string;
  aid?: AidConfig;
  particleCount: number;
  duration: number;
  /** 平均卸料速率 粒/s（稳定段） */
  avgRate: number;
  /** 折算卸料能力 t/h（按物料堆积密度与二维切片厚度假设） */
  throughputTH: number;
  /** 累计卸料颗粒 */
  exited: number;
  /** 卸料完成时间（90%），未完成 null */
  drainTime90: number | null;
  /** 是否发生起拱 */
  archOccurred: boolean;
  /** 首次起拱时刻 */
  archTime: number | null;
  /** 起拱是否被助流装置破除 */
  archBroken: boolean;
  /** 破拱耗时 s */
  breakTime: number | null;
  /** 结束时流型 */
  regime: FlowRegime;
  mfiEnd: number;
  stagnantEnd: number;
  /** 时间序列（抽样） */
  series: TrialPoint[];
  createdAt: number;
}

export interface ReportRecord {
  id: string;
  title: string;
  markdown: string;
  createdAt: number;
  context: {
    materialId: string;
    schemeId: string;
  };
}
