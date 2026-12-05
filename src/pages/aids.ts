// 页面 5：助流装置 —— 振动器 / 空气炮参数配置（IndexedDB）+ 同工况效果对比试验
import type { AppContext } from '../app/context';
import type { AidDevice, RunMetrics } from '../core/types';
import { h, icon, toast, drawBarChart, regimeBadge, fmtTime } from '../app/ui';
import { runBenchmarkOne } from '../sim/benchmark';
import { materialById, siloById } from '../core/seed';
import { exportReport } from '../app/report';

export function renderPage(ctx: AppContext, root: HTMLElement): () => void {
  root.replaceChildren();

  const trialMat = h('select', { class: 'input' }, ...ctx.materials.map((m) => h('option', { value: m.id, ...(m.id === 'mat-bran' ? { selected: true } : {}) }, m.name))) as HTMLSelectElement;
  const trialSilo = h('select', { class: 'input' }, ...ctx.silos.map((s) => h('option', { value: s.id, ...(s.id === 'silo-a45' ? { selected: true } : {}) }, s.name))) as HTMLSelectElement;
  const trialCount = h('select', { class: 'input' },
    [60000, 120000].map((c) => h('option', { value: String(c), ...(c === 60000 ? { selected: true } : {}) }, `${c.toLocaleString()} 颗`))) as HTMLSelectElement;
  const trialBtn = h('button', { class: 'btn btn-primary' }, icon('bolt', 16), '运行三组对比试验');
  const trialProgress = h('div', { class: 'bench-progress', hidden: true },
    h('div', { class: 'progress' }, h('div', { class: 'progress-fill', id: 'aid-fill', style: { width: '0%' } })),
    h('div', { class: 'progress-label', id: 'aid-msg' }, '准备中…'),
  );
  const trialResult = h('div');

  function aidCard(a: AidDevice): HTMLElement {
    const nameInp = h('input', { class: 'input', value: a.name }) as HTMLInputElement;
    const enabledChk = h('input', { type: 'checkbox', class: 'switch-input', checked: a.enabled }) as HTMLInputElement;
    const saveBtn = h('button', { class: 'btn btn-primary btn-sm' }, icon('check', 14), '保存配置');

    let body: HTMLElement;
    if (a.type === 'vibrator') {
      const freq = rangeField('频率 (Hz)', a.frequencyHz ?? 50, 20, 80, 1);
      const amp = rangeField('振幅 (mm)', a.amplitudeMm ?? 1.2, 0.2, 3, 0.1);
      const pos = rangeField('安装高度（占锥段比例）', a.positionT ?? 0.32, 0.1, 0.9, 0.01);
      body = h('div', { class: 'form-stack' },
        h('label', { class: 'field' }, h('span', { class: 'field-label' }, '装置名称'), nameInp),
        freq.row, amp.row, pos.row,
      );
      saveBtn.addEventListener('click', async () => {
        await ctx.putAid({
          ...a, name: nameInp.value.trim() || a.name, enabled: enabledChk.checked,
          frequencyHz: Number(freq.input.value), amplitudeMm: Number(amp.input.value), positionT: Number(pos.input.value),
        });
        toast('振动器配置已保存', 'success');
      });
    } else {
      const pressure = rangeField('工作压力 (MPa)', a.pressureMpa ?? 0.6, 0.2, 0.9, 0.05);
      const interval = rangeField('自动爆破间隔 (s，0=仅起拱触发)', a.intervalSec ?? 6, 0, 20, 1);
      const nozzle = rangeField('喷嘴距出口高度 (mm)', a.nozzleHeightMm ?? 250, 100, 600, 10);
      body = h('div', { class: 'form-stack' },
        h('label', { class: 'field' }, h('span', { class: 'field-label' }, '装置名称'), nameInp),
        pressure.row, interval.row, nozzle.row,
      );
      saveBtn.addEventListener('click', async () => {
        await ctx.putAid({
          ...a, name: nameInp.value.trim() || a.name, enabled: enabledChk.checked,
          pressureMpa: Number(pressure.input.value), intervalSec: Number(interval.input.value),
          nozzleHeightMm: Number(nozzle.input.value),
        });
        toast('空气炮配置已保存', 'success');
      });
    }

    return h('article', { class: `card aid-card ${a.enabled ? 'aid-card-on' : ''}` },
      h('div', { class: 'aid-card-head' },
        h('div', { class: 'aid-ico aid-ico-lg' }, icon(a.type === 'vibrator' ? 'wave' : 'bolt', 26)),
        h('div', { style: { flex: '1' } },
          h('h3', null, a.type === 'vibrator' ? '电磁/气动振动器' : '空气炮（Air Cannon）'),
          h('p', { class: 'muted', style: { margin: '2px 0 0' } }, a.type === 'vibrator'
            ? '高频微振破坏颗粒力链、降低壁面摩擦，适合预防贴壁停滞与早期拱。'
            : '压缩空气脉冲直击料拱根部，适合已形成的稳定拱，破拱响应快。'),
        ),
        h('label', { class: 'switch switch-lg', title: '启用（仿真默认携带）' }, enabledChk, h('span', { class: 'switch-track' })),
      ),
      body,
      h('div', { class: 'card-actions' }, saveBtn,
        h('span', { class: `tag ${a.enabled ? 'tag-builtin' : ''}` }, a.enabled ? '已启用' : '未启用')),
    );
  }

  function rangeField(label: string, value: number, min: number, max: number, step: number) {
    const input = h('input', { type: 'range', class: 'range', min: String(min), max: String(max), step: String(step), value: String(value) }) as HTMLInputElement;
    const val = h('span', { class: 'range-val' }, String(value));
    input.addEventListener('input', () => { val.textContent = step < 1 ? Number(input.value).toFixed(step < 0.1 ? 2 : 1) : input.value; });
    const row = h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), h('div', { class: 'range-row' }, input, val));
    return { row, input };
  }

  const configCards = h('div', { class: 'card-grid grid-aids' }, ...ctx.aids.map(aidCard));

  const hammerCallout = h('div', { class: 'card callout callout-danger' },
    h('div', { class: 'callout-ico' }, icon('warning', 26)),
    h('div', null,
      h('h3', null, '停止铁锤敲仓'),
      h('p', null, '工人敲壁的冲击会使仓壁产生塑性凹陷、焊缝疲劳开裂，且振动能量可能把粉料进一步振实、让料拱更致密。仿真与工程实践均表明：按锥角/衬板治本 + 振动器/空气炮受控助流，才是可维护的方案。'),
    ),
  );

  const mechanism = h('div', { class: 'card info-card' },
    h('h3', null, icon('spark', 18), '助流机理与布置建议'),
    h('ul', { class: 'info-list' },
      h('li', null, h('b', null, '振动器'), '：布置在锥壁下 1/3（距出口约 0.25–0.45 Hc），两台对称；50 Hz、振幅 1–2 mm；采用“短时多次”（每次 2–5 s），避免长时间振动导致颗粒振实。'),
      h('li', null, h('b', null, '空气炮'), '：喷嘴装在出口上方 200–300 mm 的锥壁处、朝向料拱根部；压力 0.5–0.7 MPa；可由料流/称重信号联锁触发，或 5–8 s 定时吹扫。'),
      h('li', null, h('b', null, '联动策略'), '：起拱先启振动器 3–5 s 松动力链，再触发空气炮；两者效果在下方三组对比试验中定量呈现。'),
    ),
  );

  trialBtn.addEventListener('click', async () => {
    const material = materialById(trialMat.value, ctx.materials);
    const silo = siloById(trialSilo.value, ctx.silos);
    const count = Number(trialCount.value);
    const vib = ctx.aids.find((a) => a.type === 'vibrator');
    const cannon = ctx.aids.find((a) => a.type === 'air-cannon');
    const variants: { key: string; label: string; aids: AidDevice[]; color: string }[] = [
      { key: 'none', label: '无助流', aids: [], color: '#64748b' },
      { key: 'vib', label: '振动器', aids: vib ? [{ ...vib, enabled: true }] : [], color: '#38bdf8' },
      { key: 'cannon', label: '空气炮', aids: cannon ? [{ ...cannon, enabled: true }] : [], color: '#f59e0b' },
    ];
    trialBtn.disabled = true;
    trialProgress.hidden = false;
    trialResult.replaceChildren();
    const fill = trialProgress.querySelector('#aid-fill') as HTMLElement;
    const msg = trialProgress.querySelector('#aid-msg') as HTMLElement;
    const runs: RunMetrics[] = [];
    try {
      for (let i = 0; i < variants.length; i++) {
        const v = variants[i];
        msg.textContent = `正在跑「${v.label}」工况（${i + 1}/${variants.length}）…`;
        fill.style.width = `${(i / variants.length) * 100}%`;
        const run = await runBenchmarkOne({
          material, silo, aids: v.aids, count, maxSimSec: 36,
          onProgress: (p) => { fill.style.width = `${((i + p.pct) / variants.length) * 100}%`; msg.textContent = `「${v.label}」${p.message}`; },
        });
        runs.push(run);
        await ctx.saveRun(run);
      }
      fill.style.width = '100%';
      msg.textContent = '对比完成';
      renderTrialResult(runs, variants, material, silo);
      toast('助流效果对比完成，记录已保存', 'success');
    } catch (e) {
      console.error(e);
      msg.textContent = `失败：${(e as Error).message}`;
      toast(`对比失败：${(e as Error).message}`, 'error', 6000);
    } finally {
      trialBtn.disabled = false;
    }
  });

  function renderTrialResult(runs: RunMetrics[], variants: { key: string; label: string; color: string }[], material: ReturnType<typeof materialById>, silo: ReturnType<typeof siloById>) {
    const barCanvas = h('canvas', { class: 'chart-canvas' });
    const table = h('div', { class: 'table-wrap' },
      h('table', { class: 'data-table' },
        h('thead', null, h('tr', null,
          h('th', null, '工况'), h('th', null, '流型'), h('th', null, '卸料速率'), h('th', null, '到50%'),
          h('th', null, '壁/核比'), h('th', null, '起拱次数'), h('th', null, '起拱时长'),
        )),
        h('tbody', null, ...runs.map((r, i) => h('tr', null,
          h('td', null, h('span', { class: 'legend-swatch', style: { background: variants[i].color, display: 'inline-block', marginRight: '8px' } }), variants[i].label),
          h('td', null, regimeBadge(r.regime)),
          h('td', { class: 'num strong' }, `${r.dischargeRateKgS} kg/s`),
          h('td', { class: 'num' }, r.timeTo50Sec != null ? fmtTime(r.timeTo50Sec) : '未达'),
          h('td', { class: 'num' }, r.wallCoreRatio.toFixed(2)),
          h('td', { class: 'num' }, String(r.archEpisodes)),
          h('td', { class: 'num' }, `${r.archTotalSec}s`),
        ))),
      ),
    );
    const exportBtn = h('button', { class: 'btn btn-primary', onClick: () => exportReport({ material, schemes: [silo], metrics: runs, aids: ctx.aids }) }, icon('download', 15), '导出含助流效果的改造建议');
    const card = h('div', { class: 'card' },
      h('h3', { class: 'panel-title' }, icon('compare', 17), '助流装置效果对比（同一物料/仓型，仅改变助流）'),
      h('div', { class: 'chart-wrap' }, h('div', { class: 'chart-title' }, '平均卸料速率 kg/s'), barCanvas),
      table,
      h('div', { class: 'btn-row' }, exportBtn,
        h('button', { class: 'btn btn-ghost', onClick: () => ctx.navigate('#/sim') }, icon('sim', 15), '到仿真页手动试装置')),
    );
    trialResult.append(card);
    requestAnimationFrame(() => {
      drawBarChart(barCanvas, runs.map((r, i) => ({
        label: variants[i].label, value: r.dischargeRateKgS, color: variants[i].color,
        sub: r.regime === 'arch' ? `起拱${r.archEpisodes}次` : r.regime,
      })), { height: 260, yLabel: 'kg/s', yFormatter: (v) => v.toFixed(0) });
    });
  }

  const trialCard = h('div', { class: 'card' },
    h('h3', { class: 'panel-title' }, icon('compare', 17), '助流效果对比试验'),
    h('p', { class: 'muted' }, '对当前选中的物料与浅锥仓型，依次跑「无助流 / 仅振动器 / 仅空气炮」三组无头 DEM，定量比较卸料速率与起拱次数。建议用麸皮或鱼粉 + 45° 浅锥观察最明显。'),
    h('div', { class: 'form-row-wrap' },
      labeled('物料', trialMat), labeled('仓型', trialSilo), labeled('颗粒数', trialCount), trialBtn,
    ),
    trialProgress,
    trialResult,
  );

  root.append(
    h('div', { class: 'page-head' },
      h('div', null,
        h('h1', { class: 'page-title' }, icon('aids', 22), '助流装置'),
        h('p', { class: 'page-desc' }, '配置锥壁振动器与出口空气炮参数并持久化；装置以力场形式进入 GPU 仿真（振动切向振荡、空气炮脉冲冲量），可实时观察破拱效果。'),
      ),
    ),
    configCards,
    h('div', { class: 'two-col' }, mechanism, hammerCallout),
    trialCard,
  );
  return () => {};
}

function labeled(label: string, input: HTMLElement): HTMLElement {
  return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), input);
}
