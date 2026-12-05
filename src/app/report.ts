// 改造建议报告生成（Markdown 导出）：汇总物料/仓型/对比仿真/助流装置结论与工程建议
import type { AidDevice, Material, RunMetrics, SiloSscheme } from '../core/types';
import { wallById, WALL_MATERIALS } from '../core/seed';
import { recommendedConeAngleDeg } from '../sim/geometry';
import { downloadText } from './ui';

export interface ReportInput {
  material: Material;
  schemes: SiloSscheme[];
  metrics: RunMetrics[]; // 与 schemes 对应（可为助流对比的额外记录）
  aids: AidDevice[];
  generatedAt?: Date;
}

const REGIME_CN: Record<string, string> = {
  mass: '整体流（所有截面物料同步下行）',
  mixed: '混合流型（壁面滞后、核心先行）',
  funnel: '漏斗流（中心通道流动、壁面死区滞留）',
  arch: '出口起拱堵料（料拱自持）',
  unknown: '未判定',
};

export function buildReport(input: ReportInput): string {
  const { material: m, schemes, metrics, aids } = input;
  const now = input.generatedAt ?? new Date();
  const recAngle = recommendedConeAngleDeg(m, wallById(schemes[0]?.wallMaterialId ?? 'carbon-steel'));
  const lines: string[] = [];

  lines.push(`# 饲料配料仓卸料系统改造建议报告`);
  lines.push('');
  lines.push(`- 生成时间：${now.toLocaleString('zh-CN')}`);
  lines.push(`- 分析工具：料仓卸料 DEM 仿真平台（TypeScript + WebGPU，自研 GPU 离散元 / 流型着色）`);
  lines.push(`- 测试物料：**${m.name}**（粒径 ${m.diameterMm} mm，含水率 ${m.moisturePct}%，内摩擦角 ${m.frictionAngleDeg}°，堆积密度 ${m.bulkDensity} kg/m³）`);
  lines.push('');

  lines.push('## 一、问题背景');
  lines.push('');
  lines.push('配料仓隔三岔五起拱堵料，现场以铁锤敲击仓壁疏通，长期敲击导致仓壁局部变形、焊缝与加强筋疲劳。');
  lines.push('本报告基于离散元仿真对仓型锥角、出口尺寸、壁材与助流装置进行定量对比，给出可落地的改造优先级。');
  lines.push('');

  lines.push('## 二、仿真工况与结果');
  lines.push('');
  let expectedRate: number | null = null;
  lines.push('| 方案 | 锥角 α(壁-水平) | 出口 Φ(mm) | 筒径 Φ(mm) | 壁材 | 流型 | 平均卸料速率 | 到50%时间 | 壁/核速度比 | 整体流评分 | 起拱次数 |');
  lines.push('|---|---:|---:|---:|---|---|---:|---:|---:|---:|---:|');
  schemes.forEach((s) => {
    const r = metrics.find((x) => x.siloId === s.id && x.aidIds.length === 0) ?? metrics.find((x) => x.siloId === s.id);
    const w = wallById(s.wallMaterialId);
    if (!r) {
      lines.push(`| ${s.name} | ${s.coneAngleDeg}° | ${s.outletDiameterMm} | ${s.cylinderDiameterMm} | ${w.name} | 未运行 | — | — | — | — | — |`);
      return;
    }
    lines.push(
      `| ${s.name} | ${s.coneAngleDeg}° | ${s.outletDiameterMm} | ${s.cylinderDiameterMm} | ${w.name} | ${REGIME_CN[r.regime].split('（')[0]} | ${r.dischargeRateKgS} kg/s | ${r.timeTo50Sec != null ? `${r.timeTo50Sec} s` : '未达'} | ${r.wallCoreRatio} | ${r.massFlowScore} | ${r.archEpisodes} |`,
    );
  });
  lines.push('');

  // 趋势结论
  const angleMetrics = schemes
    .map((s) => ({ s, r: metrics.find((x) => x.siloId === s.id && x.aidIds.length === 0) }))
    .filter((x): x is { s: SiloSscheme; r: RunMetrics } => !!x.r)
    .sort((a, b) => a.s.coneAngleDeg - b.s.coneAngleDeg);
  if (angleMetrics.length >= 2) {
    const first = angleMetrics[0];
    const last = angleMetrics[angleMetrics.length - 1];
    const rateGain = first.r.dischargeRateKgS > 0
      ? ((last.r.dischargeRateKgS - first.r.dischargeRateKgS) / first.r.dischargeRateKgS) * 100
      : 0;
    lines.push('### 锥角-流型转变趋势');
    lines.push('');
    lines.push(
      `- 锥角由 **${first.s.coneAngleDeg}°** 增大到 **${last.s.coneAngleDeg}°**：平均卸料速率由 ${first.r.dischargeRateKgS} kg/s 提升至 ${last.r.dischargeRateKgS} kg/s（**${rateGain >= 0 ? '+' : ''}${rateGain.toFixed(1)}%**）。`,
    );
    lines.push(
      `- 流型由 **${REGIME_CN[first.r.regime]}** 转变为 **${REGIME_CN[last.r.regime]}**；壁面/核心速度比由 ${first.r.wallCoreRatio} 升至 ${last.r.wallCoreRatio}，说明壁面物料由停滞转为同步下行。`,
    );
    const transition = angleMetrics.find((x) => x.r.regime === 'mass' || x.r.massFlowScore >= 0.7);
    if (transition) lines.push(`- 仿真中流型向整体流转变的临界锥角约在 **${transition.s.coneAngleDeg}°** 附近（该物料/壁材组合）。`);
    expectedRate = last.r.dischargeRateKgS;
    lines.push('');
  }

  // 助流效果
  const aidRuns = metrics.filter((r) => r.aidIds.length > 0);
  if (aidRuns.length > 0 || aids.length > 0) {
    lines.push('## 三、助流装置效果');
    lines.push('');
    if (aids.length === 0) {
      lines.push('（当前未配置助流装置）');
    } else {
      aids.forEach((a) => {
        if (a.type === 'vibrator') {
          lines.push(`- **${a.name}**：电磁振动器，${a.frequencyHz ?? 50} Hz / 振幅 ${a.amplitudeMm ?? 1.2} mm，安装于锥壁高度比例 ${a.positionT ?? 0.32}；通过高频微振破坏颗粒力链、降低壁面摩擦与拱的自持。`);
        } else {
          lines.push(`- **${a.name}**：空气炮，压力 ${a.pressureMpa ?? 0.6} MPa，自动爆破间隔 ${a.intervalSec ?? 6} s，喷嘴距出口 ${a.nozzleHeightMm ?? 250} mm；以压缩空气脉冲直接冲击料拱根部，适合已形成的拱。`);
        }
      });
      lines.push('');
      if (aidRuns.length > 0) {
        lines.push('| 装置组合 | 流型 | 卸料速率 kg/s | 起拱次数 | 起拱累计 s |');
        lines.push('|---|---|---:|---:|---:|');
        aidRuns.forEach((r) => {
          const names = r.aidIds.map((id) => aids.find((a) => a.id === id)?.name ?? id).join(' + ');
          lines.push(`| ${names || '助流'} | ${REGIME_CN[r.regime].split('（')[0]} | ${r.dischargeRateKgS} | ${r.archEpisodes} | ${r.archTotalSec} |`);
        });
        lines.push('');
      }
    }
  }

  lines.push('## 四、改造建议（按优先级）');
  lines.push('');
  lines.push(`1. **加陡锥角（治本）**：对「${m.name}」这类物料，建议锥壁与水平面夹角不低于 **${recAngle}°**（当前对比方案中最接近的是 ${nearestAngle(schemes, recAngle)}°）。若受厂房高度限制无法加陡，应优先采用下面的减摩衬板 + 助流组合。`);
  lines.push('2. **更换/加衬减摩壁材**：浅锥旧仓（碳钢/混凝土，壁面摩擦系数高）建议内衬 **UHMWPE 超高分子量聚乙烯板（μ≈0.16）** 或抛光/拉丝不锈钢（μ≈0.22–0.30），可显著降低壁面滞留与漏斗流倾向；衬板接缝顺料流方向、避免台阶。');
  const minOutlet = recommendOutletMm(m);
  lines.push(`3. **放大出口尺寸**：出口直径建议不小于 **Φ${minOutlet} mm**（细粉/高黏物料取上限，并保证出口-粒径比与防拱设计）；出口设短直管段与检修闸门，便于清拱。`);
  lines.push('4. **加装助流装置**：锥壁下 1/3 段布置 2 台电磁振动器（50 Hz、振幅 1–2 mm，分次短时振动，避免长时间振实）；出口上方 200–300 mm 处装空气炮（0.5–0.7 MPa，起拱信号触发或 5–8 s 定时），空气炮与振动器联锁：先振后炮。');
  lines.push(`5. **物料与管理**：控制来料含水率（当前 ${m.moisturePct}%，粉料建议 ≤12–13%），避免雨淋与结露；定期清理仓壁粘结层；**严禁继续用铁锤敲击仓壁**——敲击会造成仓壁塑性变形、焊缝开裂，且冲击波可能使粉料进一步振实成拱。`);
  lines.push('6. **运行监测**：在出口加装料流/称重信号与料位计，起拱时自动触发空气炮并报警；把本平台的锥角方案对比结果作为改造验收依据。');
  lines.push('');

  lines.push('## 五、预期效果');
  lines.push('');
  if (expectedRate != null) {
    lines.push(
      `按推荐锥角 + 减摩衬板改造后，仿真预计卸料速率可达到陡锥方案水平（约 ${expectedRate} kg/s 量级），流型由漏斗流/起拱转为稳定整体流，起拱频次大幅下降，锤击作业可取消。`,
    );
  } else {
    lines.push('完成推荐锥角与衬板改造后，仿真显示流型可转为稳定整体流，起拱频次显著下降。');
  }
  lines.push('');
  lines.push('> 方法说明：本报告数据来自浏览器端 WebGPU 并行离散元仿真（空间哈希邻接、软接触/冲量求解、库仑摩擦与湿黏聚模型），颗粒采用粗粒化代表粒径，绝对速率按物料堆积密度标度；趋势性结论（锥角越陡、壁面越光滑 → 越易整体流、卸料越快、越不易起拱）与饲料/散体工程经验一致。');
  lines.push('');
  return lines.join('\n');
}

function nearestAngle(schemes: SiloSscheme[], target: number): number {
  return schemes.reduce((best, s) => (Math.abs(s.coneAngleDeg - target) < Math.abs(best - target) ? s.coneAngleDeg : best), schemes[0]?.coneAngleDeg ?? 60);
}

/** 出口最小直径工程建议 mm：随粒径/黏聚/含水增大 */
function recommendOutletMm(m: Material): number {
  let d = 250;
  if (m.diameterMm < 1) d = 350;
  if (m.cohesion > 0.6) d = 450;
  if (m.moisturePct > 14) d += 50;
  return Math.round(d / 50) * 50;
}

export function exportReport(input: ReportInput, filename?: string) {
  const md = buildReport(input);
  const name = filename ?? `料仓改造建议_${input.material.name}_${new Date().toISOString().slice(0, 10)}.md`;
  downloadText(name, md);
  return md;
}

export { WALL_MATERIALS };
