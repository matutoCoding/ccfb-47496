// 全部 WGSL 着色器：GPU 离散元求解 + 流型着色 + 粒子公告板渲染 + 仓型网格
// 物理模型：240Hz 半隐式积分；均匀空间哈希 + 原子链表邻接；
// 接触采用法向冲量 + 位置修正 + 库仑摩擦（含穿透法向载荷项）；
// 物料黏聚为近距吸引；仓壁解析 SDF（圆柱/锥面/出口环/闸阀）；
// 助流装置以力场形式作用（振动切向振荡、空气炮脉冲冲量）。

export const COMPUTE_WGSL = /* wgsl */ `
struct U {
  dt: f32, time: f32, g: f32, rp: f32,
  muP: f32, muW: f32, coh: f32, cohAcc: f32,
  rest: f32, drag: f32,
  R: f32, r0: f32, Hc: f32, yTop: f32, alpha: f32,
  cTx: f32, cTy: f32, cNx: f32, cNy: f32,
  cell: f32, gminX: f32, gminY: f32, gminZ: f32,
  gnx: f32, gny: f32, gnz: f32, cellCount: f32,
  count: f32, spawnStart: f32, spawnCount: f32, spawnY: f32, seed: f32,
  curIsB: f32, valveOpen: f32, valveY: f32, discharging: f32, archFlash: f32,
  colorMode: f32,
  vibAcc: f32, vibFreq: f32, vibT: f32, vibWidth: f32,
  cannonAcc: f32, cannonRadius: f32,
  cannonPx: f32, cannonPy: f32, cannonPz: f32,
  cannonTx: f32, cannonTy: f32, cannonTz: f32, cannonPulse: f32,
  matR: f32, matG: f32, matB: f32,
};

struct Particle { p: vec4<f32>, v: vec4<f32> };

@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var<storage, read_write> stateA: array<Particle>;
@group(0) @binding(2) var<storage, read_write> stateB: array<Particle>;
@group(0) @binding(3) var<storage, read_write> flags: array<u32>;
@group(0) @binding(4) var<storage, read_write> gridHead: array<atomic<i32>>;
@group(0) @binding(5) var<storage, read_write> gridNext: array<i32>;
@group(0) @binding(6) var<storage, read_write> colorBuf: array<vec4<f32>>;
@group(0) @binding(7) var<storage, read_write> statBuf: array<vec4<f32>>;

const ACTIVE: u32 = 1u;
const DEAD: u32 = 2u;

fn srcP(i: u32) -> vec4<f32> { return select(stateA[i].p, stateB[i].p, u.curIsB > 0.5); }
fn srcV(i: u32) -> vec4<f32> { return select(stateA[i].v, stateB[i].v, u.curIsB > 0.5); }
fn writeCur(i: u32, p: vec4<f32>, v: vec4<f32>) {
  if (u.curIsB > 0.5) { stateB[i].p = p; stateB[i].v = v; }
  else { stateA[i].p = p; stateA[i].v = v; }
}
fn writeDst(i: u32, p: vec4<f32>, v: vec4<f32>) {
  if (u.curIsB > 0.5) { stateA[i].p = p; stateA[i].v = v; }
  else { stateB[i].p = p; stateB[i].v = v; }
}

fn cellOf(pos: vec3<f32>) -> vec3<i32> {
  return vec3<i32>(
    i32(floor((pos.x - u.gminX) / u.cell)),
    i32(floor((pos.y - u.gminY) / u.cell)),
    i32(floor((pos.z - u.gminZ) / u.cell)));
}
fn cellIndex(c: vec3<i32>) -> i32 {
  let cx = clamp(c.x, 0, i32(u.gnx) - 1);
  let cy = clamp(c.y, 0, i32(u.gny) - 1);
  let cz = clamp(c.z, 0, i32(u.gnz) - 1);
  return (cz * i32(u.gny) + cy) * i32(u.gnx) + cx;
}

fn hash01(n: u32) -> f32 {
  var x = n;
  x = (x ^ (x >> 16u)) * 0x7feb352du;
  x = (x ^ (x >> 15u)) * 0x846ca68bu;
  x = x ^ (x >> 16u);
  return f32(x & 0x00ffffffu) / 16777215.0;
}

// ---------- 网格清空 ----------
@compute @workgroup_size(256)
fn clearGrid(@builtin(global_invocation_id) gid: vec3<u32>) {
  let c = gid.x;
  if (c >= u32(u.cellCount)) { return; }
  atomicStore(&gridHead[c], -1);
}

// ---------- 空间哈希构建（原子链表） ----------
@compute @workgroup_size(256)
fn buildGrid(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= u32(u.count)) { return; }
  if (flags[i] != ACTIVE) { return; }
  let pos = srcP(i).xyz;
  let c = cellOf(pos);
  let ci = cellIndex(c);
  let old = atomicExchange(&gridHead[ci], i32(i));
  gridNext[i] = old;
}

// ---------- 颗粒批量生成（装料） ----------
@compute @workgroup_size(256)
fn spawnParticles(@builtin(global_invocation_id) gid: vec3<u32>) {
  let k = gid.x;
  if (k >= u32(u.spawnCount)) { return; }
  let idx = u32(u.spawnStart) + k;
  let base = k * 13u + u32(u.seed * 1000.0);
  let h1 = hash01(base + 1u);
  let h2 = hash01(base + 7u);
  let h3 = hash01(base + 13u);
  let h4 = hash01(base + 29u);
  let h5 = hash01(base + 41u);
  let ang = h1 * 6.2831853;
  let rad = 0.11 * sqrt(h2);
  let y = u.spawnY + h3 * 0.35;
  let p = vec4<f32>(cos(ang) * rad, y, sin(ang) * rad, u.rp);
  let v = vec4<f32>((h4 - 0.5) * 0.5, -0.1 - h5 * 0.55, (h2 - 0.5) * 0.5, 0.0);
  writeCur(idx, p, v);
  flags[idx] = ACTIVE;
}

// ---------- 主求解步 ----------
// 库仑摩擦速度修正：在法向冲量 jn 与穿透载荷下封顶切向速度
fn applyFriction(vel: vec3<f32>, n: vec3<f32>, vrel: vec3<f32>, mu: f32, jn: f32, pen: f32, dt: f32) -> vec3<f32> {
  let vn = dot(vrel, n);
  let vt = vrel - n * vn;
  let vtL = length(vt);
  if (vtL < 1e-5) { return vel; }
  let cap = mu * (jn + pen * 1900.0 * dt);
  let dv = min(vtL, cap);
  return vel - (vt / vtL) * dv;
}

@compute @workgroup_size(256)
fn stepMain(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= u32(u.count)) { return; }
  let f = flags[i];
  if (f == 0u || f == DEAD) { writeDst(i, srcP(i), srcV(i)); return; }

  let rp = u.rp;
  let p0 = srcP(i);
  let v0 = srcV(i);
  var vel = v0.xyz;

  // 重力 + 全局阻尼
  vel.y -= u.g * u.dt;
  vel *= 1.0 - clamp(u.drag * u.dt, 0.0, 0.25);

  var pos = p0.xyz + vel * u.dt; // 半隐式预测

  let rho0 = length(pos.xz);
  let eR = select(vec3<f32>(1.0, 0.0, 0.0), pos / vec3<f32>(max(rho0, 1e-4), 1.0, max(rho0, 1e-4)), rho0 > 1e-4);

  // 振动器力场：下锥段锥壁附近，沿壁切向振荡 + 法向抖动
  if (u.vibAcc > 0.0) {
    let yT = u.vibT * u.Hc;
    let fWall = u.cNx * (rho0 - u.r0) + u.cNy * pos.y;
    let distCone = abs(fWall);
    if (distCone < u.vibWidth && pos.y > -0.05 && pos.y < u.Hc + 0.35 && abs(pos.y - yT) < 0.6) {
      let phase = 6.2831853 * u.vibFreq * u.time;
      let s = sin(phase + f32(i % 7u) * 0.9);
      let tDir = normalize(vec3<f32>(eR.x * u.cTx, u.cTy, eR.z * u.cTx));
      let nIn = normalize(vec3<f32>(eR.x * u.cNx, u.cNy, eR.z * u.cNx));
      vel += tDir * (u.vibAcc * s * u.dt);
      vel += nIn * (u.vibAcc * 0.55 * sin(phase + 1.7) * u.dt);
    }
  }

  // 空气炮脉冲力场：喷嘴球域内推向出口中心
  if (u.cannonAcc > 0.0 && u.cannonPulse > 0.002) {
    let cp = vec3<f32>(u.cannonPx, u.cannonPy, u.cannonPz);
    let d = pos - cp;
    let dist = length(d);
      if (dist < u.cannonRadius) {
        let fall = 1.0 - dist / u.cannonRadius;
        let blastTarget = vec3<f32>(u.cannonTx, u.cannonTy + 0.05, u.cannonTz);
        let dir = normalize(blastTarget - pos);
        vel += dir * (u.cannonAcc * u.cannonPulse * fall * u.dt);
      }
  }

  var corr = vec3<f32>(0.0);
  var stress = 0.0;

  // ---- 颗粒-颗粒接触（27 邻域原子链表） ----
  let cc = cellOf(pos);
  let contactD = 2.0 * rp;
  let cohGap = rp * 0.55 * u.coh;
  let searchD = contactD + cohGap;
  let searchD2 = searchD * searchD;
  for (var dz: i32 = -1; dz <= 1; dz = dz + 1) {
    for (var dy: i32 = -1; dy <= 1; dy = dy + 1) {
      for (var dx: i32 = -1; dx <= 1; dx = dx + 1) {
        let c = cellIndex(vec3<i32>(cc.x + dx, cc.y + dy, cc.z + dz));
        var j: i32 = atomicLoad(&gridHead[c]);
        while (j >= 0) {
          if (j != i32(i) && flags[u32(j)] == ACTIVE) {
            let pj = srcP(u32(j)).xyz;
            let dp = pos - pj;
            let dist2 = dot(dp, dp);
            // 平方距离早剔除：多数邻域候选不在接触/黏聚范围内，省去 sqrt 与速度读取
            if (dist2 < searchD2 && dist2 > 1e-10) {
              let dist = sqrt(dist2);
              let n = dp / dist;
              let vj = srcV(u32(j)).xyz;
              var vrel = vel - vj;
              let vn = dot(vrel, n);
              let pen = contactD - dist;
              if (pen > 0.0) {
                corr += n * (pen * 0.5 * 0.85);
                stress += pen;
                var jn = 0.0;
                if (vn < 0.0) {
                  jn = -(1.0 + u.rest) * vn * 0.5; // 等质量各担一半
                  vel += n * jn;
                }
                vrel = vel - vj;
                vel = applyFriction(vel, n, vrel, u.muP, jn, pen * 0.5, u.dt);
              } else if (u.coh > 0.01) {
                let gap = dist - contactD;
                let fall = 1.0 - gap / max(cohGap, 1e-4);
                vel -= n * (u.cohAcc * u.coh * clamp(fall, 0.0, 1.0) * u.dt);
              }
            }
          }
          j = gridNext[j];
        }
      }
    }
  }

  // ---- 仓壁：锥面（解析平面 SDF） ----
  if (pos.y > -0.08 && pos.y < u.Hc + 0.2) {
    let rho = length(pos.xz);
    let eRw = select(vec3<f32>(1.0, 0.0, 0.0), pos / vec3<f32>(max(rho, 1e-4), 1.0, max(rho, 1e-4)), rho > 1e-4);
    let fWall = u.cNx * (rho - u.r0) + u.cNy * pos.y;
    let nW = normalize(vec3<f32>(eRw.x * u.cNx, u.cNy, eRw.z * u.cNx));
    let penW = rp - fWall;
    if (penW > 0.0) {
      corr += nW * (penW * 0.9);
      stress += penW;
      let vn = dot(vel, nW);
      var jn = 0.0;
      if (vn < 0.0) { jn = -(1.0 + u.rest) * vn; vel += nW * jn; }
      vel = applyFriction(vel, nW, vel, u.muW, jn, penW, u.dt);
    }
  }

  // ---- 仓壁：圆柱段 ----
  if (pos.y > u.Hc - rp * 2.0) {
    let rho = length(pos.xz);
    let penC = rho + rp - u.R;
    if (penC > 0.0) {
      let eRc = pos / vec3<f32>(max(rho, 1e-4), 1.0, max(rho, 1e-4));
      let nC = vec3<f32>(-eRc.x, 0.0, -eRc.z);
      corr += nC * (penC * 0.9);
      stress += penC;
      let vn = dot(vel, nC);
      var jn = 0.0;
      if (vn < 0.0) { jn = -(1.0 + u.rest) * vn; vel += nC * jn; }
      vel = applyFriction(vel, nC, vel, u.muW, jn, penC, u.dt);
    }
  }

  // ---- 出口圆环刃口（环-球距离） ----
  {
    let rho = length(pos.xz);
    let eRr = select(vec3<f32>(1.0, 0.0, 0.0), pos / vec3<f32>(max(rho, 1e-4), 1.0, max(rho, 1e-4)), rho > 1e-4);
    let q = vec3<f32>(eRr.x * u.r0, 0.0, eRr.z * u.r0);
    let d = pos - q;
    let dist = length(d);
    if (dist < rp && dist > 1e-5) {
      let nR = d / dist;
      let penR = rp - dist;
      corr += nR * (penR * 0.9);
      stress += penR;
      let vn = dot(vel, nR);
      var jn = 0.0;
      if (vn < 0.0) { jn = -(1.0 + u.rest) * vn; vel += nR * jn; }
      vel = applyFriction(vel, nR, vel, u.muW, jn, penR, u.dt);
    }
  }

  // ---- 闸阀板（关闭时为水平圆盘） ----
  if (u.valveOpen < 0.8) {
    let rho = length(pos.xz);
    let diskR = u.r0 + 0.035;
    if (rho < diskR && pos.y > u.valveY - rp * 0.5 && pos.y < u.valveY + rp * 2.2) {
      let nV = vec3<f32>(0.0, 1.0, 0.0);
      let penV = u.valveY + rp - pos.y;
      if (penV > 0.0) {
        corr += nV * (penV * 0.9);
        stress += penV;
        let vn = dot(vel, nV);
        var jn = 0.0;
        if (vn < 0.0) { jn = -(1.0 + u.rest) * vn; vel += nV * jn; }
        vel = applyFriction(vel, nV, vel, u.muW, jn, penV, u.dt);
      }
    }
  }

  // 位置修正落地
  pos += corr;

  // 闸阀硬约束（关闭时）：所有接触修正之后做最终钳制。
  // 静态挡板为无限质量，优先于颗粒间修正；圆盘投影内凡低于阀面+半径的粒子一律钳回，
  // 保证闭阀装料/待机阶段零误排（高速密集冲击下的单步穿透也由此外推纠正）。
  if (u.valveOpen < 0.8) {
    let rhoV = length(pos.xz);
    let diskR = u.r0 + 0.035;
    if (rhoV < diskR && pos.y < u.valveY + rp) {
      pos.y = u.valveY + rp;
      if (vel.y < 0.0) { vel.y = 0.0; }
    }
  }

  // 排出判定：穿过出口下方死区 → 标记死亡并移出场景
  if (pos.y < -0.32) {
    flags[i] = DEAD;
    writeDst(i, vec4<f32>(pos.x, -999.0, pos.z, 0.0), vec4<f32>(0.0, 0.0, 0.0, 0.0));
    return;
  }

  writeDst(i, vec4<f32>(pos, rp), vec4<f32>(vel, min(stress, 1.0)));
}

// ---------- 流型着色 + 统计快照 ----------
fn heatRamp(t: f32) -> vec3<f32> {
  let x = clamp(t, 0.0, 1.0);
  let c0 = vec3<f32>(0.10, 0.24, 0.50);
  let c1 = vec3<f32>(0.08, 0.62, 0.95);
  let c2 = vec3<f32>(0.18, 0.85, 0.55);
  let c3 = vec3<f32>(0.98, 0.78, 0.16);
  let c4 = vec3<f32>(0.95, 0.20, 0.22);
  if (x < 0.30) { return mix(c0, c1, x / 0.30); }
  if (x < 0.55) { return mix(c1, c2, (x - 0.30) / 0.25); }
  if (x < 0.78) { return mix(c2, c3, (x - 0.55) / 0.23); }
  return mix(c3, c4, (x - 0.78) / 0.22);
}

@compute @workgroup_size(256)
fn analyzeColor(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= u32(u.count)) { return; }
  let f = flags[i];
  let p = srcP(i);
  let v = srcV(i);
  if (f == DEAD) {
    colorBuf[i] = vec4<f32>(0.0, 0.0, 0.0, 0.0);
    statBuf[i] = vec4<f32>(0.0, -9999.0, 0.0, 0.0);
    return;
  }
  if (f == 0u) {
    colorBuf[i] = vec4<f32>(0.0, 0.0, 0.0, 0.0);
    statBuf[i] = vec4<f32>(0.0, -9998.0, 0.0, 0.0);
    return;
  }
  let pos = p.xyz;
  let vel = v.xyz;
  let speed = length(vel);
  let down = max(0.0, -vel.y);
  let rho = length(pos.xz);

  statBuf[i] = vec4<f32>(rho, pos.y, speed, down);

  let mode = i32(u.colorMode + 0.5);
  var col: vec3<f32>;
  if (mode == 0) {
    // 速度热力
    col = heatRamp(speed / 2.4);
    col = mix(col, vec3<f32>(u.matR, u.matG, u.matB), 0.10);
  } else if (mode == 2) {
    // 接触应力
    col = heatRamp(clamp(v.w * 26.0, 0.0, 1.0));
  } else {
    // 流型分区着色
    let fWall = u.cNx * (rho - u.r0) + u.cNy * pos.y;
    let wallNear = pos.y > -0.05 && pos.y < u.Hc + 0.25 && abs(fWall) < 0.17;
    let rcy = select(u.R, u.r0 + (u.R - u.r0) * clamp(pos.y / max(u.Hc, 1e-3), 0.0, 1.0), pos.y < u.Hc);
    let core = pos.y > 0.12 && rho < 0.46 * rcy;
    let archZone = pos.y < 0.5 && rho < u.r0 * 1.25 + 0.05;
    let pulse = 0.5 + 0.5 * sin(u.time * 9.0 + f32(i % 11u));
    if (u.archFlash > 0.5 && archZone && speed < 0.30) {
      col = mix(vec3<f32>(1.0, 0.12, 0.32), vec3<f32>(1.0, 0.85, 0.15), pulse); // 拱区告警
    } else if (archZone && speed < 0.10 && u.discharging > 0.5) {
      col = vec3<f32>(0.85, 0.20, 0.45); // 喉口滞留
    } else if (speed < 0.07) {
      col = vec3<f32>(0.40, 0.38, 0.35); // 停滞区
    } else if (wallNear && speed < 0.13) {
      col = vec3<f32>(0.52, 0.42, 0.32); // 贴壁停滞
    } else if (core && down > 0.22) {
      col = vec3<f32>(0.96, 0.42, 0.16); // 漏斗流核心通道
    } else if (down > 0.10) {
      col = vec3<f32>(0.16, 0.78, 0.60); // 整体流下行
    } else {
      col = vec3<f32>(0.55, 0.53, 0.50);
    }
  }
  colorBuf[i] = vec4<f32>(col, 1.0);
}
`;

// ---------- 粒子公告板渲染 ----------
export const PARTICLE_RENDER_WGSL = /* wgsl */ `
struct Cam {
  vp: mat4x4<f32>,
  right: vec4<f32>,
  up: vec4<f32>,
  fwd: vec4<f32>,
};
@group(0) @binding(0) var<uniform> cam: Cam;

struct VsOut {
  @builtin(position) clip: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) col: vec3<f32>,
};

@vertex fn vs(
  @builtin(vertex_index) vid: u32,
  @location(0) p: vec4<f32>,
  @location(1) c: vec4<f32>
) -> VsOut {
  let corners = array<vec2<f32>, 6>(
    vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, -1.0), vec2<f32>(-1.0, 1.0),
    vec2<f32>(-1.0, 1.0), vec2<f32>(1.0, -1.0), vec2<f32>(1.0, 1.0));
  let uv = corners[vid];
  let half = max(p.w, 0.0) * 1.06;
  let world = p.xyz + cam.right.xyz * uv.x * half + cam.up.xyz * uv.y * half;
  var out: VsOut;
  out.clip = cam.vp * vec4<f32>(world, 1.0);
  out.uv = uv;
  out.col = c.rgb;
  return out;
}

@fragment fn fs(in: VsOut) -> @location(0) vec4<f32> {
  let d = length(in.uv);
  if (d > 1.0) { discard; }
  let nz = sqrt(max(0.0, 1.0 - d * d));
  let n = normalize(cam.right.xyz * in.uv.x + cam.up.xyz * in.uv.y - cam.fwd.xyz * nz);
  let L = normalize(vec3<f32>(0.45, 0.85, 0.35));
  let V = -cam.fwd.xyz;
  let diff = max(dot(n, L), 0.0);
  let h = normalize(L + V);
  let spec = pow(max(dot(n, h), 0.0), 26.0) * 0.30;
  let shade = 0.40 + 0.62 * diff;
  var rgb = in.col * shade + vec3<f32>(spec);
  rgb *= 0.82 + 0.18 * nz;
  return vec4<f32>(rgb, 1.0);
}
`;

// ---------- 仓型网格 / 闸阀 渲染（顶点带颜色 + 可选模型矩阵） ----------
export const MESH_RENDER_WGSL = /* wgsl */ `
struct Cam {
  vp: mat4x4<f32>,
  right: vec4<f32>,
  up: vec4<f32>,
  fwd: vec4<f32>,
};
struct Model { m: mat4x4<f32> };
@group(0) @binding(0) var<uniform> cam: Cam;
@group(0) @binding(1) var<uniform> model: Model;

struct VsOut {
  @builtin(position) clip: vec4<f32>,
  @location(0) col: vec4<f32>,
};

@vertex fn vs(@location(0) pos: vec3<f32>, @location(1) c: vec4<f32>) -> VsOut {
  var out: VsOut;
  out.clip = cam.vp * model.m * vec4<f32>(pos, 1.0);
  out.col = c;
  return out;
}

@fragment fn fs(in: VsOut) -> @location(0) vec4<f32> {
  return in.col;
}
`;
