// 页面 1：物料库 —— 五种自造测试物料 + 物料录入（粒径/含水/内摩擦角等）
import type { AppContext } from '../app/context';
import type { Material } from '../core/types';
import { h, icon, modal, toast, fmtNum } from '../app/ui';

export function flowability(m: Material): { label: string; score: number; cls: string } {
  const phiP = Math.min(1, Math.max(0, (m.frictionAngleDeg - 24) / 18));
  const fineP = m.diameterMm < 0.5 ? 0.3 : m.diameterMm < 1 ? 0.22 : m.diameterMm < 3 ? 0.1 : 0;
  const moistP = Math.min(1, Math.max(0, (m.moisturePct - 10) / 8));
  const score = Math.round(
    Math.min(98, Math.max(4, 100 * (1 - 0.4 * phiP - 0.42 * m.cohesion - fineP - 0.18 * moistP))),
  );
  if (score >= 72) return { label: '自由流动', score, cls: 'flow-good' };
  if (score >= 55) return { label: '易流动', score, cls: 'flow-ok' };
  if (score >= 38) return { label: '中等·可能拱', score, cls: 'flow-mid' };
  if (score >= 22) return { label: '黏性·易结拱', score, cls: 'flow-bad' };
  return { label: '强黏聚·频繁起拱', score, cls: 'flow-worse' };
}

function hexFromRgb(c: [number, number, number]): string {
  const to = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0');
  return `#${to(c[0])}${to(c[1])}${to(c[2])}`;
}
function rgbFromHex(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function field(label: string, input: HTMLElement, hint?: string): HTMLElement {
  return h('label', { class: 'field' },
    h('span', { class: 'field-label' }, label),
    input,
    hint ? h('span', { class: 'field-hint' }, hint) : null,
  );
}

function numberInput(value: number, min: number, max: number, step: number, unit?: string): HTMLInputElement {
  const inp = h('input', { type: 'number', value: String(value), min: String(min), max: String(max), step: String(step), class: 'input' }) as HTMLInputElement;
  if (unit) inp.parentElement?.classList.add('input-wrap');
  return inp;
}

function openEditor(ctx: AppContext, existing?: Material) {
  const m: Material = existing ?? {
    id: `mat-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e4)}`,
    name: '', kind: 'meal', diameterMm: 1, moisturePct: 12, frictionAngleDeg: 33,
    bulkDensity: 560, particleDensity: 1300, wallFrictionSteel: 0.4, cohesion: 0.4,
    color: [0.7, 0.6, 0.4], builtin: false, note: '', createdAt: undefined as never,
  } as Material;

  const nameInp = h('input', { class: 'input', value: m.name, placeholder: '例如：粉碎玉米粉' }) as HTMLInputElement;
  const kindSel = h('select', { class: 'input' },
    ['granule', 'pellet', 'powder', 'meal'].map((k) =>
      h('option', { value: k, ...(m.kind === k ? { selected: true } : {}) },
        { granule: '大颗粒/谷物', pellet: '成型颗粒', powder: '细粉', meal: '粉碎粕/粉' }[k]))) as HTMLSelectElement;
  const dInp = numberInput(m.diameterMm, 0.05, 20, 0.05, 'mm');
  const wInp = numberInput(m.moisturePct, 5, 30, 0.1, '%');
  const phiInp = numberInput(m.frictionAngleDeg, 15, 55, 0.5, '°');
  const bulkInp = numberInput(m.bulkDensity, 200, 1000, 10, 'kg/m³');
  const pdInp = numberInput(m.particleDensity, 800, 2000, 10, 'kg/m³');
  const muInp = numberInput(m.wallFrictionSteel, 0.1, 0.9, 0.01, '');
  const cohInp = h('input', { type: 'range', min: '0', max: '1', step: '0.01', value: String(m.cohesion), class: 'range' }) as HTMLInputElement;
  const cohVal = h('span', { class: 'range-val' }, m.cohesion.toFixed(2));
  cohInp.addEventListener('input', () => { cohVal.textContent = Number(cohInp.value).toFixed(2); });
  const colorInp = h('input', { type: 'color', value: hexFromRgb(m.color), class: 'color-input' }) as HTMLInputElement;
  const noteInp = h('textarea', { class: 'input', rows: '2', placeholder: '物性备注（可选）' }, m.note ?? '') as HTMLTextAreaElement;

  const body = h('div', { class: 'form-grid' },
    field('物料名称 *', nameInp),
    field('物料类别', kindSel),
    field('代表粒径 (mm)', withUnit(dInp, 'mm'), '真实工艺粒径；仿真采用粗粒化代表颗粒'),
    field('含水率 (%)', withUnit(wInp, '%'), '湿基；越高黏聚越强'),
    field('内摩擦角 (°)', withUnit(phiInp, '°'), '由剪切试验获得，决定颗粒间摩擦与休止角'),
    field('堆积密度 (kg/m³)', withUnit(bulkInp, 'kg/m³')),
    field('颗粒密度 (kg/m³)', withUnit(pdInp, 'kg/m³')),
    field('对钢壁摩擦系数', muInp),
    field('黏聚强度 0..1', h('div', { class: 'range-row' }, cohInp, cohVal), '由含水率与细度映射，驱动起拱'),
    field('物料颜色', colorInp),
    field('备注', noteInp),
  );

  modal({
    title: existing ? `编辑物料 · ${existing.name}` : '录入新物料',
    width: 720,
    body,
    actions: [
      { label: '取消', kind: 'ghost' },
      {
        label: '保存到 IndexedDB', kind: 'primary',
        onClick: async (close) => {
          if (!nameInp.value.trim()) { toast('请填写物料名称', 'error'); return; }
          const rec: Material = {
            ...m,
            name: nameInp.value.trim(),
            kind: kindSel.value as Material['kind'],
            diameterMm: Number(dInp.value) || 1,
            moisturePct: Number(wInp.value) || 12,
            frictionAngleDeg: Number(phiInp.value) || 33,
            bulkDensity: Number(bulkInp.value) || 600,
            particleDensity: Number(pdInp.value) || 1300,
            wallFrictionSteel: Number(muInp.value) || 0.4,
            cohesion: Number(cohInp.value),
            color: rgbFromHex(colorInp.value),
            note: noteInp.value.trim(),
          };
          await ctx.putMaterial(rec);
          toast(`物料「${rec.name}」已保存`, 'success');
          close();
          renderPage(ctx, ctx.pageRoot);
        },
      },
    ],
  });
}

function withUnit(inp: HTMLInputElement, unit: string): HTMLElement {
  return h('div', { class: 'input-unit' }, inp, h('span', { class: 'unit' }, unit));
}

function materialCard(ctx: AppContext, m: Material): HTMLElement {
  const fl = flowability(m);
  const swatch = `rgb(${m.color.map((c) => Math.round(c * 255)).join(',')})`;
  return h('article', { class: 'card material-card' },
    h('div', { class: 'mat-top' },
      h('div', { class: 'mat-swatch', style: { background: `radial-gradient(circle at 32% 30%, ${swatch}, rgba(0,0,0,0.55))` } },
        icon('cube', 26)),
      h('div', { class: 'mat-title' },
        h('h3', null, m.name),
        h('div', { class: 'mat-tags' },
          h('span', { class: 'tag' }, kindLabel(m.kind)),
          m.builtin ? h('span', { class: 'tag tag-builtin' }, '内置测试料') : h('span', { class: 'tag tag-user' }, '自定义'),
        ),
      ),
    ),
    h('div', { class: 'mat-specs' },
      spec('粒径', `${fmtNum(m.diameterMm, m.diameterMm < 1 ? 2 : 1)} mm`),
      spec('含水率', `${fmtNum(m.moisturePct, 1)} %`),
      spec('内摩擦角', `${fmtNum(m.frictionAngleDeg, 1)}°`),
      spec('堆积密度', `${m.bulkDensity} kg/m³`),
    ),
    h('div', { class: 'flow-meter' },
      h('div', { class: 'flow-meter-head' }, h('span', null, '流动性行为'), h('span', { class: `flow-label ${fl.cls}` }, fl.label)),
      h('div', { class: 'meter-track' }, h('div', { class: `meter-fill ${fl.cls}`, style: { width: `${fl.score}%` } })),
    ),
    m.note ? h('p', { class: 'mat-note' }, m.note) : null,
    h('div', { class: 'card-actions' },
      h('button', { class: 'btn btn-ghost btn-sm', onClick: () => openEditor(ctx, m) }, icon('file', 14), '编辑'),
      h('button', {
        class: 'btn btn-ghost btn-sm btn-danger-text',
        onClick: () => {
          modal({
            title: '删除物料',
            body: h('p', null, `确定删除物料「${m.name}」？已保存的仿真记录不受影响。`),
            actions: [
              { label: '取消', kind: 'ghost' },
              {
                label: '删除', kind: 'danger',
                onClick: async (close) => { await ctx.deleteMaterial(m.id); toast('已删除', 'success'); close(); renderPage(ctx, ctx.pageRoot); },
              },
            ],
          });
        },
      }, icon('trash', 14), '删除'),
      h('button', {
        class: 'btn btn-primary btn-sm mat-use',
        onClick: () => { ctx.selection.materialId = m.id; ctx.persistSelection(); ctx.navigate('#/sim'); },
      }, icon('sim', 14), '用于仿真'),
    ),
  );
}

function spec(label: string, value: string): HTMLElement {
  return h('div', { class: 'spec' }, h('span', { class: 'spec-label' }, label), h('span', { class: 'spec-value' }, value));
}
function kindLabel(k: Material['kind']): string {
  return { granule: '大颗粒', pellet: '成型颗粒', powder: '细粉', meal: '粉/粕' }[k];
}

export function renderPage(ctx: AppContext, root: HTMLElement): () => void {
  root.replaceChildren();
  const head = h('div', { class: 'page-head' },
    h('div', null,
      h('h1', { class: 'page-title' }, icon('materials', 22), '物料库'),
      h('p', { class: 'page-desc' }, '登记物料粒径、含水率与内摩擦角；五种内置测试物料覆盖从自由流动到强结拱的完整谱系，参数直接驱动 DEM 接触摩擦与湿黏聚模型。'),
    ),
    h('button', { class: 'btn btn-primary', onClick: () => openEditor(ctx) }, icon('plus', 16), '录入新物料'),
  );

  const grid = h('div', { class: 'card-grid grid-materials' }, ...ctx.materials.map((m) => materialCard(ctx, m)));

  const explain = h('div', { class: 'card info-card' },
    h('h3', null, icon('analysis', 18), '参数如何影响仿真'),
    h('ul', { class: 'info-list' },
      h('li', null, h('b', null, '内摩擦角 φ'), ' → 颗粒间摩擦系数 μₚ≈0.82·tanφ，并决定自然休止角；φ 越大料堆越陡、越易形成力链拱。'),
      h('li', null, h('b', null, '含水率 + 细粒径'), ' → 映射黏聚强度 c（液桥/范德华力），c 越高出口越易自持成拱，空气炮/振动器的收益也越明显。'),
      h('li', null, h('b', null, '粒径'), ' → 工程出口防拱判据（出口/粒径比）与粗粒化标度；仿真中采用等比例粗粒化代表颗粒以支持 20 万颗粒规模。'),
      h('li', null, h('b', null, '壁面摩擦系数'), ' → 与仓壁材质共同决定有效壁面 μ_w；锥角变陡时壁面法向支撑减小，是漏斗流→整体流转变的几何主因。'),
    ),
  );

  root.append(head, grid, explain);
  return () => { /* 无订阅 */ };
}
