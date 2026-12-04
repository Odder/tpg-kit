// The page the stores' equivalence cases run on (settings, aliases, tracker and the player sources:
// *.cases.test-utils.ts). The stores are loaded fresh into a seeded page and driven through the
// steps; a case logs what the page saw after loading and after every step:
//
// - every fetch (method, URL, the init's keys, headers, credentials, body), answered from the case's
//   script in order, each after a latency on the fake clock (1 ms unless the case says; an aborted
//   signal rejects as a browser's fetch does);
// - every console line;
// - localStorage, byte for byte, and every IndexedDB database (fake-indexeddb 6.2.7: each store's keys
//   and values);
// - what the store's exports answer (the case's own `state`), and how often a memo over each re-ran.
//
// The clock is fake (setTimeout, setInterval, Date and performance; Math.random is one seeded
// sequence; IndexedDB's own tasks run on the real
// setImmediate, as fake-indexeddb schedules them), the time zone is UTC and the locale en-US, so the
// logs don't depend on the machine. Digit runs of 12 or more are grouped in fours ("1234_5678_…") in
// every line, so no recorded line holds a long number (D24's sweep).
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { vi } from 'vitest';

/** A scripted answer to the next fetch whose URL matches. */
export type Answer = {
  /** The URL, exactly, or a pattern. */
  url: string | RegExp;
  /** Answer after this many fake ms (default 1: every answer lands on the fake clock, so the order of
   *  requests from parallel chains is the clock's, not a few microtasks'). */
  delay?: number;
} & ({ status?: number; json?: unknown; text?: string; badJson?: true } | { network: true });

export interface PageOptions {
  /** localStorage before loading. */
  stored?: Record<string, string>;
  /** localStorage refuses every write ('full'), throws on every call ('throws'), or works. */
  localStorage?: 'memory' | 'full' | 'throws';
  /** No IndexedDB at all. */
  noIndexedDb?: true;
  /** The fetch script. Past it, a fetch fails as a network error does. */
  answers?: Answer[];
}

/** The clock every case starts at. */
export const T0 = Date.UTC(2030, 2, 14, 12, 0, 0);

const realSetImmediate = globalThis.setImmediate;
const realTurn = () => new Promise<void>((resolve) => realSetImmediate(resolve));

/** Group every run of 12+ digits in fours, so no line holds a long number. */
export function groupDigits(line: string): string {
  return line.replace(/\d{12,}/g, (run) => run.replace(/(\d{4})(?=\d)/g, '$1_'));
}

/** JSON for logs: Maps, Sets and typed arrays spelled out, undefined kept, NaN and infinities named. */
export function show(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) => {
    if (v === undefined) return '(undefined)';
    if (typeof v === 'number' && !Number.isFinite(v)) return `(${v})`;
    if (v instanceof Map) return { '(Map)': [...v.entries()] };
    if (v instanceof Set) return { '(Set)': [...v] };
    if (ArrayBuffer.isView(v)) return { [`(${v.constructor.name})`]: Array.from(v as unknown as ArrayLike<number>) };
    if (v instanceof Error) return `(${v.name}: ${v.message})`;
    if (typeof v === 'function') return '(function)';
    return v;
  });
}

function describeArg(a: unknown): string {
  if (a instanceof Error) return `${a.name}: ${a.message}`;
  if (typeof a === 'string') return a;
  return show(a);
}

/** The page: install it, load the modules under test, then drive them. */
export class Page {
  readonly lines: string[] = [];
  private store = new Map<string, string>();
  private answers: Answer[];
  private globals: [string, PropertyDescriptor | undefined][] = [];

  constructor(private readonly options: PageOptions) {
    this.answers = [...(options.answers ?? [])];
  }

  log(line: string): void {
    this.lines.push(groupDigits(line));
  }

  /** Put the page's globals in place (before loading the modules). */
  install(): void {
    process.env.TZ = 'UTC';
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'], now: T0 });
    // Random ids (a dataset's, a legacy copy's) from one seeded sequence.
    let seed = 20300314;
    vi.spyOn(Math, 'random').mockImplementation(() => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    });
    for (const [k, v] of Object.entries(this.options.stored ?? {})) this.store.set(k, v);
    const mode = this.options.localStorage ?? 'memory';
    const store = this.store;
    const storage = {
      get length() {
        if (mode === 'throws') throw new Error('SecurityError: storage is blocked');
        return store.size;
      },
      key: (i: number) => {
        if (mode === 'throws') throw new Error('SecurityError: storage is blocked');
        return [...store.keys()][i] ?? null;
      },
      getItem: (k: string) => {
        if (mode === 'throws') throw new Error('SecurityError: storage is blocked');
        return store.has(k) ? (store.get(k) as string) : null;
      },
      setItem: (k: string, v: string) => {
        if (mode !== 'memory') throw new Error('QuotaExceededError: storage is full');
        store.set(k, String(v));
      },
      removeItem: (k: string) => {
        if (mode === 'throws') throw new Error('SecurityError: storage is blocked');
        store.delete(k);
      },
      clear: () => store.clear(),
    };
    this.define('localStorage', storage);
    if (this.options.noIndexedDb) {
      this.define('indexedDB', undefined);
    } else {
      this.define('indexedDB', new IDBFactory());
      this.define('IDBKeyRange', IDBKeyRange);
    }
    this.define('fetch', (url: string, init?: RequestInit) => this.fetch(url, init));
    for (const level of ['log', 'info', 'warn', 'error'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => this.log(`console.${level} ${args.map(describeArg).join(' ')}`));
    }
    // en-US wherever the code asks for the default locale.
    const numberToLocale = Number.prototype.toLocaleString;
    vi.spyOn(Number.prototype, 'toLocaleString').mockImplementation(function (
      this: number,
      locales?: Intl.LocalesArgument,
      options?: Intl.NumberFormatOptions,
    ) {
      return numberToLocale.call(this, locales ?? 'en-US', options);
    });
    const dateToLocale = Date.prototype.toLocaleDateString;
    vi.spyOn(Date.prototype, 'toLocaleDateString').mockImplementation(function (
      this: Date,
      locales?: Intl.LocalesArgument,
      options?: Intl.DateTimeFormatOptions,
    ) {
      return dateToLocale.call(this, locales ?? 'en-US', options);
    });
    const Rtf = Intl.RelativeTimeFormat;
    this.define(
      'Intl',
      Object.assign(Object.create(Intl), {
        RelativeTimeFormat: class extends Rtf {
          constructor(locales?: Intl.LocalesArgument, options?: Intl.RelativeTimeFormatOptions) {
            super(locales ?? 'en-US', options);
          }
        },
      }),
    );
  }

  /** Take the page's globals away again. */
  uninstall(): void {
    for (const [name, descriptor] of this.globals.reverse()) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete (globalThis as Record<string, unknown>)[name];
    }
    this.globals = [];
    vi.restoreAllMocks();
    vi.useRealTimers();
  }

  private define(name: string, value: unknown): void {
    this.globals.push([name, Object.getOwnPropertyDescriptor(globalThis, name)]);
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }

  private fetch(url: string, init?: RequestInit): Promise<Response> {
    const keys = init ? Object.keys(init).sort().join(',') : '';
    const headers = init?.headers ? show(init.headers instanceof Headers ? Object.fromEntries(init.headers.entries()) : init.headers) : '-';
    const body = typeof init?.body === 'string' ? init.body : init?.body ? '(body)' : '-';
    this.log(`fetch ${init?.method ?? 'GET'} ${url} init=[${keys}] headers=${headers} credentials=${init?.credentials ?? '-'} body=${body}`);
    const i = this.answers.findIndex((a) => (typeof a.url === 'string' ? a.url === url : a.url.test(url)));
    const answer = i < 0 ? ({ url, network: true } as Answer) : (this.answers.splice(i, 1)[0] as Answer);
    const signal = init?.signal ?? undefined;
    return new Promise<Response>((resolve, reject) => {
      const aborted = () => reject(new DOMException('This operation was aborted', 'AbortError'));
      if (signal?.aborted) return aborted();
      const settle = () => {
        signal?.removeEventListener('abort', onAbort);
        if ('network' in answer) return reject(new TypeError('Failed to fetch'));
        const status = answer.status ?? 200;
        const text = answer.badJson ? '{not json' : (answer.text ?? (answer.json === undefined ? '' : JSON.stringify(answer.json)));
        resolve(new Response(status === 204 ? null : text, { status }));
      };
      const timer = setTimeout(settle, answer.delay ?? 1);
      const onAbort = () => {
        clearTimeout(timer);
        aborted();
      };
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  /** Let everything in flight finish: microtasks, IndexedDB's tasks and zero-delay timers. */
  async settle(turns = 80): Promise<void> {
    for (let i = 0; i < turns; i++) {
      await realTurn();
      await vi.advanceTimersByTimeAsync(0);
    }
  }

  /**
   * Move the fake clock on by `ms`: in 10 ms slices while a timer is pending, settling after each
   * (timers fire in order), and straight to the end once none is.
   */
  async advance(ms: number): Promise<void> {
    const until = Date.now() + ms;
    await this.settle(10);
    while (Date.now() < until) {
      if (vi.getTimerCount() === 0) {
        vi.setSystemTime(until);
        break;
      }
      await vi.advanceTimersByTimeAsync(Math.min(10, until - Date.now()));
      await this.settle(6);
    }
    await this.settle(4);
  }

  /** localStorage, sorted, byte for byte. */
  storageLine(): string {
    return `localStorage ${show([...this.store.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))}`;
  }

  /** Every IndexedDB database: name, version, each store's options, keys and values. */
  async idbLine(): Promise<string> {
    const factory = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
    if (!factory) return 'indexedDB (none)';
    const dbs = (await factory.databases()).sort((a, b) => ((a.name ?? '') < (b.name ?? '') ? -1 : 1));
    const out: unknown[] = [];
    for (const info of dbs) {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = factory.open(info.name as string);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const stores: unknown[] = [];
      for (const name of [...db.objectStoreNames].sort()) {
        const tx = db.transaction(name, 'readonly');
        const os = tx.objectStore(name);
        const read = <T>(r: IDBRequest<T>) =>
          new Promise<T>((resolve, reject) => {
            r.onsuccess = () => resolve(r.result);
            r.onerror = () => reject(r.error);
          });
        const [keys, values] = await Promise.all([read(os.getAllKeys()), read(os.getAll())]);
        stores.push({ name, keyPath: os.keyPath, autoIncrement: os.autoIncrement, indexes: [...os.indexNames], entries: keys.map((k, i) => [k, values[i]]) });
      }
      out.push({ name: info.name, version: db.version, stores });
      db.close();
    }
    return `indexedDB ${show(out)}`;
  }
}

/** Write records into a fake-indexeddb database before the modules load (a store's own format). */
export async function seedIdb(dbName: string, storeName: string, entries: [IDBValidKey, unknown][]): Promise<void> {
  const factory = (globalThis as { indexedDB: IDBFactory }).indexedDB;
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = factory.open(dbName, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(storeName);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    for (const [k, v] of entries) tx.objectStore(storeName).put(v, k);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}
