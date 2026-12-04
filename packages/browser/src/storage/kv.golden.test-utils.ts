// The kv cases: seeded scripts of kvSet / kvGet / kvRemove / kvGetAll / kvBackend over each backend
// (IndexedDB, the localStorage fallback with a quota that refuses some writes, memory), and what is
// left in storage afterwards. The keys come close to kvGetAll's range bound (prefix + U+FFFF) and the
// values include what the JSON fallback can't keep (typed arrays, Maps, Dates, -0, NaN, undefined,
// a function). golden.test-utils.ts says how the digests were taken.

import { type Backend, canon, clearPlatform, dumpPlatform, installPlatform, outcome, rng } from '../golden.test-utils';

export interface KvModule {
  kvBackend(): Promise<string>;
  kvGet<T>(key: string): Promise<T | null>;
  kvSet(key: string, value: unknown): Promise<boolean>;
  kvRemove(key: string): Promise<void>;
  kvGetAll(prefix: string): Promise<Map<string, unknown>>;
  requestPersistence(): void;
  storageEstimate(): Promise<{ usage: number; quota: number } | null>;
}

/** A fresh copy of the module, imported after the platform is installed (it reads the globals then). */
export type LoadKv = () => Promise<KvModule>;

export const BACKENDS: Backend[] = ['idb', 'local', 'memory'];
export const KV_SEEDS = Array.from({ length: 30 }, (_, i) => 1001 + i * 7);

const KEYS = [
  'a',
  '',
  'p:',
  'p:one',
  'p:two',
  'p:\uFFFE',
  'p:\uFFFF',
  'p:\uFFFFz',
  'p:\uD83D\uDE00',
  'p;x',
  'q:p:',
  'tpg_host:working',
  'tpg_host:a',
  'tpg_dataset:d1',
  'big',
  'big:p:',
  'ü',
  'other',
];
const PREFIXES = ['p:', 'tpg_host:', 'tpg_', '', 'big', 'p:\uFFFF', 'zz'];

function value(r: () => number, depth = 0): unknown {
  const n = Math.floor(r() * 16);
  switch (n) {
    case 0:
      return Math.floor(r() * 1000) - 500;
    case 1:
      return r() * 1e6;
    case 2:
      return 'x'.repeat(Math.floor(r() * 12)) + String.fromCharCode(0x20 + Math.floor(r() * 0x3000));
    case 3:
      return r() < 0.5;
    case 4:
      return null;
    case 5:
      return depth > 2 ? [] : Array.from({ length: Math.floor(r() * 4) }, () => value(r, depth + 1));
    case 6:
      return depth > 2 ? {} : { id: `w${Math.floor(r() * 9)}`, v: value(r, depth + 1), nested: { k: value(r, depth + 1) } };
    case 7:
      return Float64Array.from({ length: Math.floor(r() * 5) }, () => r() * 360 - 180);
    case 8:
      return new Map([['k', value(r, depth + 1)]]);
    case 9:
      return new Date(1_600_000_000_000 + Math.floor(r() * 1e9));
    case 10:
      return -0;
    case 11:
      return Number.NaN;
    case 12:
      return undefined;
    case 13:
      return { lat: undefined, lng: 1.5 };
    case 14:
      return () => 1;
    default:
      return 'x'.repeat(Math.floor(r() * 3000));
  }
}

/** One script on one backend: every result in order, then everything stored. */
export async function kvCase(load: LoadKv, backend: Backend, seed: number): Promise<string> {
  // The quota refuses writes to keys starting with "big" (localStorage only; IndexedDB has room).
  const platform = installPlatform(backend, (k) => k.startsWith('big'));
  try {
    const kv = await load();
    const r = rng(seed);
    const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
    const lines = [`backend ${await kv.kvBackend()}`];
    for (let i = 0; i < 40; i++) {
      const op = Math.floor(r() * 10);
      if (op < 4) {
        const k = pick(KEYS);
        const v = value(r);
        lines.push(`set ${JSON.stringify(k)} ${typeof v === 'function' ? 'fn' : canon(v)} -> ${await outcome(kv.kvSet(k, v))}`);
      } else if (op < 6) {
        const k = pick(KEYS);
        lines.push(`get ${JSON.stringify(k)} -> ${await outcome(kv.kvGet(k))}`);
      } else if (op < 7) {
        const k = pick(KEYS);
        lines.push(`remove ${JSON.stringify(k)} -> ${await outcome(kv.kvRemove(k))}`);
      } else if (op < 9) {
        const p = pick(PREFIXES);
        lines.push(`getAll ${JSON.stringify(p)} -> ${await outcome(kv.kvGetAll(p))}`);
      } else {
        // a few calls in flight at once, as the app makes them
        const k = pick(KEYS);
        const v = value(r);
        const [a, b, c] = await Promise.all([outcome(kv.kvSet(k, v)), outcome(kv.kvGet(k)), outcome(kv.kvGetAll(''))]);
        lines.push(`parallel ${JSON.stringify(k)} -> ${a} | ${b} | ${c}`);
      }
    }
    lines.push(`backend ${await kv.kvBackend()}`);
    lines.push(await dumpPlatform(platform));
    return lines.join('\n');
  } finally {
    clearPlatform();
  }
}

type Nav = { navigator?: unknown };

/** requestPersistence and storageEstimate over navigator.storage as browsers have it (or don't). */
export async function kvNavigatorCase(load: LoadKv): Promise<string> {
  const lines: string[] = [];
  const g = globalThis as Nav;
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const set = (nav: unknown) => Object.defineProperty(globalThis, 'navigator', { value: nav, configurable: true, writable: true });
  const cases: Array<[string, unknown]> = [
    ['no storage', {}],
    ['estimate', { storage: { estimate: async () => ({ usage: 12, quota: 34 }), persist: async () => true } }],
    ['no usage', { storage: { estimate: async () => ({ quota: 34 }) } }],
    [
      'throws',
      {
        storage: {
          estimate: async () => {
            throw new Error('denied');
          },
          persist: async () => {
            throw new Error('denied');
          },
        },
      },
    ],
    ['persist only', { storage: { persist: async () => false } }],
  ];
  try {
    clearPlatform();
    const kv = await load();
    for (const [label, nav] of cases) {
      let persisted = 0;
      const wrapped = nav as { storage?: { persist?: () => Promise<boolean> } };
      if (wrapped.storage?.persist) {
        const inner = wrapped.storage.persist;
        wrapped.storage.persist = () => {
          persisted++;
          return inner();
        };
      }
      set(nav);
      kv.requestPersistence();
      lines.push(`${label}: persist calls ${persisted}, estimate ${await outcome(kv.storageEstimate())}`);
    }
    delete g.navigator;
    kv.requestPersistence();
    lines.push(`undefined navigator: estimate ${await outcome(kv.storageEstimate())}`);
  } finally {
    if (saved) Object.defineProperty(globalThis, 'navigator', saved);
  }
  return lines.join('\n');
}
