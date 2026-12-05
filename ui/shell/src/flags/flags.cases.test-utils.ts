// The flags' equivalence cases: the flags, loaded fresh into a seeded page (a URL, and a
// localStorage that's there, missing, refusing
// to be read, or full), then driven through the same overrides. A case logs what each module answers
// and what it leaves in storage, after loading and after every step, and how often a memo over
// flagEnabled re-ran. The flags start through startFlags, with four flags declared (PINNED_FLAG_NAMES).
//
// The goldens (__fixtures__/flags-goldens.json) hold the recorded logs; flags.equivalence.test.ts
// replays the cases and compares.

import type * as SolidJs from 'solid-js';

/** The four flags the cases declare, in order. */
export const PINNED_FLAG_NAMES = ['fairDraw', 'pairingFormats', 'analysisLinks', 'botHook'] as const;

/** What a case drives: the flags' exports. */
export interface FlagsApi {
  flagEnabled(name: string): boolean;
  setFlagOverride(name: string, on: boolean | null): void;
  flagSnapshot(): Record<string, boolean>;
  parseFlagOverrides(value: string | null): unknown;
}

/** Loads a fresh copy of the module under test (after vi.resetModules), with the case's globals in place. */
export type LoadFlags = () => Promise<FlagsApi>;

export interface FlagsCase {
  name: string;
  /** location.search, or null for no `window` at all. */
  search: string | null;
  /** What localStorage holds under tpg_flags before the load (null: nothing). */
  stored: string | null;
  storage: 'memory' | 'none' | 'throws' | 'full';
  steps: { name: string; on: boolean | null }[];
  /** parseFlagOverrides inputs, asked after the load. */
  parse: (string | null)[];
}

/** mulberry32. */
function rng(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SEARCHES = [
  '',
  '?flags=',
  '?flags=fairDraw',
  '?flags=-fairDraw',
  '?flags=fairDraw,-botHook',
  '?flags=%20fairDraw%20,%20-analysisLinks',
  '?flags=toString',
  '?flags=constructor,-fairDraw',
  '?flags=nope,-alsoNope',
  '?x=1&flags=pairingFormats',
  '?flags=botHook&flags=fairDraw',
  '?flags=,,,',
  '?flags=-',
  '?flags=--fairDraw',
  '?flags=FairDraw',
  '?flags=fairDraw,fairDraw,-fairDraw',
  '?flags=analysisLinks,pairingFormats,botHook',
];
const STORED = [
  null,
  '{"fairDraw":true}',
  '{"fairDraw":"yes"}',
  'not json',
  '[]',
  '[true]',
  '{"unknown":true,"botHook":true}',
  '{"constructor":true}',
  '{"toString":false}',
  '{"botHook":false,"analysisLinks":true}',
  'null',
  '5',
  '"str"',
  '{}',
  '{"__proto__":true,"fairDraw":false}',
];
const TOKENS = ['fairDraw', '-fairDraw', ' botHook ', '-analysisLinks', 'nope', '', ' ', '-', 'toString', 'pairingFormats', 'FAIRDRAW', '--botHook'];

const pick = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T;

/** The seeded cases, plus one for each search, each stored value and each storage kind on its own. */
export function flagsCases(): FlagsCase[] {
  const cases: FlagsCase[] = [];
  SEARCHES.forEach((search, i) => cases.push({ name: `search ${i}`, search, stored: null, storage: 'memory', steps: [], parse: [] }));
  STORED.forEach((stored, i) => cases.push({ name: `stored ${i}`, search: '', stored, storage: 'memory', steps: [], parse: [] }));
  for (const storage of ['none', 'throws', 'full'] as const) {
    cases.push({
      name: `storage ${storage}`,
      search: '?flags=fairDraw',
      stored: null,
      storage,
      steps: [
        { name: 'botHook', on: true },
        { name: 'fairDraw', on: null },
      ],
      parse: [],
    });
  }
  cases.push({ name: 'no window', search: null, stored: '{"fairDraw":true}', storage: 'memory', steps: [{ name: 'fairDraw', on: false }], parse: [null, ''] });
  // A space after the minus: the name is trimmed after it, in the URL and in a parse.
  cases.push({
    name: 'a space after the minus',
    search: '?flags=-%20fairDraw',
    stored: null,
    storage: 'memory',
    steps: [],
    parse: ['- botHook', ' - analysisLinks ,-  pairingFormats', '- '],
  });
  const r = rng(4201);
  for (let i = 0; i < 120; i++) {
    const k = r();
    const storage = k < 0.7 ? 'memory' : k < 0.8 ? 'none' : k < 0.9 ? 'throws' : 'full';
    const steps = Array.from({ length: Math.floor(r() * 7) }, () => ({
      name: pick(r, PINNED_FLAG_NAMES),
      on: pick(r, [true, false, null] as const),
    }));
    const parse = Array.from({ length: Math.floor(r() * 4) }, () =>
      r() < 0.1 ? null : Array.from({ length: Math.floor(r() * 4) }, () => pick(r, TOKENS)).join(','),
    );
    cases.push({ name: `seeded ${i}`, search: r() < 0.08 ? null : pick(r, SEARCHES), stored: pick(r, STORED), storage, steps, parse });
  }
  return cases;
}

type Globals = { window?: unknown; localStorage?: unknown };
const g = globalThis as Globals;

/** The case's localStorage: a Map, and how it misbehaves. */
function installGlobals(c: FlagsCase): Map<string, string> {
  const map = new Map<string, string>();
  if (c.stored !== null) map.set('tpg_flags', c.stored);
  if (c.search === null) delete g.window;
  else g.window = { location: { search: c.search } };
  const storage = {
    getItem: (k: string) => (map.has(k) ? (map.get(k) as string) : null),
    setItem: (k: string, v: string) => {
      if (c.storage === 'full') throw new Error('QuotaExceededError');
      map.set(k, String(v));
    },
    removeItem: (k: string) => void map.delete(k),
  };
  if (c.storage === 'none') delete g.localStorage;
  else if (c.storage === 'throws') {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('SecurityError: blocked');
      },
    });
  } else Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: storage });
  return map;
}

/** Take the case's globals away again. */
export function clearGlobals(): void {
  delete g.window;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: undefined });
  delete g.localStorage;
}

/** Play one case on a freshly loaded module and return its log. */
export async function playFlags(c: FlagsCase, load: LoadFlags, solid: typeof SolidJs): Promise<string[]> {
  const map = installGlobals(c);
  try {
    const api = await load();
    const log: string[] = [];
    const stored = () => JSON.stringify([...map]);
    const state = () => {
      const snapshot = api.flagSnapshot();
      return `snapshot ${JSON.stringify(snapshot)} enabled ${JSON.stringify(PINNED_FLAG_NAMES.map((n) => api.flagEnabled(n)))} stored ${stored()}`;
    };
    let runs = 0;
    let memo: () => boolean = () => false;
    const dispose = solid.createRoot((d) => {
      memo = solid.createMemo(() => {
        runs++;
        return api.flagEnabled('fairDraw');
      });
      return d;
    });
    log.push(`load ${state()} memo ${memo()} runs ${runs}`);
    for (const p of c.parse) log.push(`parse ${JSON.stringify(p)} -> ${JSON.stringify(api.parseFlagOverrides(p))}`);
    for (const step of c.steps) {
      let error = '';
      try {
        api.setFlagOverride(step.name, step.on);
      } catch (e) {
        error = ` threw ${(e as Error).message}`;
      }
      // The flip shows at Solid's next flush: the state and the memo are read after it.
      solid.flush();
      log.push(`set ${step.name} ${step.on}${error} ${state()} memo ${memo()} runs ${runs}`);
    }
    dispose();
    return log;
  } finally {
    clearGlobals();
  }
}
