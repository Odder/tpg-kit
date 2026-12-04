// Main-thread handle on the reverse hash. Field tiles and region searches run
// in a small pool of Web Workers (a screenful of field is a few hundred
// thousand exact searches); MapLibre asks for tiles through the `tpghash://`
// protocol. A tile is two images, the wash and the marks, drawn by two
// sources from one computation. Requests MapLibre gives up on (a pan, a zoom)
// leave the queue before they cost anything. Falls back to the main thread
// without workers. Keeps count of what it all cost, for the speed readout
// (hashSpeed).

import {
  addWork,
  bestInRegion,
  type CellCount,
  countWithin,
  type FieldDetail,
  fieldTile,
  type HashRequest,
  type HashResponse,
  type LatLngBox,
  nearestWinningSpots,
  type NearSpot,
  noWork,
  PhotoIndex,
  prepareTargets,
  since,
  type Spot,
  type Work,
  work,
} from '@tpg-kit/hash';
import { claimProtocol, type ProtocolHost, type WorkerLike } from '../protocol';

export type { FieldDetail } from '@tpg-kit/hash';
export type { LatLngBox, Spot } from '@tpg-kit/hash';
export type { NearSpot } from '@tpg-kit/hash';
export type { CellCount } from '@tpg-kit/hash';
// The field tile's size and depth live in @tpg-kit/hash; re-exported here for the layer.
export { HASH_TILE_SIZE, hashFieldMaxZoom } from '@tpg-kit/hash';

// The messages: @tpg-kit/hash's, a tile's images ImageBitmaps here.
type Request = HashRequest;
type Response = HashResponse<ImageBitmap>;

const PROTOCOL = 'tpghash';

type Body<R> = R extends unknown ? Omit<R, 'id'> : never;

interface Job {
  body: Body<Request>;
  resolve: (r: Response) => void;
  reject: (e: Error) => void;
}

function abortError(): Error {
  const e = new Error('aborted');
  e.name = 'AbortError';
  return e;
}

export interface FieldSpec {
  targets: { lat: number; lng: number }[];
  withinKm: number;
  /** How far a submission may sit from its photo, km. */
  fudgeKm: number;
  detail: FieldDetail;
}

type Part = 'wash' | 'marks';
type TileImages = Record<Part, ImageBitmap>;

/** One tile's computation, until both its images are handed over. */
interface TileJob {
  images: Promise<TileImages>;
  left: Set<Part>;
  waiting: number;
  settled: boolean;
  stop: AbortController;
}
/** Parts nobody came back for (one source still had the tile cached): the oldest go past this. */
const MAX_TILE_JOBS = 256;

/** Tiles computed back to back (the pool never idle in between): a pan or a zoom filling the screen. */
export interface TileRun {
  /** performance.now() at its first tile, and when its last came back (null while tiles are still coming). */
  start: number;
  end: number | null;
  /** Tiles computed, and tiles asked for then dropped before a worker got to them (the map moved on). */
  tiles: number;
  dropped: number;
  /** Worker time, ms: hashing (and searching), and colouring the images. */
  hashMs: number;
  drawMs: number;
  work: Work;
}

/** One search: when it started, how long it took to come back (queue included), the worker's time and work. */
export interface SearchRun {
  at: number;
  wallMs: number;
  ms: number;
  work: Work;
}

export interface HashSpeed {
  workers: number;
  busy: number;
  queued: number;
  /** The latest run of tiles. */
  run: TileRun | null;
  /** Every tile since the page opened. */
  total: { tiles: number; hashMs: number; drawMs: number; work: Work };
  /** The latest best-spot search (on screen, near a click) and max-points search near the photos. */
  best: SearchRun | null;
  near: SearchRun | null;
}

export interface HashClientOptions {
  /** Workers in the pool. Left out: one fewer than the cores (navigator's, read now), 1 to 4. */
  poolSize?: number;
}

/** The hash client, one per createHashClient. */
export interface HashClient {
  /** Tile URL templates for the two raster sources showing this field: the wash and the marks. */
  hashFieldUrls(spec: FieldSpec): Record<Part, string>;
  findBestSpot(targets: { lat: number; lng: number }[], regions: LatLngBox[]): Promise<Spot | null>;
  findNearSpots(
    targets: { lat: number; lng: number }[],
    winKm: number,
    photos: readonly { lat: number; lng: number }[],
    count: number,
    fudgeKm?: number,
  ): Promise<{ spots: NearSpot[]; exhausted: boolean }>;
  countCells(targets: { lat: number; lng: number }[], km: number): Promise<CellCount>;
  /** What the hashing has cost so far: a copy, safe to keep. */
  hashSpeed(): HashSpeed;
  /** Unregister the protocol, end the Workers, fail what is waiting and free the claim (D43). */
  dispose(): void;
}

/**
 * The hash client on `maplibre` (its protocol registry; maplibre-gl itself is one), with a pool of
 * the Workers `spawnWorker` makes (the app's, whose entry routes to @tpg-kit/hash's
 * createHashHandler; D37). The pool is made at the first call; if making a Worker throws, work
 * runs on the main thread. `tpghash://` is registered at the first field's URLs, and
 * claimed on `maplibre`: a second client for it on the same library throws until this one is
 * disposed.
 */
export function createHashClient(maplibre: ProtocolHost, spawnWorker: () => WorkerLike, options: HashClientOptions = {}): HashClient {
  if (options.poolSize !== undefined && !(Number.isInteger(options.poolSize) && options.poolSize >= 1)) {
    throw new RangeError(`poolSize must be a whole number of at least 1 (got ${options.poolSize})`);
  }
  const release = claimProtocol(maplibre, PROTOCOL);
  let disposed = false;

  const POOL = options.poolSize ?? Math.max(1, Math.min(4, (typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : 2) - 1));
  const workers: { w: WorkerLike; busy: Job | null }[] = [];
  let noWorkers = false;
  const queue: Job[] = [];
  let nextId = 1;

  function spawn(): boolean {
    if (workers.length || noWorkers) return workers.length > 0;
    try {
      for (let i = 0; i < POOL; i++) {
        const slot: { w: WorkerLike; busy: Job | null } = {
          w: spawnWorker(),
          busy: null,
        };
        slot.w.onmessage = (e: MessageEvent<Response>) => {
          const job = slot.busy;
          slot.busy = null;
          if (job) {
            if ('error' in e.data) job.reject(new Error(e.data.error));
            else job.resolve(e.data);
          }
          pump();
        };
        slot.w.onerror = (ev) => {
          console.warn('[hash] worker error', ev.message);
          const job = slot.busy;
          slot.busy = null;
          job?.reject(new Error(ev.message || 'hash worker failed'));
          pump();
        };
        workers.push(slot);
      }
      return true;
    } catch (err) {
      console.warn('[hash] workers unavailable, working on the main thread', err);
      noWorkers = true;
      return false;
    }
  }

  function pump() {
    for (const slot of workers) {
      if (slot.busy || !queue.length) continue;
      const job = queue.shift()!;
      slot.busy = job;
      slot.w.postMessage({ ...job.body, id: nextId++ });
    }
  }

  // The page imports the engine anyway (spots, the hash check), so the fallback costs nothing extra.
  async function runLocal(body: Body<Request>): Promise<Response> {
    const before = { ...work };
    const t0 = performance.now();
    const cost = () => ({ ms: performance.now() - t0, drawMs: 0, work: since(before) });
    const T = prepareTargets(body.targets);
    if (body.op === 'best') return { id: 0, spot: bestInRegion(T, body.targets, body.regions), stats: cost() };
    if (body.op === 'count') return { id: 0, cells: countWithin(body.targets, body.km), stats: cost() };
    if (body.op === 'near') {
      const res = nearestWinningSpots(T, body.targets, body.winKm, new PhotoIndex(body.photos), body.count, body.fudgeKm);
      return { id: 0, near: res.spots, exhausted: res.exhausted, stats: cost() };
    }
    const t = fieldTile(T, body.withinKm, body.detail, body.z, body.x, body.y, body.fudgeKm);
    const stats = { ms: t.hashMs, drawMs: t.drawMs, work: since(before) };
    return { id: 0, washPixels: t.wash, size: t.size, marksPixels: t.marks, side: t.side, stats };
  }

  function call(body: Body<Request>, opts: { urgent?: boolean; signal?: AbortSignal } = {}): Promise<Response> {
    if (disposed) return Promise.reject(new Error('hash client disposed'));
    if (!spawn()) return runLocal(body);
    return new Promise<Response>((resolve, reject) => {
      const job: Job = { body, resolve, reject };
      if (opts.signal) {
        if (opts.signal.aborted) return reject(abortError());
        opts.signal.addEventListener('abort', () => {
          const i = queue.indexOf(job);
          if (i >= 0) {
            queue.splice(i, 1);
            reject(abortError());
          }
        });
      }
      if (opts.urgent) queue.unshift(job);
      else queue.push(job);
      pump();
    });
  }

  // ── field tiles ──

  /** Field id (in the URL) → what it draws, and back. */
  const fields = new Map<string, FieldSpec>();
  const fieldIds = new Map<string, string>();

  async function tileImages(res: Response): Promise<TileImages> {
    if ('wash' in res) return { wash: res.wash, marks: res.marks };
    if ('washPixels' in res) {
      const bitmap = (px: Uint8ClampedArray<ArrayBuffer>, side: number) =>
        createImageBitmap(new ImageData(px, side, side), { premultiplyAlpha: 'premultiply', colorSpaceConversion: 'none' });
      const [wash, marks] = await Promise.all([bitmap(res.washPixels, res.size), bitmap(res.marksPixels, res.side)]);
      return { wash, marks };
    }
    throw new Error('hash worker sent no tile');
  }

  const tileJobs = new Map<string, TileJob>();

  function startTileJob(key: string, body: Body<Request>): TileJob {
    const stop = new AbortController();
    const r = tileRun();
    const asked = call(body, { signal: stop.signal });
    asked
      .then(
        (res) => noteTile(r, res),
        (err) => {
          if (err instanceof Error && err.name === 'AbortError') r.dropped++;
        },
      )
      .finally(() => {
        if (--tilesInFlight === 0) r.end = performance.now();
      });
    const images = asked.then(tileImages);
    const job: TileJob = { images, left: new Set<Part>(['wash', 'marks']), waiting: 0, settled: false, stop };
    images.then(
      () => (job.settled = true),
      () => (job.settled = true),
    );
    tileJobs.set(key, job);
    for (const [k, old] of tileJobs) {
      if (tileJobs.size <= MAX_TILE_JOBS) break;
      if (!old.settled || old.waiting > 0) continue;
      tileJobs.delete(k);
      old.images.then(
        (im) => old.left.forEach((p) => im[p].close()),
        () => {},
      );
    }
    return job;
  }

  let protocolAdded = false;
  function ensureProtocol() {
    if (protocolAdded) return;
    protocolAdded = true;
    maplibre.addProtocol(PROTOCOL, async (params, abort) => {
      const m = /^tpghash:\/\/([^/]+)\/(\d+)\/(\d+)\/(\d+)(\/marks)?/.exec(params.url);
      const spec = m ? fields.get(m[1]) : undefined;
      if (!m || !spec) throw new Error(`bad hash tile url ${params.url}`);
      const part: Part = m[5] ? 'marks' : 'wash';
      const key = `${m[1]}/${m[2]}/${m[3]}/${m[4]}`;
      let job = tileJobs.get(key);
      // a part already handed over is asked for again when its source dropped the tile: draw it afresh
      if (!job || !job.left.has(part)) job = startTileJob(key, { op: 'tile', ...spec, z: +m[2], x: +m[3], y: +m[4] });
      const j = job;
      j.waiting++;
      // the computation stops only when neither source wants it any more
      const gone = () => {
        j.waiting--;
        if (j.waiting > 0 || j.settled) return;
        j.stop.abort();
        if (tileJobs.get(key) === j) tileJobs.delete(key);
      };
      abort.signal.addEventListener('abort', gone, { once: true });
      try {
        const images = await j.images;
        if (abort.signal.aborted) throw abortError();
        j.waiting--;
        j.left.delete(part);
        if (!j.left.size && tileJobs.get(key) === j) tileJobs.delete(key);
        return { data: images[part] };
      } finally {
        abort.signal.removeEventListener('abort', gone);
      }
    });
  }

  /** Tile URL templates for the two raster sources showing this field: the wash and the marks. */
  function hashFieldUrls(spec: FieldSpec): Record<Part, string> {
    ensureProtocol();
    // one id per distinct field: a new limit or target is new tiles, an old one MapLibre's cache
    const key = [spec.detail, spec.withinKm, spec.fudgeKm, ...spec.targets.map((t) => `${t.lat},${t.lng}`)].join('_');
    let id = fieldIds.get(key);
    if (!id) {
      id = `f${fieldIds.size + 1}`;
      fieldIds.set(key, id);
      fields.set(id, { ...spec, targets: spec.targets.map((t) => ({ lat: t.lat, lng: t.lng })) });
    }
    return { wash: `${PROTOCOL}://${id}/{z}/{x}/{y}`, marks: `${PROTOCOL}://${id}/{z}/{x}/{y}/marks` };
  }

  // ── searches ──

  /** The best submission spot in the region (see bestInRegion). Jumps the tile queue. */
  async function findBestSpot(targets: { lat: number; lng: number }[], regions: LatLngBox[]): Promise<Spot | null> {
    const t0 = performance.now();
    const res = await call({ op: 'best', targets: targets.map((t) => ({ lat: t.lat, lng: t.lng })), regions }, { urgent: true });
    if (!('spot' in res)) throw new Error('hash worker sent no spot');
    lastBest = { at: t0, wallMs: performance.now() - t0, ...res.stats };
    return res.spot;
  }

  /**
   * The `count` cells nearest the photos whose hash lands within `winKm` of a
   * target (see nearestWinningSpots), nearest first, measured to the cell grown
   * by `fudgeKm`. Jumps the tile queue.
   */
  async function findNearSpots(
    targets: { lat: number; lng: number }[],
    winKm: number,
    photos: readonly { lat: number; lng: number }[],
    count: number,
    fudgeKm = 0,
  ): Promise<{ spots: NearSpot[]; exhausted: boolean }> {
    const ll = new Float64Array(photos.length * 2);
    photos.forEach((p, i) => {
      ll[2 * i] = p.lat;
      ll[2 * i + 1] = p.lng;
    });
    const t0 = performance.now();
    const res = await call({ op: 'near', targets: targets.map((t) => ({ lat: t.lat, lng: t.lng })), winKm, fudgeKm, photos: ll, count }, { urgent: true });
    if (!('near' in res)) throw new Error('hash worker sent no spots');
    lastNear = { at: t0, wallMs: performance.now() - t0, ...res.stats };
    return { spots: res.near, exhausted: res.exhausted };
  }

  /**
   * Every cell on Earth whose hash lands within `km` of a target, counted
   * exactly (see count.ts). Big radii take seconds: off the main thread.
   */
  async function countCells(targets: { lat: number; lng: number }[], km: number): Promise<CellCount> {
    const res = await call({ op: 'count', targets: targets.map((t) => ({ lat: t.lat, lng: t.lng })), km }, { urgent: true });
    if (!('cells' in res)) throw new Error('hash worker sent no count');
    return res.cells;
  }

  // ── speed readout ──

  let tilesInFlight = 0;
  let run: TileRun | null = null;
  const total = { tiles: 0, hashMs: 0, drawMs: 0, work: noWork() };
  let lastBest: SearchRun | null = null;
  let lastNear: SearchRun | null = null;

  /** The run a new tile joins: the current one, or a new one when the pool had gone idle. */
  function tileRun(): TileRun {
    if (tilesInFlight++ === 0 || !run) run = { start: performance.now(), end: null, tiles: 0, dropped: 0, hashMs: 0, drawMs: 0, work: noWork() };
    return run;
  }

  function noteTile(r: TileRun, res: Response) {
    if (!('stats' in res)) return;
    for (const into of [r, total]) {
      into.tiles++;
      into.hashMs += res.stats.ms;
      into.drawMs += res.stats.drawMs;
      addWork(into.work, res.stats.work);
    }
  }

  /** What the hashing has cost so far: a copy, safe to keep. */
  function hashSpeed(): HashSpeed {
    const copyWork = (w: Work): Work => ({ ...w });
    return {
      workers: workers.length || 1,
      busy: noWorkers ? 0 : workers.filter((s) => s.busy).length,
      queued: queue.length,
      run: run ? { ...run, work: copyWork(run.work) } : null,
      total: { ...total, work: copyWork(total.work) },
      best: lastBest && { ...lastBest, work: copyWork(lastBest.work) },
      near: lastNear && { ...lastNear, work: copyWork(lastNear.work) },
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (protocolAdded) maplibre.removeProtocol(PROTOCOL);
    protocolAdded = true; // never registered again
    for (const slot of workers) {
      slot.busy?.reject(new Error('hash client disposed'));
      slot.busy = null;
      slot.w.terminate();
    }
    for (const job of queue.splice(0)) job.reject(new Error('hash client disposed'));
    release();
  }

  return { hashFieldUrls, findBestSpot, findNearSpots, countCells, hashSpeed, dispose };
}
