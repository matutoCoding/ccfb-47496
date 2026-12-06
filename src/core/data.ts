import type {
  AidConfig,
  MaterialDef,
  SiloScheme,
  SiloParams,
  WallMaterial,
} from './types';

/** 五种自造测试物料，覆盖自由流动 → 强粘结起拱的完整谱系 */
export const SEED_MATERIALS: MaterialDef[] = [
  {
    id: 'mat-corn',
    name: '玉米（籽粒）',
    d50mm: 6.0,
    moisture: 14.0,
    phi: 26,
    bulkDensity: 720,
    particleDensity: 1280,
    accent: '#f59e0b',
    builtin: true,
    note: '大粒径、低含水、摩擦小，自由流动，几乎不起拱',
  },
  {
    id: 'mat-pellet',
    name: '配合饲料颗粒',
    d50mm: 3.2,
    moisture: 12.0,
    phi: 30,
    bulkDensity: 640,
    particleDensity: 1150,
    accent: '#84cc16',
    builtin: true,
    note: '制粒成品，表面光滑，流动性良好',
  },
  {
    id: 'mat-soymeal',
    name: '豆粕（片状）',
    d50mm: 1.6,
    moisture: 13.0,
    phi: 34,
    bulkDensity: 580,
    particleDensity: 1100,
    accent: '#d6a06a',
    builtin: true,
    note: '片状、摩擦偏大，浅锥仓易出现漏斗流',
  },
  {
    id: 'mat-bran',
    name: '麸皮（细粉）',
    d50mm: 0.9,
    moisture: 16.0,
    phi: 39,
    bulkDensity: 320,
    particleDensity: 900,
    accent: '#c08457',
    builtin: true,
    note: '质轻、细小、含水偏高，粘结性强，最易起拱堵料',
  },
  {
    id: 'mat-fishmeal',
    name: '鱼粉（细粉）',
    d50mm: 0.6,
    moisture: 10.0,
    phi: 36,
    bulkDensity: 560,
    particleDensity: 1300,
    accent: '#94a3b8',
    builtin: true,
    note: '极细且含油，压实后易形成粘结拱',
  },
];

/** 仓壁材质库：μw 为与饲料的典型摩擦系数 */
export const WALL_MATERIALS: WallMaterial[] = [
  {
    id: 'carbon-steel',
    name: '普通碳钢（锈蚀/涂层）',
    muW: 0.45,
    phiW: 24.2,
    color: '#64748b',
    note: '饲料厂配料仓常见，壁面摩擦大，浅锥易粘料',
  },
  {
    id: 'galvanized',
    name: '镀锌钢板',
    muW: 0.38,
    phiW: 20.8,
    color: '#94a3b8',
    note: '镀锌层较光滑，摩擦中等',
  },
  {
    id: 'stainless',
    name: '304 不锈钢（抛光）',
    muW: 0.28,
    phiW: 15.6,
    color: '#cbd5e1',
    note: '光滑壁面，显著改善整体流',
  },
  {
    id: 'uhmwpe',
    name: 'UHMW-PE 超高分子量聚乙烯衬板',
    muW: 0.16,
    phiW: 9.1,
    color: '#38bdf8',
    note: '低摩擦衬板，防粘防拱效果最好，常用于锥斗内衬',
  },
  {
    id: 'concrete',
    name: '混凝土仓壁',
    muW: 0.72,
    phiW: 35.8,
    color: '#a8a29e',
    note: '粗糙高摩擦，极易结拱，需改造',
  },
];

export const DEFAULT_SILO: SiloParams = {
  alpha: 60,
  outletD: 300,
  width: 2.4,
  cylHeight: 2.2,
  wallId: 'carbon-steel',
};

/** 内置仓型方案：仅锥角不同，用于直接对比流型转变 */
export const SEED_SCHEMES: SiloScheme[] = [
  {
    id: 'scheme-angle-45',
    name: '方案A · 浅锥 45°（现状）',
    alpha: 45,
    outletD: 300,
    width: 2.4,
    cylHeight: 2.2,
    wallId: 'carbon-steel',
    createdAt: 0,
    builtin: true,
    remark: '老配料仓常见浅锥，锥斗矮、壁面陡度不足，易漏斗流与起拱',
  },
  {
    id: 'scheme-angle-60',
    name: '方案B · 标准锥 60°',
    alpha: 60,
    outletD: 300,
    width: 2.4,
    cylHeight: 2.2,
    wallId: 'carbon-steel',
    createdAt: 0,
    builtin: true,
    remark: '饲料仓常用过渡锥角',
  },
  {
    id: 'scheme-angle-75',
    name: '方案C · 陡锥 75°',
    alpha: 75,
    outletD: 400,
    width: 2.4,
    cylHeight: 2.2,
    wallId: 'stainless',
    createdAt: 0,
    builtin: true,
    remark: '陡锥 + 大出口 + 不锈钢壁，面向整体流改造',
  },
  {
    id: 'scheme-uhmw-70',
    name: '方案D · 70° 锥 + PE 衬板',
    alpha: 70,
    outletD: 350,
    width: 2.4,
    cylHeight: 2.2,
    wallId: 'uhmwpe',
    createdAt: 0,
    builtin: true,
    remark: '不改仓体结构，仅锥斗内衬 UHMW-PE 的轻量改造',
  },
];

export const DEFAULT_AID: AidConfig = {
  vibOn: false,
  vibFreq: 45,
  vibAmpMm: 1.2,
  vibMountFrac: 0.3,
  cannonPressure: 0.6,
  cannonAuto: true,
};

export const COLOR_PALETTE_LAYERS = [
  '#ef4444', '#f97316', '#f59e0b', '#eab308',
  '#22c55e', '#14b8a6', '#3b82f6', '#a855f7',
];

export function wallMaterial(id: string): WallMaterial {
  return WALL_MATERIALS.find((w) => w.id === id) ?? WALL_MATERIALS[0];
}

export function materialById(id: string, materials: MaterialDef[]): MaterialDef {
  return materials.find((m) => m.id === id) ?? materials[3];
}

/** 生成简单唯一 id（不依赖 crypto 也可） */
export function uid(prefix = 'id'): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
