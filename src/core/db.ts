import type { MaterialDef, ReportRecord, SiloScheme, TrialResult } from './types';
import { SEED_MATERIALS, SEED_SCHEMES } from './data';

const DB_NAME = 'feed-silo-dem-db';
const DB_VERSION = 1;
const STORE = {
  materials: 'materials',
  schemes: 'schemes',
  reports: 'reports',
  trials: 'trials',
  kv: 'kv',
} as const;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE.materials)) {
        db.createObjectStore(STORE.materials, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE.schemes)) {
        db.createObjectStore(STORE.schemes, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE.reports)) {
        db.createObjectStore(STORE.reports, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE.trials)) {
        db.createObjectStore(STORE.trials, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE.kv)) {
        db.createObjectStore(STORE.kv, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(store: string, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = run(t.objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

export async function idbGetAll<T>(store: string): Promise<T[]> {
  return tx<T[]>(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>);
}

export async function idbPut<T>(store: string, value: T): Promise<void> {
  await tx(store, 'readwrite', (s) => s.put(value as unknown as object));
}

export async function idbBulkPut<T>(store: string, values: T[]): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const t = db.transaction(store, 'readwrite');
    const s = t.objectStore(store);
    for (const v of values) s.put(v as unknown as object);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

export async function idbDelete(store: string, id: string): Promise<void> {
  await tx(store, 'readwrite', (s) => s.delete(id));
}

export async function kvGet<T>(key: string): Promise<T | undefined> {
  const row = await tx<{ key: string; value: T } | undefined>(STORE.kv, 'readonly', (s) =>
    s.get(key) as IDBRequest<{ key: string; value: T } | undefined>,
  );
  return row?.value;
}

export async function kvSet<T>(key: string, value: T): Promise<void> {
  await idbPut(STORE.kv, { key, value });
}

/** 首次启动写入内置五种物料与四个仓型方案 */
export async function seedIfNeeded(): Promise<{ materials: MaterialDef[]; schemes: SiloScheme[] }> {
  const seeded = await kvGet<boolean>('seeded-v1');
  let materials = await idbGetAll<MaterialDef>(STORE.materials);
  let schemes = await idbGetAll<SiloScheme>(STORE.schemes);
  if (!seeded) {
    await idbBulkPut(STORE.materials, SEED_MATERIALS);
    await idbBulkPut(STORE.schemes, SEED_SCHEMES);
    await kvSet('seeded-v1', true);
    materials = [...SEED_MATERIALS];
    schemes = [...SEED_SCHEMES];
  }
  // 保证内置数据存在（用户若删过内置项不强制恢复；仅在完全空库时补）
  if (materials.length === 0) {
    await idbBulkPut(STORE.materials, SEED_MATERIALS);
    materials = [...SEED_MATERIALS];
  }
  if (schemes.length === 0) {
    await idbBulkPut(STORE.schemes, SEED_SCHEMES);
    schemes = [...SEED_SCHEMES];
  }
  return { materials, schemes };
}

export const db = {
  materials: {
    list: () => idbGetAll<MaterialDef>(STORE.materials),
    put: (m: MaterialDef) => idbPut(STORE.materials, m),
    remove: (id: string) => idbDelete(STORE.materials, id),
  },
  schemes: {
    list: () => idbGetAll<SiloScheme>(STORE.schemes),
    put: (s: SiloScheme) => idbPut(STORE.schemes, s),
    remove: (id: string) => idbDelete(STORE.schemes, id),
  },
  reports: {
    list: () => idbGetAll<ReportRecord>(STORE.reports),
    put: (r: ReportRecord) => idbPut(STORE.reports, r),
    remove: (id: string) => idbDelete(STORE.reports, id),
  },
  trials: {
    list: () => idbGetAll<TrialResult>(STORE.trials),
    put: (t: TrialResult) => idbPut(STORE.trials, t),
    remove: (id: string) => idbDelete(STORE.trials, id),
  },
};
