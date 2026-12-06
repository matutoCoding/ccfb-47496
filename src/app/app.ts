import { db, kvGet, kvSet, seedIfNeeded } from '../core/db';
import { DEFAULT_AID, DEFAULT_SILO, materialById } from '../core/data';
import { SimSession } from '../sim/session';
import type {
  AidConfig, ColorMode, MaterialDef, ReportRecord, SiloParams, SiloScheme, TrialResult,
} from '../core/types';

interface Selection {
  materialId?: string;
  silo?: SiloParams;
}

export class App {
  materials: MaterialDef[] = [];
  schemes: SiloScheme[] = [];
  reports: ReportRecord[] = [];
  trials: TrialResult[] = [];

  materialId = 'mat-bran';
  siloDraft: SiloParams = { ...DEFAULT_SILO };
  aid: AidConfig = { ...DEFAULT_AID };
  colorMode: ColorMode = 'layer';
  count = 200_000;

  session: SimSession | null = null;
  sweep: TrialResult[] | null = null;
  aidTrials: TrialResult[] | null = null;
  booted = false;
  bootError: string | null = null;

  private listeners = new Set<() => void>();

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  emit() {
    this.listeners.forEach((fn) => fn());
  }

  material(): MaterialDef {
    return materialById(this.materialId, this.materials);
  }

  async boot() {
    try {
      const seeded = await seedIfNeeded();
      this.materials = seeded.materials;
      this.schemes = seeded.schemes;
      this.reports = await db.reports.list();
      this.trials = await db.trials.list();
      // 恢复最近一次对比/助流试验，供报告页在刷新后仍可引用
      const angle = this.trials.filter((t) => t.kind === 'angle').sort((a, b) => b.createdAt - a.createdAt);
      if (angle.length) this.sweep = angle.slice(0, 5).sort((a, b) => a.silo.alpha - b.silo.alpha);
      const aid = this.trials.filter((t) => t.kind === 'aid').sort((a, b) => b.createdAt - a.createdAt);
      if (aid.length) this.aidTrials = aid.slice(0, 4);

      const sel = await kvGet<Selection>('selection');
      if (sel?.materialId && this.materials.some((m) => m.id === sel.materialId)) {
        this.materialId = sel.materialId;
      }
      if (sel?.silo) this.siloDraft = { ...DEFAULT_SILO, ...sel.silo };

      this.session = await SimSession.create(this.material(), this.siloDraft, this.count);
      this.session.aid = this.aid; // 共享同一配置对象
      this.booted = true;
      this.emit();
    } catch (e) {
      this.bootError = e instanceof Error ? e.message : String(e);
      console.error('[App boot failed]', e);
      this.emit();
    }
  }

  async selectMaterial(id: string) {
    this.materialId = id;
    await kvSet<Selection>('selection', { materialId: id, silo: this.siloDraft });
    this.session?.setMaterial(this.material());
    this.emit();
  }

  async updateSilo(patch: Partial<SiloParams>) {
    Object.assign(this.siloDraft, patch);
    await kvSet<Selection>('selection', { materialId: this.materialId, silo: this.siloDraft });
    this.session?.setSilo(this.siloDraft);
    this.emit();
  }

  applyScheme(s: SiloScheme) {
    const p: SiloParams = {
      alpha: s.alpha, outletD: s.outletD, width: s.width,
      cylHeight: s.cylHeight, wallId: s.wallId,
    };
    void this.updateSilo(p);
  }

  updateAid(patch: Partial<AidConfig>) {
    Object.assign(this.aid, patch);
    this.session?.setAid(patch);
    this.emit();
  }

  setColorMode(m: ColorMode) {
    this.colorMode = m;
    this.session?.setColorMode(m);
    this.emit();
  }

  setCount(n: number) {
    this.count = n;
    this.session?.setCount(n);
    this.emit();
  }

  // ---------- 物料 CRUD ----------
  async saveMaterial(m: MaterialDef) {
    await db.materials.put(m);
    this.materials = await db.materials.list();
    this.emit();
  }
  async deleteMaterial(id: string) {
    await db.materials.remove(id);
    this.materials = await db.materials.list();
    if (this.materialId === id) await this.selectMaterial('mat-bran');
    this.emit();
  }

  // ---------- 仓型方案 CRUD ----------
  async saveScheme(s: SiloScheme) {
    await db.schemes.put(s);
    this.schemes = await db.schemes.list();
    this.emit();
  }
  async deleteScheme(id: string) {
    await db.schemes.remove(id);
    this.schemes = await db.schemes.list();
    this.emit();
  }

  // ---------- 报告 ----------
  async saveReport(r: ReportRecord) {
    await db.reports.put(r);
    this.reports = await db.reports.list();
    this.emit();
  }
  async deleteReport(id: string) {
    await db.reports.remove(id);
    this.reports = await db.reports.list();
    this.emit();
  }

  // ---------- 试验结果 ----------
  async saveTrials(results: TrialResult[]) {
    for (const r of results) await db.trials.put(r);
    this.trials = await db.trials.list();
    this.emit();
  }
  async deleteTrial(id: string) {
    await db.trials.remove(id);
    this.trials = await db.trials.list();
    this.emit();
  }
}

export const app = new App();
