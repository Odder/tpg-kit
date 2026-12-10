// The world the editor's cases run in: what the CSV editor reads from the site. The page reads it
// through the equivalence test's vi.mocks (editor.mocks.test-utils.ts). The stand-ins:
// - @tpg-kit/shell/tracker: whether the tracker is in this browser, its import's time (a step
//   re-imports it), its age, and initTracker;
// - @tpg-kit/shell/sources: a tracker player's points and rounds (made-up spots for player-a and
//   player-b), and whether the tracker is newer than a sync;
// - @tpg-kit/shell/settings: the map theme and a plain distance format;
// - @tpg-kit/import's identifyLocationsBatch and preloadBoundaries: a made-up country for each place
//   (north of 45° "Northland", NL; else "Southland", SL), every call logged;
// - @tpg-kit/geo-wasm's initWasm: logged.
// What the editor saves is real: @tpg-kit/browser/datasets and its kv layer, over fake-indexeddb
// (installed before they load) and jsdom's localStorage. After every step the cases log what changed
// (`saved`): each IndexedDB record and each localStorage key, in full. Files from the old editor
// (tpg_editor_files) are a case's seed.
//
// The off-site read is the Google Sheet link's: the global fetch, which the page reaches through
// siteFetch() on a Worker site. It's stubbed: every request is logged as it was made (URL and init,
// byte for byte), and the case's sheet answers at its CSV export.
//
// The data is synthetic (D24, D60): made-up spots ("Spot A" …), players player-a and player-b, the
// mock's made-up sheet (MOCK_DATASET_SHEET). Date is frozen by the runner; Math.random is a seeded
// generator per case, so dataset ids and the map's camera nudges come out the same every run.
import type { Point, PointOccurrence } from '@tpg-kit/geo';
// By its file, not '@tpg-kit/import': the tests mock that entry, and a mock's factory reads this world.
import { spotOccurrences } from '../../../packages/import/src/player-link';
import { createSignal } from 'solid-js';
import type { Log } from '../../../tooling/vitest/equiv.test-utils';

/** The mock's sheet (packages/client/src/mock/seed.ts MOCK_DATASET_SHEET), as the editor links it. */
export const SHEET_URL = 'https://docs.google.com/spreadsheets/d/mock-dataset-sheet/edit#gid=0';
/** Where the editor reads it: Google Sheets' CSV export of that tab. */
export const SHEET_EXPORT = 'https://docs.google.com/spreadsheets/d/mock-dataset-sheet/export?format=csv&gid=0';
export const SHEET_TITLE = 'Mock spots';
export const SHEET_CSV = [
  'name,latitude,longitude,note',
  'Spot A,48.8584,2.2945,by the river',
  'Spot B,51.5007,-0.1246,',
  'Spot C,40.6892,-74.0445,on an island',
  'Spot D,-33.8568,151.2153,',
  'Spot E,,,no location yet',
  '',
].join('\r\n');
/** The same sheet after its owner edited it: Spot B renamed, Spot D gone, Spot F new. */
export const SHEET_CSV_EDITED = [
  'name,latitude,longitude,note',
  'Spot A,48.8584,2.2945,by the river',
  'Spot B (bridge),51.5007,-0.1246,',
  'Spot C,40.6892,-74.0445,on an island',
  'Spot E,,,no location yet',
  'Spot F,35.6586,139.7454,a tower',
  '',
].join('\r\n');

export interface Setup {
  /** Where the router starts. */
  url: string;
  /** Is the tracker in this browser? */
  tracker?: 'none' | 'ready';
  /** Files from the old editor (tpg_editor_files), and anything else in localStorage before the page opens. */
  storage?: Record<string, string>;
  /** Math.random's seed (each case its own). */
  seed?: number;
}

export interface World {
  setup: Setup;
  log: Log;
  /** Is the tracker in this browser, and when it was imported: signals, for what renders them. */
  ready: () => boolean;
  meta: () => { importedAt: number } | null;
  /**
   * The same two as they are now, for the stand-ins' functions (as the shell's own read theirs after
   * an await): a function is called from handlers and from effects alike, and Solid warns about a
   * signal read where nothing tracks it.
   */
  now: { ready: boolean; importedAt: number };
  /** The tracker is imported (or re-imported) now: `importedAt` moves on. */
  importTracker(at: number): void;
  /** What the sheet's CSV export answers now (null: the sheet isn't shared). */
  sheet: { csv: string; title: string } | null;
  /** Another host the global fetch answers for (the community Worker), or undefined for none. */
  upstream?: (url: string, init: RequestInit | undefined) => Promise<Response> | undefined;
}

const current: { world: World | null } = { world: null };
const w = (): World => {
  if (!current.world) throw new Error('no case is running');
  return current.world;
};

// ─── the tracker (@tpg-kit/shell/tracker) ───

export const trackerReady = () => w().ready();
export const trackerMeta = () => w().meta();
export const trackerAgeLabel = () => '2 h';
export async function initTracker(): Promise<void> {
  w().log('initTracker');
}

// ─── a tracker player's points (@tpg-kit/shell/sources) ───

const occ = (game: string, season: string, round: string, server: string): PointOccurrence => ({ type: 'tracker', game, season, round, server });

/** Each player's tracker points: made-up spots, some used in made-up rounds. */
export const TRACKER_POINTS: Record<string, Point[]> = {
  'tracker:player-a': [
    { lat: 48.8584, lng: 2.2945, description: 'Spot A', occurrences: [occ('Alpha TPG', '1', '3', 'SERVER-A'), occ('Beta TPG', '1', '1', 'SERVER-B')] },
    { lat: 41.8902, lng: 12.4922, description: 'Spot G', occurrences: [occ('Alpha TPG', '1', '5', 'SERVER-A')] },
    { lat: 52.5163, lng: 13.3777, description: 'Spot H', occurrences: [] },
  ],
  'tracker:player-b': [{ lat: -22.9519, lng: -43.2105, description: 'Spot J', occurrences: [occ('Gamma TPG', '2', '7', 'SERVER-C')] }],
};

export async function linkedPoints(link: { playerId: string }): Promise<Point[] | null> {
  w().log(`linkedPoints ${link.playerId}`);
  if (!w().now.ready) return null;
  return (TRACKER_POINTS[link.playerId] ?? []).map((p) => ({ ...p, occurrences: p.occurrences?.map((o) => ({ ...o })) }));
}
export async function linkedRounds(link: { playerId: string }): Promise<Map<string, PointOccurrence[]> | null> {
  w().log(`linkedRounds ${link.playerId}`);
  if (!w().now.ready) return null;
  return spotOccurrences(TRACKER_POINTS[link.playerId] ?? []);
}
export function trackerNewerThan(syncedAt: number): boolean {
  return w().now.importedAt > syncedAt;
}

// ─── settings (@tpg-kit/shell/settings) ───

const THEME = {
  targetColor: '#ef4444',
  colorA: '#3b82f6',
  colorADerived: '#60a5fa',
  colorB: '#a855f7',
  colorBDerived: '#c084fc',
  colorABDerived: '#22c55e',
  pointSize: 6,
  targetSize: 10,
  highlightSize: 9,
  pointBorders: true,
  targetBorders: true,
  highlightBorders: true,
};
export const mapTheme = () => THEME;
export const formatDistance = (km: number) => `${km.toFixed(1)} km`;

// ─── places (@tpg-kit/import's location identifier) ───

interface Place {
  countryCode: string;
  claims: string[];
  countryName: string;
  flag: string;
  formatted: string;
}
const NORTH: Place = { countryCode: 'NL', claims: ['NL'], countryName: 'Northland', flag: '', formatted: 'Northland' };
const SOUTH: Place = { countryCode: 'SL', claims: ['SL'], countryName: 'Southland', flag: '', formatted: 'Southland' };

export async function identifyLocationsBatch(coords: { lat: number; lng: number }[]): Promise<Map<string, Place | null>> {
  w().log(`identifyLocationsBatch ${coords.length}`);
  const out = new Map<string, Place | null>();
  for (const { lat, lng } of coords) out.set(`${lat.toFixed(4)},${lng.toFixed(4)}`, lat > 45 ? { ...NORTH } : lat < -45 ? null : { ...SOUTH });
  return out;
}
export function preloadBoundaries(): void {
  w().log('preloadBoundaries');
}

// ─── WASM (@tpg-kit/geo-wasm) ───

export async function initWasm(): Promise<boolean> {
  w().log('initWasm');
  return true;
}

// ─── the platform ───

const realSetTimeout = globalThis.setTimeout;
/** Toasts' timers (3.5 s and 7 s) and longer: held until a case lets them run (`later`). */
export const TOAST_DELAY = 3000;
const held: { id: object; delay: number; fn: () => void }[] = [];
const zeroes = new Set<ReturnType<typeof setTimeout>>();

/** mulberry32: a small seeded generator. */
function rng(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Puts the case's world in place, with what jsdom lacks; returns the world and the undo. */
export function install(setup: Setup, log: Log): { world: World; restore: () => void } {
  const restores: (() => void)[] = [];
  const replace = <T extends object>(target: T, key: PropertyKey, value: unknown) => {
    const own = Object.getOwnPropertyDescriptor(target, key);
    Object.defineProperty(target, key, { configurable: true, writable: true, value });
    restores.push(() => (own ? Object.defineProperty(target, key, own) : delete (target as Record<PropertyKey, unknown>)[key]));
  };

  const [ready, setReady] = createSignal(setup.tracker === 'ready');
  const [meta, setMeta] = createSignal<{ importedAt: number } | null>(setup.tracker === 'ready' ? { importedAt: 1 } : null);
  const world: World = {
    setup,
    log,
    ready,
    meta,
    now: { ready: setup.tracker === 'ready', importedAt: setup.tracker === 'ready' ? 1 : 0 },
    importTracker(at) {
      log(`tracker imported at ${at}`);
      world.now = { ready: true, importedAt: at };
      setReady(true);
      setMeta({ importedAt: at });
    },
    sheet: { csv: SHEET_CSV, title: SHEET_TITLE },
  };
  current.world = world;
  restores.push(() => {
    current.world = null;
  });

  // Numbers and dates in en-US and UTC, whatever the machine's locale.
  const pin = (l: Intl.LocalesArgument | undefined) => (l === undefined || (Array.isArray(l) && l.length === 0) ? 'en-US' : l);
  const numberLocale = Number.prototype.toLocaleString;
  replace(Number.prototype, 'toLocaleString', function (this: number, locales?: Intl.LocalesArgument, options?: Intl.NumberFormatOptions) {
    return numberLocale.call(this, pin(locales), options);
  });
  for (const name of ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString'] as const) {
    const original = Date.prototype[name];
    replace(Date.prototype, name, function (this: Date, locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
      return original.call(this, pin(locales), { timeZone: 'UTC', ...options });
    });
  }

  // Ids and the map's nudges: one seeded sequence per case.
  replace(Math, 'random', rng(setup.seed ?? 1));

  // Timers with a delay and animation frames: held (fired by settle). A zero delay runs as it would.
  held.length = 0;
  const realClear = globalThis.clearTimeout;
  replace(globalThis, 'setTimeout', (fn: (...a: unknown[]) => void, delay?: number, ...args: unknown[]) => {
    if (!delay) {
      const id = realSetTimeout(() => {
        zeroes.delete(id);
        fn(...args);
      }, 0);
      zeroes.add(id);
      return id;
    }
    const id = { held: delay };
    held.push({ id, delay, fn: () => fn(...args) });
    return id;
  });
  replace(globalThis, 'clearTimeout', (id: unknown) => {
    const i = held.findIndex((h) => h.id === id);
    if (i >= 0) held.splice(i, 1);
    else {
      zeroes.delete(id as ReturnType<typeof setTimeout>);
      realClear(id as Parameters<typeof clearTimeout>[0]);
    }
  });
  replace(globalThis, 'requestAnimationFrame', (fn: FrameRequestCallback) => {
    const id = { frame: true };
    held.push({ id, delay: 16, fn: () => fn(0) });
    return id;
  });
  replace(globalThis, 'cancelAnimationFrame', (id: unknown) => {
    const i = held.findIndex((h) => h.id === id);
    if (i >= 0) held.splice(i, 1);
  });
  restores.push(() => {
    held.length = 0;
    zeroes.clear();
  });

  // The off-site read: the global fetch, logged as it was asked; the case's sheet at its export.
  replace(globalThis, 'fetch', async (input: unknown, init?: unknown) => {
    const url = String(input);
    log(`fetch ${url} ${JSON.stringify(init ?? null)}`);
    const other = world.upstream?.(url, init as RequestInit | undefined);
    if (other) return other;
    const sheet = world.sheet;
    if (url !== SHEET_EXPORT || !sheet) throw new TypeError('Failed to fetch');
    const file = `${sheet.title} - Sheet1.csv`;
    return new Response(sheet.csv, {
      status: 200,
      headers: { 'Content-Type': 'text/csv', 'Content-Disposition': `attachment; filename="${file}"; filename*=UTF-8''${encodeURIComponent(file)}` },
    });
  });
  // The point layer hands MapLibre its data as object URLs: numbered per case, so the trace is the same every run.
  let blobs = 0;
  replace(URL, 'createObjectURL', () => `blob:editor/${++blobs}`);
  replace(URL, 'revokeObjectURL', () => {});
  // jsdom's File has no text(): read it as the browser does, through a FileReader (the editor reads dropped files so).
  replace(Blob.prototype, 'text', function (this: Blob) {
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () => reject(reader.error);
      reader.readAsText(this);
    });
  });
  // The sheet's "Open the sheet", a point's "Open in Google Maps": logged, never opened.
  replace(window, 'open', (url: string, target?: string, features?: string) => {
    log(`window.open ${url} ${target} ${features}`);
    return null;
  });
  // The editor warns where the parse Worker can't be made (jsdom has none) and when an import fails.
  const warn = console.warn;
  replace(console, 'warn', (...args: unknown[]) => {
    if (typeof args[0] === 'string' && args[0].startsWith('[datasets]'))
      log(
        `console.warn ${args[0]} ${args
          .slice(1)
          .map((a) => (a instanceof Error ? `${a.name}: ${a.message}` : String(a)))
          .join(' ')}`,
      );
    else warn(...args);
  });

  return {
    world,
    restore: () => {
      for (const r of restores.reverse()) r();
    },
  };
}

// ─── what the editor saved ───

const KV_DB = 'tpg-kv';
const KV_STORE = 'kv';
let kvDb: Promise<IDBDatabase> | null = null;

/** The kv layer's database (tpg-kv, store kv), opened as the kv layer opens it. */
function openKv(): Promise<IDBDatabase> {
  kvDb ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(KV_DB, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(KV_STORE)) req.result.createObjectStore(KV_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return kvDb;
}

const done = (req: IDBRequest | IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    if ('oncomplete' in req) {
      req.oncomplete = () => resolve();
      req.onerror = () => reject(req.error);
    } else {
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    }
  });

/** Every record in the kv store, by key. */
async function kvRecords(): Promise<Map<string, unknown>> {
  const db = await openKv();
  const tx = db.transaction(KV_STORE, 'readonly');
  const out = new Map<string, unknown>();
  const cursor = tx.objectStore(KV_STORE).openCursor();
  await new Promise<void>((resolve, reject) => {
    cursor.onsuccess = () => {
      const c = cursor.result;
      if (!c) return resolve();
      out.set(String(c.key), c.value);
      c.continue();
    };
    cursor.onerror = () => reject(cursor.error);
  });
  return out;
}

/** Empties the kv store before a case (the kv layer keeps its connection open across cases). */
export async function clearSaved(): Promise<void> {
  const db = await openKv();
  const tx = db.transaction(KV_STORE, 'readwrite');
  tx.objectStore(KV_STORE).clear();
  await done(tx);
  lastSaved = new Map();
}

/** A record as text: key order kept, typed arrays as their kind and values, numbers as JSON writes them. */
export function savedText(v: unknown): string {
  return JSON.stringify(v, (_k, value) => (ArrayBuffer.isView(value) ? `${value.constructor.name}[${Array.from(value as Float64Array).join(',')}]` : value));
}

let lastSaved = new Map<string, string>();

/** What changed in IndexedDB and localStorage since the last call: one line per record or key, in full. */
export async function savedChanges(): Promise<string[]> {
  const now = new Map<string, string>();
  for (const [k, v] of await kvRecords()) now.set(`idb ${k}`, savedText(v));
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i) as string;
    now.set(`localStorage ${k}`, localStorage.getItem(k) as string);
  }
  const lines: string[] = [];
  for (const k of [...new Set([...lastSaved.keys(), ...now.keys()])].sort()) {
    const before = lastSaved.get(k);
    const after = now.get(k);
    if (before === after) continue;
    lines.push(after === undefined ? `saved: ${k} removed` : `saved: ${k} = ${after}`);
  }
  lastSaved = now;
  return lines;
}

// ─── waiting for the page ───

const tick = () => new Promise<void>((r) => realSetTimeout(r, 0));

/**
 * Waits until the page is quiet: no zero-delay timer on its way, IndexedDB's work done (fake-indexeddb
 * runs on setImmediate, between these ticks), and every held timer shorter than a toast's fired in
 * turn. A toast stays up until `later` (or the next toast) takes it down.
 */
export async function settle(opts: { toasts?: boolean } = {}): Promise<void> {
  for (let guard = 0; guard < 4000; guard++) {
    for (let k = 0; k < 6; k++) await tick();
    if (zeroes.size) continue;
    const i = held.findIndex((h) => opts.toasts || h.delay < TOAST_DELAY);
    if (i >= 0) {
      held.splice(i, 1)[0].fn();
      continue;
    }
    // nothing held: give IndexedDB a while longer, then stop if nothing new turned up
    for (let k = 0; k < 30; k++) await tick();
    if (!zeroes.size && !held.some((h) => opts.toasts || h.delay < TOAST_DELAY)) return;
  }
  throw new Error('the page never settled');
}

/**
 * Waits for what's already on its way (promises, zero-delay timers, IndexedDB) and fires no held
 * timer: the page as it is while a slow request (a held timer, with a latency on the mock's network)
 * hasn't answered.
 */
export async function quiet(): Promise<void> {
  for (let guard = 0; guard < 400; guard++) {
    for (let k = 0; k < 12; k++) await tick();
    if (!zeroes.size) return;
  }
  throw new Error('the page never went quiet');
}

/** Fires the timers held now and none that follow: the requests on their way answer. */
export function release(): void {
  for (const h of held.splice(0)) h.fn();
}
