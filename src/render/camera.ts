// 轨道相机：拖拽旋转 / 滚轮缩放 / 双指捏合 / 右键或 Shift 拖拽平移
import { mat4LookAt, mat4Perspective, mat4Multiply, normalize3 } from './math3d';

export class OrbitCamera {
  yaw = 0.65;
  pitch = 0.32;
  dist = 7.2;
  target: [number, number, number] = [0, 1.8, 0];
  fov = (42 * Math.PI) / 180;
  autoRotate = false;
  /** 相机基向量（每帧计算） */
  right: [number, number, number] = [1, 0, 0];
  up: [number, number, number] = [0, 1, 0];
  fwd: [number, number, number] = [0, 0, -1];
  eye: [number, number, number] = [0, 2, 7];

  private pointers = new Map<number, { x: number; y: number }>();
  private lastPinch = 0;
  private dragging: 'rotate' | 'pan' | null = null;
  private detachFns: (() => void)[] = [];

  reset(targetY: number) {
    this.yaw = 0.65;
    this.pitch = 0.30;
    this.dist = 7.4;
    this.target = [0, targetY, 0];
  }

  attach(canvas: HTMLCanvasElement): () => void {
    const onDown = (e: PointerEvent) => {
      canvas.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size === 1) {
        this.dragging = e.button === 2 || e.shiftKey ? 'pan' : 'rotate';
      } else if (this.pointers.size === 2) {
        this.dragging = null;
        this.lastPinch = this.pinchDist();
      }
    };
    const onMove = (e: PointerEvent) => {
      const prev = this.pointers.get(e.pointerId);
      if (!prev) return;
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size === 2) {
        const d = this.pinchDist();
        if (this.lastPinch > 0 && d > 0) this.dist = clamp(this.dist * (this.lastPinch / d), 1.6, 20);
        this.lastPinch = d;
        return;
      }
      if (this.dragging === 'rotate') {
        this.yaw -= dx * 0.006;
        this.pitch = clamp(this.pitch + dy * 0.005, -0.12, 1.45);
      } else if (this.dragging === 'pan') {
        const k = this.dist * 0.0016;
        this.target[0] -= this.right[0] * dx * k + this.up[0] * dy * k;
        this.target[1] += this.up[1] * dy * k;
        this.target[2] -= this.right[2] * dx * k + this.up[2] * dy * k;
      }
    };
    const onUp = (e: PointerEvent) => {
      this.pointers.delete(e.pointerId);
      if (this.pointers.size < 2) this.lastPinch = 0;
      if (this.pointers.size === 0) this.dragging = null;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      this.dist = clamp(this.dist * Math.exp(e.deltaY * 0.0011), 1.6, 22);
    };
    const onCtx = (e: Event) => e.preventDefault();
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('contextmenu', onCtx);
    this.detachFns.push(() => {
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('contextmenu', onCtx);
    });
    return () => this.detachFns.forEach((fn) => fn());
  }

  private pinchDist(): number {
    const pts = [...this.pointers.values()];
    if (pts.length < 2) return 0;
    return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  }

  /** 每帧更新基向量并把 Cam uniform（28 floats）写入 arr */
  fillUniforms(arr: Float32Array, aspect: number, dtReal: number) {
    if (this.autoRotate) this.yaw += dtReal * 0.12;
    const cp = Math.cos(this.pitch);
    this.eye = [
      this.target[0] + this.dist * cp * Math.sin(this.yaw),
      this.target[1] + this.dist * Math.sin(this.pitch),
      this.target[2] + this.dist * cp * Math.cos(this.yaw),
    ];
    this.fwd = normalize3([this.target[0] - this.eye[0], this.target[1] - this.eye[1], this.target[2] - this.eye[2]]);
    this.right = normalize3(cross(this.fwd, [0, 1, 0]));
    this.up = normalize3(cross(this.right, this.fwd));

    const view = mat4LookAt(this.eye, this.target, [0, 1, 0]);
    const proj = mat4Perspective(this.fov, aspect, 0.05, 120);
    const vp = mat4Multiply(proj, view);
    arr.set(vp, 0);
    arr[16] = this.right[0]; arr[17] = this.right[1]; arr[18] = this.right[2]; arr[19] = 0;
    arr[20] = this.up[0]; arr[21] = this.up[1]; arr[22] = this.up[2]; arr[23] = 0;
    arr[24] = this.fwd[0]; arr[25] = this.fwd[1]; arr[26] = this.fwd[2]; arr[27] = 0;
  }
}

function cross(a: number[], b: number[]): [number, number, number] {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
