import type { AidConfig, MaterialDef, SimEvent, SiloParams, Telemetry, TrialResult } from './types';
import { wallMaterial } from './data';
import { derivePhysics, outletSizeRatio } from './physics';

export interface ReportInput {
  material: MaterialDef;
  silo: SiloParams;
  aid: AidConfig;
  sweep: TrialResult[] | null;
  aidTrials: TrialResult[] | null;
  live: Telemetry | null;
  events: SimEvent[];
}

const regimeText: Record<string, string> = {
  mass: '整体流（Mass Flow）',
  transition: '过渡流（Transitional）',
  funnel: '漏斗流（Funnel Flow）',
  arch: '起拱堵料（Arching）',
};

function pct(a: number, b: number): number {
  return b > 0 ? Math.round(((a - b) / b) * 100) : 0;
}

/** 依据仿真扫描结果 + 工程判据生成改造建议 Markdown */
export function buildReportMarkdown(inp: ReportInput): string {
  const { material: m, silo: s, aid } = inp;
  const wm = wallMaterial(s.wallId);
  const ph = derivePhysics(m, s, aid);
  const Dd = outletSizeRatio(s, m);
  const cohNorm = Math.min(1, ph.cohAcc / 14);

  // 推荐锥角：优先取扫描中“无拱且流型达标、速率不低于最大值 85%”的最小角度
  let recAlpha = 0;
  let sweepNote = '本次未运行锥角扫描，以下锥角建议来自物料/壁面工程判据。';
  const sweep = inp.sweep ? [...inp.sweep].sort((a, b) => a.silo.alpha - b.silo.alpha) : null;
  if (sweep && sweep.length) {
    const maxRate = Math.max(...sweep.map((r) => r.avgRate));
    const ok = sweep.filter((r) => !r.archOccurred && (r.regime === 'mass' || r.mfiEnd >= 0.72) && r.avgRate >= maxRate * 0.85);
    if (ok.length) recAlpha = Math.min(...ok.map((r) => r.silo.alpha));
    else {
      const best = [...sweep].sort((a, b) => b.avgRate - a.avgRate)[0];
      recAlpha = Math.min(82, Math.round(best.silo.alpha + 8));
    }
    sweepNote = `已运行 ${sweep.length} 个锥角的 GPU-DEM 对比（${sweep[0].particleCount.toLocaleString()} 颗粒/方案），趋势数据见下表。`;
  }
  if (!recAlpha) {
    // 经验判据：物料越粘结、壁面越粗糙，所需锥角越陡
    recAlpha = Math.round(Math.min(82, Math.max(60, 58 + 16 * cohNorm + (wm.muW - 0.28) * 42)));
  }

  const recWall = wm.muW > 0.3 ? 'uhmwpe' : s.wallId;
  const recWallName = recWall === 'uhmwpe' ? 'UHMW-PE 超高分子量聚乙烯衬板（μw≈0.16）'
    : recWall === 'stainless' ? '304 抛光不锈钢（μw≈0.28）'
    : wm.name;
  const recD = Math.max(300, Math.round((260 + ph.cohAcc * 46) / 10) * 10);

  const lines: string[] = [];
  lines.push(`# 配料仓卸料系统改造建议报告`);
  lines.push('');
  lines.push(`> 生成时间：${new Date().toLocaleString('zh-CN')}　|　数据来源：WebGPU 颗粒离散元（DEM）仿真 + 方案对比试验`);
  lines.push('');
  lines.push('## 一、诊断对象');
  lines.push('');
  lines.push('| 项目 | 参数 |');
  lines.push('| --- | --- |');
  lines.push(`| 物料 | ${m.name}（d50=${m.d50mm} mm，含水率 ${m.moisture}%，内摩擦角 φ=${m.phi}°，堆积密度 ${m.bulkDensity} kg/m³） |`);
  lines.push(`| 仓型 | 锥壁倾角 α=${s.alpha}°（与水平面），出口 D=${s.outletD} mm，仓宽 ${s.width} m，直筒高 ${s.cylHeight} m |`);
  lines.push(`| 仓壁 | ${wm.name}（壁面摩擦系数 μw=${wm.muW}，等效壁摩擦角 ${wm.phiW}°） |`);
  lines.push(`| 出口/粒径比 D/d | ${Dd.toFixed(0)} |`);
  lines.push(`| DEM 推导粘结强度 | coh≈${ph.cohAcc.toFixed(2)} m/s²（${cohNorm > 0.6 ? '强粘结' : cohNorm > 0.3 ? '中等粘结' : '弱粘结'}） |`);
  if (inp.live) {
    lines.push(`| 最新仿真实测 | 流型：${regimeText[inp.live.regime]}；MFI=${inp.live.mfi.toFixed(2)}；停滞区 ${(inp.live.stagnantFrac * 100).toFixed(0)}%；出口速率 ${inp.live.dischargeRate.toFixed(0)} 粒/s |`);
  }
  lines.push('');

  lines.push('## 二、流型与起拱诊断结论');
  lines.push('');
  if (sweep && sweep.length) {
    lines.push(sweepNote);
    lines.push('');
    lines.push('| 锥角 α | 结束流型 | MFI | 平均卸料速率(粒/s) | 折算能力(t/h) | 起拱 | 起拱时刻(s) | 破拱 |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const r of sweep) {
      lines.push(`| ${r.silo.alpha}° | ${regimeText[r.regime].replace(/（.*?）/, '')} | ${r.mfiEnd.toFixed(2)} | ${r.avgRate.toLocaleString()} | ${r.throughputTH} | ${r.archOccurred ? '是' : '否'} | ${r.archTime ?? '—'} | ${r.archBroken ? `是(${r.breakTime}s)` : r.archOccurred ? '未破' : '—'} |`);
    }
    const first = sweep[0];
    const last = sweep[sweep.length - 1];
    lines.push('');
    lines.push(`**趋势判定：** 锥角由 ${first.silo.alpha}° 增至 ${last.silo.alpha}° 时，MFI 由 ${first.mfiEnd.toFixed(2)} 升至 ${last.mfiEnd.toFixed(2)}，平均卸料速率变化 ${pct(last.avgRate, first.avgRate)}%，起拱事件由 ${sweep.filter((r) => r.archOccurred).length} 次降至 ${sweep.filter((r) => r.archOccurred && r.silo.alpha >= recAlpha).length} 次。锥角变陡使壁面摩擦阻力相对重力分量减小、全截面物料同步下行，流型由漏斗流/起拱向整体流转变——与散体力学 Jenike 料仓设计判据一致。`);
  } else {
    lines.push('当前仓型在该物料下的风险：α=' + s.alpha + '°、μw=' + wm.muW + '、粘结等级 ' + (cohNorm > 0.6 ? '高' : cohNorm > 0.3 ? '中' : '低') + '。' +
      (s.alpha < 60 || wm.muW > 0.4 ? '锥壁偏缓/壁面偏粗糙，锥斗肩部易形成停滞区，中心通道优先下料（漏斗流），细湿物料易在出口结成稳定拱。' : '几何条件基本满足整体流，仍需关注含水率波动与压实。'));
  }
  lines.push('');

  lines.push('## 三、改造建议（按优先级）');
  lines.push('');
  lines.push(`### 1. 锥斗倾角：由 ${s.alpha}° 提高到 ≥ ${recAlpha}°`);
  lines.push('');
  lines.push(`- 仿真显示 α≈${recAlpha}° 时可进入稳定整体流区间${sweep ? '（取扫描中满足无拱、MFI≥0.72 的最小角度）' : '（按物料内摩擦角与壁面摩擦工程判据估算）'}。`);
  lines.push('- 若仓体高度受限无法加大锥角，可采用「改锥斗 + 内衬低摩擦板」组合方案，等效降低所需倾角。');
  lines.push('- 锥斗改造应保证焊缝打磨光滑、无台阶与积料死角。');
  lines.push('');
  lines.push(`### 2. 出口尺寸：D 由 ${s.outletD} mm 放大到 ≥ ${recD} mm`);
  lines.push('');
  lines.push(`- 当前 D/d≈${Dd.toFixed(0)}；对 ${m.name} 这类${m.d50mm < 1.5 ? '细颗粒、易粘结' : '颗粒物料'}，结合粘结强度建议出口不小于 ${recD} mm，并使出口与溜管等径、避免缩径。`);
  lines.push('- 出口上方不得设置横梁、法兰台阶等易挂料结构。');
  lines.push('');
  lines.push(`### 3. 壁面/衬板：锥斗内衬 ${recWallName}`);
  lines.push('');
  if (recWall !== s.wallId) {
    lines.push(`- 当前 ${wm.name} μw=${wm.muW}；更换为 ${recWallName} 后壁面摩擦显著下降，是不改仓体结构即可改善流型的最经济手段。`);
    lines.push('- 衬板应满铺锥斗与出口溜管，接缝顺料流方向，固定螺栓沉头。');
  } else {
    lines.push('- 当前壁面摩擦已较低，保持表面清洁、避免锈蚀与涂层剥落即可。');
  }
  lines.push('');
  lines.push('### 4. 助流装置配置');
  lines.push('');
  const aidBest = inp.aidTrials && inp.aidTrials.length
    ? [...inp.aidTrials].sort((a, b) => (a.breakTime ?? 999) - (b.breakTime ?? 999) || b.avgRate - a.avgRate)[0]
    : null;
  lines.push(`- **振动器**：安装于锥斗下部 1/3 高度（仿真安装高度系数 ${aid.vibMountFrac}），频率 ${aid.vibFreq} Hz、振幅 ${aid.vibAmpMm} mm（加速度约 ${(aid.vibAmpMm / 1000 * (2 * Math.PI * aid.vibFreq) ** 2 / 9.81).toFixed(1)}g）；建议每仓 1–2 台对称布置，采用间断振动（如卸料时振 5 s 停 10 s），避免长期振动导致物料压实。`);
  lines.push(`- **空气炮**：${aid.cannonPressure.toFixed(1)} MPa，喷嘴布置在出口上方锥壁（仿真位置：右下锥壁 14% 高度处，射流指向拱区），设置「起拱自动触发」，冷却间隔 ≥ ${ph.cannonCooldown} s；${aidBest ? `助流对比试验中「${aidBest.label}」破拱耗时 ${aidBest.breakTime ?? '—'} s、恢复速率 ${aidBest.avgRate} 粒/s，效果最优。` : '建议与振动器组合使用：振动器持续破坏力链，空气炮针对已形成的拱做脉冲破除。'}`);
  lines.push('- 助流装置应接入料位/卸料联锁：开阀后若出口流量低即自动投入，而非等工人发现堵料。');
  lines.push('');
  lines.push('### 5. 工艺与管理措施');
  lines.push('');
  lines.push(`- 控制 ${m.name} 入仓含水率（当前 ${m.moisture}%）：细粉类建议 ≤ 13–14%，雨季加强原料复检与烘干/掺配。`);
  lines.push('- 避免长期满仓静置压实；执行「先进先出」，定期清空锥斗检查结拱与衬板磨损。');
  lines.push('- **立即停止用锤子敲击仓壁**：敲击产生的局部冲击会使钢板疲劳变形、焊缝开裂，且只能临时震塌局部拱、加速仓体损坏；应以上述衬板+锥角+助流装置系统解决。');
  lines.push('- 建立堵料事件台账（时间、物料、含水率、装置动作），持续校准本仿真参数。');
  lines.push('');

  if (inp.aidTrials && inp.aidTrials.length) {
    lines.push('## 四、助流装置效果对比（GPU-DEM 试验）');
    lines.push('');
    lines.push('| 方案 | 平均速率(粒/s) | 起拱 | 破拱耗时(s) | 结束流型 MFI |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const r of inp.aidTrials) {
      lines.push(`| ${r.label} | ${r.avgRate.toLocaleString()} | ${r.archOccurred ? '是' : '否'} | ${r.breakTime ?? '—'} | ${r.mfiEnd.toFixed(2)} |`);
    }
    lines.push('');
  }

  lines.push('## 五、仿真方法与可信度说明');
  lines.push('');
  lines.push('- 求解器：自研 WebGPU 计算着色器离散元（DEM），二维纵截面粗粒化模型；空间哈希邻域搜索 + 冲量/库仑摩擦/位置修正接触 + 含水率驱动粘结模型；实时场景 200,000 颗粒，目标 ≥30 FPS。');
  lines.push('- 流型着色：层位着色（示踪层随料流变形）、速度热力、流态着色（停滞区蓝灰/流动区暖色）三种模式；MFI（近壁/中心下行速度比）与出口桥接评分用于自动识别整体流/漏斗流/起拱。');
  lines.push('- 锥角趋势由几何与壁面/颗粒摩擦直接涌现：α 增大 → 沿壁重力分量超过摩擦 → 壁面颗粒同步下滑 → 整体流；参数映射参考散体力学内摩擦角/壁摩擦角与饲料物性区间，趋势结论可用于改造决策，绝对产量数值为模型折算值，投产前建议以小试或实测标定。');
  lines.push('');
  lines.push('---');
  lines.push('*本报告由「料仓卸料仿真系统」自动生成，供设备科改造立项与施工参考。*');
  return lines.join('\n');
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function inlineMd(s: string): string {
  let out = escapeHtml(s);
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  return out;
}

/** 极简 Markdown -> HTML（支持本报告用到的标题/表格/列表/引用/代码/分隔线） */
export function renderMarkdown(md: string): string {
  const lines = md.split('\n');
  const html: string[] = [];
  let i = 0;
  let inList: 'ul' | 'ol' | null = null;
  const closeList = () => { if (inList) { html.push(`</${inList}>`); inList = null; } };
  while (i < lines.length) {
    const ln = lines[i];
    if (/^```/.test(ln)) {
      closeList();
      const buf: string[] = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) { buf.push(lines[i]); i++; }
      i++;
      html.push(`<pre><code>${escapeHtml(buf.join('\n'))}</code></pre>`);
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(ln) && i + 1 < lines.length && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
      closeList();
      const parseRow = (r: string) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const head = parseRow(ln);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) { rows.push(parseRow(lines[i])); i++; }
      html.push('<table class="md-table"><thead><tr>' + head.map((c) => `<th>${inlineMd(c)}</th>`).join('') + '</tr></thead><tbody>');
      for (const r of rows) html.push('<tr>' + r.map((c) => `<td>${inlineMd(c)}</td>`).join('') + '</tr>');
      html.push('</tbody></table>');
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(ln);
    if (h) {
      closeList();
      const lvl = h[1].length;
      html.push(`<h${lvl}>${inlineMd(h[2])}</h${lvl}>`);
      i++; continue;
    }
    if (/^>\s?/.test(ln)) {
      closeList();
      html.push(`<blockquote>${inlineMd(ln.replace(/^>\s?/, ''))}</blockquote>`);
      i++; continue;
    }
    if (/^---+$/.test(ln.trim())) { closeList(); html.push('<hr/>'); i++; continue; }
    const ul = /^-\s+(.*)$/.exec(ln);
    if (ul) {
      if (inList !== 'ul') { closeList(); html.push('<ul>'); inList = 'ul'; }
      html.push(`<li>${inlineMd(ul[1])}</li>`);
      i++; continue;
    }
    const ol = /^\d+\.\s+(.*)$/.exec(ln);
    if (ol) {
      if (inList !== 'ol') { closeList(); html.push('<ol>'); inList = 'ol'; }
      html.push(`<li>${inlineMd(ol[1])}</li>`);
      i++; continue;
    }
    if (ln.trim() === '') { closeList(); i++; continue; }
    closeList();
    // 合并连续段落行
    const buf = [ln];
    i++;
    while (i < lines.length && lines[i].trim() !== '' && !/^(#{1,4}\s|>\s?|-\s|\d+\.\s|\||```|---)/.test(lines[i])) {
      buf.push(lines[i]); i++;
    }
    html.push(`<p>${inlineMd(buf.join(' '))}</p>`);
  }
  closeList();
  return html.join('\n');
}

export function downloadText(filename: string, text: string, mime = 'text/markdown;charset=utf-8') {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
