import type { SiloParams } from './types';
import { wallMaterial } from './data';

export interface Vec2 {
  x: number;
  y: number;
}

export type WallKind = 'main' | 'gate' | 'chute' | 'bin';

export interface WallSeg {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  kind: WallKind;
  mu: number;
}

export interface MountPoints {
  /** 左侧锥壁振动器安装点（壁面外侧） */
  vibL: Vec2;
  /** 右侧锥壁振动器安装点 */
  vibR: Vec2;
  /** 锥壁指向仓内的单位法向（左/右） */
  normalL: Vec2;
  normalR: Vec2;
  /** 空气炮喷嘴位置（右下锥壁） */
  cannon: Vec2;
  /** 空气炮喷射方向（指向出口上方拱区） */
  cannonDir: Vec2;
}

export interface SiloGeometry {
  alphaRad: number;
  /** 出口半宽 m */
  a: number;
  /** 直筒半宽 m */
  B: number;
  /** 锥斗高度 m */
  Hc: number;
  /** 锥顶（锥与直筒交接）y */
  yConeTop: number;
  /** 仓顶 y */
  yTop: number;
  /** 闸板所在 y（出口平面） */
  yGate: number;
  yChuteBottom: number;
  yBinFloor: number;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  /** 全部墙段（含闸板，闸板是否生效由 valveOpen 决定） */
  walls: WallSeg[];
  /** 不含闸板的固定墙段 */
  staticWalls: WallSeg[];
  mounts: MountPoints;
  /** 装料入口 */
  inlet: Vec2;
  /** 出口上方拱区中心（分析用） */
  archCenter: Vec2;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** 锥壁在高度 y 处的仓内半宽（y∈[0,Hc]） */
export function halfWidthAt(g: SiloGeometry, y: number): number {
  if (y <= 0) return g.a;
  if (y >= g.Hc) return g.B;
  return g.a + (g.B - g.a) * (y / g.Hc);
}

export function buildGeometry(p: SiloParams): SiloGeometry {
  const alpha = clamp(p.alpha, 30, 88);
  const alphaRad = (alpha * Math.PI) / 180;
  const a = p.outletD / 2000; // mm -> m（半宽）
  const B = p.width / 2;
  // α 为锥壁与水平面夹角：tan α = Hc / (B - a)
  const Hc = Math.max(0.25, (B - a) * Math.tan(alphaRad));
  const yConeTop = Hc;
  const yTop = Hc + p.cylHeight;
  const yGate = 0;
  const yChuteBottom = -0.42;
  const yBinFloor = -1.15;
  const binHalf = Math.max(1.7, B + 0.5);
  const muW = wallMaterial(p.wallId).muW;

  const walls: WallSeg[] = [];
  const add = (
    ax: number, ay: number, bx: number, by: number,
    kind: WallKind = 'main', mu = muW,
  ) => walls.push({ ax, ay, bx, by, kind, mu });

  // 锥斗 + 直筒（左右）
  add(-a, yGate, -B, yConeTop);
  add(a, yGate, B, yConeTop);
  add(-B, yConeTop, -B, yTop);
  add(B, yConeTop, B, yTop);
  // 出口溜管
  add(-a, yGate, -a, yChuteBottom, 'chute', muW * 0.9);
  add(a, yGate, a, yChuteBottom, 'chute', muW * 0.9);
  // 下方宽大接收料斗/地坪（容纳排空颗粒，防止视觉穿透）
  add(-binHalf, yBinFloor, binHalf, yBinFloor, 'bin', 0.5);
  add(-binHalf, yBinFloor, -binHalf, yChuteBottom - 0.05, 'bin', 0.5);
  add(binHalf, yBinFloor, binHalf, yChuteBottom - 0.05, 'bin', 0.5);
  // 闸板（关闭时为出口横梁）
  add(-a, yGate, a, yGate, 'gate', muW * 0.8);

  const staticWalls = walls.filter((w) => w.kind !== 'gate');

  // 锥壁单位切向（沿壁向上）与内法向
  const leftTan = { x: -B + a, y: Hc };
  const ll = Math.hypot(leftTan.x, leftTan.y);
  const tL = { x: leftTan.x / ll, y: leftTan.y / ll };
  // 内法向（指向仓内）：对左壁，切向朝上偏左，内法向 = (t.y, -t.x)? 验证：
  // 左壁中点约 (- (a+B)/2, Hc/2)，仓内中心方向为 (+x, +? )；法向应指向右偏上/下?
  // 锥壁内法向大致指向 ( +sinα?, cosα? )。由几何：壁方向与水平成 α（左壁向上方向角 180-α），
  // 指向仓内的法向角为 90-α（右偏上），即 (cos(90-α), sin(90-α)) = (sinα, cosα)。
  const normalL = { x: Math.sin(alphaRad), y: Math.cos(alphaRad) };
  const normalR = { x: -Math.sin(alphaRad), y: Math.cos(alphaRad) };

  const vibFrac = clamp(0.3, 0.05, 0.95); // 安装高度由 AidConfig 传入时再覆盖
  const vibL = {
    x: -a + (-B + a) * vibFrac - normalL.x * 0.06,
    y: Hc * vibFrac - normalL.y * 0.06,
  };
  const vibR = {
    x: a + (B - a) * vibFrac - normalR.x * 0.06,
    y: Hc * vibFrac - normalR.y * 0.06,
  };

  // 空气炮：右下锥壁近出口处，喷射指向出口上方拱区 (0, 0.22)
  const cannonFrac = 0.14;
  const cannonWall = { x: a + (B - a) * cannonFrac, y: Hc * cannonFrac };
  const cannon = {
    x: cannonWall.x + normalR.x * 0.05,
    y: cannonWall.y + normalR.y * 0.05,
  };
  const target = { x: 0, y: 0.24 };
  const cd = Math.hypot(target.x - cannon.x, target.y - cannon.y);
  const cannonDir = { x: (target.x - cannon.x) / cd, y: (target.y - cannon.y) / cd };

  return {
    alphaRad, a, B, Hc, yConeTop: yConeTop, yTop, yGate,
    yChuteBottom, yBinFloor,
    xMin: -Math.max(B + 0.55, binHalf + 0.1), xMax: Math.max(B + 0.55, binHalf + 0.1),
    yMin: yBinFloor - 0.15, yMax: yTop + 0.95,
    walls, staticWalls,
    mounts: { vibL, vibR, normalL, normalR, cannon, cannonDir },
    inlet: { x: 0, y: yTop + 0.45 },
    archCenter: { x: 0, y: 0.22 },
  };
}

/** 振动器安装点随 AidConfig.mountFrac 变化 */
export function vibratorMounts(g: SiloGeometry, frac: number): {
  vibL: Vec2; vibR: Vec2;
} {
  const f = clamp(frac, 0.05, 0.95);
  const { a, B, Hc, mounts } = g;
  return {
    vibL: {
      x: -a + (-B + a) * f - mounts.normalL.x * 0.06,
      y: Hc * f - mounts.normalL.y * 0.06,
    },
    vibR: {
      x: a + (B - a) * f - mounts.normalR.x * 0.06,
      y: Hc * f - mounts.normalR.y * 0.06,
    },
  };
}

export interface Camera {
  /** CSS 像素 / 米 */
  k: number;
  cx: number;
  cy: number;
  cssW: number;
  cssH: number;
}

/** 计算把几何包围盒适配进画布的相机（留边） */
export function computeCamera(g: SiloGeometry, cssW: number, cssH: number, margin = 56): Camera {
  const wWorld = g.xMax - g.xMin;
  const hWorld = g.yMax - g.yMin;
  const k = Math.min(
    Math.max(60, cssW - margin * 2) / wWorld,
    Math.max(60, cssH - margin * 2) / hWorld,
  );
  return { k, cx: (g.xMin + g.xMax) / 2, cy: (g.yMin + g.yMax) / 2, cssW, cssH };
}

/** 世界坐标 -> CSS 像素坐标（y 向下） */
export function project(cam: Camera, x: number, y: number): Vec2 {
  return {
    x: cam.cssW / 2 + (x - cam.cx) * cam.k,
    y: cam.cssH / 2 - (y - cam.cy) * cam.k,
  };
}

/** 相机 -> WebGPU uniform view vec4：(clipScaleX, clipScaleY, centerX, centerY) */
export function viewUniform(cam: Camera): [number, number, number, number] {
  return [
    (2 * cam.k) / cam.cssW,
    (2 * cam.k) / cam.cssH,
    cam.cx,
    cam.cy,
  ];
}

