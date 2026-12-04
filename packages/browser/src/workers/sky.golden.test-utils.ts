// Star Pinpoint's equivalence cases. golden.test-utils.ts says how the digests in sky.golden.test.ts
// were taken.
//
// - The star worker, whole: @tpg-kit/sky's createSkyHandler handed createStarCatalogLoader (over
//   the fetch a case drives), the data files and this package's decodeLuminance (over the
//   createImageBitmap and OffscreenCanvas a case drives). The photos are
//   @tpg-kit/sky's synthetic skies (test/synthetic.ts: the real catalogue seen from a known place
//   at a known moment through a known camera), drawn into sRGB pixels strip by strip as a canvas
//   would hand them over, one large enough to be binned 2×2. Stories: a sky that solves and the
//   fixes after it, a planet in the frame, a FOV prior far off but said to be that loose, too few
//   stars, exactly four, plain noise, random dots, an undecodable photo, no 2D canvas, the catalogue
//   failing (an HTTP error, the network, bytes that aren't a catalogue) and then loading, two
//   analyses at once, a fix before any analysis or for an older one (also after an analysis with no
//   plate), a fix that throws, no photo time, unknown messages.
// - The star client: analyses and fixes in any order, progress, replies for older requests
//   (dropped), unknown ids, errors, a Worker that crashes or can't be made, dispose.
// - The catalogue loader on its own: loads at once and in turn, every answer a server gives.
//
// The plate solver reads performance.now() for its time budget and reports its elapsed time, so
// while a case runs, calls from the solver's own file (identify.ts) see a clock that steps 7 ms per
// call (the trace counts them, so whether and how far the solver searched shows); any other caller
// sees the real one. The same goes for Date.now() from the worker's file.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadCatalogFromDisk, makeScene, type SceneSpec } from '../../../sky/test/synthetic';
import { canon, capturingConsole, rng } from '../golden.test-utils';

// biome-ignore lint/suspicious/noExplicitAny: both sides' modules and messages, structurally
type Any = any;

const pick = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
const tick = () => new Promise<void>((res) => setImmediate(res));
const settle = async (n = 20) => {
  for (let i = 0; i < n; i++) await tick();
};

const data = (file: string) => fileURLToPath(new URL(`../../../sky/data/${file}`, import.meta.url));
const STARS_BIN = readFileSync(data('stars.bin'));
/** star-names.json and constellations.json, as the app hands them over. */
export const NAMES = JSON.parse(readFileSync(data('star-names.json'), 'utf8')) as Array<[number, string]>;
export const CONSTELLATIONS = JSON.parse(readFileSync(data('constellations.json'), 'utf8'));
/** Where the loader is told stars.bin is. */
export const STARS_URL = 'https://example.invalid/assets/stars.bin';

// ── fetch, recorded ─────────────────────────────────────────────────────────

export type Answer = 'ok' | 404 | 503 | 'network' | 'corrupt' | 'truncated';
export type RecordingFetch = (url: string) => Promise<Any>;

/** A fetch that answers stars.bin by plan (then 'ok'), logging each request by its file name. */
function recordingFetch(plan: Answer[], log: (l: string) => void): RecordingFetch {
  return async (url: string) => {
    const name = String(url).split('/').pop();
    const answer = plan.shift() ?? 'ok';
    log(`fetch ${name} -> ${answer}`);
    await tick();
    if (answer === 'network') throw new TypeError('Failed to fetch');
    const status = typeof answer === 'number' ? answer : 200;
    const bytes = answer === 'corrupt' ? new Uint8Array(64).fill(7) : answer === 'truncated' ? STARS_BIN.subarray(0, 40) : STARS_BIN;
    return {
      ok: status === 200,
      status,
      arrayBuffer: async () => {
        log(`  read ${name}`);
        await tick();
        return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      },
    };
  };
}

// ── The clocks ──────────────────────────────────────────────────────────────

function installClocks(photoTime: number) {
  const realNow = performance.now.bind(performance);
  const realDateNow = Date.now;
  let clock = 0;
  performance.now = () => (new Error().stack?.includes('identify.ts') ? (clock += 7) : realNow());
  Date.now = () => (/sky[.-]worker\.ts/.test(new Error().stack ?? '') ? photoTime : realDateNow());
  return {
    /** How often the solver has read its clock: whether it ran, and how far it searched. */
    reads: () => clock / 7,
    restore: () => {
      performance.now = realNow;
      Date.now = realDateNow;
    },
  };
}

// ── Photos: synthetic skies as a canvas hands them over ─────────────────────

const cat = loadCatalogFromDisk();
const scenes = new Map<string, Array<{ x: number; y: number; flux: number }>>();

export interface PhotoSpec {
  kind: 'sky' | 'dots' | 'noise' | 'few' | 'four' | 'undecodable';
  width: number;
  height: number;
  scene?: Omit<SceneSpec, 'date' | 'width' | 'height'> & { date: string };
  seed: number;
}

function starsOf(p: PhotoSpec): Array<{ x: number; y: number; flux: number }> {
  const key = JSON.stringify(p);
  let stars = scenes.get(key);
  if (stars) return stars;
  const r = rng(p.seed);
  if (p.kind === 'sky' && p.scene) {
    const s = makeScene(cat, { ...p.scene, date: new Date(p.scene.date), width: p.width, height: p.height });
    stars = s.detections.map((d) => ({ x: d.x, y: d.y, flux: d.flux }));
  } else if (p.kind === 'dots') {
    stars = Array.from({ length: 40 }, () => ({ x: 20 + r() * (p.width - 40), y: 20 + r() * (p.height - 40), flux: Math.pow(10, -0.4 * (1 + 4 * r())) }));
  } else if (p.kind === 'few' || p.kind === 'four') {
    stars = Array.from({ length: p.kind === 'few' ? 3 : 4 }, (_, i) => ({ x: (p.width * (i + 1)) / 5, y: p.height / 2 + 40 * i, flux: 1 }));
  } else stars = [];
  scenes.set(key, stars);
  return stars;
}

const SRGB = (() => {
  const t = new Uint8Array(4096);
  for (let i = 0; i < 4096; i++) {
    const c = i / 4095;
    const s = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
    t[i] = Math.round(s * 255);
  }
  return t;
})();

/** Rows y0 … y0 + rows of the photo as RGBA (sRGB): a faint sky, noise, Gaussian stars. */
function renderRows(p: PhotoSpec, y0: number, rows: number): Uint8ClampedArray<ArrayBuffer> {
  const W = p.width;
  const lin = new Float32Array(W * rows);
  for (let y = 0; y < rows; y++) {
    const gy = y0 + y;
    for (let x = 0; x < W; x++) {
      let h = Math.imul(x + 1, 0x27d4eb2d) ^ Math.imul(gy + 1, 0x165667b1) ^ p.seed;
      h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
      h ^= h >>> 13;
      const u = ((h >>> 0) % 1000) / 1000;
      lin[y * W + x] = 0.004 + 0.002 * (gy / p.height) + 0.003 * (u - 0.5);
    }
  }
  const s = 1.2;
  for (const st of starsOf(p)) {
    if (st.y + 7 < y0 || st.y - 7 >= y0 + rows) continue;
    const amp = (st.flux * 30) / (2 * Math.PI * s * s);
    for (let y = Math.max(y0, Math.floor(st.y - 6)); y <= Math.min(y0 + rows - 1, st.y + 6); y++)
      for (let x = Math.max(0, Math.floor(st.x - 6)); x <= Math.min(W - 1, st.x + 6); x++) {
        const dx = x + 0.5 - st.x;
        const dy = y + 0.5 - st.y;
        lin[(y - y0) * W + x] += amp * Math.exp(-(dx * dx + dy * dy) / (2 * s * s));
      }
  }
  const out = new Uint8ClampedArray(W * rows * 4);
  for (let i = 0; i < lin.length; i++) {
    const v = SRGB[Math.max(0, Math.min(4095, Math.floor(lin[i] * 4095)))];
    out[i * 4] = v;
    out[i * 4 + 1] = v;
    out[i * 4 + 2] = v;
    out[i * 4 + 3] = 255;
  }
  return out;
}

/** createImageBitmap and OffscreenCanvas as a Worker has them, drawing PhotoSpec photos. */
function installCanvas(log: (l: string) => void, has2d: boolean) {
  const g = globalThis as Any;
  const saved = { cib: g.createImageBitmap, canvas: g.OffscreenCanvas };
  g.createImageBitmap = async (blob: Blob, opts: unknown) => {
    const spec = JSON.parse(await blob.text()) as PhotoSpec;
    log(`createImageBitmap(${spec.kind} ${spec.width}x${spec.height}, ${canon(opts)})`);
    await tick();
    if (spec.kind === 'undecodable') throw new Error('The source image could not be decoded.');
    return { width: spec.width, height: spec.height, spec, close: () => log('bitmap.close()') };
  };
  g.OffscreenCanvas = class {
    constructor(
      readonly width: number,
      readonly height: number,
    ) {
      log(`new OffscreenCanvas(${width}, ${height})`);
    }
    getContext(kind: string, opts: unknown) {
      log(`getContext(${kind}, ${canon(opts)})`);
      if (!has2d) return null;
      let drawn: { spec: PhotoSpec; dy: number } | null = null;
      return {
        clearRect: (...a: number[]) => log(`clearRect(${a.join(', ')})`),
        drawImage: (bmp: { spec: PhotoSpec }, dx: number, dy: number) => {
          log(`drawImage(bitmap, ${dx}, ${dy})`);
          drawn = { spec: bmp.spec, dy };
        },
        getImageData: (sx: number, sy: number, sw: number, sh: number) => {
          log(`getImageData(${sx}, ${sy}, ${sw}, ${sh})`);
          if (!drawn) return { data: new Uint8ClampedArray(sw * sh * 4) };
          return { data: renderRows(drawn.spec, sy - drawn.dy, sh) };
        },
      };
    }
  };
  return () => {
    if (saved.cib === undefined) delete g.createImageBitmap;
    else g.createImageBitmap = saved.cib;
    if (saved.canvas === undefined) delete g.OffscreenCanvas;
    else g.OffscreenCanvas = saved.canvas;
  };
}

// ── The star worker ─────────────────────────────────────────────────────────

/** The handler under test, posting through `post` and fetching through `fetch`. */
export type MakeSkyHandler = (post: (msg: Any) => void, fetch: RecordingFetch) => Promise<(req: Any) => void>;

const COPENHAGEN = {
  lat: 55.68,
  lng: 12.57,
  date: '2026-01-15T22:00:00Z',
  hfovDeg: 69,
  azimuthDeg: 180,
  altitudeDeg: 25,
  rollDeg: 3,
  magLimit: 4.5,
  noisePx: 0.2,
  seed: 7,
};
const LA_WIDE = {
  lat: 34.05,
  lng: -118.25,
  date: '2026-07-06T06:30:00Z',
  hfovDeg: 102,
  azimuthDeg: 40,
  altitudeDeg: 70,
  rollDeg: -10,
  magLimit: 4,
  k1: -0.03,
  noisePx: 0.2,
  seed: 3,
};
const JUPITER = { ...COPENHAGEN, azimuthDeg: 150, altitudeDeg: 40 };
const CAPE_TELE = {
  lat: -33.9,
  lng: 18.4,
  date: '2026-05-01T20:00:00Z',
  hfovDeg: 26,
  azimuthDeg: 200,
  altitudeDeg: 50,
  rollDeg: 20,
  magLimit: 6.5,
  noisePx: 0.2,
  seed: 5,
};

const sky = (scene: typeof COPENHAGEN | typeof JUPITER | typeof LA_WIDE | typeof CAPE_TELE, width = 1200, height = 900): PhotoSpec => ({
  kind: 'sky',
  width,
  height,
  scene,
  seed: scene.seed,
});

type Step =
  | { analyze: PhotoSpec; hfov?: number; hfovRelSigma?: number; noDate?: boolean; dateISO?: string; wait?: boolean }
  | { fix: 'last' | 'older' | 'none'; clues: 'level' | 'accel' | 'stars' | 'throws'; dateISO?: string }
  | { other: string }
  | { settle: true };

export interface SkyStory {
  name: string;
  fetches?: Answer[];
  has2d?: boolean;
  steps: Step[];
}

export const SKY_STORIES: SkyStory[] = [
  {
    name: 'a phone sky that solves, then its fixes',
    steps: [
      { analyze: sky(COPENHAGEN), hfov: 69 * 1.03 },
      { fix: 'last', clues: 'level' },
      { fix: 'last', clues: 'accel' },
      { fix: 'older', clues: 'level' },
      // An analysis with no plate forgets the last one: a fix for the solved sky now has nothing.
      { analyze: { kind: 'noise', width: 640, height: 480, seed: 6 }, hfov: 60 },
      { fix: 'older', clues: 'level' },
    ],
  },
  {
    name: 'an ultra-wide with distortion, no photo time, then a fix that throws',
    steps: [
      { analyze: sky(LA_WIDE), hfov: 102, noDate: true },
      { fix: 'last', clues: 'throws', dateISO: LA_WIDE.date },
    ],
  },
  {
    name: 'a deep telephoto field with a loose FOV prior, a fix from the stars alone, then a prior 30 % off but said to be that loose',
    steps: [
      { analyze: sky(CAPE_TELE), hfov: 27, hfovRelSigma: 0.1 },
      { fix: 'last', clues: 'stars' },
      { analyze: sky(CAPE_TELE), hfov: 34, hfovRelSigma: 0.35 },
    ],
  },
  {
    name: 'a planet in the frame: its label, and its parallax in the fix',
    steps: [
      { analyze: sky(JUPITER), hfov: 69 },
      { fix: 'last', clues: 'level' },
    ],
  },
  { name: 'a photo big enough to bin 2x2', steps: [{ analyze: sky(COPENHAGEN, 6000, 4200), hfov: 69 }] },
  {
    name: 'too few stars, just enough, plain noise, random dots, then a fix with no analysis left',
    steps: [
      { analyze: { kind: 'few', width: 900, height: 600, seed: 1 }, hfov: 60 },
      { analyze: { kind: 'four', width: 900, height: 600, seed: 1 }, hfov: 60 },
      { analyze: { kind: 'noise', width: 640, height: 480, seed: 2 }, hfov: 60 },
      { analyze: { kind: 'dots', width: 900, height: 600, seed: 3 }, hfov: 60 },
      { fix: 'last', clues: 'level' },
    ],
  },
  {
    name: 'an undecodable photo, then a sky',
    steps: [{ analyze: { kind: 'undecodable', width: 10, height: 10, seed: 4 } }, { analyze: sky(COPENHAGEN), hfov: 69 }, { fix: 'last', clues: 'level' }],
  },
  { name: 'no 2D canvas', has2d: false, steps: [{ analyze: sky(COPENHAGEN), hfov: 69 }] },
  {
    name: 'the catalogue fails over HTTP, then loads',
    fetches: [404],
    steps: [
      { analyze: sky(COPENHAGEN), hfov: 69 },
      { fix: 'last', clues: 'level' },
      { analyze: sky(COPENHAGEN), hfov: 69 },
      { analyze: sky(COPENHAGEN), hfov: 69 },
    ],
  },
  {
    name: 'the network fails, then bytes that are no catalogue, then a server error, then it loads',
    fetches: ['network', 'corrupt', 'truncated', 503],
    steps: [
      { analyze: sky(COPENHAGEN), hfov: 69 },
      { analyze: sky(COPENHAGEN), hfov: 69 },
      { analyze: sky(COPENHAGEN), hfov: 69 },
      { analyze: sky(COPENHAGEN), hfov: 69 },
      { analyze: sky(COPENHAGEN), hfov: 69 },
    ],
  },
  {
    name: 'two analyses at once share one catalogue load',
    steps: [
      { analyze: sky(COPENHAGEN), hfov: 69, wait: false },
      { analyze: sky(LA_WIDE), hfov: 102 },
      { settle: true },
      { fix: 'last', clues: 'accel' },
      { fix: 'older', clues: 'accel' },
    ],
  },
  {
    name: 'a fix before any analysis, and messages of no known type',
    steps: [{ fix: 'none', clues: 'level' }, { other: 'cancel' }, { other: 'analyse' }, { analyze: { kind: 'noise', width: 320, height: 240, seed: 9 } }],
  },
];

const tally = new Map<string, number>();
/** How often each reply came back, over every story so far. */
export const skyReplies = (): Record<string, number> => Object.fromEntries([...tally].sort());

export async function skyHandlerCase(make: MakeSkyHandler, story: SkyStory): Promise<string> {
  const lines: string[] = [];
  const log = (l: string) => lines.push(l);
  const restoreCanvas = installCanvas(log, story.has2d ?? true);
  const clocks = installClocks(Date.parse('2026-01-15T22:00:00Z'));
  try {
    const answers: Array<{ type: string; id: number }> = [];
    const handle = await make(
      (msg) => {
        answers.push(msg);
        if (msg.type !== 'progress') {
          const k =
            msg.type === 'error'
              ? `error: ${msg.message}`
              : msg.type === 'analyzed'
                ? `analyzed, ${msg.plate ? 'solved' : 'no plate'}`
                : `fixed, ${msg.result ? (msg.result.quality ?? 'result') : 'null'}`;
          tally.set(k, (tally.get(k) ?? 0) + 1);
        }
        log(`post ${canon(msg)}`);
      },
      recordingFetch([...(story.fetches ?? [])], log),
    );
    let id = 0;
    const analyses: number[] = [];
    const { log: consoleLines } = await capturingConsole(async () => {
      for (const step of story.steps) {
        if ('settle' in step) {
          await settle(40);
          continue;
        }
        const reqId = ++id;
        let req: Any;
        if ('analyze' in step) {
          analyses.push(reqId);
          req = { type: 'analyze', id: reqId, blob: new Blob([JSON.stringify(step.analyze)]) };
          if (!step.noDate) req.dateISO = step.dateISO ?? step.analyze.scene?.date ?? '2026-03-01T21:00:00Z';
          if (step.hfov !== undefined) req.hfovDeg = step.hfov;
          if (step.hfovRelSigma !== undefined) req.hfovRelSigma = step.hfovRelSigma;
        } else if ('fix' in step) {
          const analysisId = step.fix === 'last' ? (analyses.at(-1) ?? 0) : step.fix === 'older' ? (analyses.at(-2) ?? 0) : 99;
          req = { type: 'fix', id: reqId, analysisId, dateISO: step.dateISO ?? '2026-01-15T22:00:00Z', timeSigmaS: 2 };
          if (step.clues === 'level') req.level = { sigmaDeg: 1 };
          if (step.clues === 'accel') req.accel = { up: [0.03, -0.906, 0.423], sigmaDeg: 1.5 };
          if (step.clues === 'throws') req.horizon = { points: null, heightM: 2 };
        } else req = { type: step.other, id: reqId };
        log(`send ${canon({ ...req, blob: req.blob ? 'photo' : undefined })}`);
        const before = answers.length;
        handle(req);
        if ('analyze' in step && step.wait === false) continue;
        // Wait for this request's last word (an analysis ends with 'analyzed' or 'error').
        for (let i = 0; i < 2000; i++) {
          if (answers.slice(before).some((a) => a.id === reqId && a.type !== 'progress')) break;
          if ('other' in step && i > 20) break;
          await tick();
        }
        log(`  solver clock reads so far: ${clocks.reads()}`);
      }
      await settle(10);
    });
    lines.push(...consoleLines);
    return lines.join('\n');
  } finally {
    clocks.restore();
    restoreCanvas();
  }
}

// ── The star client ─────────────────────────────────────────────────────────

export interface SkyClientLike {
  analyze(req: Any, onStage?: (s: string) => void): Promise<unknown>;
  fix(req: Any): Promise<unknown>;
  dispose(): void;
}
export type MakeSkyClient = (spawn: () => ScriptedSkyWorker) => Promise<SkyClientLike>;

export class ScriptedSkyWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: { message?: string }) => void) | null = null;
  readonly posted: Array<{ type: string; id: number }> = [];
  constructor(
    private readonly log: (l: string) => void,
    readonly n: number,
  ) {}
  postMessage(msg: Any): void {
    this.posted.push(msg);
    this.log(`worker ${this.n} gets ${canon({ ...msg, blob: msg.blob ? 'photo' : undefined })}`);
  }
  terminate(): void {
    this.log(`worker ${this.n} terminated`);
  }
}

export const CLIENT_SEEDS = Array.from({ length: 50 }, (_, i) => 5301 + i * 17);

export async function skyClientCase(make: MakeSkyClient, seed: number): Promise<string> {
  const r = rng(seed);
  const lines: string[] = [];
  const log = (l: string) => lines.push(l);
  const workers: ScriptedSkyWorker[] = [];
  let spawns = 0;
  const failSpawn = r() < 0.15 ? 1 + Math.floor(r() * 3) : 0;
  const spawn = () => {
    spawns++;
    log(`spawn #${spawns}`);
    if (spawns === failSpawn) throw new Error('Worker blocked by the page');
    const w = new ScriptedSkyWorker(log, spawns);
    workers.push(w);
    return w;
  };
  const client = await make(spawn);
  const { log: consoleLines } = await capturingConsole(async () => {
    const steps = 6 + Math.floor(r() * 12);
    let call = 0;
    for (let s = 0; s < steps; s++) {
      const op = pick(r, ['analyze', 'analyze', 'fix', 'fix', 'reply', 'reply', 'reply', 'progress', 'error', 'crash', 'unknown', 'dispose'] as const);
      const w = workers.at(-1);
      if (op === 'analyze' || op === 'fix') {
        const k = ++call;
        const req =
          op === 'analyze'
            ? { blob: new Blob(['photo']), dateISO: '2026-02-01T20:00:00Z', hfovDeg: 60 }
            : { analysisId: 1, dateISO: '2026-02-01T20:00:00Z', timeSigmaS: 1 };
        try {
          const p = op === 'analyze' ? client.analyze(req, (st) => log(`call ${k} stage ${st}`)) : client.fix(req);
          p.then(
            (v) => log(`call ${k} resolves ${canon(v)}`),
            (e: Error) => log(`call ${k} rejects ${e.message}`),
          );
          log(`call ${k}: ${op}`);
        } catch (e) {
          log(`call ${k}: ${op} throws ${(e as Error).message}`);
        }
      } else if (op === 'dispose') {
        log('dispose');
        client.dispose();
      } else if (w) {
        const target = w.posted.length ? pick(r, w.posted) : null;
        if (op === 'reply' && target)
          w.onmessage?.({
            data:
              target.type === 'analyze'
                ? { type: 'analyzed', id: target.id, width: 4, height: 3, detections: [], plate: null, labels: [], constellations: [] }
                : { type: 'fixed', id: target.id, result: null },
          });
        else if (op === 'progress' && target)
          w.onmessage?.({ data: { type: 'progress', id: target.id, stage: pick(r, ['decoding', 'detecting', 'matching']) } });
        else if (op === 'error' && target) w.onmessage?.({ data: { type: 'error', id: target.id, message: 'Not enough stars' } });
        else if (op === 'unknown') w.onmessage?.({ data: { type: 'fixed', id: 1000 + s, result: null } });
        else if (op === 'crash') {
          log(`worker ${w.n} crashes`);
          w.onerror?.(r() < 0.5 ? { message: 'Uncaught RangeError: out of memory' } : {});
        }
        log(`(${op}${target ? ` for ${target.type} ${target.id}` : ''})`);
      }
      await settle(3);
    }
    await settle(5);
  });
  lines.push(...consoleLines);
  return lines.join('\n');
}

// ── The catalogue loader alone ──────────────────────────────────────────────

export type MakeLoader = (fetch: RecordingFetch) => Promise<() => Promise<Any>>;
export const LOADER_SEEDS = Array.from({ length: 16 }, (_, i) => 4401 + i * 13);

export async function loaderCase(make: MakeLoader, seed: number): Promise<string> {
  const r = rng(seed);
  const lines: string[] = [];
  const log = (l: string) => lines.push(l);
  const plan: Answer[] = Array.from({ length: 4 }, () => pick(r, ['ok', 404, 503, 'network', 'corrupt', 'truncated'] as const));
  log(`plan ${plan.join(', ')}`);
  const load = await make(recordingFetch(plan, log));
  const summary = (c: Any) => canon({ count: c.count, epoch: c.epoch, ra: c.ra, dec: c.dec, pmra: c.pmra, pmde: c.pmde, mag: c.mag, names: c.names });
  const { log: consoleLines } = await capturingConsole(async () => {
    const rounds = 2 + Math.floor(r() * 4);
    for (let k = 0; k < rounds; k++) {
      const at = 1 + Math.floor(r() * 3);
      const calls = Array.from({ length: at }, () => load());
      log(`round ${k}: ${at} at once, ${calls.every((c) => c === calls[0]) ? 'one promise' : 'several promises'}`);
      const results = await Promise.allSettled(calls);
      for (const res of results) log(res.status === 'fulfilled' ? `  catalogue ${summary(res.value)}` : `  fails ${res.reason?.name}: ${res.reason?.message}`);
    }
  });
  lines.push(...consoleLines);
  return lines.join('\n');
}
