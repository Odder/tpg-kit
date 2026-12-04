// The world Line Heat's equivalence cases play in (D60): what the page reads.
// line-heat.equivalence.test.tsx puts it in for the page's modules:
//
// - the host's contexts: a synthetic host database in fake-indexeddb, written before the page opens.
//   Three contexts in the v1 store's shape (IndexedDB `tpg-kv`), and for the host database's case the
//   same moved into `tpg-host` by @tpg-kit/browser/host's migrateIfNeeded (which sets the
//   `tpg_host_v2` marker), after which the v1 copy's first context is renamed: a page that shows the
//   old name read the wrong store. The page reads them itself, through @tpg-kit/browser/host's
//   readKvState; the world checks the read wrote nothing.
// - the run: runLineHeat (./client): a canned run. It logs what it was asked for and answers as the
//   client does, onGrid, then onSums, then onDone (or onError), on a small grid with sums added up by
//   @tpg-kit/line-heat's own addRound over synthetic lines, Math.random seeded. The client and the
//   Worker are pinned elsewhere (packages/line-heat's goldens, line-heat.worker.test.ts); here what
//   matters is what the page makes of a run.
// - the board: loadSnapshot (siteApi().leaderboards'), a synthetic European Lines board, or a
//   refusal.
// - the map: the probe's map (map-probe.test-utils.tsx) is a fake that logs what the heat layer
//   does to it, and a canvas whose image is written down as a digest (jsdom has no canvas).
//
// The page's timers: its re-run waits 350 ms after a change, and its repaint 340 ms when a post
// comes too soon. `settle` waits while any timer of 100 ms or more is pending, so a step ends when
// the page has done what it would. performance.now is a clock that steps a second each call, so a
// post never comes "too soon" and the repaints don't depend on how fast the machine is.
import 'fake-indexeddb/auto';
import { createHash } from 'node:crypto';
import { defaultContext, defaultGeneration, migrateIfNeeded } from '@tpg-kit/browser/host';
import {
  addRound,
  addSums,
  EARTH_RADIUS_KM,
  emptySums,
  fieldContext,
  type HeatGrid,
  type HeatRun,
  type HeatRunCallbacks,
  type HeatSums,
  type RoundLine,
} from '@tpg-kit/line-heat';
import { contextToYaml, type HostConfig } from '@tpg-kit/scoring';
import type { GenerationSettings } from '@tpg-kit/targets';
import { openIdbBackend } from '../../../packages/host-db/src/index';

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

export const digest = (v: unknown): string =>
  createHash('sha256')
    .update(typeof v === 'string' ? v : JSON.stringify(v))
    .digest('hex')
    .slice(0, 16);

// ─── Timers and the clock ───

const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
/** The page's long timers (100 ms or more) not yet fired or cleared. */
const long = new Set<unknown>();
globalThis.setTimeout = ((fn: (...a: unknown[]) => void, ms?: number, ...args: unknown[]) => {
  const handle: unknown = realSetTimeout(() => {
    long.delete(handle);
    fn(...args);
  }, ms);
  if ((ms ?? 0) >= 100) long.add(handle);
  return handle;
}) as unknown as typeof setTimeout;
globalThis.clearTimeout = ((handle: unknown) => {
  long.delete(handle);
  realClearTimeout(handle as Parameters<typeof clearTimeout>[0]);
}) as typeof clearTimeout;

const realNow = performance.now.bind(performance);
let clock = 0;
/** A clock that steps a second each call (the page's repaint throttle reads it). */
export function stepClock(): () => void {
  performance.now = () => (clock += 1000);
  return () => {
    performance.now = realNow;
  };
}

// ─── The map's canvas (jsdom has none) ───

interface FakeImage {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}
const images = new WeakMap<HTMLCanvasElement, FakeImage>();
HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement) {
  return {
    createImageData: (w: number, h: number): FakeImage => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
    putImageData: (img: FakeImage) => void images.set(this, img),
  };
} as unknown as typeof HTMLCanvasElement.prototype.getContext;
HTMLCanvasElement.prototype.toDataURL = function (this: HTMLCanvasElement) {
  const img = images.get(this);
  return img ? `image:${img.width}x${img.height}:${digest(Buffer.from(img.data.buffer).toString('base64'))}` : 'image:none';
};

// jsdom's File has no text(); the page reads a context file with it, as a browser's does.
if (!Blob.prototype.text)
  Blob.prototype.text = function (this: Blob) {
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () => reject(reader.error);
      reader.readAsText(this);
    });
  };

// ─── The fake map the probe hands the heat layer ───

type Handler = (e: { lngLat: { lat: number; lng: number } }) => void;

export class FakeMap {
  sources = new Map<string, unknown>();
  layers = new Map<string, unknown>();
  handlers = new Map<string, Handler[]>();
  canvas = document.createElement('canvas');
  constructor(private log: (entry: string) => void) {}
  getSource(id: string) {
    const src = this.sources.get(id);
    return src
      ? { updateImage: (o: { url: string; coordinates: unknown }) => this.log(`map updateImage ${id} ${o.url} ${JSON.stringify(o.coordinates)}`) }
      : undefined;
  }
  addSource(id: string, spec: { url: string; coordinates: unknown }) {
    this.sources.set(id, spec);
    this.log(`map addSource ${id} ${spec.url} ${JSON.stringify(spec.coordinates)}`);
  }
  getStyle() {
    return {
      layers: [
        { id: 'background', type: 'background' },
        { id: 'labels', type: 'symbol' },
      ],
    };
  }
  addLayer(spec: unknown, before?: string) {
    this.layers.set((spec as { id: string }).id, spec);
    this.log(`map addLayer ${JSON.stringify(spec)} before ${before}`);
  }
  getLayer(id: string) {
    return this.layers.get(id);
  }
  setPaintProperty(id: string, prop: string, value: unknown) {
    this.log(`map setPaintProperty ${id} ${prop} ${value}`);
  }
  removeLayer(id: string) {
    this.layers.delete(id);
    this.log(`map removeLayer ${id}`);
  }
  removeSource(id: string) {
    this.sources.delete(id);
    this.log(`map removeSource ${id}`);
  }
  on(type: string, fn: Handler) {
    this.handlers.set(type, [...(this.handlers.get(type) ?? []), fn]);
  }
  off(type: string, fn: Handler) {
    this.handlers.set(
      type,
      (this.handlers.get(type) ?? []).filter((h) => h !== fn),
    );
  }
  getCanvas() {
    return this.canvas;
  }
  /** A mouse event at a place, as MapLibre fires it. */
  fire(type: string, lat: number, lng: number) {
    for (const h of this.handlers.get(type) ?? []) h({ lngLat: { lat, lng } });
  }
}

// ─── The host's contexts ───

const line = (over: Partial<GenerationSettings>) => defaultGeneration({ targetMode: 'line', ...over });
const target = (a: string, b: string) => ({ input: a, lineEndInput: b });
const snapshot = (targetMode: 'line' | 'point', generatorId: string, targets: { input: string; lineEndInput: string }[]) => ({
  targets,
  targetMode,
  generatorId,
  threadMessages: [],
  teams: [],
});

/** A context as the v1 store kept it: @tpg-kit/browser/host's defaultContext, ids and names made up. */
function v1Context(id: string, name: string, over: Partial<HostConfig>): HostConfig {
  return { ...defaultContext(name), id, ...over } as HostConfig;
}

/** The three contexts: two line generators and a point one with four rounds; one line generator, furthest wins; points only. */
export function hostContexts(): HostConfig[] {
  const long = line({ targetCount: 6, minLineLengthKm: 800, maxLineLengthKm: 3000 });
  const short = line({ targetCount: 10, minLineLengthKm: 100, maxLineLengthKm: 600 });
  return [
    v1Context('ctx-a', 'Lines League', {
      // The selected generator's working copy, as the v1 store kept it beside the list.
      generation: long,
      generators: [
        { id: 'gen-long', name: 'Long lines', settings: long },
        { id: 'gen-short', name: 'Short lines', settings: short },
        { id: 'gen-points', name: 'Points', settings: defaultGeneration({ targetCount: 3 }) },
      ],
      selectedGeneratorId: 'gen-long',
      rounds: [
        {
          id: 'r1',
          index: 1,
          status: 'locked',
          snapshot: snapshot('line', 'gen-long', [target('48.85, 2.35', '41.9, 12.5'), target('52.52, 13.4', '59.33, 18.07')]),
        },
        {
          id: 'r2',
          index: 2,
          status: 'locked',
          snapshot: snapshot('line', 'gen-short', [target('40.42, -3.7', '38.72, -9.14'), target('not a place', '1, 2')]),
        },
        { id: 'r3', index: 3, status: 'locked', snapshot: snapshot('point', 'gen-points', [target('35.68, 139.69', '')]) },
        { id: 'r4', index: 4, status: 'active', snapshot: snapshot('line', 'gen-long', [target('-33.87, 151.21', '-37.81, 144.96')]) },
      ],
      currentRoundId: 'r4',
    } as unknown as Partial<HostConfig>),
    v1Context('ctx-b', 'Far Lines', {
      generation: line({ targetCount: 4, minLineLengthKm: 2000, maxLineLengthKm: 9000 }),
      generators: [],
      scoring: { ...defaultContext('x').scoring, scorer: 'furthest' },
    } as Partial<HostConfig>),
    v1Context('ctx-c', 'Point Cup', { generators: [{ id: 'gen-1', name: 'Generator 1', settings: defaultGeneration({}) }] } as Partial<HostConfig>),
  ];
}

const open = (name: string, upgrade?: (db: IDBDatabase) => void) =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const r = upgrade ? indexedDB.open(name, 1) : indexedDB.open(name);
    r.onupgradeneeded = () => upgrade?.(r.result);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

/** The v1 store (`tpg-kv`'s kv): emptied, then these records. */
async function writeV1(records: Record<string, unknown>): Promise<void> {
  const db = await open('tpg-kv', (d) => {
    if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
  });
  const tx = db.transaction('kv', 'readwrite');
  tx.objectStore('kv').clear();
  for (const [k, v] of Object.entries(records)) tx.objectStore('kv').put(v, k);
  await done(tx);
  db.close();
}

const deleteDb = (name: string) =>
  new Promise<void>((resolve, reject) => {
    const r = indexedDB.deleteDatabase(name);
    r.onsuccess = () => resolve();
    r.onerror = () => reject(r.error);
    r.onblocked = () => reject(new Error(`${name} is still open`));
  });

/** Everything in the databases and the host's localStorage keys, written down. */
async function dumpHostData(): Promise<string> {
  const out: string[] = [];
  for (const { name } of await indexedDB.databases()) {
    if (!name) continue;
    const db = await open(name);
    for (const store of [...db.objectStoreNames]) {
      const tx = db.transaction(store, 'readonly');
      const keys = await new Promise<IDBValidKey[]>((r) => {
        const q = tx.objectStore(store).getAllKeys();
        q.onsuccess = () => r(q.result);
      });
      const values = await new Promise<unknown[]>((r) => {
        const q = tx.objectStore(store).getAll();
        q.onsuccess = () => r(q.result);
      });
      out.push(`${name}/${store} ${JSON.stringify(keys)} ${JSON.stringify(values)}`);
    }
    db.close();
  }
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)!;
    // The host's keys only: the page keeps its own settings (tpg_lineheat) and its sidebar's state.
    if (k.startsWith('tpg_host')) out.push(`ls ${k}=${localStorage.getItem(k)}`);
  }
  return out.sort().join('\n');
}

export type HostData = 'none' | 'v1' | 'host-db';

/** Write the host data a case starts from (both stores emptied first). */
async function prepareHost(kind: HostData): Promise<void> {
  await deleteDb('tpg-host');
  if (kind === 'none') return writeV1({});
  const ctxs = hostContexts();
  const records: Record<string, unknown> = { 'tpg_host:ctx-order': ctxs.map((c) => c.id), 'tpg_host:active': ctxs[0].id };
  for (const c of ctxs) records[`tpg_host:ctx:${c.id}`] = c;
  await writeV1(records);
  if (kind === 'v1') return;
  const backend = await openIdbBackend(indexedDB);
  if (!backend) throw new Error('no host database');
  await migrateIfNeeded(backend, { graceMs: 0 });
  backend.close();
  // The v1 copy goes stale: a page that shows this name read the v1 store, not the host database.
  await writeV1({ ...records, 'tpg_host:ctx:ctx-a': { ...ctxs[0], name: 'Lines League (the v1 copy)' } });
}

// ─── Context files ───

/** A context export with two line generators (its rounds: one of each). */
export const yamlTwoGenerators = (): string =>
  contextToYaml({
    ...hostContexts()[0],
    id: 'ctx-file',
    name: 'Lines From A File',
    rounds: hostContexts()[0].rounds?.slice(0, 2),
  } as HostConfig);
/** A context export with no line generator. */
export const yamlNoLines = (): string => contextToYaml(hostContexts()[2]);
export const NOT_A_CONTEXT = 'just: some\nyaml: [1, 2]\n';

// ─── The board ───

export type Board = 'ok' | 'denied' | 'notFound' | 'error';

/** A synthetic European Lines board: three rounds of lines (round 1 drawn otherwise, which the preset skips) and one of points. */
function board(): unknown {
  const r = rng(77);
  const lines = (n: number) =>
    Array.from({ length: n }, () => {
      const a = { lat: 40 + r() * 20, lng: -5 + r() * 35 };
      return { coord: a, lineEnd: { lat: a.lat + (r() - 0.5) * 10, lng: a.lng + (r() - 0.5) * 16 } };
    });
  return {
    title: 'European Lines',
    rounds: [
      { index: 1, targetMode: 'line', targets: lines(3) },
      { index: 2, targetMode: 'line', targets: lines(4) },
      { index: 3, targetMode: 'point', targets: [{ coord: { lat: 48, lng: 2 } }] },
      { index: 4, targetMode: 'line', targets: [...lines(2), { coord: { lat: 50, lng: 10 } }] },
    ],
  };
}

// ─── The world ───

export interface Setup {
  host?: HostData;
  board?: Board;
  /** The run fails (a Worker that crashed). */
  runFails?: boolean;
  /** The runs wait after their first post until a step lets them finish. */
  hold?: boolean;
}

export interface World {
  setup: Setup;
  log: (entry: string) => void;
  map: FakeMap;
  /** Lets the held runs finish. */
  release: () => void;
  ready: Promise<void>;
  before: Promise<string>;
}

let current: World | null = null;
export const world = (): World => {
  if (!current) throw new Error('no world: the case installs one before it mounts');
  return current;
};

/** A fresh world for a case: its host data written, its map new. */
export function install(setup: Setup, log: (entry: string) => void): World {
  let releaseAll = () => {};
  const held = new Promise<void>((r) => {
    releaseAll = r;
  });
  const ready = prepareHost(setup.host ?? 'none');
  const w: World = {
    setup,
    log,
    map: new FakeMap(log),
    release: () => releaseAll(),
    ready,
    before: ready.then(dumpHostData),
  };
  (w as World & { held: Promise<void> }).held = held;
  current = w;
  return w;
}

/** After the page has read the host data: log whether the read changed anything (it must not). */
export async function checkHostData(): Promise<void> {
  const w = world();
  const after = await dumpHostData();
  w.log(`host data unchanged by the read: ${after === (await w.before)}`);
}

/** loadSnapshot (siteApi().leaderboards'). */
export async function loadSnapshot(slug: string): Promise<unknown> {
  const w = world();
  w.log(`loadSnapshot ${slug}`);
  await new Promise((r) => realSetTimeout(r, 0));
  switch (w.setup.board ?? 'ok') {
    case 'ok':
      return { status: 'ok', snapshot: board() };
    case 'denied':
      return { status: 'denied', reason: 'membership' };
    case 'notFound':
      return { status: 'notFound' };
    default:
      return { status: 'error', message: 'HTTP 503' };
  }
}

/** The small grid every canned run answers on: 2°, 30 × 15 cells over Europe. */
export const GRID: HeatGrid = { west: -10, south: 34, step: 2, cols: 30, rows: 15 };

/** `count` synthetic rounds of `lines` lines in the grid's box, added up as the Worker would (Math.random seeded). */
function cannedSums(lines: number, count: number, seed: number): { sums: HeatSums; sample: RoundLine[] } {
  const g = GRID;
  const r = rng(seed);
  const random = Math.random;
  Math.random = rng(seed + 1);
  try {
    const sums = emptySums(g);
    const field = fieldContext(g);
    const stepKm = (((g.step * Math.PI) / 180) * EARTH_RADIUS_KM) / 4;
    let sample: RoundLine[] = [];
    for (let i = 0; i < count; i++) {
      const round = Array.from({ length: lines }, () => {
        const a = { lat: g.south + 2 + r() * (g.rows * g.step - 4), lng: g.west + 2 + r() * (g.cols * g.step - 4) };
        const b = {
          lat: Math.max(g.south + 1, Math.min(g.south + g.rows * g.step - 1, a.lat + (r() - 0.5) * 12)),
          lng: Math.max(g.west + 1, Math.min(g.west + g.cols * g.step - 1, a.lng + (r() - 0.5) * 20)),
        };
        return { coord: a, lineEnd: b };
      });
      if (i === 0) sample = round;
      addRound(g, sums, round, lines, field, stepKm);
    }
    return { sums, sample };
  } finally {
    Math.random = random;
  }
}

const BASE = 25;

/** runLineHeat (./client): the canned run. */
export function runLineHeat(settings: GenerationSettings, rounds: number, cb: HeatRunCallbacks): HeatRun {
  const w = world();
  const { targetMode, targetCount, area, minLineLengthKm, maxLineLengthKm } = settings;
  w.log(`run ${rounds} rounds: ${JSON.stringify({ targetMode, targetCount, area, minLineLengthKm, maxLineLengthKm })} settings ${digest(settings)}`);
  let stopped = false;
  const later = (fn: () => void) => realSetTimeout(() => !stopped && fn(), 0);
  later(() => {
    if (w.setup.runFails) return cb.onError('A simulation worker crashed.');
    const { sums: base, sample } = cannedSums(targetCount, BASE, 11 + targetCount);
    cb.onGrid(GRID, sample);
    later(() => {
      const total = emptySums(GRID);
      // Half the rounds first, then the rest: a running total, mutated in place, as the client's is.
      for (let i = 0; i < rounds / BASE / 2; i++) addSums(total, base);
      cb.onSums(total, 4321);
      const rest = () =>
        later(() => {
          for (let i = 0; i < rounds / BASE / 2; i++) addSums(total, base);
          cb.onSums(total, 8642);
          later(() => cb.onDone());
        });
      if (w.setup.hold) void (w as World & { held: Promise<void> }).held.then(rest);
      else rest();
    });
  });
  return {
    cancel: () => {
      if (!stopped) w.log('run cancelled');
      stopped = true;
    },
  };
}

// ─── Waiting ───

const tick = () => new Promise<void>((r) => realSetTimeout(r, 5));

/** Wait until the page's long timers have fired and it has been still for a few ticks. */
export async function settle(what: string): Promise<void> {
  const until = Date.now() + 120_000;
  let calm = 0;
  let last = '';
  while (Date.now() < until) {
    await tick();
    const now = document.body.innerHTML;
    if (long.size > 0 || now !== last) {
      last = now;
      calm = 0;
      continue;
    }
    if (++calm >= 6) return;
  }
  throw new Error(`the page never got to: ${what}`);
}

// ─── The locale ───

/** Number#toLocaleString with no locale reads the machine's (the page's fmt); pinned to en-US. Returns the undo. */
export function pinLocale(): () => void {
  const toLocaleString = Number.prototype.toLocaleString;
  Number.prototype.toLocaleString = function (this: number, locales?: Intl.LocalesArgument, options?: Intl.NumberFormatOptions) {
    return toLocaleString.call(this, locales ?? 'en-US', options);
  };
  return () => {
    Number.prototype.toLocaleString = toLocaleString;
  };
}
