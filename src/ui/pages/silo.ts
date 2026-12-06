import { app } from '../../app/app';
import { h, card, btn, badge, sliderRow, numberRow, selectRow, textRow, modal, toast, clear } from '../widgets';
import { WALL_MATERIALS, uid } from '../../core/data';
import { buildGeometry } from '../../core/geometry';
import type { SiloParams, SiloScheme, WallMaterialId } from '../../core/types';

/** 生成仓型纵截面 SVG 预览（纯参数 → SVG 字符串） */
export function siloPreviewSVG(s: SiloParams): string {
  const g = buildGeometry(s);
  const W = 380, H = 440, m = 34;
  const kw = (W - 2 * m) / (g.xMax - g.xMin);
  const kh = (H - 2 * m) / (g.yMax - g.yMin);
  const k = Math.min(kw, kh);
  const X = (x: number) => m + (x - g.xMin) * k;
  const Y = (y: number) => H - m - (y - g.yMin) * k;
  const wall = WALL_MATERIALS.find((w) => w.id === s.wallId) ?? WALL_MATERIALS[0];

  const seg = (ax: number, ay: number, bx: number, by: number, color: string, width = 4, dash = '') =>
    `<line x1="${X(ax).toFixed(1)}" y1="${Y(ay).toFixed(1)}" x2="${X(bx).toFixed(1)}" y2="${Y(by).toFixed(1)}" stroke="${color}" stroke-width="${width}" stroke-linecap="round" ${dash ? `stroke-dasharray="${dash}"` : ''}/>`;

  let svg = `<svg viewBox="0 0 ${W} ${H}" class="silo-svg" xmlns="http://www.w3.org/2000/svg">`;
  // 网格底
  svg += `<rect x="0" y="0" width="${W}" height="${H}" rx="12" fill="#0b1220"/>`;
  // 物料填充示意（仓内到 80% 直筒）
  const yFill = g.Hc + s.cylHeight * 0.8;
  const hwAt = (y: number) => (y <= g.Hc ? g.a + (g.B - g.a) * (y / g.Hc) : g.B);
  const fp: string[] = [];
  fp.push(`${X(-g.a).toFixed(1)},${Y(0).toFixed(1)}`);
  for (let y = 0.2; y <= yFill; y += Math.max(0.15, yFill / 12)) {
    fp.push(`${X(-hwAt(y)).toFixed(1)},${Y(y).toFixed(1)}`);
  }
  fp.push(`${X(-hwAt(yFill)).toFixed(1)},${Y(yFill).toFixed(1)}`);
  fp.push(`${X(hwAt(yFill)).toFixed(1)},${Y(yFill).toFixed(1)}`);
  for (let y = yFill - Math.max(0.15, yFill / 12); y > 0; y -= Math.max(0.15, yFill / 12)) {
    fp.push(`${X(hwAt(y)).toFixed(1)},${Y(y).toFixed(1)}`);
  }
  fp.push(`${X(g.a).toFixed(1)},${Y(0).toFixed(1)}`);
  svg += `<polygon points="${fp.join(' ')}" fill="${app.material().accent}" opacity="0.28"/>`;
  // 墙
  for (const w of g.staticWalls) {
    svg += seg(w.ax, w.ay, w.bx, w.by, w.kind === 'main' ? wall.color : '#5b6b85', w.kind === 'main' ? 5 : 3.5);
  }
  // 闸板
  svg += seg(-g.a, 0, g.a, 0, '#f59e0b', 6, '7 4');
  // 锥角弧
  const footX = X(g.a), footY = Y(0);
  const rA = 30;
  const aRad = g.alphaRad;
  const arcEndX = footX + rA * Math.cos(-aRad);
  const arcEndY = footY + rA * Math.sin(-aRad);
  svg += `<path d="M ${footX + rA} ${footY} A ${rA} ${rA} 0 0 ${aRad > Math.PI / 2 ? 1 : 0} ${arcEndX.toFixed(1)} ${arcEndY.toFixed(1)}" fill="none" stroke="#7dd3fc" stroke-width="1.6"/>`;
  const labA = -aRad / 2;
  svg += `<text x="${(footX + (rA + 16) * Math.cos(labA)).toFixed(1)}" y="${(footY + (rA + 16) * Math.sin(labA)).toFixed(1)}" fill="#7dd3fc" font-size="13" font-weight="bold" text-anchor="middle">α=${s.alpha}°</text>`;
  // D 标注
  svg += `<line x1="${X(-g.a)}" y1="${Y(-0.3)}" x2="${X(g.a)}" y2="${Y(-0.3)}" stroke="#e2e8f0" stroke-width="1.2"/>`;
  svg += `<text x="${X(0)}" y="${Y(-0.3) + 16}" fill="#e2e8f0" font-size="12" text-anchor="middle">D=${s.outletD}mm</text>`;
  // 尺寸文字
  svg += `<text x="${X(-g.B) - 6}" y="${Y(g.yConeTop + s.cylHeight / 2)}" fill="#94a3b8" font-size="11" text-anchor="end">直筒 ${s.cylHeight.toFixed(1)}m</text>`;
  svg += `<text x="${X(g.B) + 8}" y="${Y(g.Hc / 2)}" fill="#94a3b8" font-size="11" text-anchor="start">锥高 ${g.Hc.toFixed(2)}m</text>`;
  svg += `</svg>`;
  return svg;
}

export function mountSilo(root: HTMLElement): () => void {
  let local: SiloParams = { ...app.siloDraft };
  let previewHost: HTMLElement;

  const refreshPreview = () => {
    if (previewHost) previewHost.innerHTML = siloPreviewSVG(local);
    const hc = buildGeometry(local).Hc;
    const hcEl = root.querySelector('[data-hc]');
    if (hcEl) hcEl.textContent = `${hc.toFixed(2)} m（tan α × (仓半宽−出口半宽)）`;
  };

  const render = () => {
    clear(root);
    const head = h('div', { class: 'page-head' },
      h('div', {},
        h('h2', { class: 'page-title' }, '仓型设计'),
        h('p', { class: 'page-desc' }, '按锥角（锥壁与水平面夹角，越陡越利于整体流）、出口尺寸、仓壁材质建立仓型；方案保存到 IndexedDB，可在仿真与对比页直接调用。'),
      ),
      btn('💾 保存为方案', () => saveSchemeModal(), { variant: 'primary' }),
    );

    // 左：参数表单
    const formCard = card('仓型参数',
      sliderRow({
        label: '锥角 α（锥壁与水平面夹角）', min: 38, max: 84, step: 1, value: local.alpha, unit: '°',
        onChange: (v) => { local.alpha = v; refreshPreview(); },
        hint: '45° 浅锥易漏斗流/起拱；≥70° 陡锥趋向整体流（对应与竖直方向夹角 90−α）',
      }),
      sliderRow({
        label: '出口尺寸 D', min: 180, max: 700, step: 10, value: local.outletD, unit: 'mm',
        onChange: (v) => { local.outletD = v; refreshPreview(); },
        hint: '出口越大约不易成拱；细湿物料建议 ≥300mm',
      }),
      sliderRow({
        label: '仓体宽度（直径）', min: 1.8, max: 3.6, step: 0.1, value: local.width, unit: 'm',
        format: (v) => `${v.toFixed(1)} m`, onChange: (v) => { local.width = v; refreshPreview(); },
      }),
      sliderRow({
        label: '直筒段高度', min: 1.4, max: 3.4, step: 0.1, value: local.cylHeight, unit: 'm',
        format: (v) => `${v.toFixed(1)} m`, onChange: (v) => { local.cylHeight = v; refreshPreview(); },
      }),
      h('div', { class: 'field' },
        h('label', { class: 'field-label' }, '锥斗高度（自动计算）'),
        h('div', { class: 'auto-value', 'data-hc': '1' }, '—'),
      ),
      selectRow<WallMaterialId>({
        label: '仓壁材质',
        value: local.wallId,
        options: WALL_MATERIALS.map((w) => ({ value: w.id, label: `${w.name}（μw=${w.muW}）` })),
        onChange: (v) => { local.wallId = v; refreshPreview(); },
      }),
      h('div', { class: 'wall-material-list' },
        ...WALL_MATERIALS.map((w) => h('button', {
          class: `wall-mat-item${local.wallId === w.id ? ' active' : ''}`,
          onclick: () => { local.wallId = w.id; render(); },
        },
          h('span', { class: 'wall-swatch', style: { background: w.color } }),
          h('span', { class: 'wall-mat-text' },
            h('strong', {}, w.name),
            h('small', {}, `μw=${w.muW} · ${w.note}`),
          ),
          local.wallId === w.id ? badge('选用', 'green') : null,
        )),
      ),
      h('div', { class: 'form-actions' },
        btn('✅ 应用到卸料仿真', () => {
          void app.updateSilo(local).then(() => toast('仓型参数已应用，仿真世界重建中', 'success'));
          location.hash = '#/sim';
        }, { variant: 'primary' }),
        btn('重置为当前已应用', () => { local = { ...app.siloDraft }; render(); }),
      ),
    );

    // 右：预览
    previewHost = h('div', { class: 'preview-host', html: siloPreviewSVG(local) });
    const previewCard = card('截面预览（纵剖面）', previewHost,
      h('div', { class: 'preview-legend' },
        h('span', {}, h('i', { style: { background: '#94a3b8', display: 'inline-block', width: 14, height: 4, borderRadius: 2, marginRight: 6 } }), '仓壁'),
        h('span', {}, h('i', { style: { background: '#f59e0b', display: 'inline-block', width: 14, height: 4, borderRadius: 2, marginRight: 6 } }), '闸板'),
        h('span', {}, h('i', { style: { background: app.material().accent, opacity: 0.5, display: 'inline-block', width: 14, height: 10, borderRadius: 2, marginRight: 6 } }), '物料示意'),
      ),
    );

    const schemeList = card(`已保存仓型方案（IndexedDB · ${app.schemes.length}）`,
      h('div', { class: 'scheme-grid' }, ...app.schemes.map(schemeCard)),
    );

    root.append(head, h('div', { class: 'two-col' }, formCard, h('div', { class: 'col-stack' }, previewCard)), schemeList);
    refreshPreview();
  };

  function schemeCard(s: SiloScheme): HTMLElement {
    const active = app.siloDraft.alpha === s.alpha && app.siloDraft.outletD === s.outletD && app.siloDraft.wallId === s.wallId;
    return h('article', { class: `scheme-card${active ? ' selected' : ''}` },
      h('div', { class: 'scheme-head' },
        h('h4', {}, s.name),
        s.builtin ? badge('内置', 'blue') : badge('自定义', 'purple'),
      ),
      h('div', { class: 'scheme-params' },
        `α=${s.alpha}°　D=${s.outletD}mm　宽${s.width}m　筒${s.cylHeight}m`,
      ),
      h('div', { class: 'scheme-wall' }, `壁面：${WALL_MATERIALS.find((w) => w.id === s.wallId)?.name ?? s.wallId}`),
      s.remark ? h('p', { class: 'scheme-remark' }, s.remark) : null,
      h('div', { class: 'material-actions' },
        btn('载入表单', () => { local = { alpha: s.alpha, outletD: s.outletD, width: s.width, cylHeight: s.cylHeight, wallId: s.wallId }; render(); toast(`已载入「${s.name}」到表单`, 'info'); }),
        btn('应用并仿真', () => {
          app.applyScheme(s);
          local = { alpha: s.alpha, outletD: s.outletD, width: s.width, cylHeight: s.cylHeight, wallId: s.wallId };
          toast(`方案「${s.name}」已应用`, 'success');
          location.hash = '#/sim';
        }, { variant: 'primary' }),
        btn('删除', () => {
          modal('删除方案', h('div', { class: 'modal-text' }, `确定删除仓型方案「${s.name}」？`), [
            { label: '删除', variant: 'danger', onClick: async () => { await app.deleteScheme(s.id); toast('方案已删除', 'info'); } },
          ]);
        }, { variant: 'danger' }),
      ),
    );
  }

  function saveSchemeModal() {
    const nameInput = textRow({ label: '方案名称', value: '', placeholder: `例如：${local.alpha}°锥+PE衬板改造` });
    const body = h('div', { class: 'form-grid' },
      nameInput,
      h('div', { class: 'modal-text' }, `将保存：α=${local.alpha}°，D=${local.outletD}mm，宽 ${local.width}m，直筒 ${local.cylHeight}m，${WALL_MATERIALS.find((w) => w.id === local.wallId)?.name}`),
    );
    modal('保存仓型方案', body, [
      {
        label: '保存', variant: 'primary',
        onClick: async () => {
          const name = (nameInput.querySelector('input') as HTMLInputElement).value.trim();
          if (!name) { toast('请填写方案名称', 'warn'); return false; }
          const scheme: SiloScheme = {
            id: uid('scheme'), name, ...local, createdAt: Date.now(),
            remark: `α=${local.alpha}° / D=${local.outletD}mm / ${WALL_MATERIALS.find((w) => w.id === local.wallId)?.name}`,
          };
          await app.saveScheme(scheme);
          toast(`方案「${name}」已存入 IndexedDB`, 'success');
          render();
        },
      },
    ]);
  }

  render();
  const unsub = app.subscribe(render);
  return () => unsub();
}
