/**
 * Cache for Games API reads.
 *
 * The official API has no bulk endpoints, so a single season view fans out one
 * request per round. Caching makes navigating instant and avoids hammering the
 * upstream. Two layers:
 *   - in-memory (this tab's lifetime), synchronous hot path, and
 *   - IndexedDB, so a *fresh* visit (new tab / reload) is instant too.
 *
 * Why IndexedDB and not localStorage: this cache is bulky, fully refetchable
 * data, and the ~5 MB localStorage budget is shared with critical, NON-reclaimable
 * data (host competitions, CSVs, settings). Left in localStorage the cache filled
 * the whole budget and silently starved those saves. IndexedDB has a far larger,
 * separate quota, so historical data can live for days without ever competing.
 *
 * Anything that touches the current round uses a short TTL and is re-fetched;
 * everything else (completed rounds, finished seasons, the game/player lists) is
 * immutable in practice and kept for days. In-flight requests are de-duplicated.
 * If IndexedDB is unavailable (private mode, SSR, tests) it falls back cleanly to
 * the in-memory layer — the cache still works, it just isn't persisted.
 */

interface Entry<T> {
  value: T;
  expires: number;
}

const memory = new Map<string, Entry<unknown>>();
const inflight = new Map<string, Promise<unknown>>();

const DB_NAME = 'tpg-games-cache';
const STORE = 'entries';
/** localStorage keys the cache used before the move — purged on first load. */
const LEGACY_LS_PREFIX = 'tpg_games_cache_';

// ─── IndexedDB wrapper (promise-based, fails soft to memory-only) ─────────────

const hasIDB = typeof indexedDB !== 'undefined';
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

/** Run `fn` inside a transaction, resolving `fallback` on any failure. */
function withStore<R>(mode: IDBTransactionMode, fn: (store: IDBObjectStore, resolve: (r: R) => void) => void, fallback: R): Promise<R> {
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

function idbGet<T>(key: string): Promise<Entry<T> | null> {
  return withStore<Entry<T> | null>(
    'readonly',
    (store, resolve) => {
      const req = store.get(key);
      req.onsuccess = () => resolve((req.result as Entry<T>) ?? null);
      req.onerror = () => resolve(null);
    },
    null,
  );
}

function idbPut<T>(key: string, entry: Entry<T>): Promise<void> {
  return withStore<void>(
    'readwrite',
    (store, resolve) => {
      store.put(entry, key);
      store.transaction.oncomplete = () => resolve();
    },
    undefined,
  );
}

function idbDelete(key: string): Promise<void> {
  return withStore<void>(
    'readwrite',
    (store, resolve) => {
      store.delete(key);
      store.transaction.oncomplete = () => resolve();
    },
    undefined,
  );
}

/** Best-effort housekeeping: drop expired entries. */
function pruneExpired(): Promise<void> {
  const now = Date.now();
  return withStore<void>(
    'readwrite',
    (store, resolve) => {
      const req = store.openCursor();
      req.onsuccess = () => {
        const cur = req.result;
        if (!cur) return;
        const e = cur.value as Entry<unknown> | undefined;
        if (!e || typeof e.expires !== 'number' || e.expires <= now) cur.delete();
        cur.continue();
      };
      store.transaction.oncomplete = () => resolve();
    },
    undefined,
  );
}

// ─── Public cache API ────────────────────────────────────────────────────────

/**
 * Return a cached value for `key`, or run `loader` and cache its result.
 * `ttlMs` controls freshness; current-round reads should use a short TTL.
 * Concurrent calls for the same key (including the async store read) share one
 * promise, so the loader runs at most once.
 */
export function cached<T>(key: string, ttlMs: number, loader: () => Promise<T>): Promise<T> {
  const mem = memory.get(key) as Entry<T> | undefined;
  if (mem && mem.expires > Date.now()) return Promise.resolve(mem.value);

  const existing = inflight.get(key) as Promise<T> | undefined;
  if (existing) return existing;

  const run = (async () => {
    const stored = await idbGet<T>(key);
    if (stored && stored.expires > Date.now()) {
      memory.set(key, stored);
      return stored.value;
    }
    const value = await loader();
    const entry: Entry<T> = { value, expires: Date.now() + ttlMs };
    memory.set(key, entry);
    void idbPut(key, entry); // persist in the background; never block the caller
    return value;
  })().finally(() => inflight.delete(key));

  inflight.set(key, run);
  return run;
}

/** Drop a cache entry (e.g. to force-refresh an ongoing round). */
export function invalidate(key: string): void {
  memory.delete(key);
  inflight.delete(key);
  void idbDelete(key);
}

/** Wipe the entire persisted cache (and this tab's memory copy). */
export function clearGamesCache(): Promise<void> {
  memory.clear();
  return withStore<void>(
    'readwrite',
    (store, resolve) => {
      store.clear();
      store.transaction.oncomplete = () => resolve();
    },
    undefined,
  );
}

/**
 * Reclaim any space the cache still holds in localStorage. The cache now lives in
 * IndexedDB, so this purges the pre-migration `tpg_games_cache_*` keys — it's the
 * hook the host store calls when its OWN localStorage save hits the quota, since
 * those leftover keys are the classic hog. Returns bytes freed.
 */
export function reclaimGamesCacheSpace(_bytesNeeded?: number): number {
  if (typeof localStorage === 'undefined') return 0;
  let freed = 0;
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(LEGACY_LS_PREFIX)) keys.push(k);
    }
    for (const k of keys) {
      const v = localStorage.getItem(k) ?? '';
      freed += (k.length + v.length) * 2;
      localStorage.removeItem(k);
    }
  } catch {
    /* ignore */
  }
  return freed;
}

// One-time on load: reclaim the old localStorage cache (it's superseded by
// IndexedDB now) and prune anything expired. Non-blocking, browser-only.
if (typeof window !== 'undefined') {
  try {
    reclaimGamesCacheSpace();
  } catch {
    /* ignore */
  }
  void pruneExpired();
}

// Common TTLs.
export const TTL = {
  /** Static-ish lists (games, players). */
  long: 30 * 60 * 1000,
  /** Completed rounds / finished seasons — immutable, so keep them for days. */
  permanent: 7 * 24 * 60 * 60 * 1000,
  /** Anything touching the current round. */
  live: 60 * 1000,
};
