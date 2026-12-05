import type { Material, SiloSscheme, WallMaterial, AidDevice } from './types';

/**
 * 五种自造测试物料 —— 刻意拉开流动性行为谱系：
 * 玉米粒(自由流动) → 配合饲料颗粒 → 豆粕粉 → 麸皮(强结拱) → 鱼粉(细粉黏湿)
 * 参数取值参考饲料工程常见范围（粒径/含水率/内摩擦角/堆积密度）。
 */
export const SEED_MATERIALS: Material[] = [
  {
    id: 'mat-corn',
    name: '玉米粒（干）',
    kind: 'granule',
    diameterMm: 8.0,
    moisturePct: 13.5,
    frictionAngleDeg: 26,
    bulkDensity: 720,
    particleDensity: 1280,
    wallFrictionSteel: 0.28,
    cohesion: 0.05,
    color: [0.95, 0.72, 0.22],
    builtin: true,
    note: '大颗粒、干燥、内摩擦角小，几乎不结拱，用作整体流基准。',
  },
  {
    id: 'mat-feed-pellet',
    name: '配合饲料颗粒（Φ4）',
    kind: 'pellet',
    diameterMm: 4.0,
    moisturePct: 11.5,
    frictionAngleDeg: 31,
    bulkDensity: 640,
    particleDensity: 1180,
    wallFrictionSteel: 0.32,
    cohesion: 0.12,
    color: [0.72, 0.52, 0.30],
    builtin: true,
    note: '工厂主力产品，圆柱形颗粒，流动性中等偏好。',
  },
  {
    id: 'mat-soy-meal',
    name: '豆粕粉',
    kind: 'meal',
    diameterMm: 0.6,
    moisturePct: 13.0,
    frictionAngleDeg: 35,
    bulkDensity: 560,
    particleDensity: 1320,
    wallFrictionSteel: 0.42,
    cohesion: 0.45,
    color: [0.82, 0.66, 0.42],
    builtin: true,
    note: '粉碎粉料，比表面积大、有一定黏聚，浅锥易漏斗流。',
  },
  {
    id: 'mat-bran',
    name: '麸皮',
    kind: 'powder',
    diameterMm: 0.35,
    moisturePct: 15.0,
    frictionAngleDeg: 40,
    bulkDensity: 320,
    particleDensity: 1250,
    wallFrictionSteel: 0.55,
    cohesion: 0.82,
    color: [0.86, 0.78, 0.55],
    builtin: true,
    note: '片状轻质、高含水高内摩擦、强黏聚，起拱堵料的典型元凶。',
  },
  {
    id: 'mat-fish-meal',
    name: '鱼粉（细粉）',
    kind: 'powder',
    diameterMm: 0.25,
    moisturePct: 10.5,
    frictionAngleDeg: 38,
    bulkDensity: 580,
    particleDensity: 1400,
    wallFrictionSteel: 0.50,
    cohesion: 0.68,
    color: [0.62, 0.45, 0.32],
    builtin: true,
    note: '极细、含油脂，易压实成拱，对出口尺寸和锥角敏感。',
  },
];

export const WALL_MATERIALS: WallMaterial[] = [
  {
    id: 'polished-stainless',
    name: '抛光不锈钢 304',
    mu: 0.22,
    roughness: 0.12,
    color: '#b8c4cf',
    note: '表面 Ra≤0.8μm，壁面摩擦低，利于整体流，造价高。',
  },
  {
    id: 'brushed-stainless',
    name: '拉丝不锈钢 304',
    mu: 0.30,
    roughness: 0.28,
    color: '#9fb0c0',
    note: '饲料仓常用，摩擦中等，耐锈蚀。',
  },
  {
    id: 'carbon-steel',
    name: '碳钢（锈蚀/粗糙）',
    mu: 0.48,
    roughness: 0.62,
    color: '#8a6f55',
    note: '旧仓常见，锈蚀后摩擦显著增大，易挂壁结拱。',
  },
  {
    id: 'concrete',
    name: '混凝土仓壁',
    mu: 0.62,
    roughness: 0.85,
    color: '#9a9a92',
    note: '粗糙多孔，摩擦大，粉料易贴壁形成漏斗流。',
  },
  {
    id: 'uhmwpe',
    name: 'UHMWPE 超高分子衬板',
    mu: 0.16,
    roughness: 0.08,
    color: '#e8eef2',
    note: '自润滑、不粘料，改造常用衬板，显著降低壁面摩擦。',
  },
];

/**
 * 四个默认锥角对比方案：同一出口/直径/壁材，只变锥角，
 * 用于验证“锥角变陡 → 漏斗流→整体流、卸料加快”的趋势。
 * 角度定义为锥壁与水平面夹角 α。
 */
function silo(
  id: string,
  name: string,
  coneAngleDeg: number,
  opts: Partial<SiloSscheme> = {},
): SiloSscheme {
  const now = Date.now();
  return {
    id,
    name,
    coneAngleDeg,
    outletDiameterMm: 300,
    cylinderDiameterMm: 2400,
    cylinderHeightMm: 2200,
    wallMaterialId: 'carbon-steel',
    builtin: true,
    createdAt: now,
    updatedAt: now,
    ...opts,
  };
}

export const SEED_SILOS: SiloSscheme[] = [
  silo('silo-a45', '方案 A · 锥角 45°（浅锥/旧仓典型）', 45, {
    note: '锥壁平缓，碳钢粗糙壁面，预期漏斗流、易起拱。',
  }),
  silo('silo-a55', '方案 B · 锥角 55°', 55, {
    note: '过渡锥角，流型混合，部分物料仍贴壁停滞。',
  }),
  silo('silo-a65', '方案 C · 锥角 65°', 65, {
    note: '接近整体流临界，壁面物料开始同步下行。',
  }),
  silo('silo-a75', '方案 D · 锥角 75°（陡锥/改造推荐）', 75, {
    note: '陡锥，同碳钢壁面以隔离锥角变量，预期稳定整体流、卸料最快。',
  }),
  silo('silo-custom-demo', '标准配料仓 · 60° 拉丝不锈钢', 60, {
    outletDiameterMm: 350,
    wallMaterialId: 'brushed-stainless',
    note: '仿真页默认仓型：60° 锥、Φ350 出口、拉丝不锈钢。',
  }),
];

export const SEED_AIDS: AidDevice[] = [
  {
    id: 'aid-vib-1',
    type: 'vibrator',
    name: '锥壁电磁振动器 ×2（下锥段）',
    enabled: false,
    frequencyHz: 50,
    amplitudeMm: 1.2,
    positionT: 0.32,
  },
  {
    id: 'aid-cannon-1',
    type: 'air-cannon',
    name: '出口空气炮（0.6MPa）',
    enabled: false,
    pressureMpa: 0.6,
    intervalSec: 6,
    nozzleHeightMm: 250,
  },
];

export const DEFAULT_MATERIAL_ID = 'mat-feed-pellet';
export const DEFAULT_SILO_ID = 'silo-custom-demo';

export function materialById(id: string, mats: Material[]): Material {
  return mats.find((m) => m.id === id) ?? mats[0];
}
export function siloById(id: string, silos: SiloSscheme[]): SiloSscheme {
  return silos.find((s) => s.id === id) ?? silos[0];
}
export function wallById(id: string): WallMaterial {
  return WALL_MATERIALS.find((w) => w.id === id) ?? WALL_MATERIALS[1];
}
