// The world the Hashed TPG cases run in: Analysis' world (analysis.world.test-utils.ts:
// the settings, the player directory, the community CSVs, the CSV editor's files, the location labels,
// the token, the clipboard, held timers and frames, a seeded Math.random, a still Date.now), and on top
// of it what the hash page reads beside its own code. The page reads the stand-ins through its test's
// mocks (hash.equivalence.test.tsx).
//
// - The photos the picker loads (synthetic, made up from seeds): photos-a, twelve over Europe written
//   with nine places (each a different number at 6, 7 and 8 places: three submissions); photos-b, five
//   over the world with five places (written longer, the same number: one submission).
// - The settings' small unit (getSmallDistanceUnit): @tpg-kit/geo's for the settings' format, as the
//   shell's is.
// - The hash Worker: @tpg-kit/hash's createHashHandler (pinned to its recording by its golden test) with
//   image calls that make a stand-in bitmap (its pixels' digest), each reply on a macrotask of its own,
//   as a Worker's do. The page's client is its own (hash/hash-client.ts), with the global Worker this one
//   and maplibre-gl's registry one that logs and keeps what's registered. It is made at its first call,
//   a pool of one (the cores are 2).
// - The platform, beside Analysis' world's: performance.now steps a quarter of a millisecond a call from
//   1000 (each case afresh; `elapse` moves it on, as time passes between two things a person does),
//   intervals are held until `tickIntervals` fires each once, the tiles MapLibre would ask for come
//   through `askTile`, and a download is a line (its name, type and text's digest).
import { createHash } from 'node:crypto';
import { getSmallDistanceUnit as smallIn, type Point } from '@tpg-kit/geo';
import { createHashHandler, type HashRequest, type HashResponse } from '@tpg-kit/hash';
import { createHashClient, type HashClient } from '@tpg-kit/maplibre/hash';
import * as w from './analysis.world.test-utils';

export {
  accessToken,
  community,
  computeBackend,
  convertDistance,
  defaultMapTheme,
  distanceFormat,
  fetchPlayerData,
  fetchPlayers,
  fetchUserList,
  fetchUserPoints,
  findPlayerByName,
  fireHeld,
  formatDistance,
  getDistanceUnitLabel,
  identifyLocationsBatch,
  kmFromDisplay,
  landOnlyDerived,
  loadEditorFilePoints,
  loadEditorFiles,
  log,
  mapTheme,
  quietly,
  type Setup,
  setSettings,
  settings,
  userPoints,
} from './analysis.world.test-utils';

const digest = (v: unknown) =>
  createHash('sha256')
    .update(typeof v === 'string' ? v : JSON.stringify(v))
    .digest('hex')
    .slice(0, 16);
const log = w.log;

// ── the data (D24: made-up points) ──

function places(seed: number, n: number, box: { lat: [number, number]; lng: [number, number] }, decimals: number, tag: string): Point[] {
  const r = w.seeded(seed);
  const at = (v: number) => Number(v.toFixed(decimals));
  return Array.from({ length: n }, (_, i) => ({
    lat: at(box.lat[0] + r() * (box.lat[1] - box.lat[0])),
    lng: at(box.lng[0] + r() * (box.lng[1] - box.lng[0])),
    description: `${tag} ${i + 1}`,
  }));
}

/** The picker's datasets, by name. */
export const PHOTOS: Record<string, Point[]> = {
  'photos-a': places(601, 12, { lat: [38, 58], lng: [-6, 24] }, 9, 'photo a'),
  'photos-b': places(602, 5, { lat: [-40, 60], lng: [-150, 150] }, 5, 'photo b'),
};

/** The field's tile size and depth (@tpg-kit/hash's). */
export { HASH_TILE_SIZE, hashFieldMaxZoom } from '@tpg-kit/hash';

/** The target the cases type: central Paris; a second one: Rome. */
export const TARGET = w.TARGET;
export const SECOND_TARGET = w.SECOND_TARGET;

// ── the settings' small unit ──

export const getSmallDistanceUnit = () => smallIn(w.distanceFormat());

// ── the hash Worker and MapLibre's protocol registry ──

type Loader = (params: { url: string }, abort: AbortController) => Promise<{ data: unknown }>;
const loaders = new Map<string, Loader>();

/** maplibre-gl's protocol registry, as both clients see it: a call is a line; what's added is kept for `askTile`. */
export const protocolHost = {
  addProtocol: (name: string, load: Loader) => {
    log(`maplibre.addProtocol ${name}`);
    loaders.set(name, load);
  },
  removeProtocol: (name: string) => {
    log(`maplibre.removeProtocol ${name}`);
    loaders.delete(name);
  },
};

let bitmaps = 0;
/** The Worker's image calls: an ImageData, and a stand-in bitmap carrying its pixels' digest. */
class FakeImageData {
  constructor(
    readonly data: Uint8ClampedArray<ArrayBuffer>,
    readonly width: number,
    readonly height: number,
  ) {}
}
const images = {
  ImageData: FakeImageData,
  createImageBitmap: (image: unknown, options: unknown) => {
    const img = image as FakeImageData;
    const n = ++bitmaps;
    return Promise.resolve({
      bitmap: n,
      size: `${img.width}x${img.height}`,
      pixels: digest(Buffer.from(img.data.buffer).toString('base64')),
      options: JSON.stringify(options),
      close: () => log(`bitmap #${n} closed`),
    });
  },
};

/** A reply, briefly: typed arrays and bitmaps by digest, everything else as it is. */
function brief(m: HashResponse<unknown>): string {
  return JSON.stringify(m, (k, v) => {
    if (k === 'close') return undefined;
    if (ArrayBuffer.isView(v)) return `${(v as Uint8Array).length} values ${digest(Buffer.from((v as Uint8Array).buffer).toString('base64'))}`;
    return v;
  });
}

/** A Worker running @tpg-kit/hash's handler, its replies on macrotasks of their own. */
export class HashWorker {
  onmessage: ((e: { data: HashResponse<unknown> }) => void) | null = null;
  onerror: ((e: { message?: string }) => void) | null = null;
  private readonly handle = createHashHandler((msg) => {
    setTimeout(() => {
      log(`hash → ${brief(msg)}`);
      this.onmessage?.({ data: msg });
    }, 0);
  }, images);
  constructor() {
    log('hash: a Worker is made');
  }
  postMessage(message: HashRequest): void {
    log(`hash ← ${JSON.stringify(message, (_k, v) => (v instanceof Float64Array ? [...v] : v))}`);
    this.handle(message);
  }
  terminate(): void {
    log('hash: the Worker is ended');
  }
}

/** The Workers the tool's client made, and what from: [file, options]. */
export const portWorkers: [string, unknown][] = [];

let oldClient: HashClient | null = null;
/** A second client around the Worker stand-in, one for the page, made at its first call. No test here imports it. */
export const oldHashClient = (): HashClient => (oldClient ??= createHashClient(protocolHost, () => new HashWorker() as unknown as Worker));

// ── the platform, beside Analysis' world's ──

const pending = new Set<Promise<unknown>>();
/** Count something async a probe started (a tile, a download) until it settles. */
function hold<T>(p: Promise<T>): Promise<T> {
  pending.add(p);
  void p.finally(() => pending.delete(p)).catch(() => {});
  return p;
}

/** A tile MapLibre asks for: `url` through the registered protocol, its answer a line. */
export function askTile(url: string): Promise<void> {
  const name = /^(\w+):\/\//.exec(url)?.[1] ?? '';
  const load = loaders.get(name);
  if (!load) {
    log(`tile ${url}: no protocol`);
    return Promise.resolve();
  }
  return hold(
    load({ url }, new AbortController()).then(
      (r) => log(`tile ${url} → ${JSON.stringify(r.data, (k, v) => (k === 'close' ? undefined : v))}`),
      (e: Error) => log(`tile ${url} failed: ${e.message}`),
    ),
  );
}

const intervals = new Map<object, () => void>();
/** Fires every interval once, in the order they were set (the hash-speed readout's tick). */
export function tickIntervals(): void {
  for (const fn of [...intervals.values()]) fn();
}

/** performance.now's clock: from 1000 at each case, a quarter of a millisecond a call. */
let clock = 1000;
/** Time passes with nothing on the page calling the clock (a person waits): `ms` more on it. */
export function elapse(ms: number): void {
  clock += ms;
}

/** Install the case's world (Analysis' and this one's); `restore` takes it down. */
export function install(setup: w.Setup, caseLog: (line: string) => void): { restore: () => void } {
  const base = w.install(setup, caseLog);
  const restores: (() => void)[] = [];
  // biome-ignore lint/suspicious/noExplicitAny: replacing globals
  const replace = (obj: any, key: string, value: unknown) => {
    const had = Object.getOwnPropertyDescriptor(obj, key);
    Object.defineProperty(obj, key, { configurable: true, writable: true, value });
    restores.push(() => (had ? Object.defineProperty(obj, key, had) : delete obj[key]));
  };
  clock = 1000;
  // The clock is the page's: a step for each of its reads. Solid's attribution engine, when a run has
  // it on, keeps its own time with the same function (from @solidjs/signals, and from @solidjs/web as
  // it reports an event to the engine). Those reads get the time without a step, so the page reads
  // the same times, and the recording holds, with the engine on or off. Who asks is the stack's third
  // line: the error's name, this function, then the caller.
  const solidAsks = (stack: string | undefined) => /@solidjs[\\/+](signals|web)[\\/@]/.test(stack?.split('\n')[2] ?? '');
  replace(performance, 'now', () => (solidAsks(new Error().stack) ? clock : (clock += 0.25)));
  intervals.clear();
  replace(globalThis, 'setInterval', (fn: () => void) => {
    const id = { interval: true };
    intervals.set(id, fn);
    return id;
  });
  replace(globalThis, 'clearInterval', (id: object) => void intervals.delete(id));
  replace(navigator, 'hardwareConcurrency', 2);
  // The tool's client makes its Workers with the global one (what it was made from goes to portWorkers,
  // which only the equivalence test reads).
  replace(
    globalThis,
    'Worker',
    class extends HashWorker {
      constructor(url: URL, options: unknown) {
        super();
        portWorkers.push([url.pathname.split('/').pop() ?? '', options]);
      }
    },
  );
  // A download (the standings' TSV): its blob's name, type and text (jsdom's Blob can't be read back, so
  // a Blob keeps the text it was made of), and no navigation.
  class KeptBlob extends Blob {
    readonly kept: string;
    constructor(parts: BlobPart[] = [], options?: BlobPropertyBag) {
      super(parts, options);
      this.kept = parts.map((p) => (typeof p === 'string' ? p : '[binary]')).join('');
    }
  }
  replace(globalThis, 'Blob', KeptBlob);
  const blobs = new Map<string, KeptBlob>();
  replace(URL, 'createObjectURL', (blob: KeptBlob) => {
    const url = `blob:download-${blobs.size + 1}`;
    blobs.set(url, blob);
    return url;
  });
  replace(URL, 'revokeObjectURL', () => {});
  const click = HTMLAnchorElement.prototype.click;
  replace(HTMLAnchorElement.prototype, 'click', function (this: HTMLAnchorElement) {
    const blob = blobs.get(this.href);
    if (!blob) return click.call(this);
    const text = blob.kept;
    log(`download ${this.download} ${blob.type}: ${text.length} chars, ${text.split('\n').length} lines, ${digest(text)}`);
  });
  return {
    restore: () => {
      intervals.clear();
      for (const r of restores.reverse()) r();
      base.restore();
    },
  };
}

/** Waits until nothing is on its way (Analysis' world's settle, and what the probes started), firing the held timers. */
export async function settle(): Promise<void> {
  for (let guard = 0; guard < 100; guard++) {
    await w.settle();
    if (!pending.size) return;
    await Promise.allSettled([...pending]);
  }
  throw new Error('the hash page never settled');
}
