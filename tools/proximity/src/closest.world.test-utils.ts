// The world the classic Closest cases run in: the synthetic data, the stand-ins for what the page reads
// beside its own stores, and the platform a case pins. The page reads the stand-ins through its test's
// mocks (closest.equivalence.test.tsx).
//
// - The settings: km (or a case's unit), smart precision, the default map theme, land-only off, the
//   WASM backend (the stand-in reads none of it from the user). The distance functions are @tpg-kit/geo's formatters with
//   that format, as the shell's are.
// - The geocoder is ready; a location's label is made from its coordinates ("Place 48.9, 2.4").
// - The player directory (for a `pn=` link): player-l and player-m, with points; any other name is
//   missing. The land seed pool for the strategy: 40 synthetic coordinates.
// - The strategy's Worker: @tpg-kit/strategy's handler on geo-wasm's real kernel, loaded from the
//   module's bytes, on one thread (no pool in jsdom, as a worker without cross-origin isolation falls
//   back); each reply arrives on a macrotask of its own, as a Worker's do. The page's client is its own
//   (closest/strategy-client.ts), with the global Worker this one.
// - My Maps: the mock's map of areas (MOCK_AREA_MAP) at its KML export URL; any other map is a 404.
//   The module imports nothing the equivalence test mocks (it imports this module's stand-ins): the mock's
//   map is loaded when asked for, and the settings' theme is written out.
// - The platform: timers with a delay and animation frames are held until `settle` fires them (a zero
//   delay runs as it would), crypto.randomUUID counts, Math.random is seeded, the console is quiet.
//   What a page copies, and the file it offers for download (its name and text; the link isn't
//   followed), go in the log.
//
// Everything is logged to the case's log as it happens: the stand-ins' calls, the strategy runs and
// replies (their outline), every fetch.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import {
  type Coordinate,
  convertDistance as convertIn,
  formatDistance as formatIn,
  getDistanceUnitLabel as labelIn,
  kmFromDisplay as kmIn,
  type Point,
} from '@tpg-kit/geo';
import { init, wasmComputeStrategy, wasmThreadCount } from '@tpg-kit/geo-wasm';
import { createStrategyClient, createStrategyHandler, type WorkerInput, type WorkerOutput } from '@tpg-kit/strategy';
import { worldValue } from './world-value.test-utils';

type Log = (line: string) => void;

// ── the data (D24: synthetic names, made-up points) ──

/** mulberry32. */
export function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let r = Math.imul(s ^ (s >>> 15), 1 | s);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}
const round = (v: number) => Math.round(v * 1e5) / 1e5;
/** `n` points in a box, from a seed: rounded to five places, each with a description. */
function scatter(seed: number, n: number, box: { lat: [number, number]; lng: [number, number] }, tag: string): Point[] {
  const r = seeded(seed);
  return Array.from({ length: n }, (_, i) => ({
    lat: round(box.lat[0] + r() * (box.lat[1] - box.lat[0])),
    lng: round(box.lng[0] + r() * (box.lng[1] - box.lng[0])),
    description: `${tag} spot ${i + 1}`,
  }));
}
const EUROPE = { lat: [36, 60] as [number, number], lng: [-9, 30] as [number, number] };
const WORLD = { lat: [-50, 65] as [number, number], lng: [-170, 170] as [number, number] };

/** The target the cases type: central Paris. Its antipode is (-48.8566, -177.6478). */
export const TARGET = '48.8566, 2.3522';
export const SECOND_TARGET = '41.9028, 12.4964';
export const LINE_END = '50.8503, 4.3517';

/** Single mode's datasets, by name: dataset-a has a point 2 km from the target's antipode (its zone is 5 km). */
export const DATASETS: Record<string, Point[]> = {
  'dataset-a': [...scatter(101, 24, EUROPE, 'a'), { lat: -48.84, lng: -177.64, description: 'a spot near the antipode' }],
  'dataset-b': scatter(102, 6, WORLD, 'b'),
};

/** Multi mode's players, as the closest store keeps them (tpg_closest_players). */
export const STORED_PLAYERS = JSON.stringify(
  ['player-a', 'player-b', 'player-c', 'player-d'].map((name, i) => ({
    id: `stored-${name}`,
    name,
    importedPoints: scatter(200 + i, 4 + 2 * i, EUROPE, name),
    source: 'csv',
    sourceName: `${name}.csv`,
  })),
);

/** Group mode's teams, as the closest store keeps them (tpg_closest_groups): player-k is disabled. */
export const STORED_GROUPS = JSON.stringify(
  [
    { team: 'team-a', members: ['player-e', 'player-f', 'player-g'] },
    { team: 'team-b', members: ['player-h', 'player-i'] },
    { team: 'team-c', members: ['player-j', 'player-k'] },
  ].map((g, t) => ({
    id: `stored-${g.team}`,
    name: g.team,
    members: g.members.map((name, m) => ({
      id: `stored-${name}`,
      name,
      enabled: name !== 'player-k',
      source: 'csv',
      sourceName: `${name}.csv`,
      points: scatter(300 + 10 * t + m, 3 + m, EUROPE, name),
    })),
  })),
);

/** The player directory a `pn=` link is read against. */
const USERS = [
  { discord_id: 'mock-user-l', name: 'player-l', username: 'player-l', points: scatter(401, 5, EUROPE, 'player-l') },
  { discord_id: 'mock-user-m', name: 'player-m', username: 'player-m', points: scatter(402, 3, EUROPE, 'player-m') },
];

/** The strategy's land seed pool. */
export const SEED_POOL: Coordinate[] = scatter(501, 40, WORLD, 'seed').map(({ lat, lng }) => ({ lat, lng }));

// ── the case in play ──

const current: { log: Log; inflight: number } = { log: () => {}, inflight: 0 };
const log: Log = (line) => current.log(line);

/** Count something async the page waits on (a fetch, a strategy run) until it settles. */
function track<T>(p: Promise<T>): Promise<T> {
  current.inflight++;
  return p.finally(() => {
    current.inflight--;
  });
}

// ── the settings (@tpg-kit/shell/settings, the widgets' settings service) ──

/** A map theme (the recording's default values; the stand-in needs only the same one as the recording). */
const MAP_THEME = {
  targetColor: '#ef4444',
  colorA: '#3b82f6',
  colorADerived: '#22d3ee',
  colorB: '#a855f7',
  colorBDerived: '#ec4899',
  colorABDerived: '#22c55e',
  pointSize: 5,
  targetSize: 10,
  highlightSize: 10,
  pointBorders: true,
  targetBorders: true,
  highlightBorders: true,
};

const DEFAULT_SETTINGS = {
  distanceUnit: 'km' as 'km' | 'miles',
  precisionMode: 'smart' as const,
  landOnlyDerived: false,
  computeBackend: 'wasm' as const,
  mapTheme: MAP_THEME,
};
const [settingsSignal, setSettingsSignal] = worldValue({ ...DEFAULT_SETTINGS });
export const settings = settingsSignal;
export function setSettings(patch: Partial<typeof DEFAULT_SETTINGS>): void {
  log(`setSettings ${JSON.stringify(patch)}`);
  setSettingsSignal((s) => ({ ...s, ...patch }));
}
export const computeBackend = () => settings().computeBackend;
export const landOnlyDerived = () => settings().landOnlyDerived;
export const mapTheme = () => settings().mapTheme;
export const distanceFormat = () => ({ unit: settings().distanceUnit, precision: settings().precisionMode });
export const formatDistance = (km: number) => formatIn(km, distanceFormat());
export const convertDistance = (km: number) => convertIn(km, distanceFormat());
export const kmFromDisplay = (value: number) => kmIn(value, distanceFormat());
export const getDistanceUnitLabel = () => labelIn(distanceFormat());

// ── the geocoder and the location labels ──

export function loadGeocoder(): Promise<boolean> {
  log('loadGeocoder');
  return Promise.resolve(true);
}
/** The geocoder's readiness, as a signal's accessor. */
export const geocoderReady = () => true;
/** @tpg-kit/geocoder's: a Readable. */
export const geocoderReadyReadable = { get: () => true, subscribe: (fn: (v: boolean) => void) => (fn(true), () => {}) };

const keyOf = (lat: number, lng: number) => `${lat.toFixed(4)},${lng.toFixed(4)}`;
export function identifyLocationsBatch(coords: Coordinate[]) {
  log(`identifyLocationsBatch ${coords.length}`);
  const out = new Map<string, { countryCode: string; claims: string[]; countryName: string; flag: string; formatted: string }>();
  for (const { lat, lng } of coords)
    out.set(keyOf(lat, lng), { countryCode: '', claims: [], countryName: 'Place', flag: '', formatted: `Place ${lat.toFixed(1)}, ${lng.toFixed(1)}` });
  return Promise.resolve(out);
}

// ── the player directory ──

export function fetchPlayers() {
  log('fetchPlayers');
  return Promise.resolve(USERS.map(({ points, ...u }) => ({ ...u, pointCount: points.length })));
}
export function findPlayerByName(name: string) {
  log(`findPlayerByName ${name}`);
  const u = USERS.find((x) => x.name === name.trim().toLowerCase());
  return Promise.resolve(u ? { discord_id: u.discord_id, name: u.name, username: u.username, pointCount: u.points.length } : null);
}
export function fetchPlayerData(id: string) {
  log(`fetchPlayerData ${id}`);
  const u = USERS.find((x) => x.discord_id === id);
  return u
    ? Promise.resolve({ discord_id: u.discord_id, name: u.name, username: u.username, points: u.points.map((p) => ({ ...p })) })
    : Promise.reject(new Error(`no player ${id}`));
}
/** A player's points by id, for the picker probe's "the requested player". */
export const userPoints = (id: string): Point[] => USERS.find((x) => x.discord_id === id)?.points.map((p) => ({ ...p })) ?? [];

// ── the land seed pool ──

export function getLandSeedPool(): Promise<Coordinate[]> {
  log('getLandSeedPool');
  return Promise.resolve(SEED_POOL.map((c) => ({ ...c })));
}

// ── the strategy's Worker ──

const WASM = readFileSync(new URL('./wasm/geo_wasm_bg.wasm', pathToFileURL(createRequire(import.meta.url).resolve('@tpg-kit/geo-wasm'))));

/** What a strategy reply says, briefly: "3:fp", "3:done 4 recommendations", "3:error …". */
function brief(m: WorkerOutput): string {
  if (m.type === 'progress') return `${m.requestId}:${m.phase}`;
  if (m.type === 'done') return `${m.requestId}:done ${m.recommendations.length} recommendations`;
  return `${m.requestId}:error ${m.error}`;
}

/** A Worker running @tpg-kit/strategy's handler on geo-wasm's kernel, its replies on macrotasks of their own. */
export class StrategyWorker {
  onmessage: ((e: { data: WorkerOutput }) => void) | null = null;
  onerror: ((e: { message?: string }) => void) | null = null;
  private readonly handle = createStrategyHandler(
    { init: () => init(WASM, { threads: 0 }), computeStrategy: wasmComputeStrategy, threadCount: wasmThreadCount },
    (msg) => {
      const run = () => {
        // Progress lines, one per run of the same kind, keep the log short.
        if (msg.type !== 'progress' || msg.step === 1 || msg.phase === 'refining') log(`strategy → ${brief(msg)}`);
        this.onmessage?.({ data: msg });
      };
      setTimeout(run, 0);
    },
  );
  constructor() {
    log('strategy: a Worker is made');
  }
  postMessage(message: WorkerInput): void {
    log(
      `strategy ← ${message.requestId}: ${message.teams.length} teams, my team ${message.myTeamId}, ${message.algorithm}, ${message.maxIterations} iterations, seed ${message.samplingSeed}`,
    );
    void track(this.handle(message));
  }
}

/** The Workers the tool's client made, and what from: [file, options]. */
export const portWorkers: [string, unknown][] = [];

/** A second client around the Worker stand-in, one for the page. No test here imports it. */
export const oldStrategyClient = createStrategyClient(() => new StrategyWorker());

// ── My Maps ──

const KML_EXPORT = 'https://www.google.com/maps/d/kml?mid=';
/** The mock's map of areas, as a link carries it (MOCK_AREA_MAP's mid; the equivalence test checks it is). */
export const AREA_MID = 'mock-area-1';
/** The mock is loaded when a map is asked for: the equivalence test mocks modules it imports, and their stand-ins come from here. */
async function answer(url: string): Promise<Response> {
  const { MOCK_AREA_MAP } = await import('@tpg-kit/client/mock');
  const mid = url.startsWith(KML_EXPORT) ? new URL(url).searchParams.get('mid') : null;
  return mid === AREA_MID && mid === MOCK_AREA_MAP.mid
    ? new Response(MOCK_AREA_MAP.kml, { status: 200, headers: { 'Content-Type': 'application/vnd.google-earth.kml+xml' } })
    : new Response('Not found', { status: 404 });
}

// ── the platform ──

const realSetTimeout = globalThis.setTimeout;
/** Timers with a delay and animation frames, held until `settle` fires them. */
const held: { id: object; fn: () => void }[] = [];
/** Zero-delay timers on their way. */
const zeroes = new Set<ReturnType<typeof setTimeout>>();

export interface Setup {
  /** Settings other than the defaults. */
  settings?: Partial<typeof DEFAULT_SETTINGS>;
}

/** Install the case's world; `restore` takes it down. */
export function install(setup: Setup, caseLog: Log): { restore: () => void } {
  const restores: (() => void)[] = [];
  // biome-ignore lint/suspicious/noExplicitAny: replacing globals
  const replace = (obj: any, key: string, value: unknown) => {
    const had = Object.getOwnPropertyDescriptor(obj, key);
    Object.defineProperty(obj, key, { configurable: true, writable: true, value });
    restores.push(() => (had ? Object.defineProperty(obj, key, had) : delete obj[key]));
  };
  current.log = caseLog;
  current.inflight = 0;
  setSettingsSignal({ ...DEFAULT_SETTINGS, ...setup.settings });

  held.length = 0;
  zeroes.clear();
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
    held.push({ id, fn: () => fn(...args) });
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
    held.push({ id, fn: () => fn(0) });
    return id;
  });
  replace(globalThis, 'cancelAnimationFrame', (id: unknown) => {
    const i = held.findIndex((h) => h.id === id);
    if (i >= 0) held.splice(i, 1);
  });

  let n = 0;
  replace(crypto, 'randomUUID', () => `uuid-${++n}`);
  replace(Math, 'random', seeded(7));

  replace(globalThis, 'fetch', (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    log(`fetch ${url}`);
    return track(answer(url));
  });
  // The tool's client makes its Worker with the global one (what it was made from goes to portWorkers,
  // which only the equivalence test reads).
  replace(
    globalThis,
    'Worker',
    class extends StrategyWorker {
      constructor(url: URL, options: unknown) {
        super();
        portWorkers.push([url.pathname.split('/').pop() ?? '', options]);
      }
    },
  );
  for (const level of ['log', 'info', 'debug'] as const) replace(console, level, () => {});
  // The page's own warnings are quiet, and Solid's development diagnostics, which arrive there too, are not.
  const realWarn = console.warn;
  replace(console, 'warn', (...args: unknown[]) => {
    if (/^\[[A-Z_]{8,}\]/.test(String(args[0]))) realWarn(...args);
  });
  // jsdom has no clipboard and can't make a download.
  replace(navigator, 'clipboard', {
    writeText: (text: string) => {
      log(`clipboard:\n${text}`);
      return Promise.resolve();
    },
  });
  const texts = new WeakMap<Blob, string>();
  const RealBlob = globalThis.Blob;
  replace(
    globalThis,
    'Blob',
    class extends RealBlob {
      constructor(parts?: BlobPart[], options?: BlobPropertyBag) {
        super(parts, options);
        texts.set(this, (parts ?? []).map(String).join(''));
      }
    },
  );
  const urls = new Map<string, string>();
  replace(URL, 'createObjectURL', (b: Blob) => {
    const url = `blob:closest/${urls.size + 1}`;
    urls.set(url, texts.get(b) ?? '');
    return url;
  });
  replace(URL, 'revokeObjectURL', () => {});
  const realClick = HTMLAnchorElement.prototype.click;
  replace(HTMLAnchorElement.prototype, 'click', function (this: HTMLAnchorElement) {
    if (!this.download) return realClick.call(this);
    log(`download ${this.download}:\n${urls.get(this.href)}`);
  });

  return {
    restore: () => {
      held.length = 0;
      zeroes.clear();
      current.log = () => {};
      for (const r of restores.reverse()) r();
    },
  };
}

const tick = () => new Promise<void>((r) => realSetTimeout(r, 0));

/** Waits until nothing is on its way (a zero-delay timer, a fetch, a strategy run), then fires the held timers and frames in turn, until none is left. */
export async function settle(): Promise<void> {
  for (let guard = 0; guard < 5000; guard++) {
    for (let k = 0; k < 4; k++) await tick();
    if (zeroes.size || current.inflight) continue;
    const next = held.shift();
    if (!next) return;
    next.fn();
  }
  throw new Error('the page never settled');
}

/** A few macrotasks, without firing a held timer: the page as it is before a delay runs out. */
export async function quietly(): Promise<void> {
  for (let k = 0; k < 4; k++) await tick();
}
