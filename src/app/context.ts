// 应用级上下文：IndexedDB 数据、跨页选择、导航、Toast
import { db, STORE } from './db';
import { toast } from './ui';
import type { AidDevice, Material, RunMetrics, SiloSscheme } from '../core/types';

const SEL_KEY = 'feed-silo-selection-v1';

export interface Selection {
  materialId: string;
  siloId: string;
  count: number;
  colorMode: 0 | 1 | 2;
  speedMul: number;
}

export class AppContext {
  materials: Material[] = [];
  silos: SiloSscheme[] = [];
  aids: AidDevice[] = [];
  runs: RunMetrics[] = [];
  selection: Selection = {
    materialId: 'mat-feed-pellet',
    siloId: 'silo-custom-demo',
    count: 200000,
    colorMode: 1,
    speedMul: 1,
  };
  private pageCleanup: (() => void) | null = null;

  constructor(public pageRoot: HTMLElement) {
    try {
      const raw = localStorage.getItem(SEL_KEY);
      if (raw) this.selection = { ...this.selection, ...JSON.parse(raw) };
    } catch { /* ignore */ }
  }

  async init() {
    await db.seed();
    await this.refreshAll();
    // 若记忆的选择已被删除，回退到首个/默认
    if (!this.materials.some((m) => m.id === this.selection.materialId)) this.selection.materialId = this.materials[0]?.id;
    if (!this.silos.some((s) => s.id === this.selection.siloId)) this.selection.siloId = this.silos[0]?.id;
  }

  persistSelection() {
    try { localStorage.setItem(SEL_KEY, JSON.stringify(this.selection)); } catch { /* ignore */ }
  }

  async refreshAll() {
    const [materials, silos, aids, runs] = await Promise.all([
      db.getAll<Material>(STORE.materials),
      db.getAll<SiloSscheme>(STORE.silos),
      db.getAll<AidDevice>(STORE.aids),
      db.getAll<RunMetrics>(STORE.runs),
    ]);
    this.materials = materials.sort((a, b) => a.id.localeCompare(b.id));
    this.silos = silos.sort((a, b) => a.createdAt - b.createdAt);
    this.aids = aids.sort((a, b) => a.id.localeCompare(b.id));
    this.runs = runs.sort((a, b) => b.createdAt - a.createdAt);
  }

  async saveRun(run: RunMetrics) {
    await db.put(STORE.runs, run);
    this.runs = await db.getAll<RunMetrics>(STORE.runs).then((r) => r.sort((a, b) => b.createdAt - a.createdAt));
  }

  async putMaterial(m: Material) { await db.put(STORE.materials, m); await this.refreshAll(); }
  async deleteMaterial(id: string) { await db.delete(STORE.materials, id); await this.refreshAll(); }
  async putSilo(s: SiloSscheme) { await db.put(STORE.silos, s); await this.refreshAll(); }
  async deleteSilo(id: string) { await db.delete(STORE.silos, id); await this.refreshAll(); }
  async putAid(a: AidDevice) { await db.put(STORE.aids, a); await this.refreshAll(); }
  async deleteAid(id: string) { await db.delete(STORE.aids, id); await this.refreshAll(); }
  async deleteRun(id: string) { await db.delete(STORE.runs, id); await this.refreshAll(); }

  navigate(hash: string) {
    if (location.hash === hash) window.dispatchEvent(new HashChangeEvent('hashchange'));
    else location.hash = hash;
  }

  toast = toast;

  setPageCleanup(fn: (() => void) | null) {
    if (this.pageCleanup) { try { this.pageCleanup(); } catch (e) { console.error(e); } }
    this.pageCleanup = fn;
  }
}
