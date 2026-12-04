// The golden cases: the worker messages, the client script, the end-to-end runs and the grid and
// stats script the equivalence tests run, and how what they produce is pinned. The digests in
// *.golden.test.ts are a recording of these same cases run through a reference worker, client,
// grid, stats and presets: the worker body as a module with `self` stubbed (a fresh instance per
// Worker), the client with `Worker` and `navigator` stubbed, with @tpg-kit/targets's generator and
// defaultGeneration and @tpg-kit/base's types. So a passing test says: the same requests give the
// same messages, the same runs the same callbacks and totals, bit for bit.
//
// Every run seeds Math.random (mulberry32) and steps performance.now by a fixed amount per call,
// so the generator, the deposit's random phase, the ~250 ms posting rhythm, `ms` and the rounds
// per second come out the same every time. Replies are structured-cloned with their transfer
// lists, as postMessage does: a transferred array is detached on the sending side.
//
// A digest is SHA-256 over the canonical text below, written with the letters a-p for the hex
// digits 0-f. One worker case pins an error message V8 writes itself (a TypeError): a Node
// upgrade that rewords it shows up there.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { osmMaps, setGeocoderPlatform } from '@tpg-kit/geocoder';
import { defaultGeneration, setOsmMaps, type GenerationSettings } from '@tpg-kit/targets';
import type { HeatRunCallbacks } from './client';
import { emptySums, gridFor, type HeatGrid, type HeatSums } from './grid';
import type { LineTpg } from './presets';
import type { LineHeatRequest, LineHeatResponse } from './worker';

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
 * A bit-exact, order-keeping text for a value: every number as its IEEE-754 bits, a typed array
 * by its type, its length and the SHA-256 of its bytes (the grids are large), an object in its
 * own key order.
 */
export function canon(v: unknown): string {
  if (v === null) return 'null';
  if (v === undefined) return 'undef';
  if (typeof v === 'number') return `n:${bits(v)}`;
  if (typeof v === 'string') return `s:${JSON.stringify(v)}`;
  if (typeof v === 'boolean') return `b:${v}`;
  if (ArrayBuffer.isView(v)) {
    const bytes = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
    return `${v.constructor.name}#${v.byteLength}:${createHash('sha256').update(bytes).digest('hex')}`;
  }
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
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

/** Run `fn` with Math.random seeded and performance.now stepping `step` ms per call. */
export async function seeded<T>(seed: number, step: number, fn: () => Promise<T> | T): Promise<T> {
  const random = Math.random;
  const now = performance.now;
  let clock = 1000;
  Math.random = rng(seed);
  performance.now = () => (clock += step);
  try {
    return await fn();
  } finally {
    Math.random = random;
    performance.now = now;
  }
}

/** What postMessage hands the other side: a structured clone, the transfer list detached. */
export const deliver = <T>(msg: T, transfer: ArrayBufferLike[] = []): T => structuredClone(msg, { transfer: transfer as ArrayBuffer[] });

/** Which of a reply's arrays a transfer list hands over (by identity), in its order. */
function transferNames(msg: LineHeatResponse, transfer: readonly ArrayBufferLike[]): string[] {
  const sums = msg.type === 'sums' ? (msg.sums as unknown as Record<string, unknown>) : null;
  return transfer.map((t) => {
    if (sums) for (const k of Object.keys(sums)) if ((sums[k] as { buffer?: unknown } | null)?.buffer === t) return `sums.${k}`;
    return '?';
  });
}

// ── The OpenStreetMap maps ───────────────────────────────────────────────────

/**
 * What the app's Worker entry installs, with @tpg-kit/geodata's files read from disk: the
 * geocoder's platform and targets' maps (land, water and country draws; European Lines).
 */
export function installOsm(): void {
  const root = fileURLToPath(new URL('../node_modules/@tpg-kit/geodata/', import.meta.url));
  setGeocoderPlatform({
    baseUrl: 'http://localhost/data/',
    fetch: async (url) => {
      const body = readFileSync(resolve(root, `.${decodeURIComponent(new URL(url).pathname)}`));
      return {
        ok: true,
        status: 200,
        json: async () => JSON.parse(body.toString('utf8')),
        arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer,
      };
    },
  });
  setOsmMaps(osmMaps);
}

// ── Settings and grids ───────────────────────────────────────────────────────

const D = defaultGeneration;
const square = JSON.stringify({
  type: 'Polygon',
  coordinates: [
    [
      [2, 44],
      [18, 44],
      [18, 54],
      [2, 54],
      [2, 44],
    ],
  ],
});

/** The generator settings the cases draw with (European Lines comes from the presets). */
export const SETTINGS = {
  world: D({ targetMode: 'line', targetCount: 10, minLineLengthKm: 500, maxLineLengthKm: 3000 }),
  wrap: D({ targetMode: 'line', targetCount: 4, minLineLengthKm: 21000, maxLineLengthKm: 30000 }),
  land: D({ area: 'land', targetMode: 'line', targetCount: 8, minLineLengthKm: 200, maxLineLengthKm: 2000 }),
  custom: D({
    area: 'custom',
    customGeoJson: square,
    customGeoJsonName: 'square',
    targetMode: 'line',
    targetCount: 6,
    minLineLengthKm: 100,
    maxLineLengthKm: 800,
    lineKeepWithinRegions: true,
    lineNoIntersect: true,
  }),
  pairs: D({
    targetMode: 'line',
    targetCount: 3,
    lineAnchor: 'pairs',
    lineAnchorPoints: [
      { lat: 10, lng: 10 },
      { lat: 20, lng: 30 },
      { lat: -5, lng: 25 },
      { lat: 15, lng: -10 },
    ],
  }),
  intersect: D({
    targetMode: 'line',
    targetCount: 5,
    lineAnchor: 'intersect',
    lineIntersectCount: 1,
    lineAnchorPoints: [
      { lat: 45, lng: 5 },
      { lat: 50, lng: 15 },
    ],
    minLineLengthKm: 300,
    maxLineLengthKm: 1500,
  }),
  points: D({ targetMode: 'point', targetCount: 5 }),
  noGeoJson: D({ area: 'custom', targetMode: 'line', targetCount: 3 }),
  pairsOne: D({ targetMode: 'line', targetCount: 2, lineAnchor: 'pairs', lineAnchorPoints: [{ lat: 1, lng: 2 }] }),
} satisfies Record<string, GenerationSettings>;

export const GRIDS: Record<string, HeatGrid> = {
  /** 0.05°, 200 × 200 cells. */
  small: gridFor({ west: 0, south: 40, east: 10, north: 50 }),
  /** 0.25°, 80 × 40 cells. */
  wide: gridFor({ west: -12, south: 0, east: 8, north: 10 }),
  /** 0.05°, 292 × 150 cells, its west edge 3.3 (not a whole number of steps in floating point). */
  odd: gridFor({ west: 3.3, south: 41.7, east: 17.9, north: 49.2 }),
  /** 2°, 37 × 23 cells: neither a multiple of the 4-cell blocks. */
  coarse: { west: -30, south: 20, step: 2, cols: 37, rows: 23 },
  /** The whole world: 1°, 360 × 170 cells. */
  world: gridFor({ west: -180, south: -85, east: 180, north: 85 }),
};

// ── The worker ───────────────────────────────────────────────────────────────

/** One Worker, as a case sees it: send a request, watch the replies. */
export interface Endpoint {
  send(req: LineHeatRequest): Promise<void>;
  onPost?: (msg: LineHeatResponse) => void;
  /** The pilot replies (a run's sums are hashed and dropped: they are big). */
  pilots: LineHeatResponse[];
  heads: string[];
  hash: Hash;
  pending: Promise<unknown>[];
}

/** An endpoint around a `send`; `post` is what the Worker's postMessage does with a reply. */
export function endpoint(): Endpoint & { post: (msg: LineHeatResponse, transfer: ArrayBufferLike[]) => void } {
  const ep = {
    send: (_req: LineHeatRequest): Promise<void> => Promise.resolve(),
    pilots: [] as LineHeatResponse[],
    heads: [] as string[],
    hash: createHash('sha256'),
    pending: [] as Promise<unknown>[],
    onPost: undefined as ((msg: LineHeatResponse) => void) | undefined,
    post(msg: LineHeatResponse, transfer: ArrayBufferLike[]) {
      const names = transferNames(msg, transfer);
      const got = deliver(msg, transfer);
      ep.hash.update(`${canon({ msg: got, transfer: names })}\n`);
      ep.heads.push(`${got.id}:${got.type}${got.type === 'sums' && got.done ? '(done)' : ''}`);
      if (got.type === 'pilot') ep.pilots.push(got);
      ep.onPost?.(got);
    },
  };
  return ep;
}

/** Wait until every request sent, and every one a reply sent in turn, has finished. */
async function settle(ep: Endpoint): Promise<void> {
  for (;;) {
    const n = ep.pending.length;
    await Promise.all(ep.pending);
    await new Promise((r) => setTimeout(r, 5));
    if (ep.pending.length === n) return;
  }
}

/** "1:pilot 1:sums×2 1:sums(done)" */
export function outline(heads: string[]): string {
  const runs: { k: string; n: number }[] = [];
  for (const k of heads) {
    const last = runs[runs.length - 1];
    if (last && last.k === k) last.n++;
    else runs.push({ k, n: 1 });
  }
  return runs.map((r) => (r.n > 1 ? `${r.k}×${r.n}` : r.k)).join(' ');
}

type Named = keyof typeof SETTINGS | 'eu60' | 'eu12';
/** The presets a case draws European Lines from: the package's, or a reference implementation's. */
export type PresetsApi = { europeanLines(): LineTpg };
type Script = (ep: Endpoint, p: PresetsApi) => Promise<void>;

function settingsOf(s: Named, p: PresetsApi): GenerationSettings {
  if (s === 'eu60' || s === 'eu12') return { ...p.europeanLines().settings, targetCount: s === 'eu60' ? 60 : 12 };
  return SETTINGS[s];
}
const pilot = (id: number, s: Named, p: PresetsApi, rounds: number): LineHeatRequest => ({ type: 'pilot', id, settings: settingsOf(s, p), rounds });
const run = (id: number, s: Named, p: PresetsApi, grid: HeatGrid, rounds: number): LineHeatRequest => ({
  type: 'run',
  id,
  settings: settingsOf(s, p),
  grid,
  rounds,
});
/** The grid the client would cut from the last pilot reply's box. */
const pilotGrid = (ep: Endpoint) => {
  const last = ep.pilots[ep.pilots.length - 1];
  if (last?.type !== 'pilot') throw new Error('no pilot reply');
  return gridFor(last.box);
};

/** The worker cases: [Math.random seed, performance.now step, script]. */
export const WORKER_CASES: Record<string, [number, number, Script]> = {
  'pilot: world lines': [
    1,
    40,
    async (ep, p) => {
      await ep.send(pilot(1, 'world', p, 25));
    },
  ],
  'pilot, then run on its box (the whole world)': [
    2,
    40,
    async (ep, p) => {
      await ep.send(pilot(1, 'world', p, 25));
      await ep.send(run(1, 'world', p, pilotGrid(ep), 4));
    },
  ],
  'European Lines, 60 lines: pilot, then run on its box': [
    3,
    40,
    async (ep, p) => {
      await ep.send(pilot(1, 'eu60', p, 25));
      await ep.send(run(1, 'eu60', p, pilotGrid(ep), 3));
    },
  ],
  'European Lines, 12 lines, a small grid': [
    4,
    70,
    async (ep, p) => {
      await ep.send(run(1, 'eu12', p, GRIDS.small, 5));
    },
  ],
  'land lines, a wide grid': [
    5,
    40,
    async (ep, p) => {
      await ep.send(run(1, 'land', p, GRIDS.wide, 4));
    },
  ],
  'wrapped lines: pilot, then run on the whole world': [
    6,
    40,
    async (ep, p) => {
      await ep.send(pilot(1, 'wrap', p, 25));
      await ep.send(run(1, 'wrap', p, GRIDS.world, 5));
    },
  ],
  'custom GeoJSON, kept within, no crossings: an odd grid': [
    7,
    30,
    async (ep, p) => {
      await ep.send(run(1, 'custom', p, GRIDS.odd, 6));
    },
  ],
  'pairs anchoring, a coarse grid': [
    8,
    40,
    async (ep, p) => {
      await ep.send(run(1, 'pairs', p, GRIDS.coarse, 6));
    },
  ],
  'intersect anchoring: pilot, then run on its box': [
    9,
    40,
    async (ep, p) => {
      await ep.send(pilot(1, 'intersect', p, 25));
      await ep.send(run(1, 'intersect', p, pilotGrid(ep), 4));
    },
  ],
  // A pilot with no lines gives an inside-out box, whose grid would be 7200 × 3600 cells (a known
  // limit: the page only runs line TPGs). The run goes on a small grid instead.
  'points only (no lines): pilot, then run': [
    10,
    40,
    async (ep, p) => {
      await ep.send(pilot(1, 'points', p, 25));
      await ep.send(run(1, 'points', p, GRIDS.small, 3));
    },
  ],
  'zero rounds posts nothing': [
    11,
    40,
    async (ep, p) => {
      await ep.send(run(1, 'world', p, GRIDS.small, 0));
    },
  ],
  'cancel after the first post': [
    12,
    40,
    async (ep, p) => {
      let once = false;
      ep.onPost = () => {
        if (once) return;
        once = true;
        setTimeout(() => void ep.send({ type: 'cancel' }), 0);
      };
      await ep.send(run(1, 'world', p, GRIDS.small, 30));
    },
  ],
  'a newer run supersedes the first': [
    13,
    40,
    async (ep, p) => {
      let once = false;
      ep.onPost = () => {
        if (once) return;
        once = true;
        setTimeout(() => void ep.send(run(2, 'custom', p, GRIDS.odd, 4)), 0);
      };
      await ep.send(run(1, 'world', p, GRIDS.small, 30));
    },
  ],
  'a cancel, then a run': [
    14,
    40,
    async (ep, p) => {
      await ep.send({ type: 'cancel' });
      await ep.send(run(2, 'world', p, GRIDS.small, 4));
    },
  ],
  'two pilots at once: only the second answers': [
    15,
    40,
    async (ep, p) => {
      await Promise.all([ep.send(pilot(1, 'world', p, 25)), ep.send(pilot(2, 'wrap', p, 25))]);
    },
  ],
  'an error while preparing (no GeoJSON)': [
    16,
    40,
    async (ep, p) => {
      await ep.send(pilot(1, 'noGeoJson', p, 25));
      await ep.send(run(2, 'noGeoJson', p, GRIDS.small, 3));
    },
  ],
  'an error while drawing (pairs with one point)': [
    17,
    40,
    async (ep, p) => {
      await ep.send(pilot(1, 'pairsOne', p, 25));
      await ep.send(run(2, 'pairsOne', p, GRIDS.small, 2));
    },
  ],
  'an error on a missing grid (a TypeError)': [
    18,
    40,
    async (ep, p) => {
      await ep.send(run(1, 'world', p, undefined as never, 3));
    },
  ],
  'an error after a cancel is dropped': [
    19,
    40,
    async (ep, p) => {
      await Promise.all([ep.send(run(1, 'world', p, undefined as never, 3)), ep.send({ type: 'cancel' })]);
    },
  ],
  'one after another': [
    20,
    25,
    async (ep, p) => {
      await ep.send(pilot(1, 'world', p, 25));
      await ep.send(run(1, 'world', p, GRIDS.small, 5));
      await ep.send(pilot(2, 'custom', p, 25));
      await ep.send(run(2, 'custom', p, GRIDS.odd, 4));
    },
  ],
};

/** Run a worker case on an endpoint: [outline, digest of the canonical reply sequence]. */
export async function runWorkerCase(ep: Endpoint, name: string, p: PresetsApi): Promise<[string, string]> {
  const [seed, step, script] = WORKER_CASES[name];
  await seeded(seed, step, async () => {
    await script(ep, p);
    await settle(ep);
  });
  return [outline(ep.heads), finish(ep.hash)];
}

// ── The client ───────────────────────────────────────────────────────────────

/** A Worker the client script drives: it logs what it's sent, and the script plays its replies. */
export class FakeWorker {
  static made: FakeWorker[] = [];
  static log: string[] = [];
  n: number;
  // biome-ignore lint/suspicious/noExplicitAny: the client's handlers take a MessageEvent's shape
  onmessage: ((e: any) => void) | null = null;
  // biome-ignore lint/suspicious/noExplicitAny: the client's handlers take an ErrorEvent's shape
  onerror: ((e: any) => void) | null = null;
  constructor() {
    this.n = FakeWorker.made.length;
    FakeWorker.made.push(this);
    FakeWorker.log.push(`spawn #${this.n}`);
  }
  postMessage(m: LineHeatRequest): void {
    FakeWorker.log.push(`post #${this.n} ${canon(structuredClone(m))}`);
  }
  terminate(): void {
    FakeWorker.log.push(`terminate #${this.n}`);
  }
  static reset(): void {
    FakeWorker.made = [];
    FakeWorker.log = [];
  }
}

/** What the client script calls: the package's client, or a reference implementation. */
export interface ClientApi {
  runLineHeat(settings: GenerationSettings, rounds: number, cb: HeatRunCallbacks): { cancel(): void };
}

/**
 * The client script (run inside `seeded`): runs with every core count the pool formula meets,
 * replies of every kind, stale ids, Worker errors with and without a message, idle Workers, zero
 * rounds, cancels and two runs at once. Every Worker made, message sent, terminate and callback
 * (with its arguments, and whether onSums got the same total object) goes in the log.
 */
export function clientScript(api: ClientApi, setCores: (n: number | undefined) => void): string[] {
  const log = FakeWorker.log;
  const r = rng(5);
  const box = { west: 0.3, south: 40.2, east: 2.1, north: 41.05 };
  const sample = [{ coord: { lat: 40.5, lng: 0.5 }, lineEnd: { lat: 41, lng: 2 } }];
  const grid = gridFor(box);
  let lastTotal: HeatSums | null = null;
  const cbs = (tag: string): HeatRunCallbacks => ({
    onGrid: (g, s) => log.push(`${tag}.onGrid ${canon([g, s])}`),
    onSums: (t, rate) => {
      log.push(`${tag}.onSums ${canon([t, rate])} same-object:${t === lastTotal}`);
      lastTotal = t;
    },
    onDone: () => log.push(`${tag}.onDone`),
    onError: (m) => log.push(`${tag}.onError ${canon(m)}`),
  });
  const w = (n: number) => FakeWorker.made[n];
  const reply = (n: number, msg: LineHeatResponse) => {
    log.push(`reply #${n} ${msg.type} ${msg.id}`);
    w(n).onmessage?.({ data: structuredClone(msg) });
  };
  const sums = (id: number, rounds: number, done: boolean, g: HeatGrid = grid): LineHeatResponse => {
    const s = emptySums(g);
    s.rounds = rounds;
    s.lines = rounds * 3;
    for (const k of ['length', 'ends', 'gap', 'within'] as const) for (let i = 0; i < s[k].length; i += 7) s[k][i] = Math.floor(r() * 1000) / 8;
    return { type: 'sums', id, sums: s, done, ms: rounds * 3.5 };
  };
  const pilotReply = (id: number): LineHeatResponse => ({ type: 'pilot', id, box, sample });
  const next = () => FakeWorker.made.length;

  // A: 4 cores (3 Workers), 10 rounds: shares 4, 3, 3.
  setCores(4);
  let b = next();
  api.runLineHeat(SETTINGS.world, 10, cbs('A'));
  reply(b, sums(1, 1, false, { west: 0, south: 40, step: 0.05, cols: 40, rows: 20 })); // not a pilot reply: ignored
  reply(b, pilotReply(99)); // another run's id: ignored
  reply(b, pilotReply(1));
  reply(b + 1, sums(1, 2, false));
  reply(b, pilotReply(1)); // a pilot reply to a run: ignored
  reply(b + 2, sums(1, 3, true));
  reply(b + 1, sums(1, 2, true));
  reply(b, sums(1, 4, true)); // the last: done, every Worker terminated
  reply(b, sums(1, 1, true)); // after the end: ignored
  w(b).onerror?.({ message: 'late' }); // after the end: ignored

  // B: no core count (4 assumed: 3 Workers), 2 rounds: shares 1, 1, 0 (the third stays idle).
  setCores(undefined);
  b = next();
  api.runLineHeat(SETTINGS.custom, 2, cbs('B'));
  reply(b, pilotReply(2));
  reply(b, sums(2, 1, true));
  reply(b + 2, sums(2, 1, true)); // the idle one has no handler
  reply(b + 1, sums(2, 1, true));

  // C: 1 core (1 Worker), 0 rounds: done as soon as the grid is cut.
  setCores(1);
  b = next();
  api.runLineHeat(SETTINGS.world, 0, cbs('C'));
  reply(b, pilotReply(3));

  // D: 8 cores (6 Workers): the pilot fails to start, with a message; then again (ignored).
  setCores(8);
  b = next();
  api.runLineHeat(SETTINGS.world, 50, cbs('D'));
  w(b).onerror?.({ message: 'Script error' });
  w(b).onerror?.({ message: 'again' });
  reply(b, pilotReply(4));

  // E: 2 cores (1 Worker): the pilot fails without a message.
  setCores(2);
  b = next();
  api.runLineHeat(SETTINGS.world, 5, cbs('E'));
  w(b).onerror?.({});

  // F: 32 cores (6 Workers): the pilot answers with an error.
  setCores(32);
  b = next();
  api.runLineHeat(SETTINGS.noGeoJson, 5, cbs('F'));
  reply(b, { type: 'error', id: 6, message: 'No custom GeoJSON loaded — paste or upload one first.' });
  reply(b, pilotReply(6)); // after the failure: ignored

  // G: 3 cores (2 Workers): a pool Worker crashes without a message.
  setCores(3);
  b = next();
  api.runLineHeat(SETTINGS.world, 9, cbs('G'));
  reply(b, pilotReply(7));
  reply(b, sums(7, 2, false));
  w(b + 1).onerror?.({});
  reply(b, sums(7, 3, true)); // ignored

  // H: 0 cores reported (4 assumed): a pool Worker answers with an error.
  setCores(0);
  b = next();
  api.runLineHeat(SETTINGS.world, 7, cbs('H'));
  reply(b, pilotReply(8));
  reply(b + 2, { type: 'error', id: 8, message: 'A worker error' });
  reply(b + 1, sums(8, 2, true)); // ignored

  // I: cancelled while piloting.
  setCores(4);
  b = next();
  const I = api.runLineHeat(SETTINGS.world, 9, cbs('I'));
  I.cancel();
  log.push('I cancelled');
  reply(b, pilotReply(9));
  w(b).onerror?.({ message: 'after the cancel' });

  // J: cancelled mid-run, twice.
  b = next();
  const J = api.runLineHeat(SETTINGS.world, 9, cbs('J'));
  reply(b, pilotReply(10));
  reply(b + 1, sums(10, 1, false));
  J.cancel();
  log.push('J cancelled');
  reply(b + 1, sums(10, 2, true));
  J.cancel();

  // K and L at once (3 cores: 2 Workers each): two pools, two ids.
  setCores(3);
  const k = next();
  api.runLineHeat(SETTINGS.world, 3, cbs('K'));
  const l = next();
  api.runLineHeat(SETTINGS.wrap, 4, cbs('L'));
  reply(l, pilotReply(12)); // L's second Worker is made now: #l + 1
  reply(k, pilotReply(11)); // K's: #l + 2
  reply(k, sums(12, 1, true)); // L's id on K's Worker: ignored
  reply(l, sums(12, 2, true));
  reply(k, sums(11, 2, true));
  reply(l + 2, sums(11, 1, true));
  reply(l + 1, sums(12, 2, true));
  log.push(`end: ${FakeWorker.made.length} Workers made`);
  return log;
}

// ── End to end ───────────────────────────────────────────────────────────────

/** A Worker in this thread: requests go to `inbox`, replies come back through `answer`. */
export class InProcessWorker {
  // biome-ignore lint/suspicious/noExplicitAny: the client's handlers take a MessageEvent's shape
  onmessage: ((e: any) => void) | null = null;
  // biome-ignore lint/suspicious/noExplicitAny: the client's handlers take an ErrorEvent's shape
  onerror: ((e: any) => void) | null = null;
  dead = false;
  inbox: (req: LineHeatRequest) => unknown = () => {};
  postMessage(req: LineHeatRequest): void {
    const data = structuredClone(req);
    setTimeout(() => {
      if (!this.dead) void this.inbox(data);
    }, 0);
  }
  answer(msg: LineHeatResponse, transfer: ArrayBufferLike[]): void {
    const data = deliver(msg, transfer);
    setTimeout(() => {
      if (!this.dead) this.onmessage?.({ data });
    }, 0);
  }
  terminate(): void {
    this.dead = true;
  }
}

/** The end-to-end runs: cores, rounds, what's drawn, the seed. */
export const PIPELINE_RUNS: Record<string, { cores: number; rounds: number; settings: Named; seed: number }> = {
  'world lines, 3 Workers, 12 rounds': { cores: 4, rounds: 12, settings: 'world', seed: 21 },
  'custom GeoJSON, 1 Worker, 7 rounds': { cores: 2, rounds: 7, settings: 'custom', seed: 22 },
  'European Lines (60 lines), 2 Workers, 6 rounds': { cores: 3, rounds: 6, settings: 'eu60', seed: 23 },
  'pairs anchoring, 6 Workers, 5 rounds (one idle)': { cores: 16, rounds: 5, settings: 'pairs', seed: 24 },
  'an error (no GeoJSON)': { cores: 4, rounds: 5, settings: 'noGeoJson', seed: 25 },
};

/** Run one: `start` begins the run with the callbacks. Every callback, and the final total. */
export async function runPipeline(
  name: string,
  p: PresetsApi,
  start: (settings: GenerationSettings, rounds: number, cb: HeatRunCallbacks) => void,
): Promise<[string, string]> {
  const r = PIPELINE_RUNS[name];
  const log: string[] = [];
  let last: HeatSums | null = null;
  await seeded(r.seed, 30, async () => {
    await new Promise<void>((done) => {
      start(settingsOf(r.settings, p), r.rounds, {
        onGrid: (g, s) => log.push(`onGrid ${canon([g, s])}`),
        onSums: (t, rate) => {
          log.push(`onSums ${digest(canon(t))} ${canon(rate)} same:${t === last}`);
          last = t;
        },
        onDone: () => {
          log.push(`onDone ${last ? digest(canon(last)) : '-'}`);
          done();
        },
        onError: (m) => {
          log.push(`onError ${canon(m)}`);
          done();
        },
      });
    });
  });
  return [log.map((x) => x.split(' ')[0]).join(' '), digest(log.join('\n'))];
}

// ── The grid and the statistics ──────────────────────────────────────────────

/** What the grid script calls: the package's grid.ts and stats.ts, or a reference implementation. */
export interface GridApi {
  grid: typeof import('./grid');
  stats: typeof import('./stats');
}

/** Every function of grid.ts and stats.ts over seeded inputs, one line each. */
export function gridScript({ grid: G, stats: S }: GridApi): string[] {
  const out: string[] = [];
  const r = rng(77);
  const boxes = [
    { west: -25, south: 34, east: 62, north: 82 },
    { west: -180, south: -85, east: 180, north: 85 },
    { west: 0, south: 40, east: 10, north: 50 },
    { west: 3.3, south: 41.7, east: 17.9, north: 49.2 },
    { west: 10, south: 10, east: 10.2, north: 10.1 },
    { west: 178, south: 88, east: -182, north: -92 }, // a pilot with no lines: inside out
    ...Array.from({ length: 30 }, () => {
      const w = -180 + 300 * r(),
        s = -85 + 150 * r();
      return { west: w, south: s, east: w + 60 * r(), north: s + 20 * r() };
    }),
  ];
  for (const b of boxes) {
    const g = G.gridFor(b);
    out.push(`gridFor ${canon([b, g, G.gridEast(g), G.gridNorth(g)])}`);
  }
  const grids: HeatGrid[] = [G.gridFor({ west: -25, south: 34, east: 2, north: 50 }), G.gridFor(boxes[3]), GRIDS.coarse];
  for (const g of grids) {
    out.push(`area ${canon(Array.from({ length: g.rows }, (_, row) => G.cellAreaKm2(g, row)))}`);
    out.push(`cellAt ${canon(Array.from({ length: 300 }, () => G.cellAt(g, -90 + 180 * r(), -200 + 400 * r())))}`);
    const centres = G.cellCentres(g);
    out.push(`centres ${digest(canon(centres))}`);
    const plan = G.fieldPlan(g, centres);
    out.push(`plan ${digest(canon(plan))}`);
    const at = () => ({ lat: g.south + g.rows * g.step * r(), lng: g.west + g.cols * g.step * r() });
    const segs = Array.from({ length: 25 }, () => G.prepareSegment(at(), at()));
    segs.push(G.prepareSegment({ lat: 45, lng: 5 }, { lat: 45, lng: 5 })); // degenerate
    out.push(`segs ${digest(canon(segs))}`);
    const dist = new Float64Array(g.cols * g.rows);
    G.nearestField(g, centres, plan, segs, dist);
    out.push(`field ${digest(canon(dist))}`);
    out.push(`nearestKm ${canon(Array.from({ length: 50 }, () => G.nearestKm(centres, Math.floor(r() * g.cols * g.rows), segs)))}`);
    const acc = new Float64Array(g.cols * g.rows);
    const dr = rng(3);
    for (let i = 0; i < 20; i++) {
      G.depositSegment(g, acc, { lat: g.south + 5 * r(), lng: g.west + 5 * r() }, at(), 1 + 20 * r(), dr);
    }
    out.push(`deposit ${digest(canon(acc))}`);
    const field = G.fieldContext(g);
    const a = G.emptySums(g),
      b = G.emptySums(g);
    const ar = rng(9);
    for (let round = 0; round < 4; round++) {
      const lines = Array.from({ length: 6 }, () => ({ coord: at(), lineEnd: at() }));
      // Chained pairs, as a wrapped line arrives.
      lines.push({ coord: lines[5].lineEnd, lineEnd: { lat: g.south + 1, lng: g.west + 1 } });
      lines.splice(1, 0, { coord: lines[0].lineEnd, lineEnd: { lat: g.south + 2, lng: g.west + 3 } });
      G.addRound(g, round % 2 ? a : b, lines, 6, field, (((g.step * Math.PI) / 180) * G.EARTH_RADIUS_KM) / 4, ar);
    }
    out.push(`sums ${digest(canon(a))} ${digest(canon(b))}`);
    G.addSums(a, b);
    out.push(`addSums ${digest(canon(a))}`);
    const traffic = S.trafficOf(g, a);
    const mean = S.drawAreaMean(g, a, traffic);
    out.push(`traffic ${digest(canon(traffic))} ${canon(mean)}`);
    out.push(`within ${canon(G.WITHIN_KM.map((_, k) => digest(canon(S.withinOf(g, a, k)))))}`);
    const gap = S.gapOf(g, a);
    out.push(`gap ${digest(canon(gap))}`);
    out.push(`quantile ${canon([0, 0.005, 0.5, 0.99, 0.995, 1].flatMap((p) => [S.quantile(traffic, p), S.quantile(gap, p, (i) => a.ends[i] > 0)]))}`);
    out.push(
      `readout ${canon(Array.from({ length: 40 }, () => S.readoutAt(g, a, mean, g.south - 1 + (g.rows * g.step + 2) * r(), g.west - 1 + (g.cols * g.step + 2) * r())))}`,
    );
    const empty = G.emptySums(g);
    const none = S.trafficOf(g, empty);
    out.push(
      `empty ${canon([none.length, S.drawAreaMean(g, empty, none), S.withinOf(g, empty, 0).length, S.gapOf(g, empty).length, S.readoutAt(g, empty, 1, g.south + 0.01, g.west + 0.01), S.quantile(new Float32Array(0), 0.5)])}`,
    );
  }
  return out;
}
