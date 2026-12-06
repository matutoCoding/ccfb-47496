import { app } from '../../app/app';
import { h, card, btn, badge, sliderRow, numberRow, textRow, modal, toast, clear, fmt } from '../widgets';
import { uid, DEFAULT_SILO, DEFAULT_AID } from '../../core/data';
import { derivePhysics } from '../../core/physics';
import type { MaterialDef } from '../../core/types';

function flowRisk(m: MaterialDef): { tone: 'green' | 'amber' | 'red'; text: string; coh: number; muP: number } {
  const ph = derivePhysics(m, DEFAULT_SILO, DEFAULT_AID);
  const coh = ph.cohAcc;
  if (coh < 1.6) return { tone: 'green', text: '流动性好', coh, muP: ph.muP };
  if (coh < 4.2) return { tone: 'amber', text: '中等/易漏斗流', coh, muP: ph.muP };
  return { tone: 'red', text: '强粘结·高起拱风险', coh, muP: ph.muP };
}

function editorModal(existing: MaterialDef | null, onSaved: () => void) {
  const draft: MaterialDef = existing
    ? { ...existing }
    : {
        id: uid('mat'), name: '', d50mm: 2.0, moisture: 13, phi: 32,
        bulkDensity: 580, particleDensity: 1150, accent: '#38bdf8', builtin: false, note: '',
      };
  const body = h('div', { class: 'form-grid' });
  const nameF = textRow({ label: '物料名称', value: draft.name, placeholder: '例如：膨化玉米粉', onChange: (v) => (draft.name = v) });
  const dF = sliderRow({ label: '粒径 d50', min: 0.3, max: 12, step: 0.1, value: draft.d50mm, unit: ' mm',
    format: (v) => `${v.toFixed(1)} mm`, onChange: (v) => (draft.d50mm = v) });
  const wF = sliderRow({ label: '含水率', min: 6, max: 24, step: 0.5, value: draft.moisture,
    format: (v) => `${v.toFixed(1)} %`, onChange: (v) => (draft.moisture = v) });
  const phiF = sliderRow({ label: '内摩擦角 φ', min: 18, max: 48, step: 1, value: draft.phi, unit: '°',
    onChange: (v) => (draft.phi = v), hint: '饲料典型 25°–42°，越大越粗糙、越易形成停滞' });
  const bdF = numberRow({ label: '堆积密度', value: draft.bulkDensity, min: 200, max: 1200, step: 10, unit: 'kg/m³',
    onChange: (v) => (draft.bulkDensity = v) });
  const pdF = numberRow({ label: '颗粒密度', value: draft.particleDensity, min: 600, max: 1600, step: 10, unit: 'kg/m³',
    onChange: (v) => (draft.particleDensity = v) });
  const noteF = textRow({ label: '备注（可选）', value: draft.note ?? '', onChange: (v) => (draft.note = v) });
  const preview = h('div', { class: 'derived-preview' });
  const refreshPreview = () => {
    const ph = derivePhysics(draft, DEFAULT_SILO, DEFAULT_AID);
    const risk = flowRisk(draft);
    clear(preview);
    preview.append(
      h('div', { class: 'derived-row' }, '颗粒-颗粒摩擦系数 μp = tan φ = ', h('b', {}, ph.muP.toFixed(2))),
      h('div', { class: 'derived-row' }, '粘结强度指数 coh ≈ ', h('b', {}, ph.cohAcc.toFixed(2)), ' m/s² → ', badge(risk.text, risk.tone)),
    );
  };
  dF.addEventListener('input', refreshPreview);
  wF.addEventListener('input', refreshPreview);
  phiF.addEventListener('input', refreshPreview);
  body.append(nameF, dF, wF, phiF, bdF, pdF, noteF, preview);
  refreshPreview();

  modal(existing ? '编辑物料' : '新增物料', body, [
    {
      label: '保存到 IndexedDB', variant: 'primary',
      onClick: async () => {
        if (!draft.name.trim()) { toast('请填写物料名称', 'warn'); return false; }
        draft.name = draft.name.trim();
        await app.saveMaterial(draft);
        toast(`物料「${draft.name}」已保存`, 'success');
        onSaved();
      },
    },
  ]);
}

export function mountMaterials(root: HTMLElement): () => void {
  const render = () => {
    clear(root);
    const head = h('div', { class: 'page-head' },
      h('div', {},
        h('h2', { class: 'page-title' }, '物料管理'),
        h('p', { class: 'page-desc' }, '录入粒径、含水率、内摩擦角；系统据此推导颗粒摩擦与粘结参数。内置 5 种饲料测试物料，方案数据保存在浏览器 IndexedDB。'),
      ),
      btn('＋ 新增物料', () => editorModal(null, render), { variant: 'primary', icon: '＋' }),
    );

    const grid = h('div', { class: 'material-grid' });
    for (const m of app.materials) {
      const risk = flowRisk(m);
      const selected = app.materialId === m.id;
      const cardEl = h('article', {
        class: `material-card${selected ? ' selected' : ''}`,
        style: { '--accent': m.accent },
      },
        h('div', { class: 'material-accent' }),
        h('div', { class: 'material-top' },
          h('h3', {}, m.name),
          h('div', { class: 'material-badges' },
            m.builtin ? badge('内置测试', 'blue') : badge('自定义', 'purple'),
            selected ? badge('当前选用', 'green') : null,
          ),
        ),
        h('div', { class: 'material-params' },
          param('粒径 d50', `${m.d50mm.toFixed(1)} mm`),
          param('含水率', `${m.moisture.toFixed(1)} %`),
          param('内摩擦角 φ', `${m.phi}°`),
          param('堆积密度', `${fmt(m.bulkDensity)} kg/m³`),
          param('摩擦系数 μp', risk.muP.toFixed(2)),
          param('粘结指数', risk.coh.toFixed(2)),
        ),
        h('div', { class: 'material-risk' }, badge(risk.text, risk.tone)),
        m.note ? h('p', { class: 'material-note' }, m.note) : null,
        h('div', { class: 'material-actions' },
          btn(selected ? '✓ 当前物料' : '设为仿真物料', () => {
            void app.selectMaterial(m.id).then(() => toast(`已切换为「${m.name}」，仿真仓体重建中`, 'success'));
          }, { variant: selected ? 'success' : 'primary', disabled: selected }),
          btn('编辑', () => editorModal(m, render)),
          m.builtin ? null : btn('删除', () => {
            modal('删除物料', h('div', { class: 'modal-text' }, `确定删除自定义物料「${m.name}」？该操作不可撤销。`), [
              { label: '删除', variant: 'danger', onClick: async () => { await app.deleteMaterial(m.id); toast('已删除', 'info'); } },
            ]);
          }, { variant: 'danger' }),
        ),
      );
      grid.append(cardEl);
    }

    const intro = card('物性 → DEM 参数映射说明',
      h('div', { class: 'prose' },
        h('p', {}, '· 颗粒-颗粒摩擦系数 μp = tan(φ)，内摩擦角越大，颗粒堆的休止角越大、锥段近壁停滞越明显。'),
        h('p', {}, '· 粘结强度由含水率（毛细管力，随含水非线性增强）与细径因子（d50 越小、比表面越大）共同驱动，决定出口成拱倾向。'),
        h('p', {}, '· 仓壁摩擦 μw 由「仓型设计」页选择的壁面材质决定；D/d（出口尺寸/粒径）作为起拱风险工程指标在报告中给出。'),
      ),
    );

    root.append(head, grid, intro);
  };
  render();
  const unsub = app.subscribe(render);
  return () => unsub();
}

function param(label: string, value: string): HTMLElement {
  return h('div', { class: 'param-cell' }, h('span', { class: 'param-label' }, label), h('strong', { class: 'param-value' }, value));
}
