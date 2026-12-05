// IndexedDB 持久化：物料库 / 仓型方案 / 助流装置 / 仿真运行记录 / 种子标记
import type { Material, SiloSscheme, AidDevice, RunMetrics } from '../core/types';
import { SEED_MATERIALS, SEED_SILOS, SEED_AIDS } from '../core/seed';

const DB_NAME = 'feed-silo-dem-sim';
const DB_VERSION = 1;
export const STORE = {
  materials: 'materials',
  silos: 'silos',
  aids: 'aids',
  runs: 'runs',
  kv: 'kv',
} as const;

type StoreName = (typeof STORE)[keyof typeof STORE];

class Database {
  private promise: Promise<IDBDatabase> | null = null;

  open(): Promise<IDBDatabase> {
    if (this.promise) return this.promise;
    this.promise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const name of [STORE.materials, STORE.silos, STORE.aids, STORE.runs]) {
          if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE.kv)) db.createObjectStore(STORE.kv);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return this.promise;
  }

  private tx<T>(store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    return this.open().then(
      (db) =>
        new Promise<T>((resolve, reject) => {
          const t = db.transaction(store, mode);
          const req = fn(t.objectStore(store));
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        }),
    );
  }

  async getAll<T>(store: StoreName): Promise<T[]> {
    const res = await this.tx(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>);
    return res ?? [];
  }

  async get<T>(store: StoreName, id: string): Promise<T | undefined> {
    return this.tx(store, 'readonly', (s) => s.get(id) as IDBRequest<T | undefined>);
  }

  async put<T>(store: StoreName, value: T): Promise<void> {
    await this.tx(store, 'readwrite', (s) => s.put(value as never));
  }

  async bulkPut<T>(store: StoreName, values: T[]): Promise<void> {
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const t = db.transaction(store, 'readwrite');
      const s = t.objectStore(store);
      for (const v of values) s.put(v as never);
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  }

  async delete(store: StoreName, id: string): Promise<void> {
    await this.tx(store, 'readwrite', (s) => s.delete(id));
  }

  async getKv<T>(key: string): Promise<T | undefined> {
    return this.tx(STORE.kv, 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>);
  }

  async setKv(key: string, value: unknown): Promise<void> {
    await this.tx(STORE.kv, 'readwrite', (s) => s.put(value, key));
  }

  /** 首次启动写入五种测试物料 + 四个锥角方案 + 默认助流装置 */
  async seed(): Promise<{ materials: Material[]; silos: SiloSscheme[]; aids: AidDevice[] }> {
    const flagged = await this.getKv<boolean>('seeded-v1');
    if (!flagged) {
      await this.bulkPut(STORE.materials, SEED_MATERIALS);
      await this.bulkPut(STORE.silos, SEED_SILOS);
      await this.bulkPut(STORE.aids, SEED_AIDS);
      await this.setKv('seeded-v1', true);
    }
    const [materials, silos, aids] = await Promise.all([
      this.getAll<Material>(STORE.materials),
      this.getAll<SiloSscheme>(STORE.silos),
      this.getAll<AidDevice>(STORE.aids),
    ]);
    // 保证内置数据存在（用户删过内置项时不强制恢复，但首次一定有）
    return { materials, silos, aids };
  }

  async exportAll(): Promise<{ materials: Material[]; silos: SiloSscheme[]; aids: AidDevice[]; runs: RunMetrics[] }> {
    const [materials, silos, aids, runs] = await Promise.all([
      this.getAll<Material>(STORE.materials),
      this.getAll<SiloSscheme>(STORE.silos),
      this.getAll<AidDevice>(STORE.aids),
      this.getAll<RunMetrics>(STORE.runs),
    ]);
    return { materials, silos, aids, runs };
  }
}

export const db = new Database();
