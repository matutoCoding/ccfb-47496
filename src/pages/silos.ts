// 页面 2：仓型方案 —— 锥角（壁-水平夹角）/出口尺寸/筒径/筒高/仓壁材质，存 IndexedDB
import type { AppContext } from '../app/context';
import type { SiloSscheme, WallMaterialId } from '../core/types';
import { WALL_MATERIALS, wallById } from '../core/seed';
import { h, icon, modal, toast, fmtNum } from '../app/ui';

/** 仓型剖面 + 锥角标注示意图（α = 锥壁与水平面夹角） */
export function angleDiagram(angleDeg: number, size = 240): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 260 190');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size * 0.73));
  svg.style.maxWidth = '100%';
  const NS = 'http://www.w3.org/2000/svg';
  const mk = (tag: string, attrs: Record<string, string | number>) => {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
    svg.append(e);
    return e;
  };
  const cx = 130, y0 = 158;
  const R = 74, r0 = 15;
  const a = (angleDeg * Math.PI) / 180;
  const Hc = Math.min(104, (R - r0) * Math.tan(a));
  const Hcy = 34;
  const yConeTop = y0 - Hc;
  const yTop = yConeTop - Hcy;

  // 中线
  mk('line', { x1: cx, y1: 172, x2: cx, y2: yTop - 6, stroke: '#33465c', 'stroke-width': 1, 'stroke-dasharray': '4 4' });
  // 仓体填充
  mk('path', {
    d: `M ${cx - r0} ${y0} L ${cx - R} ${yConeTop} L ${cx - R} ${yTop} L ${cx + R} ${yTop} L ${cx + R} ${yConeTop} L ${cx + r0} ${y0} Z`,
    fill: 'rgba(56,189,248,0.07)', stroke: 'none',
  });
  // 锥壁 + 筒壁
  mk('path', {
    d: `M ${cx - r0} ${y0} L ${cx - R} ${yConeTop} L ${cx - R} ${yTop} M ${cx + r0} ${y0} L ${cx + R} ${yConeTop} L ${cx + R} ${yTop}`,
    fill: 'none', stroke: '#8fb4d8', 'stroke-width': 2.4, 'stroke-linejoin': 'round',
  });
  // 顶环 / 锥筒交界
  mk('line', { x1: cx - R, y1: yTop, x2: cx + R, y2: yTop, stroke: '#6f8fae', 'stroke-width': 1.6 });
  mk('line', { x1: cx - R, y1: yConeTop, x2: cx + R, y2: yConeTop, stroke: '#6f8fae', 'stroke-width': 1.2, 'stroke-dasharray': '5 3' });
  // 出口高亮
  mk('line', { x1: cx - r0, y1: y0, x2: cx + r0, y2: y0, stroke: '#38bdf8', 'stroke-width': 3.2, 'stroke-linecap': 'round' });

  // 角度弧（右出口点，水平参考 → 锥壁）
  const ax = cx + r0, ay = y0;
  const arcR = 27;
  let arcD = '';
  for (let i = 0; i <= 16; i++) {
    const t = (i / 16) * a;
    const px = ax + arcR * Math.cos(t);
    const py = ay - arcR * Math.sin(t);
    arcD += `${i === 0 ? 'M' : 'L'} ${px.toFixed(1)} ${py.toFixed(1)} `;
  }
  mk('path', { d: arcD, fill: 'none', stroke: '#fbbf24', 'stroke-width': 2 });
  mk('line', { x1: ax, y1: ay, x2: ax + 40, y2: ay, stroke: '#fbbf24', 'stroke-width': 1.2, 'stroke-dasharray': '3 3' });
  const lbl = document.createElementNS(NS, 'text');
  lbl.setAttribute('x', String(ax + 30)); lbl.setAttribute('y', String(ay - 12));
  lbl.setAttribute('fill', '#fbbf24'); lbl.setAttribute('font-size', '15'); lbl.setAttribute('font-weight', '700');
  lbl.textContent = `α=${angleDeg}°`;
  svg.append(lbl);
  const cap = document.createElementNS(NS, 'text');
  cap.setAttribute('x', String(cx)); cap.setAttribute('y', '186'); cap.setAttribute('text-anchor', 'middle');
  cap.setAttribute('fill', '#7d93a8'); cap.setAttribute('font-size', '11');
  cap.textContent = '锥壁与水平面夹角 α（越大越陡）';
  svg.append(cap);
  return svg;
}

function paramRow(label: string, value: string, hint?: string): HTMLElement {
  return h('div', { class: 'param-row' },
    h('span', { class: 'param-label' }, label),
    h('span', { class: 'param-value' }, value),
    hint ? h('span', { class: 'param-hint' }, hint) : null,
  );
}

function openEditor(ctx: AppContext, existing?: SiloSscheme) {
  const now = Date.now();
  const s: SiloSscheme = existing ?? {
    id: `silo-${now.toString(36)}-${Math.floor(Math.random() * 1e4)}`,
    name: '', coneAngleDeg: 60, outletDiameterMm: 300, cylinderDiameterMm: 2400,
    cylinderHeightMm: 2200, wallMaterialId: 'carbon-steel', createdAt: now, updatedAt: now,
  };

  const nameInp = h('input', { class: 'input', value: s.name, placeholder: '例如：2#配料仓改造方案' }) as HTMLInputElement;
  const angleInp = h('input', { type: 'range', min: '30', max: '85', step: '1', value: String(s.coneAngleDeg), class: 'range range-angle' }) as HTMLInputElement;
  const angleNum = h('input', { type: 'number', min: '30', max: '85', step: '1', value: String(s.coneAngleDeg), class: 'input input-num' }) as HTMLInputElement;
  const angleVal = h('span', { class: 'range-val angle-val' }, `${s.coneAngleDeg}°`);
  const diagramHost = h('div', { class: 'angle-diagram-host' }, angleDiagram(s.coneAngleDeg, 250));
  const updateAngle = (v: number) => {
    const a = Math.round(Math.min(85, Math.max(30, v)));
    angleInp.value = String(a); angleNum.value = String(a); angleVal.textContent = `${a}°`;
    diagramHost.replaceChildren(angleDiagram(a, 250));
    coneReadout.textContent = `锥段高度 Hc ≈ ${Math.round(((s.cylinderDiameterMm - Number(outletInp.value)) / 2) * Math.tan((a * Math.PI) / 180))} mm`;
  };
  angleInp.addEventListener('input', () => updateAngle(Number(angleInp.value)));
  angleNum.addEventListener('input', () => updateAngle(Number(angleNum.value)));

  const outletInp = h('input', { type: 'number', class: 'input', value: String(s.outletDiameterMm), min: '150', max: '600', step: '10' }) as HTMLInputElement;
  const cylDInp = h('input', { type: 'number', class: 'input', value: String(s.cylinderDiameterMm), min: '1600', max: '3600', step: '50' }) as HTMLInputElement;
  const cylHInp = h('input', { type: 'number', class: 'input', value: String(s.cylinderHeightMm), min: '1200', max: '3600', step: '50' }) as HTMLInputElement;
  const wallSel = h('select', { class: 'input' },
    WALL_MATERIALS.map((w) => h('option', { value: w.id, ...(s.wallMaterialId === w.id ? { selected: true } : {}) }, w.name))) as HTMLSelectElement;
  const wallInfo = h('div', { class: 'wall-info' });
  const refreshWallInfo = () => {
    const w = wallById(wallSel.value as WallMaterialId);
    wallInfo.replaceChildren(
      h('div', { class: 'wall-info-row' }, h('span', { class: 'wall-dot', style: { background: w.color } }), h('b', null, w.name)),
      h('div', null, `壁面摩擦系数 μ≈${w.mu} · 粗糙度 ${w.roughness}`),
      h('div', { class: 'field-hint' }, w.note),
    );
  };
  wallSel.addEventListener('change', refreshWallInfo);
  refreshWallInfo();

  const coneReadout = h('div', { class: 'cone-readout' },
    `锥段高度 Hc ≈ ${Math.round(((s.cylinderDiameterMm - s.outletDiameterMm) / 2) * Math.tan((s.coneAngleDeg * Math.PI) / 180))} mm`);
  const dimListener = () => {
    const a = Number(angleNum.value);
    coneReadout.textContent = `锥段高度 Hc ≈ ${Math.round(((Number(cylDInp.value) - Number(outletInp.value)) / 2) * Math.tan((a * Math.PI) / 180))} mm`;
  };
  outletInp.addEventListener('input', dimListener); cylDInp.addEventListener('input', dimListener);

  const noteInp = h('textarea', { class: 'input', rows: '2', placeholder: '仓型备注' }, s.note ?? '') as HTMLTextAreaElement;

  const body = h('div', { class: 'silo-editor' },
    h('div', { class: 'silo-editor-fields' },
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, '方案名称 *'), nameInp),
      h('div', { class: 'field' },
        h('span', { class: 'field-label' }, '锥角 α（锥壁与水平面夹角）'),
        h('div', { class: 'range-row' }, angleInp, angleVal, angleNum),
      ),
      h('div', { class: 'form-grid-2' },
        h('label', { class: 'field' }, h('span', { class: 'field-label' }, '出口直径 D₀ (mm)'), outletInp),
        h('label', { class: 'field' }, h('span', { class: 'field-label' }, '仓筒直径 D (mm)'), cylDInp),
        h('label', { class: 'field' }, h('span', { class: 'field-label' }, '直筒段高度 (mm)'), cylHInp),
        h('label', { class: 'field' }, h('span', { class: 'field-label' }, '仓壁材质'), wallSel),
      ),
      coneReadout,
      wallInfo,
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, '备注'), noteInp),
    ),
    h('div', { class: 'silo-editor-diagram' }, diagramHost),
  );

  modal({
    title: existing ? `编辑仓型 · ${existing.name}` : '新建仓型方案',
    width: 860,
    body,
    actions: [
      { label: '取消', kind: 'ghost' },
      {
        label: '保存仓型（IndexedDB）', kind: 'primary',
        onClick: async (close) => {
          if (!nameInp.value.trim()) { toast('请填写方案名称', 'error'); return; }
          const rec: SiloSscheme = {
            ...s,
            name: nameInp.value.trim(),
            coneAngleDeg: Math.round(Number(angleNum.value)),
            outletDiameterMm: Number(outletInp.value),
            cylinderDiameterMm: Number(cylDInp.value),
            cylinderHeightMm: Number(cylHInp.value),
            wallMaterialId: wallSel.value as WallMaterialId,
            note: noteInp.value.trim(),
            updatedAt: Date.now(),
          };
          await ctx.putSilo(rec);
          toast(`仓型「${rec.name}」已保存`, 'success');
          close();
          renderPage(ctx, ctx.pageRoot);
        },
      },
    ],
  });
}

function siloCard(ctx: AppContext, s: SiloSscheme): HTMLElement {
  const w = wallById(s.wallMaterialId);
  const hcMm = Math.round(((s.cylinderDiameterMm - s.outletDiameterMm) / 2) * Math.tan((s.coneAngleDeg * Math.PI) / 180));
  const isSelected = ctx.selection.siloId === s.id;
  return h('article', { class: `card silo-card ${isSelected ? 'card-selected' : ''}` },
    h('div', { class: 'silo-card-head' },
      h('div', { class: 'silo-diagram' }, angleDiagram(s.coneAngleDeg, 150)),
      h('div', { class: 'silo-card-title' },
        h('h3', null, s.name),
        h('div', { class: 'mat-tags' },
          h('span', { class: 'tag' }, `锥角 ${s.coneAngleDeg}°`),
          h('span', { class: 'tag', style: { color: w.color, borderColor: `${w.color}66` } }, w.name),
          s.builtin ? h('span', { class: 'tag tag-builtin' }, '内置方案') : h('span', { class: 'tag tag-user' }, '自定义'),
        ),
      ),
    ),
    h('div', { class: 'silo-params' },
      paramRow('出口直径', `Φ${s.outletDiameterMm} mm`),
      paramRow('仓筒直径', `Φ${s.cylinderDiameterMm} mm`),
      paramRow('直筒高度', `${s.cylinderHeightMm} mm`),
      paramRow('锥段高度(理论)', `≈ ${hcMm} mm`),
      paramRow('壁面摩擦 μ', `≈ ${w.mu}`),
    ),
    s.note ? h('p', { class: 'mat-note' }, s.note) : null,
    h('div', { class: 'card-actions' },
      h('button', { class: 'btn btn-ghost btn-sm', onClick: () => openEditor(ctx, s) }, icon('file', 14), '编辑'),
      h('button', {
        class: 'btn btn-ghost btn-sm btn-danger-text',
        onClick: () => modal({
          title: '删除仓型方案',
          body: h('p', null, `确定删除「${s.name}」？`),
          actions: [
            { label: '取消', kind: 'ghost' },
            { label: '删除', kind: 'danger', onClick: async (c) => { await ctx.deleteSilo(s.id); toast('已删除', 'success'); c(); renderPage(ctx, ctx.pageRoot); } },
          ],
        }),
      }, icon('trash', 14), '删除'),
      h('button', {
        class: 'btn btn-primary btn-sm',
        onClick: () => { ctx.selection.siloId = s.id; ctx.persistSelection(); ctx.navigate('#/sim'); },
      }, icon('sim', 14), '进入仿真'),
    ),
  );
}

export function renderPage(ctx: AppContext, root: HTMLElement): () => void {
  root.replaceChildren();
  root.append(
    h('div', { class: 'page-head' },
      h('div', null,
        h('h1', { class: 'page-title' }, icon('silo', 22), '仓型方案'),
        h('p', { class: 'page-desc' }, '按锥角（锥壁与水平面夹角）、出口尺寸、仓筒规格与仓壁材质建立方案；方案与物料库均持久化在浏览器 IndexedDB，刷新不丢失。'),
      ),
      h('button', { class: 'btn btn-primary', onClick: () => openEditor(ctx) }, icon('plus', 16), '新建仓型'),
    ),
  );

  const grid = h('div', { class: 'card-grid grid-silos' }, ...ctx.silos.map((s) => siloCard(ctx, s)));

  const wallTable = h('div', { class: 'card' },
    h('h3', { class: 'card-title' }, icon('cube', 18), '仓壁材质摩擦参数表'),
    h('div', { class: 'table-wrap' },
      h('table', { class: 'data-table' },
        h('thead', null, h('tr', null,
          h('th', null, '材质'), h('th', null, '壁面摩擦系数 μ'), h('th', null, '粗糙度'), h('th', null, '工程说明'),
        )),
        h('tbody', null, ...WALL_MATERIALS.map((w) =>
          h('tr', null,
            h('td', null, h('span', { class: 'wall-dot', style: { background: w.color } }), w.name),
            h('td', { class: 'num' }, w.mu.toFixed(2)),
            h('td', { class: 'num' }, w.roughness.toFixed(2)),
            h('td', { class: 'muted' }, w.note),
          ))),
      ),
    ),
  );

  const angleGuide = h('div', { class: 'card info-card' },
    h('h3', null, icon('analysis', 18), '为什么锥角是流型转变的关键'),
    h('ul', { class: 'info-list' },
      h('li', null, 'α 是锥壁与<b>水平面</b>的夹角：α 越大锥壁越接近竖直，壁面对物料的法向支撑越小，物料沿壁下滑越顺畅。'),
      h('li', null, '浅锥（如 45°）+ 粗糙碳钢/混凝土：壁面物料滞留在锥面与仓肩，中心形成快速通道 → <b>漏斗流</b>，并在出口形成料拱。'),
      h('li', null, '陡锥（65°–75°）+ 光滑壁材：整个截面同步下行 → <b>整体流</b>，卸料快、无死区、不易起拱。'),
      h('li', null, '本平台方案对比页会用同一物料、同一出口只改锥角，定量验证这一转变趋势。'),
    ),
  );

  root.append(grid, h('div', { class: 'two-col' }, wallTable, angleGuide));
  return () => {};
}
