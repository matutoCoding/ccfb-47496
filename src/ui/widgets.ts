// 极简 DOM 构建与通用 UI 组件（无框架）

export type Child = Node | string | number | false | null | undefined;

type Attrs = Record<string, unknown>;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Attrs | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class' || k === 'className') el.className = String(v);
      else if (k === 'text') el.textContent = String(v);
      else if (k === 'html') el.innerHTML = String(v);
      else if (k === 'style' && typeof v === 'object') {
        Object.assign(el.style, v as CSSStyleDeclaration);
      } else if (k.startsWith('on') && typeof v === 'function') {
        el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
      } else if (k === 'dataset' && typeof v === 'object') {
        Object.assign(el.dataset, v as Record<string, string>);
      } else {
        el.setAttribute(k, String(v));
      }
    }
  }
  for (const c of children) {
    if (c === false || c === null || c === undefined) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function clear(el: HTMLElement) {
  while (el.firstChild) el.removeChild(el.firstChild);
}

export function card(title: string | HTMLElement, ...body: Child[]): HTMLElement {
  const head = h('div', { class: 'card-head' },
    typeof title === 'string' ? h('h3', { class: 'card-title' }, title) : title,
  );
  return h('section', { class: 'card' }, head, h('div', { class: 'card-body' }, ...body));
}

export function btn(
  label: string,
  onClick: () => void,
  opts: { variant?: 'primary' | 'ghost' | 'danger' | 'success' | 'warn'; disabled?: boolean; title?: string; icon?: string } = {},
): HTMLButtonElement {
  return h('button', {
    class: `btn btn-${opts.variant ?? 'ghost'}`,
    disabled: opts.disabled,
    title: opts.title,
    onclick: () => { if (!opts.disabled) onClick(); },
  }, opts.icon ? h('span', { class: 'btn-icon' }, opts.icon) : null, label);
}

export function badge(text: string, tone: 'gray' | 'blue' | 'green' | 'amber' | 'red' | 'purple' = 'gray'): HTMLElement {
  return h('span', { class: `badge badge-${tone}` }, text);
}

export interface SliderOpts {
  label: string;
  min: number; max: number; step: number;
  value: number;
  unit?: string;
  format?: (v: number) => string;
  onChange: (v: number) => void;
  hint?: string;
  disabled?: boolean;
}

export function sliderRow(o: SliderOpts): HTMLElement {
  const val = h('span', { class: 'slider-val' }, o.format ? o.format(o.value) : `${o.value}${o.unit ?? ''}`);
  const input = h('input', {
    type: 'range', min: o.min, max: o.max, step: o.step, value: o.value,
    disabled: o.disabled,
    oninput: (e: Event) => {
      const v = Number((e.target as HTMLInputElement).value);
      val.textContent = o.format ? o.format(v) : `${v}${o.unit ?? ''}`;
      o.onChange(v);
    },
  }) as HTMLInputElement;
  return h('div', { class: `field${o.disabled ? ' field-disabled' : ''}` },
    h('div', { class: 'field-label-row' }, h('label', {}, o.label), val),
    input,
    o.hint ? h('div', { class: 'field-hint' }, o.hint) : null,
  );
}

export interface SelectOpts<T extends string> {
  label?: string;
  value: T;
  options: { value: T; label: string; hint?: string }[];
  onChange: (v: T) => void;
}

export function selectRow<T extends string>(o: SelectOpts<T>): HTMLElement {
  const sel = h('select', {
    class: 'select',
    onchange: (e: Event) => o.onChange((e.target as HTMLSelectElement).value as T),
  }, ...o.options.map((op) => h('option', { value: op.value, selected: op.value === o.value }, op.label)));
  const wrap = h('div', { class: 'field' },
    o.label ? h('label', { class: 'field-label' }, o.label) : null,
    sel,
  );
  return wrap;
}

export function numberRow(o: {
  label: string; value: number; min: number; max: number; step?: number; unit?: string;
  onChange: (v: number) => void;
}): HTMLElement {
  const input = h('input', {
    type: 'number', class: 'input', min: o.min, max: o.max, step: o.step ?? 1, value: o.value,
    onchange: (e: Event) => {
      const v = Number((e.target as HTMLInputElement).value);
      if (Number.isFinite(v)) o.onChange(v);
    },
  }) as HTMLInputElement;
  return h('div', { class: 'field' },
    h('label', { class: 'field-label' }, `${o.label}${o.unit ? ` (${o.unit})` : ''}`),
    input,
  );
}

export function textRow(o: { label: string; value: string; placeholder?: string; onChange?: (v: string) => void }): HTMLElement {
  const input = h('input', {
    type: 'text', class: 'input', value: o.value, placeholder: o.placeholder ?? '',
    oninput: (e: Event) => o.onChange?.((e.target as HTMLInputElement).value),
  });
  return h('div', { class: 'field' }, h('label', { class: 'field-label' }, o.label), input);
}

export function toggleRow(o: { label: string; checked: boolean; hint?: string; onChange: (v: boolean) => void }): HTMLElement {
  const cb = h('input', { type: 'checkbox', class: 'switch', checked: o.checked,
    onchange: (e: Event) => o.onChange((e.target as HTMLInputElement).checked) }) as HTMLInputElement;
  const wrap = h('div', { class: 'field toggle-field' },
    h('label', { class: 'toggle-label' }, cb, h('span', {}, o.label)),
    o.hint ? h('div', { class: 'field-hint' }, o.hint) : null,
  );
  (wrap as unknown as { checkbox: HTMLInputElement }).checkbox = cb;
  return wrap;
}

// ---------- Toast ----------
let toastRoot: HTMLElement | null = null;
function ensureToastRoot(): HTMLElement {
  if (!toastRoot) {
    toastRoot = h('div', { class: 'toast-root' });
    document.body.append(toastRoot);
  }
  return toastRoot;
}

export function toast(msg: string, tone: 'info' | 'success' | 'warn' | 'error' = 'info', ms = 3200) {
  const root = ensureToastRoot();
  const t = h('div', { class: `toast toast-${tone}` }, msg);
  root.append(t);
  setTimeout(() => {
    t.classList.add('toast-out');
    setTimeout(() => t.remove(), 300);
  }, ms);
}

// ---------- 简单模态 ----------
export function modal(title: string, body: HTMLElement, actions: { label: string; variant?: 'primary' | 'ghost' | 'danger'; onClick: () => boolean | void | Promise<boolean | void> }[] = []): () => void {
  const overlay = h('div', { class: 'modal-overlay' });
  const close = () => overlay.remove();
  const foot = h('div', { class: 'modal-foot' },
    ...actions.map((a) => btn(a.label, () => {
      void (async () => {
        const r = a.onClick();
        const ok = r instanceof Promise ? await r : r;
        if (ok !== false) close();
      })();
    }, { variant: a.variant ?? 'ghost' })),
    btn('取消', close),
  );
  const box = h('div', { class: 'modal-box' },
    h('div', { class: 'modal-head' }, h('h3', {}, title), btn('✕', close, { variant: 'ghost' })),
    h('div', { class: 'modal-body' }, body),
    foot,
  );
  overlay.append(box);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
  document.body.append(overlay);
  return close;
}

export function fmt(n: number, digits = 0): string {
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('zh-CN', { maximumFractionDigits: digits, minimumFractionDigits: digits });
}
