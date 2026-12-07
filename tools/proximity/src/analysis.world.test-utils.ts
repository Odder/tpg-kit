// The world the Analysis cases run in: the synthetic data, the stand-ins for what the page reads beside
// its own stores and model, and the platform a case pins. The page reads the stand-ins through its
// test's mocks (analysis.equivalence.test.tsx).
//
// - The settings: km, smart precision, the default map theme (and the default the page scales its sizes
//   by), land-only off, the WASM backend. The distance functions are @tpg-kit/geo's formatters with that
//   format, as the shell's are.
// - The player directory: player-l, player-m, player-n and player-o, with points; any other name is
//   missing. The community CSVs: player-p's (by `getCsv`, a CSV of four points). The CSV editor's
//   files: player-r's spots (four points). The short link: the shortener's answer for any URL. The
//   signed-in token: `token-a`.
// - A location's label is made from its coordinates ("Place 48.9, 2.4").
// - The radius Worker: @tpg-kit/geo's createRadiusHandler (pinned to its recording by its golden test),
//   with no image calls (field tiles as pixels, as a Worker without createImageBitmap answers), each
//   reply on a macrotask of its own, as a Worker's do. The page's client is its own
//   (analysis/radius-client.ts), with the global Worker this one and maplibre-gl's registry one that
//   logs.
// - My Maps: the mock's map of areas (MOCK_AREA_MAP) at its KML export URL; any other map is a 404.
// - The official games: none, so a game's rounds are a 404, unless a case's setup gives a game its
//   rounds (`rounds`), which the site's client then reads as the official API's.
// - The platform: timers with a delay and animation frames are held until `settle` fires them (a zero
//   delay runs as it would), crypto.randomUUID counts, Math.random is seeded, Date.now stands still,
//   the clipboard writes to the log, the console is quiet.
//
// The module imports nothing the equivalence test mocks (the mock's map is loaded when asked for), so the
// mocks can import it.
import { createHash } from 'node:crypto';
import {
  type Coordinate,
  convertDistance as convertIn,
  createRadiusHandler,
  formatDistance as formatIn,
  getDistanceUnitLabel as labelIn,
  kmFromDisplay as kmIn,
  type Point,
  type RadiusRequest,
  type RadiusResponse,
} from '@tpg-kit/geo';
import { createRadiusClient } from '@tpg-kit/maplibre/radius';

export { radiusFieldUrl, radiusTileUrl } from '@tpg-kit/maplibre/radius';
import { worldValue } from './world-value.test-utils';

type Log = (line: string) => void;

const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);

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
export function scatter(seed: number, n: number, box: { lat: [number, number]; lng: [number, number] }, tag: string): Point[] {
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

/** The pickers' datasets, by name: dataset-a has a point 2 km from the target's antipode. */
export const DATASETS: Record<string, Point[]> = {
  'dataset-a': [...scatter(101, 24, EUROPE, 'a'), { lat: -48.84, lng: -177.64, description: 'a spot near the antipode' }],
  'dataset-b': scatter(102, 12, EUROPE, 'b'),
  'dataset-c': scatter(103, 6, WORLD, 'c'),
};

/** The player directory. */
const USERS = ['player-l', 'player-m', 'player-n', 'player-o'].map((name, i) => ({
  discord_id: `mock-user-${name.slice(-1)}`,
  name,
  username: name,
  points: scatter(401 + i, 3 + i, EUROPE, name),
}));
/** A player's points by id (the picker probe's "the requested player"). */
export const userPoints = (id: string): Point[] => USERS.find((x) => x.discord_id === id)?.points.map((p) => ({ ...p })) ?? [];

/** The community CSVs: one, player-p's. */
const COMMUNITY = [{ discord_id: 'mock-csv-p', display_name: 'player-p', point_count: 4, description: '', updated_at: 0 }];
const COMMUNITY_POINTS = scatter(451, 4, EUROPE, 'player-p');
/** The CSV editor's files: one, player-r's spots. */
const FILES = [{ id: 'file-r', name: 'player-r spots', pointCount: 4, modifiedAt: 0 }];
const FILE_POINTS = scatter(461, 4, EUROPE, 'player-r');

// ── the case in play ──

const current: { log: Log; inflight: number; rounds: Record<number, GameRound[]> } = { log: () => {}, inflight: 0, rounds: {} };
export const log: Log = (line) => current.log(line);

/** Count something async the page waits on (a fetch, a lookup) until it settles. */
function track<T>(p: Promise<T>): Promise<T> {
  current.inflight++;
  return p.finally(() => {
    current.inflight--;
  });
}

// ── the settings (@tpg-kit/shell/settings, the widgets' settings service) ──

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
/** The theme the page scales its own sizes by (the settings' default in the recording). */
export const defaultMapTheme = { ...MAP_THEME };

const DEFAULT_SETTINGS = {
  distanceUnit: 'km' as 'km' | 'miles' | 'smoots',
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

// ── the location labels ──

const keyOf = (lat: number, lng: number) => `${lat.toFixed(4)},${lng.toFixed(4)}`;
export function identifyLocationsBatch(coords: Coordinate[]) {
  log(`identifyLocationsBatch ${coords.length}`);
  const out = new Map<string, { countryCode: string; claims: string[]; countryName: string; flag: string; formatted: string }>();
  for (const { lat, lng } of coords)
    out.set(keyOf(lat, lng), { countryCode: '', claims: [], countryName: 'Place', flag: '', formatted: `Place ${lat.toFixed(1)}, ${lng.toFixed(1)}` });
  return track(Promise.resolve(out));
}

// ── the player directory (@tpg-kit/shell/sources) ──

const listed = () => USERS.map(({ points, ...u }) => ({ ...u, pointCount: points.length }));
export function fetchPlayers() {
  log('fetchPlayers');
  return track(Promise.resolve(listed()));
}
export function fetchUserList() {
  log('fetchUserList');
  return track(Promise.resolve(listed()));
}
export function fetchUserPoints(id: string) {
  log(`fetchUserPoints ${id}`);
  return track(Promise.resolve(userPoints(id)));
}
export function findPlayerByName(name: string) {
  log(`findPlayerByName ${name}`);
  const u = listed().find((x) => x.name === name.trim().toLowerCase());
  return track(Promise.resolve(u ?? null));
}
export function fetchPlayerData(id: string) {
  log(`fetchPlayerData ${id}`);
  const u = USERS.find((x) => x.discord_id === id);
  return track(
    u
      ? Promise.resolve({ discord_id: u.discord_id, name: u.name, username: u.username, points: userPoints(id) })
      : Promise.reject(new Error(`no player ${id}`)),
  );
}

// ── the community CSVs (siteApi().community) and the token ──

export const accessToken = () => 'token-a';
export const community = {
  listCsvs(token?: string | null) {
    log(`community.listCsvs ${token}`);
    return track(Promise.resolve(COMMUNITY.map((e) => ({ ...e }))));
  },
  getCsv(id: string, token?: string | null) {
    log(`community.getCsv ${id} ${token}`);
    const csv = ['lat,lng,description', ...COMMUNITY_POINTS.map((p) => `${p.lat},${p.lng},${p.description}`)].join('\n');
    return track(Promise.resolve(id === 'mock-csv-p' ? csv : null));
  },
};

// ── the CSV editor's files (@tpg-kit/browser/datasets, @tpg-kit/shell/sources) ──

export function loadEditorFiles() {
  log('loadEditorFiles');
  return FILES.map((f) => ({ ...f }));
}
export function loadEditorFilePoints(id: string) {
  log(`loadEditorFilePoints ${id}`);
  return track(Promise.resolve(id === 'file-r' ? FILE_POINTS.map((p) => ({ ...p })) : null));
}

// ── the short link (siteApi().shortLinks) ──

export function shortenUrl(url: string): Promise<string> {
  log(`shorten ${url.length} chars, ${digest(url)}`);
  return track(Promise.resolve('https://short.example.invalid/s/abc123'));
}

// ── the radius Worker and MapLibre's protocol registry ──

/** maplibre-gl's protocol registry, as both clients see it: a call is a line. */
export const protocolHost = {
  addProtocol: (name: string) => log(`maplibre.addProtocol ${name}`),
  removeProtocol: (name: string) => log(`maplibre.removeProtocol ${name}`),
};

/** What a request carries, briefly. */
function ask(m: RadiusRequest): string {
  const pts = 'latlng' in m ? ` ${m.latlng.length / 2} points ${digest([...m.latlng])}` : '';
  if (m.op === 'outline') return `${m.id}:outline${pts} ${m.radiusKm} km`;
  if (m.op === 'regions') return `${m.id}:regions${pts} ${m.items.length} items ${digest(m.items)}`;
  if (m.op === 'deadzones') return `${m.id}:deadzones${pts} limit ${m.limit}`;
  if (m.op === 'field') return `${m.id}:field${pts}`;
  return `${m.id}:${m.op} ${m.tileset} ${m.z}/${m.x}/${m.y}`;
}
/** What a reply says, briefly. */
function brief(m: RadiusResponse<unknown>): string {
  if ('outline' in m) return `${m.id}:outline ${JSON.stringify(m.outline)}`;
  if ('deadzones' in m) return `${m.id}:deadzones ${m.deadzones.length} ${digest(m.deadzones)}`;
  if ('field' in m) return `${m.id}:field ${JSON.stringify(m.field)}`;
  if ('error' in m) return `${m.id}:error ${m.error}`;
  return `${m.id}:tile`;
}

/** A Worker running @tpg-kit/geo's radius handler, its replies on macrotasks of their own. */
export class RadiusWorker {
  onmessage: ((e: { data: RadiusResponse<unknown> }) => void) | null = null;
  onerror: ((e: { message?: string }) => void) | null = null;
  private readonly handle = createRadiusHandler((msg) => {
    current.inflight++;
    setTimeout(() => {
      current.inflight--;
      log(`radius → ${brief(msg)}`);
      this.onmessage?.({ data: msg });
    }, 0);
  });
  constructor() {
    log('radius: a Worker is made');
  }
  postMessage(message: RadiusRequest): void {
    log(`radius ← ${ask(message)}`);
    this.handle(message);
  }
  terminate(): void {
    log('radius: the Worker is ended');
  }
}

/** The Workers the tool's client made, and what from: [file, options]. */
export const portWorkers: [string, unknown][] = [];

/** A second client around the Worker stand-in, one for the page, on the logging registry. No test here imports it. */
export const oldRadiusClient = createRadiusClient(protocolHost, () => new RadiusWorker() as unknown as Worker);

// ── My Maps ──

const KML_EXPORT = 'https://www.google.com/maps/d/kml?mid=';
/** A game's rounds on the test site's backend (the Worker's passthrough to the official API). */
const ROUNDS = 'https://api.example.invalid/official/rounds/';
/** A round as the official API lists it. */
export interface GameRound {
  number: number;
  latitude: number;
  longitude: number;
  ongoing: boolean;
  country: string | null;
  start_timestamp: string | null;
  end_timestamp: string | null;
  season: number;
  game: number;
}
/** The mock's map of areas, as a link carries it (MOCK_AREA_MAP's mid; the equivalence test checks it is). */
export const AREA_MID = 'mock-area-1';
async function answer(url: string): Promise<Response> {
  const rounds = url.startsWith(ROUNDS) ? current.rounds[Number(url.slice(ROUNDS.length))] : undefined;
  if (rounds) return new Response(JSON.stringify(rounds), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const { MOCK_AREA_MAP } = await import('@tpg-kit/client/mock');
  const mid = url.startsWith(KML_EXPORT) ? new URL(url).searchParams.get('mid') : null;
  return mid === AREA_MID && mid === MOCK_AREA_MAP.mid
    ? new Response(MOCK_AREA_MAP.kml, { status: 200, headers: { 'Content-Type': 'application/vnd.google-earth.kml+xml' } })
    : new Response('Not found', { status: 404 });
}

// ── the platform ──

const realSetTimeout = globalThis.setTimeout;
const held: { id: object; fn: () => void }[] = [];
const zeroes = new Set<ReturnType<typeof setTimeout>>();
/** Date.now, standing still (the setups' stamps and ids). */
export const NOW = 1_767_225_600_000;

export interface Setup {
  /** Settings other than the defaults. */
  settings?: Partial<typeof DEFAULT_SETTINGS>;
  /** The official games that have rounds, by id. */
  rounds?: Record<number, GameRound[]>;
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
  current.rounds = setup.rounds ?? {};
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
  replace(Date, 'now', () => NOW);

  replace(globalThis, 'fetch', (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    log(`fetch ${url}`);
    return track(answer(url));
  });
  replace(navigator, 'clipboard', {
    writeText: (text: string) => {
      log(`clipboard ${text.length} chars, ${digest(text)}`);
      return Promise.resolve();
    },
  });
  // The tool's client makes its Worker with the global one (what it was made from goes to portWorkers,
  // which only the equivalence test reads).
  replace(
    globalThis,
    'Worker',
    class extends RadiusWorker {
      constructor(url: URL, options: unknown) {
        super();
        portWorkers.push([url.pathname.split('/').pop() ?? '', options]);
      }
    },
  );
  // jsdom scrolls nothing: the router scrolls to the top as it moves, the standings bring a picked row into view.
  replace(window, 'scrollTo', () => {});
  replace(Element.prototype, 'scrollIntoView', () => {});
  for (const level of ['log', 'info', 'debug'] as const) replace(console, level, () => {});
  // The page's own warnings are quiet, and Solid's development diagnostics, which arrive there too, are not.
  const realWarn = console.warn;
  replace(console, 'warn', (...args: unknown[]) => {
    if (/^\[[A-Z_]{8,}\]/.test(String(args[0]))) realWarn(...args);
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

/** Waits until nothing is on its way (a zero-delay timer, a fetch, a Worker's reply), then fires the held timers and frames in turn, until none is left. */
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

/**
 * Fires the timers and frames held right now, each once, and comes back at once: what they start (a
 * request to a Worker) is on its way, and a test can act before its answer.
 */
export function fireHeld(): void {
  for (const h of held.splice(0)) h.fn();
}

/** Waits until nothing is on its way, without firing a held timer: the page as it is before a delay runs out. */
export async function quietly(): Promise<void> {
  for (let guard = 0; guard < 5000; guard++) {
    for (let k = 0; k < 4; k++) await tick();
    if (!zeroes.size && !current.inflight) return;
  }
  throw new Error('the page never went quiet');
}
