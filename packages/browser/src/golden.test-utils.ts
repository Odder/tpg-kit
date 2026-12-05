// What the equivalence and contract tests share: the platform they install (fake-indexeddb, a
// Map-backed localStorage), raw dumps of what got stored, a bit-exact canonical text and its digest,
// and seeded randomness and time.
//
// The digests in *.golden.test.ts are the same cases' recorded outputs, on this same platform with
// these same helpers. So a passing test says: the same calls on the same platform return the same
// values, log the same texts and leave the same bytes in storage.
//
// A digest is SHA-256 over the canonical text, written with the letters a-p for the hex digits 0-f.

import { createHash } from 'node:crypto';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';

type Hash = ReturnType<typeof createHash>;
const letters = (hex: string) => hex.replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[Number.parseInt(c, 16)]);
const finish = (h: Hash) => letters(h.digest('hex'));
export const digest = (text: string): string => finish(createHash('sha256').update(text));

const hex = (u8: Uint8Array) => Array.from(u8, (b) => b.toString(16).padStart(2, '0')).join('');
const bits = (n: number) => {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, n);
  return hex(new Uint8Array(view.buffer));
};

/**
 * A bit-exact, order-keeping text for a value: every number as its IEEE-754 bits, a typed array by
 * its type and bytes, an object in its own key order (an own key holding undefined is written, so
 * `{ lat: undefined }` and `{}` differ), Maps and Sets in their order, an Error by name and message.
 */
export function canon(v: unknown): string {
  if (v === null) return 'null';
  if (v === undefined) return 'undef';
  if (typeof v === 'number') return `n:${bits(v)}`;
  if (typeof v === 'string') return `s:${JSON.stringify(v)}`;
  if (typeof v === 'boolean') return `b:${v}`;
  if (typeof v === 'bigint') return `i:${v}`;
  if (ArrayBuffer.isView(v)) {
    const bytes = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
    return `${v.constructor.name}#${v.byteLength}:${createHash('sha256').update(bytes).digest('hex')}`;
  }
  if (v instanceof ArrayBuffer) return `ArrayBuffer#${v.byteLength}:${createHash('sha256').update(new Uint8Array(v)).digest('hex')}`;
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (v instanceof Map) return `Map{${[...v].map(([k, x]) => `${canon(k)}=>${canon(x)}`).join(',')}}`;
  if (v instanceof Set) return `Set{${[...v].map(canon).join(',')}}`;
  if (v instanceof Date) return `Date(${bits(v.getTime())})`;
  if (v instanceof Error) return `Error(${JSON.stringify(v.name)},${JSON.stringify(v.message)})`;
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .map((k) => `${JSON.stringify(k)}:${canon(o[k])}`)
      .join(',')}}`;
  }
  return `?${typeof v}`;
}

/** mulberry32: a small seeded generator. */
export function rng(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Run `fn` with Math.random seeded and Date.now stepping `step` ms per call from a fixed start, so
 * dataset ids, timestamps and expiries repeat.
 */
export async function seeded<T>(seed: number, step: number, fn: () => Promise<T> | T): Promise<T> {
  const random = Math.random;
  const now = Date.now;
  let clock = 1_700_000_000_000;
  Math.random = rng(seed);
  // fake-indexeddb stamps every event it makes with Date.now(), and how many events exist at a
  // given moment depends on scheduling (a slow first import lets queued ones fire), so its reads
  // see the clock without moving it. Only the code under test steps it.
  Date.now = () => (new Error().stack?.includes('fake-indexeddb') ? clock : (clock += step));
  try {
    return await fn();
  } finally {
    Math.random = random;
    Date.now = now;
  }
}

// ── The platform ────────────────────────────────────────────────────────────

/**
 * localStorage as a Map (insertion-ordered). `failIf` makes
 * setItem throw, as a full quota does.
 */
export class MemoryStorage {
  readonly map = new Map<string, string>();
  constructor(private readonly failIf: (key: string, value: string) => boolean = () => false) {}
  get length(): number {
    return this.map.size;
  }
  key(i: number): string | null {
    return [...this.map.keys()][i] ?? null;
  }
  getItem(k: string): string | null {
    return this.map.has(k) ? (this.map.get(k) as string) : null;
  }
  setItem(k: string, v: string): void {
    const value = String(v);
    if (this.failIf(k, value)) throw new Error('QuotaExceededError');
    this.map.set(k, value);
  }
  removeItem(k: string): void {
    this.map.delete(k);
  }
  clear(): void {
    this.map.clear();
  }
}

type Globals = { indexedDB?: unknown; IDBKeyRange?: unknown; localStorage?: unknown };
const g = globalThis as Globals;

/** Remove every storage global (call before installing, and after each case). */
export function clearPlatform(): void {
  delete g.indexedDB;
  delete g.IDBKeyRange;
  delete g.localStorage;
}

/** A fresh, empty IndexedDB as the global `indexedDB` (and `IDBKeyRange`, which kv.ts reads too). */
export function installIdb(): IDBFactory {
  const factory = new IDBFactory();
  g.indexedDB = factory;
  g.IDBKeyRange = IDBKeyRange;
  return factory;
}

export function installLocal(failIf?: (key: string, value: string) => boolean): MemoryStorage {
  const storage = new MemoryStorage(failIf);
  Object.defineProperty(g, 'localStorage', { configurable: true, writable: true, value: storage });
  return storage;
}

export type Backend = 'idb' | 'local' | 'memory';

export interface Platform {
  backend: Backend;
  factory: IDBFactory | null;
  /** The localStorage every backend but `memory` has (the `idb` platform has both, as a browser does). */
  storage: MemoryStorage | null;
}

/** Install a backend's platform: `idb` = IndexedDB + localStorage, `local` = localStorage only, `memory` = neither. */
export function installPlatform(backend: Backend, failIf?: (key: string, value: string) => boolean): Platform {
  clearPlatform();
  const factory = backend === 'idb' ? installIdb() : null;
  const storage = backend === 'memory' ? null : installLocal(failIf);
  return { backend, factory, storage };
}

/** Every database, its stores (keyPath, autoIncrement, indexes) and records, in key order. */
export async function dumpIdb(factory: IDBFactory | null): Promise<string> {
  if (!factory) return 'no-idb';
  const out: string[] = [];
  const dbs = (await factory.databases()).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  for (const info of dbs) {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = factory.open(info.name as string);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    out.push(`db ${JSON.stringify(info.name)} v${db.version}`);
    for (const name of [...db.objectStoreNames]) {
      const tx = db.transaction(name, 'readonly');
      const store = tx.objectStore(name);
      out.push(`  store ${JSON.stringify(name)} keyPath=${canon(store.keyPath)} auto=${store.autoIncrement} indexes=${canon([...store.indexNames])}`);
      const rows = await new Promise<string[]>((resolve, reject) => {
        const acc: string[] = [];
        const req = store.openCursor();
        req.onsuccess = () => {
          const cur = req.result;
          if (!cur) return resolve(acc);
          acc.push(`    ${canon(cur.key)} = ${canon(cur.value)}`);
          cur.continue();
        };
        req.onerror = () => reject(req.error);
      });
      out.push(...rows);
    }
    db.close();
  }
  return out.join('\n');
}

/** localStorage's entries in insertion order. */
export function dumpLocal(storage: MemoryStorage | null): string {
  if (!storage) return 'no-local';
  return [...storage.map].map(([k, v]) => `${JSON.stringify(k)} = ${JSON.stringify(v)}`).join('\n');
}

/** Everything stored on a platform. */
export async function dumpPlatform(p: Platform): Promise<string> {
  return `${await dumpIdb(p.factory)}\n--\n${dumpLocal(p.storage)}`;
}

/** console.log / info / warn / error calls while `fn` runs, as text (errors by message). */
export async function capturingConsole<T>(fn: () => Promise<T>): Promise<{ value: T; log: string[] }> {
  const log: string[] = [];
  const saved = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  const writer =
    (kind: string) =>
    (...args: unknown[]) => {
      // @tpg-kit/base's perf timers log wall-clock timings (with locale-formatted details): not the
      // code under test, and never the same twice, so their lines are left out.
      if (typeof args[0] === 'string' && args[0].includes('[PERF')) return;
      log.push(`${kind}: ${args.map((a) => (typeof a === 'string' ? a : canon(a))).join(' ')}`);
    };
  console.log = writer('log');
  console.info = writer('info');
  console.warn = writer('warn');
  console.error = writer('error');
  try {
    return { value: await fn(), log };
  } finally {
    Object.assign(console, saved);
  }
}

/** A settled promise's outcome as text: its value, or the error's message. */
export async function outcome(p: Promise<unknown>): Promise<string> {
  try {
    return `ok ${canon(await p)}`;
  } catch (e) {
    return `throws ${e instanceof Error ? `${e.name}: ${e.message}` : canon(e)}`;
  }
}
