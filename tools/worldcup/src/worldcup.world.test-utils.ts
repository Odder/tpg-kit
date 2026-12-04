// The world the World Cup page's equivalence cases run in: what the page reads from the site (the
// settings, the tracker store, the player data source, the WASM start-up, the land seed pool, the
// cup's data) as stand-ins over the case's world, and a Worker that runs @tpg-kit/worldcup's handler
// on this thread.
//
// The page reads the stand-ins through worldcup.equivalence.test.tsx's mocks of
// @tpg-kit/shell/settings, /tracker, /sources and /api, @tpg-kit/geo-wasm's initWasm and
// @tpg-kit/targets' getLandSeedPoolOfSize. What the stand-ins stand for is pinned elsewhere: the
// settings and the tracker store in ui/shell, the land pool in @tpg-kit/targets, the client's reads
// in @tpg-kit/client. The World Cup engine is @tpg-kit/worldcup, pinned by its own goldens.
//
// The page's compute Worker is InThreadWorker: createWorldCupHandler on this thread, every message
// structured-cloned and delivered on a later macrotask, as a Worker's are. The page's client is its
// own src/client.ts, with the global Worker stubbed.
//
// What makes a recording repeatable: Math.random seeded (the simulations draw from it, and so does
// the Bribe Tracker's salt), localeCompare pinned to en-US, and numbers and times written in en-US and
// UTC (the page writes them in the default locale, which is the machine's, as the Tournament's
// world does), all per case; Date frozen by the test file. Timers with a delay (the analytics' 150 ms debounce) and animation frames (the
// Groups tab's flash) are held, and fired one by one, in the order they were set, only once
// everything else is quiet (`settle`), so how fast the machine is never shows.
import type { Coordinate, Point } from '@tpg-kit/geo';
import type { User } from '@tpg-kit/import';
import { createWorldCupHandler, parseWorldCupCsv, type WCData, type WorkerRequest, type WorkerResponse } from '@tpg-kit/worldcup';
import { type Accessor, createSignal } from 'solid-js';
import { MOCK_WORLDCUP } from '../../../packages/client/src/mock/seed';
import type { Log } from '../../../tooling/vitest/equiv.test-utils';

/** The cup's config as the site's Worker answers it: the mock's (synthetic: example.invalid, organiser-a). */
export const CONFIG = MOCK_WORLDCUP.config;

/** A tracker import's progress, as the tracker store reports it (the fields ImportGate reads). */
export interface Progress {
  phase: string;
  completed: number;
  total: number;
  message?: string;
  rows?: number;
}

/** What a case sets up. */
export interface Setup {
  /** The schedule CSV the config points at; null: it can't be fetched (an HTTP 503). */
  csv: string | null;
  /** The first fetch of the CSV waits until a step lets it through (`World.release`). */
  gated?: boolean;
  playerSource?: 'tracker' | 'local';
  /** The tracker dataset is imported. */
  trackerReady?: boolean;
  /** The players the source lists, most points first (as the players facade returns them). */
  users: User[];
  /** Each source id's submissions. */
  points: Record<string, Point[]>;
  /** The page's own reads, which the recording doesn't hold: the Worker's config, or its failure. */
  config?: CupConfig | 'fails';
}

/** The cup's config, as @tpg-kit/client's WorldCupConfig. */
export interface CupConfig {
  pageUrl: string;
  csvUrl: string;
  organiser?: string;
}

/** How often the page asked for the config in this case. */
export const configAsks = { count: 0 };

/** The case's world: the stand-ins read it; a step drives it. */
export interface World {
  setup: Setup;
  log: Log;
  playerSource: Accessor<'tracker' | 'local'>;
  trackerReady: Accessor<boolean>;
  trackerImporting: Accessor<boolean>;
  trackerProgress: Accessor<Progress | null>;
  /** Lets the gated CSV through. */
  release(): void;
  /** The tracker import (startImport): it runs until a step ends it with finishImport. */
  beginImport(): Promise<void>;
  /** Ends the import startImport began: imported, or failed with this message. */
  finishImport(outcome: { ok: true } | { ok: false; message: string }): void;
  setCsv(csv: string | null): void;
}

const current: { world: World | null } = { world: null };
const w = (): World => {
  if (!current.world) throw new Error('no world: the page renders inside a case');
  return current.world;
};

/** mulberry32: a small seeded generator. */
export function rng(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

// ─── the stand-ins ───

/** @tpg-kit/shell/settings: the three the pages read. */
export const formatDistance = (km: number): string => `${Math.round(km * 1000) / 1000} km`;
export const formatDate = (s: string, atMs?: number): string => (s ? `${s} (at ${atMs ?? 'no time'})` : '');
export const playerSource = () => w().playerSource();

/** @tpg-kit/shell/tracker: the five the pages read. */
export async function initTracker(): Promise<void> {
  w().log('initTracker');
}
export const trackerReady = () => w().trackerReady();
export const trackerImporting = () => w().trackerImporting();
export const trackerProgress = () => w().trackerProgress();
export function startImport(): Promise<void> {
  const world = w();
  world.log('startImport');
  return world.beginImport();
}

/** @tpg-kit/shell/sources: the two the page reads. */
export async function fetchPlayers(): Promise<User[]> {
  const world = w();
  world.log('fetchPlayers');
  return structuredClone(world.setup.users);
}
export async function fetchSubmissions(sourceId: string): Promise<Point[]> {
  const world = w();
  world.log(`fetchSubmissions ${sourceId}`);
  return structuredClone(world.setup.points[sourceId] ?? []);
}

/** @tpg-kit/geo-wasm's initWasm: the distances are @tpg-kit/geo's plain JS. */
export async function initWasm(): Promise<boolean> {
  w().log('initWasm');
  return false;
}

/** @tpg-kit/targets' getLandSeedPoolOfSize: `size` synthetic seeds. */
export async function getLandSeedPoolOfSize(size: number): Promise<Coordinate[]> {
  w().log(`getLandSeedPoolOfSize ${size}`);
  const r = rng(7);
  return Array.from({ length: size }, () => ({ lat: (Math.asin(2 * r() - 1) * 180) / Math.PI, lng: r() * 360 - 180 }));
}

/** The cup's data: the CSV the config names, read once the gate is open. */
let gate: Promise<void> = Promise.resolve();
async function readCsv(): Promise<WCData> {
  await gate;
  const world = w();
  world.log("fetch the cup's CSV");
  const csv = world.setup.csv;
  if (csv === null) throw new Error('World Cup data fetch failed (HTTP 503)');
  return parseWorldCupCsv(csv, Date.now());
}

/** Two names @tpg-kit/worldcup doesn't export, WC_PAGE_URL and fetchWorldCupData, over this world. */
export const oldApi = {
  WC_PAGE_URL: CONFIG.pageUrl,
  fetchWorldCupData: readCsv,
};

/** @tpg-kit/shell/api's siteApi: the World Cup reads (@tpg-kit/client's), over the same world. */
export const siteApi = () => ({
  worldcup: {
    async fetchConfig(): Promise<CupConfig> {
      configAsks.count++;
      const config = w().setup.config ?? CONFIG;
      if (config === 'fails') throw new Error('World Cup config fetch failed (HTTP 503)');
      return structuredClone(config);
    },
    async fetchData(config: { csvUrl: string }): Promise<WCData> {
      const asked = w().setup.config ?? CONFIG;
      if (asked === 'fails' || config.csvUrl !== asked.csvUrl) throw new Error(`the page asked for ${config.csvUrl}, not the config's CSV`);
      return readCsv();
    },
  },
});

// ─── the Worker ───

/** Messages and replies on their way, and jobs the handler is running. */
let inFlight = 0;
const realSetTimeout = globalThis.setTimeout;

/**
 * A Worker that runs @tpg-kit/worldcup's handler on this thread: what the page's `new Worker(url)`
 * makes here. Messages each way are structured-cloned and delivered on a later macrotask.
 */
export class InThreadWorker {
  // biome-ignore lint/suspicious/noExplicitAny: the client sets a MessageEvent-like handler
  onmessage: ((e: any) => void) | null = null;
  // biome-ignore lint/suspicious/noExplicitAny: and an ErrorEvent-like one
  onerror: ((e: any) => void) | null = null;
  private handle = createWorldCupHandler((msg: WorkerResponse) => {
    const copy = structuredClone(msg);
    later(() => this.onmessage?.({ data: copy }));
  });
  postMessage(msg: WorkerRequest): void {
    const copy = structuredClone(msg);
    current.world?.log(describe(copy));
    inFlight++;
    realSetTimeout(() => {
      void this.handle(copy).finally(() => inFlight--);
    }, 0);
  }
  terminate(): void {}
}

function later(fn: () => void) {
  inFlight++;
  realSetTimeout(() => {
    try {
      fn();
    } finally {
      inFlight--;
    }
  }, 0);
}

/** A job as the log shows it: its kind and its size, not its id (which counts every case before it). */
function describe(m: WorkerRequest): string {
  if (m.kind === 'cancel') return 'worker: cancel a job';
  if (m.kind === 'simulate') return `worker: simulate ${m.iterations} tournaments, ${m.input.players.length} players, ${m.input.seedCount} seeds`;
  if (m.kind === 'lottery') return `worker: the draw lottery, ${m.input.players.length} players, ${m.totalTournaments} tournaments`;
  return `worker: analytics, ${m.data.players.length} players, ${m.rows.filter(Boolean).length} rows, ${m.seedCount} seeds`;
}

// ─── installing a world ───

/** Timers with a delay and animation frames, held until `settle` fires them. */
const held: { id: object; fn: () => void }[] = [];

/** Puts the case's world in place, with what jsdom lacks; returns the world and the undo. */
export function install(setup: Setup, log: Log): { world: World; restore: () => void } {
  const restores: (() => void)[] = [];
  const replace = <T extends object>(target: T, key: PropertyKey, value: unknown) => {
    const own = Object.getOwnPropertyDescriptor(target, key);
    Object.defineProperty(target, key, { configurable: true, writable: true, value });
    restores.push(() => (own ? Object.defineProperty(target, key, own) : delete (target as Record<PropertyKey, unknown>)[key]));
  };

  const [source] = createSignal(setup.playerSource ?? 'tracker');
  const [ready, setReady] = createSignal(setup.trackerReady ?? false);
  const [importing, setImporting] = createSignal(false);
  const [progress, setProgress] = createSignal<Progress | null>(null);
  let release = () => {};
  gate = setup.gated ? new Promise<void>((r) => (release = r)) : Promise.resolve();
  const world: World = {
    setup: structuredClone(setup),
    log,
    playerSource: source,
    trackerReady: ready,
    trackerImporting: importing,
    trackerProgress: progress,
    release: () => release(),
    beginImport() {
      setImporting(true);
      setProgress({ phase: 'fetching', completed: 4, total: 10, rows: 1234 });
      return new Promise<void>((resolve) => {
        importDone = resolve;
      });
    },
    finishImport(outcome) {
      if (!importDone) throw new Error('no import running');
      if (outcome.ok) {
        setProgress({ phase: 'done', completed: 10, total: 10, rows: 4321 });
        setReady(true);
      } else {
        setProgress({ phase: 'error', completed: 3, total: 10, message: outcome.message, rows: 0 });
      }
      setImporting(false);
      const done = importDone;
      importDone = null;
      done();
    },
    setCsv(csv) {
      world.setup.csv = csv;
    },
  };
  let importDone: (() => void) | null = null;
  current.world = world;
  configAsks.count = 0;
  restores.push(() => {
    current.world = null;
    gate = Promise.resolve();
  });

  // The global Worker (the page's client makes one).
  replace(globalThis, 'Worker', InThreadWorker);

  // Math.random seeded, localeCompare pinned, numbers and times in en-US and UTC.
  replace(Math, 'random', rng(20260611));
  const localeCompare = String.prototype.localeCompare;
  replace(String.prototype, 'localeCompare', function (this: string, that: string, locales?: Intl.LocalesArgument, options?: Intl.CollatorOptions) {
    return localeCompare.call(this, that, locales ?? 'en-US', options);
  });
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

  // Timers with a delay and animation frames: held (fired by settle). A zero delay runs as it would.
  held.length = 0;
  const realClear = globalThis.clearTimeout;
  replace(globalThis, 'setTimeout', (fn: (...a: unknown[]) => void, delay?: number, ...args: unknown[]) => {
    if (!delay) return realSetTimeout(fn, 0, ...args);
    const id = { held: delay };
    held.push({ id, fn: () => fn(...args) });
    return id;
  });
  replace(globalThis, 'clearTimeout', (id: unknown) => {
    const i = held.findIndex((h) => h.id === id);
    if (i >= 0) held.splice(i, 1);
    else realClear(id as Parameters<typeof clearTimeout>[0]);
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
  restores.push(() => {
    held.length = 0;
  });

  // jsdom has no scrolling and no 2D canvas: scrollIntoView logs what it shows, and a canvas's
  // context writes a digest of what was drawn on it into its data-drawn attribute.
  replace(Element.prototype, 'scrollIntoView', function (this: Element, opts: unknown) {
    log(`scrollIntoView #${this.id} ${JSON.stringify(opts)}`);
  });
  replace(HTMLCanvasElement.prototype, 'getContext', function (this: HTMLCanvasElement, kind: string) {
    let ops = 0;
    let hash = 0x811c9dc5;
    const note = (op: string) => {
      for (let i = 0; i < op.length; i++) hash = Math.imul(hash ^ op.charCodeAt(i), 0x01000193) >>> 0;
      ops++;
      this.setAttribute('data-drawn', `${kind}: ${ops} ops, fnv ${hash.toString(16).padStart(8, '0')}`);
    };
    let fill = '';
    return {
      get fillStyle() {
        return fill;
      },
      set fillStyle(v: string) {
        fill = v;
        note(`fillStyle ${v}`);
      },
      fillRect: (x: number, y: number, wd: number, h: number) => note(`fillRect ${[x, y, wd, h].map((n) => n.toFixed(4)).join(' ')}`),
    };
  });

  return {
    world,
    restore: () => {
      for (const r of restores.reverse()) r();
    },
  };
}

// ─── waiting for the page ───

const tick = () => new Promise<void>((r) => realSetTimeout(r, 0));

/**
 * Waits until the page is quiet: no message to or from the Worker on its way, no job running, no
 * forecast spinner (the pipeline's blue one; the import gate's yellow one turns until a step ends the
 * import), for a few macrotasks in a row. Each time it is, the next held timer or frame fires, until
 * none is left. `spinner: false` doesn't wait for the spinner: the first frame of a gated fetch.
 */
export async function settle(what: string, opts: { spinner?: boolean } = {}): Promise<void> {
  const spinner = opts.spinner ?? true;
  const until = performance.now() + 60_000;
  let calm = 0;
  while (performance.now() < until) {
    await tick();
    const busy = inFlight > 0 || (spinner && document.querySelector('.animate-spin.border-accent-blue') !== null);
    if (busy) {
      calm = 0;
      continue;
    }
    if (++calm < 4) continue;
    const next = held.shift();
    if (next) {
      calm = 0;
      next.fn();
      continue;
    }
    return;
  }
  throw new Error(`the page never got to: ${what}`);
}
