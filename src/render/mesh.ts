// 由 SiloGeometry 生成 WebGPU 网格顶点（交错布局：position vec3 + color vec4 = 7 floats）
import type { SiloGeometry } from '../sim/geometry';
import { wallById } from '../core/seed';
import type { WallMaterialId } from '../core/types';

export interface MeshData {
  vertices: Float32Array;
  /** 顶点数（每顶点 7 floats） */
  vertexCount: number;
}

const STRIDE = 7;

class Builder {
  private data: number[] = [];
  vertex(x: number, y: number, z: number, r: number, g: number, b: number, a: number) {
    this.data.push(x, y, z, r, g, b, a);
  }
  tri(
    p1: [number, number, number], c1: [number, number, number, number],
    p2: [number, number, number], c2: [number, number, number, number],
    p3: [number, number, number], c3: [number, number, number, number],
  ) {
    this.vertex(...p1, ...c1);
    this.vertex(...p2, ...c2);
    this.vertex(...p3, ...c3);
  }
  line(
    p1: [number, number, number], c1: [number, number, number, number],
    p2: [number, number, number], c2: [number, number, number, number],
  ) {
    this.vertex(...p1, ...c1);
    this.vertex(...p2, ...c2);
  }
  build(): MeshData {
    return { vertices: new Float32Array(this.data), vertexCount: this.data.length / STRIDE };
  }
}

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function ringPoints(radius: number, y: number, segments: number): [number, number, number][] {
  const pts: [number, number, number][] = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    pts.push([Math.cos(a) * radius, y, Math.sin(a) * radius]);
  }
  return pts;
}

/** 半透明仓壁表面（锥 + 圆柱，开口），triangle-list */
export function buildWallSurface(geo: SiloGeometry, wallId: WallMaterialId): MeshData {
  const b = new Builder();
  const wall = wallById(wallId);
  const [wr, wg, wb] = hexToRgb(wall.color);
  const surfaceColor: [number, number, number, number] = [wr, wg, wb, 0.10 + wall.roughness * 0.05];
  const SEG = 72;

  const addBand = (y0: number, r0: number, y1: number, r1: number) => {
    for (let i = 0; i < SEG; i++) {
      const a0 = (i / SEG) * Math.PI * 2;
      const a1 = ((i + 1) / SEG) * Math.PI * 2;
      const p00: [number, number, number] = [Math.cos(a0) * r0, y0, Math.sin(a0) * r0];
      const p01: [number, number, number] = [Math.cos(a1) * r0, y0, Math.sin(a1) * r0];
      const p10: [number, number, number] = [Math.cos(a0) * r1, y1, Math.sin(a0) * r1];
      const p11: [number, number, number] = [Math.cos(a1) * r1, y1, Math.sin(a1) * r1];
      b.tri(p00, surfaceColor, p10, surfaceColor, p11, surfaceColor);
      b.tri(p00, surfaceColor, p11, surfaceColor, p01, surfaceColor);
    }
  };
  addBand(0, geo.r0, geo.Hc, geo.R); // 锥段
  addBand(geo.Hc, geo.R, geo.yTop, geo.R); // 圆柱段
  return b.build();
}

/** 仓型轮廓线：环 + 母线，line-list */
export function buildWallLines(geo: SiloGeometry): MeshData {
  const b = new Builder();
  const steel: [number, number, number, number] = [0.62, 0.74, 0.86, 0.5];
  const bright: [number, number, number, number] = [0.45, 0.85, 1.0, 0.95];
  const dim: [number, number, number, number] = [0.5, 0.62, 0.74, 0.32];
  const SEG = 80;

  const addRing = (r: number, y: number, c: [number, number, number, number]) => {
    const pts = ringPoints(r, y, SEG);
    for (let i = 0; i < SEG; i++) b.line(pts[i], c, pts[i + 1], c);
  };

  // 关键环
  addRing(geo.r0, 0, bright);            // 出口口沿（高亮）
  addRing(geo.r0 * 1.02, -0.06, dim);     // 出口法兰
  addRing(geo.R, geo.Hc, bright);         // 锥-筒交界
  addRing(geo.R, geo.yTop, steel);        // 仓顶
  // 锥段等分环（体现锥面）
  for (const t of [0.25, 0.5, 0.75]) {
    addRing(geo.r0 + (geo.R - geo.r0) * t, geo.Hc * t, dim);
  }
  // 圆柱中段环
  addRing(geo.R, geo.Hc + geo.Hcy * 0.5, dim);

  // 母线（锥 24 条 + 圆柱 24 条）
  const GEN = 24;
  for (let i = 0; i < GEN; i++) {
    const a = (i / GEN) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    b.line(
      [ca * geo.r0, 0, sa * geo.r0], steel,
      [ca * geo.R, geo.Hc, sa * geo.R], steel,
    );
    b.line(
      [ca * geo.R, geo.Hc, sa * geo.R], steel,
      [ca * geo.R, geo.yTop, sa * geo.R], steel,
    );
  }
  return b.build();
}

/** 闸阀圆盘（triangle-list，本地原点在盘面中心，盘面位于 XZ 平面） */
export function buildValvePlate(radius: number): MeshData {
  const b = new Builder();
  const c: [number, number, number, number] = [0.72, 0.78, 0.86, 1.0];
  const SEG = 48;
  const center: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < SEG; i++) {
    const a0 = (i / SEG) * Math.PI * 2;
    const a1 = ((i + 1) / SEG) * Math.PI * 2;
    const p0: [number, number, number] = [Math.cos(a0) * radius, 0, Math.sin(a0) * radius];
    const p1: [number, number, number] = [Math.cos(a1) * radius, 0, Math.sin(a1) * radius];
    b.tri(center, c, p0, c, p1, c);
  }
  return b.build();
}

/** 闸阀外缘线（line-list） */
export function buildValveRing(radius: number): MeshData {
  const b = new Builder();
  const c: [number, number, number, number] = [0.55, 0.9, 1.0, 0.9];
  const pts = ringPoints(radius, 0, 48);
  for (let i = 0; i < 48; i++) b.line(pts[i], c, pts[i + 1], c);
  return b.build();
}

export const MESH_STRIDE_FLOATS = STRIDE;
