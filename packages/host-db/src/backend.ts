/**
 * Where host records live: one IndexedDB object store, `tpg-host/records`.
 *
 * The one thing the database promises is `transact`: read some records, change
 * them, write them back — as ONE readwrite transaction. IndexedDB runs
 * readwrite transactions whose scopes overlap one at a time, across every tab
 * and connection of the origin (IndexedDB 3.0, "transaction scheduling"), so
 * no tab ever writes back a record another tab changed in between. Everything
 * multi-tab safety needs rests on that.
 *
 * `fn` runs synchronously inside the transaction's get callbacks: awaiting
 * anything in there would let the transaction auto-commit half-done.
 */

export const DELETE = Symbol('delete');
export type Writes = Map<string, unknown | typeof DELETE>;

export interface Backend {
  readonly kind: 'idb' | 'memory';
  read(keys: readonly string[]): Promise<Map<string, unknown>>;
  readAll(): Promise<Map<string, unknown>>;
  /**
   * Read `keys`, let `fn` compute what to write, write it — atomically.
   * `strict` waits for the disk (decisions, migration); ordinary edits use the
   * browser's default, which survives a tab or browser crash anyway.
   */
  transact(keys: readonly string[], fn: (records: Map<string, unknown>) => Writes, opts?: { strict?: boolean }): Promise<void>;
  /** Called when another tab upgrades the database: this connection is closing. */
  onVersionChange(cb: () => void): void;
  close(): void;
}

/**
 * The parts of IndexedDB this file uses, typed structurally, so the package compiles without the
 * DOM. A browser's `indexedDB` fits, and so does fake-indexeddb's `IDBFactory`. The handlers take
 * `never`: the platform's typed event handlers are assignable, and this file never calls them.
 */
type IdbHandler = ((ev: never) => unknown) | null;
interface IdbRequestLike<T> {
  readonly result: T;
  readonly error: unknown;
  onsuccess: IdbHandler;
  onerror: IdbHandler;
}
interface IdbOpenRequestLike extends IdbRequestLike<IdbDatabaseLike> {
  onupgradeneeded: IdbHandler;
  onblocked: IdbHandler;
}
interface IdbCursorLike {
  readonly key: unknown;
  readonly value: unknown;
  continue(): void;
}
interface IdbStoreLike {
  get(key: string): IdbRequestLike<unknown>;
  put(value: unknown, key: string): unknown;
  delete(key: string): unknown;
  openCursor(): IdbRequestLike<IdbCursorLike | null>;
}
interface IdbTransactionLike {
  objectStore(name: string): IdbStoreLike;
  abort(): void;
  readonly error: unknown;
  oncomplete: IdbHandler;
  onerror: IdbHandler;
  onabort: IdbHandler;
}
interface IdbDatabaseLike {
  readonly objectStoreNames: { contains(name: string): boolean };
  createObjectStore(name: string): unknown;
  transaction(store: string, mode: 'readonly' | 'readwrite', options?: { durability?: 'default' | 'strict' | 'relaxed' }): IdbTransactionLike;
  close(): void;
  onversionchange: IdbHandler;
}
export interface IdbFactoryLike {
  open(name: string, version: number): IdbOpenRequestLike;
}

export const DB_NAME = 'tpg-host';
export const STORE = 'records';
const DB_VERSION = 1;

/** True for a transaction that failed because the disk/quota is full. */
export function isQuotaError(e: unknown): boolean {
  const name = (e as { name?: string } | null)?.name;
  return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED';
}

/**
 * Open the database, or null when IndexedDB is unavailable or refuses. `factory` is the
 * platform's IndexedDB: in a browser, pass `globalThis.indexedDB`.
 */
export function openIdbBackend(factory: IdbFactoryLike | undefined): Promise<Backend | null> {
  if (!factory) return Promise.resolve(null);
  return new Promise((resolve) => {
    let req: IdbOpenRequestLike;
    try {
      req = factory.open(DB_NAME, DB_VERSION);
    } catch {
      resolve(null);
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(idbBackend(req.result));
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
}

function idbBackend(db: IdbDatabaseLike): Backend {
  let versionCb: (() => void) | null = null;
  db.onversionchange = () => {
    db.close();
    versionCb?.();
  };

  function read(keys: readonly string[] | null): Promise<Map<string, unknown>> {
    return new Promise((resolve, reject) => {
      const out = new Map<string, unknown>();
      let tx: IdbTransactionLike;
      try {
        tx = db.transaction(STORE, 'readonly');
      } catch (e) {
        reject(e);
        return;
      }
      const store = tx.objectStore(STORE);
      if (keys === null) {
        const req = store.openCursor();
        req.onsuccess = () => {
          const cur = req.result;
          if (!cur) return;
          out.set(String(cur.key), cur.value);
          cur.continue();
        };
      } else {
        for (const key of keys) {
          const req = store.get(key);
          req.onsuccess = () => {
            if (req.result !== undefined) out.set(key, req.result);
          };
        }
      }
      tx.oncomplete = () => resolve(out);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('read aborted'));
    });
  }

  return {
    kind: 'idb',
    read: (keys) => read(keys),
    readAll: () => read(null),
    transact(keys, fn, opts) {
      return new Promise((resolve, reject) => {
        let tx: IdbTransactionLike;
        try {
          tx = db.transaction(STORE, 'readwrite', { durability: opts?.strict ? 'strict' : 'default' });
        } catch (e) {
          reject(e);
          return;
        }
        const store = tx.objectStore(STORE);
        const records = new Map<string, unknown>();
        let pending = keys.length;
        let failed = false;
        const run = () => {
          let writes: Writes;
          try {
            writes = fn(records);
          } catch (e) {
            failed = true;
            try {
              tx.abort();
            } catch {}
            reject(e);
            return;
          }
          for (const [key, value] of writes) {
            if (value === DELETE) store.delete(key);
            else store.put(value, key);
          }
        };
        if (pending === 0) run();
        for (const key of keys) {
          const req = store.get(key);
          req.onsuccess = () => {
            if (req.result !== undefined) records.set(key, req.result);
            if (--pending === 0) run();
          };
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => {
          if (!failed) reject(tx.error);
        };
        tx.onabort = () => {
          if (!failed) reject(tx.error ?? new Error('transaction aborted'));
        };
      });
    },
    onVersionChange(cb) {
      versionCb = cb;
    },
    close() {
      db.close();
    },
  };
}

/**
 * The same contract in memory: for tests (several "tabs" share one `shared`
 * map, and the mutex stands in for IndexedDB's scheduling), and for a browser
 * where IndexedDB is unavailable — then nothing persists and the host tool
 * says so.
 */
export interface MemoryShared {
  data: Map<string, unknown>;
  lock: Promise<void>;
  /** Test hook: make the next transaction fail with this error. */
  failNext?: unknown;
}

export function createMemoryShared(): MemoryShared {
  return { data: new Map(), lock: Promise.resolve() };
}

export function memoryBackend(shared: MemoryShared = createMemoryShared()): Backend {
  const clone = <T>(v: T): T => structuredClone(v);
  return {
    kind: 'memory',
    async read(keys) {
      await shared.lock;
      const out = new Map<string, unknown>();
      for (const k of keys) if (shared.data.has(k)) out.set(k, clone(shared.data.get(k)));
      return out;
    },
    async readAll() {
      await shared.lock;
      return new Map([...shared.data].map(([k, v]) => [k, clone(v)]));
    },
    transact(keys, fn) {
      const run = shared.lock.then(() => {
        if (shared.failNext !== undefined) {
          const e = shared.failNext;
          shared.failNext = undefined;
          throw e;
        }
        const records = new Map<string, unknown>();
        for (const k of keys) if (shared.data.has(k)) records.set(k, clone(shared.data.get(k)));
        const writes = fn(records);
        for (const [k, v] of writes) {
          if (v === DELETE) shared.data.delete(k);
          else shared.data.set(k, clone(v));
        }
      });
      shared.lock = run.catch(() => {});
      return run;
    },
    onVersionChange() {},
    close() {},
  };
}
