/**
 * Fail-soft IndexedDB key-value store.
 *
 * Why: localStorage's ~5 MB budget is shared by every feature, so bulky data
 * (host competitions with full round history) can starve everything else and
 * hit a hard save-failure cliff. IndexedDB has a per-origin quota measured in
 * gigabytes and stores structured values per record, so one big feature can't
 * exhaust the browser's storage for the rest.
 *
 * Degradation ladder (mirrors src/lib/games/cache.ts):
 *   IndexedDB → localStorage (JSON, same key names) → in-memory Map.
 * The fallback keeps the app fully functional in private windows and tests;
 * it just re-inherits localStorage's size limits there.
 *
 * Values must be structured-cloneable plain data (no proxies/functions).
 * `set` resolves `true` only after the transaction commits — callers use it
 * to surface "your changes are NOT being saved" when the quota is hit.
 */

const DB_NAME = 'tpg-kv';
const STORE = 'kv';

export type KvBackend = 'idb' | 'local' | 'memory';

const hasIDB = typeof indexedDB !== 'undefined';
const hasLocal = typeof localStorage !== 'undefined';

/** Last-resort store so headless/test environments behave like a browser tab. */
const memory = new Map<string, unknown>();

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (!hasIDB) return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(DB_NAME, 1);
    } catch {
      resolve(null);
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
  return dbPromise;
}

/** Run `fn` in a transaction; resolve `fallback` if IDB is unusable or errors. */
function withStore<R>(mode: IDBTransactionMode, fn: (store: IDBObjectStore, done: (r: R) => void) => void, fallback: R): Promise<R> {
  return openDb().then((db) => {
    if (!db) return fallback;
    return new Promise<R>((resolve) => {
      try {
        const tx = db.transaction(STORE, mode);
        let settled = false;
        const done = (r: R) => {
          if (!settled) {
            settled = true;
            resolve(r);
          }
        };
        tx.onerror = () => done(fallback);
        tx.onabort = () => done(fallback);
        fn(tx.objectStore(STORE), done);
      } catch {
        resolve(fallback);
      }
    });
  });
}

/** Which layer reads/writes actually land in right now. */
export async function kvBackend(): Promise<KvBackend> {
  if (await openDb()) return 'idb';
  return hasLocal ? 'local' : 'memory';
}

export async function kvGet<T>(key: string): Promise<T | null> {
  const db = await openDb();
  if (db) {
    return withStore<T | null>(
      'readonly',
      (store, done) => {
        const req = store.get(key);
        req.onsuccess = () => done((req.result as T) ?? null);
        req.onerror = () => done(null);
      },
      null,
    );
  }
  if (hasLocal) {
    try {
      const raw = localStorage.getItem(key);
      return raw == null ? null : (JSON.parse(raw) as T);
    } catch {
      return null;
    }
  }
  return memory.has(key) ? (memory.get(key) as T) : null;
}

/** Write a value. Resolves `true` once durably stored, `false` on any failure. */
export async function kvSet(key: string, value: unknown): Promise<boolean> {
  const db = await openDb();
  if (db) {
    return withStore<boolean>(
      'readwrite',
      (store, done) => {
        store.put(value, key);
        store.transaction.oncomplete = () => done(true);
      },
      false,
    );
  }
  if (hasLocal) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  }
  memory.set(key, value);
  return true;
}

export async function kvRemove(key: string): Promise<void> {
  const db = await openDb();
  if (db) {
    return withStore<void>(
      'readwrite',
      (store, done) => {
        store.delete(key);
        store.transaction.oncomplete = () => done();
      },
      undefined,
    );
  }
  if (hasLocal) {
    try {
      localStorage.removeItem(key);
    } catch {}
    return;
  }
  memory.delete(key);
}

/** All entries whose key starts with `prefix`, in one transaction. */
export async function kvGetAll(prefix: string): Promise<Map<string, unknown>> {
  const db = await openDb();
  if (db) {
    return withStore<Map<string, unknown>>(
      'readonly',
      (store, done) => {
        const range = IDBKeyRange.bound(prefix, prefix + '￿');
        const result = new Map<string, unknown>();
        const req = store.openCursor(range);
        req.onsuccess = () => {
          const cur = req.result;
          if (!cur) {
            done(result);
            return;
          }
          result.set(String(cur.key), cur.value);
          cur.continue();
        };
        req.onerror = () => done(result);
      },
      new Map(),
    );
  }
  const result = new Map<string, unknown>();
  if (hasLocal) {
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || !k.startsWith(prefix)) continue;
        try {
          result.set(k, JSON.parse(localStorage.getItem(k) ?? 'null'));
        } catch {}
      }
    } catch {}
    return result;
  }
  for (const [k, v] of memory) if (k.startsWith(prefix)) result.set(k, v);
  return result;
}

/**
 * Ask the browser not to evict this origin's storage under disk pressure.
 * Best-effort: browsers may ignore it or grant silently. Safe to call often.
 */
export function requestPersistence(): void {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      void navigator.storage.persist().catch(() => {});
    }
  } catch {}
}

/** Total origin usage/quota as reported by the browser, or null if unsupported. */
export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.estimate) return null;
    const est = await navigator.storage.estimate();
    if (est.usage == null || est.quota == null) return null;
    return { usage: est.usage, quota: est.quota };
  } catch {
    return null;
  }
}
