// 自研 WebGPU 颗粒 DEM / PBD 求解器着色器。
// 每个物理子步：
//   csPredict  重力/振动/空气炮 -> 速度 -> 预测位置(workA)
//   csClearGrid/csBuildGrid    空间哈希链表（基于预测位置）
//   csProjectA/B  Jacobi 位置约束投影（法向分离 + 库仑摩擦 + 粘结），双缓冲无竞争
//   csFinalize 由位置差反推速度、出口计数，随后 CPU 侧 copy workA -> pos
// 渲染：实例化四边形 + 圆形 SDF 光照 + 三种流型着色。

const UNIFORM_STRUCT = /* wgsl */ `
struct U {
  // u0: x=dt(s) y=simTime(s) z=gravity w=activeN
  u0: vec4<f32>,
  // u1: x=出口半宽a y=直筒半宽B z=锥斗高Hc w=仓顶yTop
  u1: vec4<f32>,
  // u2: x=网格边长 y=网格原点X z=网格原点Y w=网格列数
  u2: vec4<f32>,
  // u3: x=网格行数 y=阀门开(0/1) z=着色模式(0层位1速度2流态) w=渲染最小世界半径
  u3: vec4<f32>,
  // u4: x=muP y=muW z=cohAcc(仅CPU参考) w=cohGap倍数
  u4: vec4<f32>,
  // u5: x=振动开 y=振动角频率 z=振动加速度幅值 w=影响半径
  u5: vec4<f32>,
  // u6: x=左振点X y=左振点Y z=右振点X w=右振点Y
  u6: vec4<f32>,
  // u7: x=空气炮脉冲中 y=炮加速度 z=炮口X w=炮口Y
  u7: vec4<f32>,
  // u8: x=炮向DX y=炮向DY z=射程 w=锥角余弦
  u8: vec4<f32>,
  // u9: x=clipScaleX y=clipScaleY z=相机CX w=相机CY
  u9: vec4<f32>,
  // u10: x=最大速度 y=阻尼系数 z=约束松弛 w=网格单元总数
  u10: vec4<f32>,
  // u11: x=左壁内法向X y=左内法向Y z=右内法向X w=右内法向Y
  u11: vec4<f32>,
  // u12: x=粘结拉距(米/迭代) y=墙碰撞皮肤 z=接触粘结张力(米) w=保留
  u12: vec4<f32>,
  // walls[k] = (ax,ay,bx,by)，最多12段，退化段跳过
  walls: array<vec4<f32>, 12>,
};
`;

const GRID_HELPERS = /* wgsl */ `
fn cellOf(p: vec2<f32>) -> u32 {
  let cs = u.u2.x;
  let gw = u32(u.u2.w);
  let gh = u32(u.u3.x);
  let gx = u32(clamp(floor((p.x - u.u2.y) / cs), 0.0, f32(gw - 1u)));
  let gy = u32(clamp(floor((p.y - u.u2.z) / cs), 0.0, f32(gh - 1u)));
  return gy * gw + gx;
}

/** 二维线段相交；返回 (hitX, hitY, t, flag) */
fn segIntersect(a: vec2<f32>, b: vec2<f32>, c: vec2<f32>, d: vec2<f32>) -> vec4<f32> {
  let r = b - a;
  let s = d - c;
  let den = r.x * s.y - r.y * s.x;
  if (abs(den) < 1e-12) { return vec4<f32>(0.0, 0.0, 0.0, 0.0); }
  let qp = c - a;
  let t = (qp.x * s.y - qp.y * s.x) / den;
  let u = (qp.x * r.y - qp.y * r.x) / den;
  if (t >= 0.0 && t <= 1.0 && u >= 0.0 && u <= 1.0) {
    let hit = a + r * t;
    return vec4<f32>(hit.x, hit.y, t, 1.0);
  }
  return vec4<f32>(0.0, 0.0, 0.0, 0.0);
}

fn closestOnSeg(p: vec2<f32>, wa: vec2<f32>, ab: vec2<f32>, ab2: f32) -> vec2<f32> {
  let tt = clamp(dot(p - wa, ab) / max(ab2, 1e-12), 0.0, 1.0);
  return wa + ab * tt;
}
`;

const PREDICT_SHADER = /* wgsl */ `
@compute @workgroup_size(256)
fn csPredict(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  let n = u32(u.u0.w);
  if (i >= n) { return; }
  let ai = aux[i];
  let t = u.u0.y;
  let h = u.u0.x;
  if (t < ai.w) {
    vel[i] = vec2<f32>(0.0, 0.0);
    workA[i] = pos[i];
    return;
  }
  let p = pos[i];
  var v = vel[i];
  var a = vec2<f32>(0.0, -u.u0.z);

  if (u.u5.x > 0.5) {
    let phase = sin(u.u5.y * t);
    let va = u.u5.z * phase;
    let R2 = 2.0 * u.u5.w * u.u5.w;
    let dL = distance(p, vec2<f32>(u.u6.x, u.u6.y));
    let dR = distance(p, vec2<f32>(u.u6.z, u.u6.w));
    a += vec2<f32>(u.u11.x, u.u11.y) * (va * exp(-(dL * dL) / R2));
    a += vec2<f32>(u.u11.z, u.u11.w) * (va * exp(-(dR * dR) / R2));
  }
  if (u.u7.x > 0.5) {
    let cannonPos = vec2<f32>(u.u7.z, u.u7.w);
    let dir = vec2<f32>(u.u8.x, u.u8.y);
    let to = p - cannonPos;
    let d = length(to);
    let along = dot(to, dir);
    if (along > 0.0 && d < u.u8.z && d > 1e-5) {
      let cosA = clamp(along / d, -1.0, 1.0);
      let coneF = smoothstep(u.u8.w, 1.0, cosA);
      let radF = 1.0 - d / u.u8.z;
      a += dir * (u.u7.y * coneF * radF);
    }
  }

  v += a * h;
  v *= exp(-u.u10.y * h);
  let sp = length(v);
  if (sp > u.u10.x) { v *= u.u10.x / sp; }
  vel[i] = v;
  workA[i] = p + v * h;
}
`;

const GRID_SHADERS = /* wgsl */ `
@compute @workgroup_size(64)
fn csClearCounters(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= 1u && i < 16u) { atomicStore(&counters[i], 0u); }
}

@compute @workgroup_size(256)
fn csClearGrid(@builtin(global_invocation_id) gid: vec3<u32>) {
  let cells = u32(u.u10.w);
  if (gid.x < cells) { atomicStore(&cellHead[gid.x], -1); }
}

@compute @workgroup_size(256)
fn csBuildGrid(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  let n = u32(u.u0.w);
  if (i >= n) { return; }
  if (u.u0.y < aux[i].w) { return; }
  let c = cellOf(workA[i]);
  let old = atomicExchange(&cellHead[c], i32(i));
  nxt[i] = old;
}
`;

/** 生成一个 Jacobi 投影内核：SRC 快照只读，DST 只写自己的修正位置 */
function projectKernel(entry: string, src: string, dst: string, ccd: boolean): string {
  const ccdBlock = ccd ? `
    {
      let si = segIntersect(pos[i], p, wa, wb);
      if (si.w > 0.5) {
        let hit = vec2<f32>(si.x, si.y);
        let cOld = closestOnSeg(pos[i], wa, ab, ab2);
        let oldD = length(pos[i] - cOld);
        var nIn: vec2<f32>;
        if (oldD > 1e-6) { nIn = normalize(pos[i] - cOld); }
        else { let tn = normalize(ab); nIn = vec2<f32>(-tn.y, tn.x); }
        let ccdTarget = hit + nIn * ri;
        corr += ccdTarget - p;
        ccdHandled = true;
      }
    }` : '';
  return /* wgsl */ `
@compute @workgroup_size(256)
fn ${entry}(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  let n = u32(u.u0.w);
  if (i >= n) { return; }
  let ai = aux[i];
  if (u.u0.y < ai.w) { ${dst}[i] = ${src}[i]; return; }

  let p = ${src}[i];
  let vpred = vel[i];
  let ri = ai.x;
  let wi = 1.0 / max(ai.y, 1e-9);
  let h = u.u0.x;
  let relax = u.u10.z;
  let cohPull = u.u12.x;
  var corr = vec2<f32>(0.0, 0.0);

  let gw = i32(u.u2.w);
  let gh = i32(u.u3.x);
  let cs = u.u2.x;
  let gx0 = i32(clamp(floor((p.x - u.u2.y) / cs), 0.0, f32(gw - 1)));
  let gy0 = i32(clamp(floor((p.y - u.u2.z) / cs), 0.0, f32(gh - 1)));

  for (var dy: i32 = -1; dy <= 1; dy = dy + 1) {
    for (var dx: i32 = -1; dx <= 1; dx = dx + 1) {
      let cx = gx0 + dx;
      let cy = gy0 + dy;
      if (cx < 0 || cy < 0 || cx >= gw || cy >= gh) { continue; }
      let c = u32(cy * gw + cx);
      var j: i32 = atomicLoad(&cellHead[c]);
      while (j >= 0) {
        if (u32(j) != i) {
          let aj = aux[u32(j)];
          let rj = aj.x;
          let pj = ${src}[u32(j)];
          let vj = vel[u32(j)];
          let dvec = p - pj;
          let d = length(dvec);
          let contact = ri + rj;
          let cohDist = contact * (1.0 + u.u4.w);
          if (d < cohDist && d > 1e-7) {
            let nn = dvec / d;
            let wj = 1.0 / max(aj.y, 1e-9);
            let share = wi / (wi + wj);
            if (d < contact) {
              let overlap = contact - d;
              let cn = overlap * share * relax;
              corr += nn * cn;
              // 接触粘结张力：抵消部分分离修正，使细湿物料能形成稳定力链拱
              let bond = u.u12.z * share;
              corr += (-nn) * bond;
              // 库仑摩擦（位置约束）
              let rv = vpred - vj;
              let vn = dot(rv, nn);
              let vtVec = rv - nn * vn;
              let vt = length(vtVec);
              if (vt > 1e-5) {
                let slip = vt * h;
                let fLim = u.u4.x * cn + u.u12.z * 2.0;
                let f = min(slip, fLim);
                corr += (-vtVec / vt) * f;
              }
            } else {
              // 粘结吸引
              let gap = d - contact;
              let wgt = clamp(1.0 - gap / max(u.u4.w * contact, 1e-6), 0.0, 1.0);
              corr += (-nn) * (cohPull * wgt * share);
            }
          }
        }
        j = nxt[u32(j)];
      }
    }
  }

  // 墙段
  for (var k: i32 = 0; k < 12; k = k + 1) {
    let w = u.walls[u32(k)];
    if (w.x == w.z && w.y == w.w) { continue; }
    if (u.u3.y > 0.5 && abs(w.y) < 1e-4 && abs(w.w) < 1e-4 && abs(w.x - w.z) > 0.05) { continue; }
    let wa = vec2<f32>(w.x, w.y);
    let wb = vec2<f32>(w.z, w.w);
    let ab = wb - wa;
    let ab2 = dot(ab, ab);
    if (ab2 < 1e-12) { continue; }
    var ccdHandled = false;
    ${ccdBlock}
    let tt = clamp(dot(p - wa, ab) / ab2, 0.0, 1.0);
    let closest = wa + ab * tt;
    let dvec = p - closest;
    let d = length(dvec);
    let wallR = ri + u.u12.y;
    if (!ccdHandled && d < wallR) {
      var nn: vec2<f32>;
      if (d > 1e-6) { nn = dvec / d; }
      else { let tn = normalize(ab); nn = vec2<f32>(-tn.y, tn.x); }
      let pen = wallR - d;
      let cn = pen * relax;
      corr += nn * cn;
      let rv = vpred;
      let vn = dot(rv, nn);
      let vtVec = rv - nn * vn;
      let vt = length(vtVec);
      if (vt > 1e-5) {
        let slip = vt * h;
        let fLim = u.u4.y * cn;
        let f = min(slip, fLim);
        corr += (-vtVec / vt) * f;
      }
    }
  }

  // 单迭代修正总量限幅（仅拦截病态累积；阈值远大于正常墙/接触修正），防位置跳变
  let corrLen = length(corr);
  let corrMax = 0.06;
  if (corrLen > corrMax) { corr *= corrMax / corrLen; }

  ${dst}[i] = p + corr;
}
`;
}

const FINALIZE_SHADER = /* wgsl */ `
@compute @workgroup_size(256)
fn csFinalize(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  let n = u32(u.u0.w);
  if (i >= n) { return; }
  let ai = aux[i];
  if (u.u0.y < ai.w) { return; }
  let h = u.u0.x;
  let oldP = pos[i];
  let newP = workA[i]; // 两次 Jacobi 后最终结果在 workA
  var nv = (newP - oldP) / max(h, 1e-6);
  let ns = length(nv);
  let vlim = u.u10.x * 1.6;
  if (ns > vlim) { nv *= vlim / ns; }
  vel[i] = nv;
  if (u.u3.y > 0.5 && oldP.y >= 0.0 && newP.y < 0.0 && abs(newP.x) < u.u1.x + 0.02) {
    atomicAdd(&counters[0], 1u);
  }
}

@compute @workgroup_size(256)
fn csStats(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  let n = u32(u.u0.w);
  if (i >= n) { return; }
  if (u.u0.y < aux[i].w) { return; }
  let p = pos[i];
  let v = vel[i];
  let sp = length(v);
  if (sp > 0.05) { atomicAdd(&counters[3], 1u); }
  if (p.y > 0.05 && p.y < u.u1.w && sp < 0.035) { atomicAdd(&counters[4], 1u); }
  if (p.y >= 0.0 && p.y <= 0.55 && abs(p.x) <= u.u1.x + 0.18) {
    atomicAdd(&counters[1], 1u);
    if (sp < 0.22) { atomicAdd(&counters[2], 1u); }
  }
}
`;

export const COMPUTE_SHADER = /* wgsl */ `
${UNIFORM_STRUCT}

@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var<storage, read_write> pos: array<vec2<f32>>;
@group(0) @binding(2) var<storage, read_write> vel: array<vec2<f32>>;
@group(0) @binding(3) var<storage, read_write> aux: array<vec4<f32>>;
@group(0) @binding(4) var<storage, read_write> nxt: array<i32>;
@group(0) @binding(5) var<storage, read_write> cellHead: array<atomic<i32>>;
@group(0) @binding(6) var<storage, read_write> counters: array<atomic<u32>>;
@group(0) @binding(7) var<storage, read_write> workA: array<vec2<f32>>;
@group(0) @binding(8) var<storage, read_write> workB: array<vec2<f32>>;

@compute @workgroup_size(1)
fn csDebugUniform() {
  atomicStore(&counters[8], bitcast<u32>(u.u0.x));
  atomicStore(&counters[9], bitcast<u32>(u.u2.x));
  atomicStore(&counters[10], bitcast<u32>(u.u2.w));
  atomicStore(&counters[11], bitcast<u32>(u.u3.x));
  atomicStore(&counters[12], bitcast<u32>(u.u12.x));
  atomicStore(&counters[13], bitcast<u32>(u.u10.w));
  atomicStore(&counters[14], bitcast<u32>(pos[0].x));
  atomicStore(&counters[15], bitcast<u32>(pos[0].y));
}

${GRID_HELPERS}
${PREDICT_SHADER}
${GRID_SHADERS}
${projectKernel('csProjectA', 'workA', 'workB', true)}
${projectKernel('csProjectB', 'workB', 'workA', false)}
${FINALIZE_SHADER}
`;

export const RENDER_SHADER = /* wgsl */ `
${UNIFORM_STRUCT}

@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var<storage, read> pos: array<vec2<f32>>;
@group(0) @binding(2) var<storage, read> vel: array<vec2<f32>>;
@group(0) @binding(3) var<storage, read> aux: array<vec4<f32>>;

fn layerColor(id: u32) -> vec3<f32> {
  let p = array<vec3<f32>, 8>(
    vec3<f32>(0.957, 0.263, 0.263),
    vec3<f32>(0.976, 0.451, 0.086),
    vec3<f32>(0.961, 0.702, 0.012),
    vec3<f32>(0.918, 0.761, 0.008),
    vec3<f32>(0.133, 0.773, 0.369),
    vec3<f32>(0.063, 0.725, 0.651),
    vec3<f32>(0.227, 0.510, 0.965),
    vec3<f32>(0.659, 0.333, 0.969)
  );
  return p[id % 8u];
}

fn speedColor(k: f32) -> vec3<f32> {
  let kk = clamp(k, 0.0, 1.0);
  let c0 = vec3<f32>(0.114, 0.306, 0.847);
  let c1 = vec3<f32>(0.024, 0.714, 0.831);
  let c2 = vec3<f32>(0.133, 0.773, 0.369);
  let c3 = vec3<f32>(0.984, 0.804, 0.082);
  let c4 = vec3<f32>(0.937, 0.267, 0.267);
  if (kk < 0.25) { return mix(c0, c1, kk / 0.25); }
  if (kk < 0.5) { return mix(c1, c2, (kk - 0.25) / 0.25); }
  if (kk < 0.75) { return mix(c2, c3, (kk - 0.5) / 0.25); }
  return mix(c3, c4, (kk - 0.75) / 0.25);
}

struct VSOut {
  @builtin(position) position: vec4<f32>,
  @location(0) color: vec4<f32>,
  @location(1) local: vec2<f32>,
};

@vertex
fn vsMain(@builtin(vertex_index) vid: u32, @builtin(instance_index) i: u32) -> VSOut {
  var out: VSOut;
  let a = aux[i];
  let t = u.u0.y;
  if (t < a.w) {
    out.position = vec4<f32>(9.0, 9.0, 0.0, 1.0);
    out.color = vec4<f32>(0.0, 0.0, 0.0, 0.0);
    out.local = vec2<f32>(0.0, 0.0);
    return out;
  }
  let p = pos[i];
  let r = max(a.x * 1.25, u.u3.w);
  let corners = array<vec2<f32>, 6>(
    vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, -1.0), vec2<f32>(1.0, 1.0),
    vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, 1.0), vec2<f32>(-1.0, 1.0)
  );
  let c = corners[vid];
  let world = p + c * r;
  let clipX = (world.x - u.u9.z) * u.u9.x;
  let clipY = (world.y - u.u9.w) * u.u9.y;
  out.position = vec4<f32>(clipX, clipY, 0.0, 1.0);
  out.local = c;

  let sp = length(vel[i]);
  let mode = u32(u.u3.z + 0.5);
  var col: vec3<f32>;
  if (mode == 0u) {
    col = layerColor(u32(a.z + 0.5));
  } else if (mode == 1u) {
    col = speedColor(sp / 2.4);
  } else {
    let k = clamp(sp / 0.9, 0.0, 1.0);
    let slate = vec3<f32>(0.20, 0.29, 0.44);
    col = mix(slate, speedColor(clamp(sp / 1.6, 0.0, 1.0)), k);
  }
  let vary = 0.92 + 0.16 * fract(sin(f32(i) * 12.9898) * 43758.5453);
  out.color = vec4<f32>(col * vary, 1.0);
  return out;
}

@fragment
fn fsMain(in: VSOut) -> @location(0) vec4<f32> {
  let d = length(in.local);
  if (d > 1.0) { discard; }
  let edge = smoothstep(1.0, 0.7, d);
  let z = sqrt(max(0.0, 1.0 - d * d));
  let lightDir = normalize(vec3<f32>(-0.45, 0.55, 0.72));
  let light = 0.62 + 0.38 * max(0.0, dot(vec3<f32>(in.local.x, in.local.y, z), lightDir));
  return vec4<f32>(in.color.rgb * light, edge);
}
`;
