// The photo area's equivalence cases. golden.test-utils.ts says how the digests in
// photos.golden.test.ts were taken; the cases give createDecodeClient a scripted worker.
//
// - Lens profiles: random EXIF (make, model, lens, focal lengths, digital zoom), calibrations in and
//   out of range, loads, forgets, and what localStorage held before (nothing, a map, broken or odd
//   JSON, entries out of range), a full quota that refuses writes by count, and no localStorage.
// - Camera profiles: valid and invalid presets, replacements by id, deletes, the FOV each gives,
//   their descriptions, and the same stored states.
// - The decode client: every way a job ends (a JPEG, an error text, an empty reply, a crash with
//   and without a message, a timeout, replies after it ended, a Worker that can't be made, a file
//   that can't be read), what it posts (the bytes, transferred), its timers and terminations.
// - openPhoto: synthetic JPEG, PNG, GIF, HEIF, TIFF, camera RAW, JPEG XL, AVIF and unknown files in
//   browsers that show more or fewer formats natively (each with a FileReader, which exifr reads with), the decode worker answering or failing, the
//   canvas rotation working or not, every busy message, object URL and canvas call.
//
// Each case records every result, stored byte, console line and call to the fakes.

import { sniffPhotoFormat } from '@tpg-kit/pinpoint';
import { vi } from 'vitest';
import { canon, capturingConsole, clearPlatform, dumpLocal, installLocal, rng } from '../golden.test-utils';
import { cameraTiff, concat, jpegSize, makeAvif, makeGif, makeHeif, makeJpeg, makeJxl, makePng } from './photo-files.test-utils';

// biome-ignore lint/suspicious/noExplicitAny: both sides' modules, structurally
type Any = any;

const pick = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
const T0 = 1_700_000_000_000;
const settle = async (n = 30) => {
  for (let i = 0; i < n; i++) await new Promise<void>((r) => setImmediate(r));
};
const hex = (u8: Uint8Array) => Array.from(u8, (b) => b.toString(16).padStart(2, '0')).join('');

async function outcomeOf(p: Promise<unknown> | (() => unknown)): Promise<string> {
  try {
    return `ok ${canon(await (typeof p === 'function' ? p() : p))}`;
  } catch (e) {
    return `throws ${e instanceof Error ? `${e.name}: ${e.message}` : canon(e)}`;
  }
}

export const PROFILE_BACKENDS = ['local', 'memory'] as const;
export type ProfileBackend = (typeof PROFILE_BACKENDS)[number];

let refused = 0;
/** Writes a full quota has refused so far, over every profile case. */
export const profileWritesRefused = () => refused;

function installProfiles(r: () => number, backend: ProfileBackend, lines: string[]) {
  clearPlatform();
  if (backend === 'memory') return null;
  const tight = r() < 0.4;
  let writes = 0;
  lines.push(`quota ${tight ? 'tight' : 'roomy'}`);
  return installLocal(() => {
    writes++;
    if (tight && writes % 3 === 0) {
      refused++;
      return true;
    }
    return false;
  });
}

// ── Lens profiles ───────────────────────────────────────────────────────────

export interface LensModule {
  lensProfileKey(exif: Any): string | null;
  loadLensProfile(exif: Any): unknown;
  saveLensProfile(exif: Any, data: { fovScale: number; k1?: number }): void;
  clearLensProfile(exif: Any): void;
}

export const LENS_SEEDS = Array.from({ length: 30 }, (_, i) => 7001 + i * 37);
const LENS_KEY = 'tpg_pinpoint_lens_profiles';

const MAKES = ['Acme', 'Lumen', '', undefined];
const MODELS = ['Model One', 'Model Two', '', undefined];
const LENSES = [undefined, 'Lens Wide', 'Lens Tele', ''];
const FOCALS = [undefined, 0, 4.25, 6, 6.005, 12.345, 26];
const FOCALS35 = [undefined, 0, 13, 26, 77.95, 78];
const ZOOMS = [undefined, 0, 1, 1.5, 2, 10.125];
const SCALES = [0.962, 0.7, 1.3, 0.71, 1.29, 0.4, 1, 0.958, Number.NaN];
const K1S = [undefined, 0, -0.02, 0.49, 0.5, -0.6];

function lensExif(r: () => number): Record<string, unknown> {
  const e: Record<string, unknown> = {};
  const set = (k: string, v: unknown) => {
    if (v !== undefined) e[k] = v;
  };
  set('make', pick(r, MAKES));
  set('model', pick(r, MODELS));
  set('lensModel', pick(r, LENSES));
  set('focalLengthMm', pick(r, FOCALS));
  set('focalLength35mm', pick(r, FOCALS35));
  set('digitalZoomRatio', pick(r, ZOOMS));
  return e;
}

function lensStored(r: () => number, keys: string[]): string | null {
  const kind = pick(r, ['none', 'none', 'map', 'map', 'broken', 'null', 'array', 'text', 'number', 'odd'] as const);
  if (kind === 'none') return null;
  if (kind === 'broken') return '{not json';
  if (kind === 'null') return 'null';
  if (kind === 'array') return '[{"fovScale":0.9}]';
  if (kind === 'text') return '"profiles"';
  if (kind === 'number') return '42';
  const map: Record<string, unknown> = {};
  for (const k of keys.slice(0, 1 + Math.floor(r() * 3))) {
    map[k] =
      kind === 'map'
        ? {
            fovScale: pick(r, [0.95, 1.02, 0.8, 0.7, 1.3]),
            ...(r() < 0.5 ? { k1: pick(r, [-0.03, 0.01, 0.5, -0.5]) } : {}),
            samples: 1 + Math.floor(r() * 4),
            updatedAt: '2025-01-01T00:00:00.000Z',
          }
        : pick(r, [null, 7, { fovScale: '0.9' }, { fovScale: 1.5 }, { fovScale: 0.9, k1: 0.7 }, { fovScale: 0.9, samples: 'x' }, { k1: 0.1 }]);
  }
  return JSON.stringify(map);
}

export async function lensCase(load: () => Promise<LensModule>, backend: ProfileBackend, seed: number): Promise<string> {
  const r = rng(seed);
  const lines: string[] = [];
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    const storage = installProfiles(r, backend, lines);
    const exifs = Array.from({ length: 4 }, () => lensExif(r));
    const m = await load();
    const keys = exifs.map((e) => m.lensProfileKey(e)).filter((k): k is string => k !== null);
    const before = lensStored(r, keys.length ? keys : ['Acme|Model One||f=6.00|e=78.0|z=1.00']);
    if (storage && before !== null) storage.map.set(LENS_KEY, before);
    lines.push(`stored before ${before}`);
    const { value, log } = await capturingConsole(async () => {
      const steps = 8 + Math.floor(r() * 12);
      for (let s = 0; s < steps; s++) {
        vi.setSystemTime(T0 + s * 61_000);
        const ex = pick(r, exifs);
        const op = Math.floor(r() * 6);
        if (op <= 1) {
          const data: { fovScale: number; k1?: number } = { fovScale: pick(r, SCALES) };
          const k1 = pick(r, K1S);
          if (k1 !== undefined || r() < 0.3) data.k1 = k1;
          lines.push(`save ${canon(ex)} ${canon(data)} -> ${await outcomeOf(() => m.saveLensProfile(ex, data))}`);
        } else if (op === 2) lines.push(`load ${canon(ex)} -> ${await outcomeOf(() => m.loadLensProfile(ex))}`);
        else if (op === 3) lines.push(`clear ${canon(ex)} -> ${await outcomeOf(() => m.clearLensProfile(ex))}`);
        else if (op === 4) lines.push(`key ${canon(ex)} -> ${await outcomeOf(() => m.lensProfileKey(ex))}`);
        else if (storage) {
          const v = lensStored(r, keys.length ? keys : ['k']);
          if (v === null) storage.map.delete(LENS_KEY);
          else storage.map.set(LENS_KEY, v);
          lines.push(`stored now ${v}`);
        }
        lines.push(`  ${dumpLocal(storage)}`);
      }
      return lines;
    });
    return [...value, ...log].join('\n');
  } finally {
    vi.useRealTimers();
    clearPlatform();
  }
}

// ── Camera profiles ─────────────────────────────────────────────────────────

export interface CameraModule {
  profileHfov(profile: Any, w: number, h: number): number;
  describeProfile(profile: Any): string;
  loadCameraProfiles(): unknown[];
  saveCameraProfile(profile: Any): unknown[];
  deleteCameraProfile(id: string): unknown[];
}

export const CAMERA_SEEDS = Array.from({ length: 30 }, (_, i) => 7501 + i * 41);
const CAMERA_KEY = 'tpg_pinpoint_camera_profiles';

function cameraProfile(r: () => number): Record<string, unknown> {
  const equiv = r() < 0.4;
  return {
    id: pick(r, ['p1', 'p2', 'p3']),
    name: pick(r, ['Main', 'Tele', 'Wide', '']),
    sensorWidthMm: equiv ? 36 : pick(r, [36, 23.5, 6.17, 0, -1]),
    sensorHeightMm: equiv ? 24 : pick(r, [24, 15.6, 4.55, 0]),
    sensorLabel: equiv ? '35mm-equivalent' : pick(r, ['full frame', 'custom', 'APS-C', '1/2.55"']),
    focalMm: pick(r, [24, 50, 4.25, 0, 135, 7.5]),
    equiv,
    updatedAt: new Date().toISOString(),
  };
}

function cameraStored(r: () => number): string | null {
  const kind = pick(r, ['none', 'none', 'list', 'list', 'mixed', 'broken', 'object', 'null'] as const);
  if (kind === 'none') return null;
  if (kind === 'broken') return '[{"id":';
  if (kind === 'object') return '{"id":"p1"}';
  if (kind === 'null') return 'null';
  const list: unknown[] = Array.from({ length: 1 + Math.floor(r() * 3) }, () => cameraProfile(r));
  if (kind === 'mixed')
    list.push(null, 3, 'x', { id: 'p9', name: 'No sensor', focalMm: 20 }, { id: 7, name: 'Bad id', sensorWidthMm: 36, sensorHeightMm: 24, focalMm: 20 });
  return JSON.stringify(list);
}

const SIZES: Array<[number, number]> = [
  [6000, 4000],
  [4000, 6000],
  [4032, 3024],
  [1, 1],
  [0, 0],
];

export async function cameraCase(load: () => Promise<CameraModule>, backend: ProfileBackend, seed: number): Promise<string> {
  const r = rng(seed);
  const lines: string[] = [];
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(T0);
  try {
    const storage = installProfiles(r, backend, lines);
    const before = cameraStored(r);
    if (storage && before !== null) storage.map.set(CAMERA_KEY, before);
    lines.push(`stored before ${before}`);
    const m = await load();
    const { value, log } = await capturingConsole(async () => {
      const steps = 8 + Math.floor(r() * 10);
      for (let s = 0; s < steps; s++) {
        vi.setSystemTime(T0 + s * 59_000);
        const op = Math.floor(r() * 6);
        if (op <= 1) {
          const p = cameraProfile(r);
          lines.push(`save ${canon(p)} -> ${await outcomeOf(() => m.saveCameraProfile(p))}`);
        } else if (op === 2) {
          const id = pick(r, ['p1', 'p2', 'p3', 'p9']);
          lines.push(`delete ${id} -> ${await outcomeOf(() => m.deleteCameraProfile(id))}`);
        } else if (op === 3) lines.push(`load -> ${await outcomeOf(() => m.loadCameraProfiles())}`);
        else if (op === 4) {
          const p = cameraProfile(r);
          const [w, h] = pick(r, SIZES);
          lines.push(`hfov ${canon(p)} ${w}x${h} -> ${await outcomeOf(() => m.profileHfov(p, w, h))}`);
          lines.push(`describe -> ${await outcomeOf(() => m.describeProfile(p))}`);
        } else if (storage) {
          const v = cameraStored(r);
          if (v === null) storage.map.delete(CAMERA_KEY);
          else storage.map.set(CAMERA_KEY, v);
          lines.push(`stored now ${v}`);
        }
        lines.push(`  ${dumpLocal(storage)}`);
      }
      return lines;
    });
    return [...value, ...log].join('\n');
  } finally {
    vi.useRealTimers();
    clearPlatform();
  }
}

// ── A scripted decode Worker, and fake timers ───────────────────────────────

/** What the scripted Worker does after a post, step by step (each after a turn of the event loop). */
export type WorkerStep =
  | { reply: 'jpeg'; width: number; height: number }
  | { reply: 'garbage' }
  | { reply: 'error'; text: string }
  | { reply: 'empty' }
  | { crash: string | undefined }
  | { fire: 'timer' };

export class ScriptedWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: { message?: string }) => void) | null = null;
  constructor(
    private readonly log: (line: string) => void,
    private readonly steps: WorkerStep[],
    private readonly timers: FakeTimers,
  ) {}
  postMessage(message: Any, transfer?: ArrayBuffer[]): void {
    const buffer = message?.buffer as ArrayBuffer;
    this.log(
      `post ${canon(Object.keys(message))} kind=${message.kind} bytes=${hex(new Uint8Array(buffer))} transfer=${transfer?.length ?? 'none'} same=${transfer?.[0] === buffer}`,
    );
    structuredClone(message, { transfer: transfer ?? [] });
    this.log(`  left behind: ${buffer.byteLength} bytes`);
    void this.play();
  }
  terminate(): void {
    this.log('terminate');
  }
  private async play() {
    for (const step of this.steps) {
      await new Promise<void>((r) => setImmediate(r));
      if ('fire' in step) {
        this.log('timer fires');
        this.timers.fireAll();
      } else if ('crash' in step) {
        this.log(`crash ${String(step.crash)}`);
        this.onerror?.(step.crash === undefined ? {} : { message: step.crash });
      } else if (step.reply === 'jpeg') {
        this.log(`reply jpeg ${step.width}x${step.height}`);
        this.onmessage?.({ data: { blob: new Blob([makeJpeg(step.width, step.height)], { type: 'image/jpeg' }) } });
      } else if (step.reply === 'garbage') {
        this.log('reply garbage');
        this.onmessage?.({ data: { blob: new Blob([new Uint8Array([1, 2, 3, 4, 5])]) } });
      } else if (step.reply === 'error') {
        this.log(`reply error ${JSON.stringify(step.text)}`);
        this.onmessage?.({ data: { error: step.text } });
      } else {
        this.log('reply empty');
        this.onmessage?.({ data: {} });
      }
    }
  }
}

/** setTimeout / clearTimeout as globals that only fire when told to (both sides read the globals). */
export class FakeTimers {
  private next = 1;
  private readonly live = new Map<number, () => void>();
  private saved: { set: typeof setTimeout; clear: typeof clearTimeout } | null = null;
  constructor(private readonly log: (line: string) => void) {}
  install(): void {
    const g = globalThis as Any;
    this.saved = { set: g.setTimeout, clear: g.clearTimeout };
    g.setTimeout = (fn: () => void, ms: number) => {
      const id = this.next++;
      this.log(`setTimeout #${id} ${ms} ms`);
      this.live.set(id, fn);
      return id;
    };
    g.clearTimeout = (id: number) => {
      this.log(`clearTimeout #${id}${this.live.has(id) ? '' : ' (not live)'}`);
      this.live.delete(id);
    };
  }
  fireAll(): void {
    for (const [id, fn] of [...this.live]) {
      this.live.delete(id);
      fn();
    }
  }
  restore(): void {
    if (!this.saved) return;
    const g = globalThis as Any;
    g.setTimeout = this.saved.set;
    g.clearTimeout = this.saved.clear;
    this.saved = null;
  }
}

/** A case's Worker maker: `spawn()` hands the next scripted Worker out (or throws, when told to). */
export type SpawnDecodeWorker = () => ScriptedWorker;

// ── The decode client ───────────────────────────────────────────────────────

export interface DecodeClientUnderTest {
  decodeInWorker(kind: 'heif' | 'tiff', file: Blob): Promise<Blob>;
}
/** The client under test, around this case's Worker maker. */
export type MakeDecodeClient = (spawn: SpawnDecodeWorker) => Promise<DecodeClientUnderTest>;

export const DECODE_CLIENT_SEEDS = Array.from({ length: 40 }, (_, i) => 8101 + i * 29);

const tally = new Map<string, number>();
/** How often each way a decode job ended, over every case so far. */
export const decodeEndings = (): Record<string, number> => Object.fromEntries([...tally].sort());
const count = (k: string) => tally.set(k, (tally.get(k) ?? 0) + 1);

function workerSteps(r: () => number): WorkerStep[] {
  const first = pick(r, ['jpeg', 'jpeg', 'error', 'empty-error', 'empty', 'crash', 'crash-bare', 'crash-blank', 'timeout'] as const);
  const steps: WorkerStep[] = [];
  if (first === 'jpeg') steps.push({ reply: 'jpeg', width: 20 + Math.floor(r() * 50), height: 10 + Math.floor(r() * 40) });
  if (first === 'error') steps.push({ reply: 'error', text: pick(r, ['HEIF decoding failed', 'TIFF decoding failed', 'No 2D canvas in this worker']) });
  if (first === 'empty-error') steps.push({ reply: 'error', text: '' });
  if (first === 'empty') steps.push({ reply: 'empty' });
  if (first === 'crash') steps.push({ crash: 'Uncaught RangeError: out of memory' });
  if (first === 'crash-bare') steps.push({ crash: undefined });
  if (first === 'crash-blank') steps.push({ crash: '' });
  if (first === 'timeout') steps.push({ fire: 'timer' });
  // Late news, after the job ended: ignored, but the client still clears its (spent) timer.
  if (r() < 0.35)
    steps.push(pick(r, [{ reply: 'jpeg', width: 8, height: 8 }, { reply: 'error', text: 'late' }, { crash: 'late crash' }, { fire: 'timer' }] as WorkerStep[]));
  return steps;
}

export async function decodeClientCase(make: MakeDecodeClient, seed: number): Promise<string> {
  const r = rng(seed);
  const lines: string[] = [];
  const log = (l: string) => lines.push(l);
  const timers = new FakeTimers(log);
  const plans: Array<WorkerStep[] | 'throws'> = [];
  const spawn: SpawnDecodeWorker = () => {
    const plan = plans.shift() ?? [];
    log('spawn');
    if (plan === 'throws') throw new Error('Worker blocked by the page');
    return new ScriptedWorker(log, plan, timers);
  };
  timers.install();
  try {
    const client = await make(spawn);
    const { log: consoleLines } = await capturingConsole(async () => {
      const jobs = 1 + Math.floor(r() * 3);
      for (let j = 0; j < jobs; j++) {
        const kind = pick(r, ['heif', 'tiff'] as const);
        const spawnThrows = r() < 0.12;
        const unreadable = !spawnThrows && r() < 0.1;
        const steps = workerSteps(r);
        plans.push(spawnThrows ? 'throws' : steps);
        const bytes = new Uint8Array(Math.floor(r() * 24)).map(() => Math.floor(r() * 256));
        const file = unreadable ? ({ arrayBuffer: () => Promise.reject(new Error('The file could not be read')) } as unknown as Blob) : new Blob([bytes]);
        log(`job ${j}: ${kind}, ${unreadable ? 'unreadable file' : `${bytes.length} bytes`}`);
        const done = client.decodeInWorker(kind, file).then(
          async (blob) => `resolved ${blob.type} ${hex(new Uint8Array(await blob.arrayBuffer()))}`,
          (e: Error) => `rejected ${e.name}: ${e.message}`,
        );
        const end = await done;
        log(end);
        count(
          spawnThrows ? 'spawn throws' : unreadable ? 'unreadable' : end.startsWith('resolved') ? 'resolved' : end.replace(/^rejected Error: /, 'rejected: '),
        );
        if (unreadable) plans.length = 0;
        await settle(steps.length * 3 + 6);
      }
    });
    lines.push(...consoleLines);
    return lines.join('\n');
  } finally {
    timers.restore();
  }
}

// ── openPhoto ───────────────────────────────────────────────────────────────

export interface OpenPhotoUnderTest {
  openPhoto(file: File, onBusy: (message: string) => void): Promise<Any>;
  PhotoLoadError: new (...args: Any[]) => Error;
}
/** openPhoto under test, decoding through this case's Worker maker. */
export type MakeOpenPhoto = (spawn: SpawnDecodeWorker) => Promise<OpenPhotoUnderTest>;

export const OPEN_SEEDS = Array.from({ length: 90 }, (_, i) => 9001 + i * 31);

const BROWSERS = {
  chromium: ['jpeg', 'png', 'gif', 'webp', 'bmp', 'avif'],
  safari: ['jpeg', 'png', 'gif', 'webp', 'bmp', 'avif', 'heif', 'tiff', 'jxl'],
  older: ['jpeg', 'png', 'gif'],
} as const;

const openTally = new Map<string, number>();
/** How often each way openPhoto ended, over every case so far. */
export const openEndings = (): Record<string, number> => Object.fromEntries([...openTally].sort());

/** The browser's platform as openPhoto meets it: object URLs, Image, createImageBitmap, a canvas. */
function installPage(r: () => number, log: (l: string) => void) {
  const g = globalThis as Any;
  const browser = pick(r, ['chromium', 'chromium', 'safari', 'older'] as const);
  const shows = new Set<string>(BROWSERS[browser]);
  const bitmaps = r() < 0.8;
  const canvas2d = r() < 0.85;
  const canvasBlob = r() < 0.85;
  log(`browser ${browser}, createImageBitmap ${bitmaps}, 2D canvas ${canvas2d}, toBlob ${canvasBlob}`);
  const saved = {
    create: URL.createObjectURL,
    revoke: URL.revokeObjectURL,
    Image: g.Image,
    cib: g.createImageBitmap,
    document: g.document,
    reader: g.FileReader,
  };
  // exifr reads a Blob through FileReader, as every browser has it (node doesn't).
  g.FileReader = class {
    result: ArrayBuffer | null = null;
    onloadend: (() => void) | null = null;
    onerror: ((e: unknown) => void) | null = null;
    readAsArrayBuffer(blob: Blob) {
      blob.arrayBuffer().then(
        (b) => {
          this.result = b;
          this.onloadend?.();
        },
        (e) => this.onerror?.(e),
      );
    }
  };
  const blobs = new Map<string, Blob>();
  let n = 0;
  URL.createObjectURL = (blob: Blob) => {
    const url = `blob:page/${++n}`;
    blobs.set(url, blob);
    log(`createObjectURL ${url} (${blob.size} bytes${blob.type ? `, ${blob.type}` : ''})`);
    return url;
  };
  URL.revokeObjectURL = (url: string) => log(`revokeObjectURL ${url}`);
  const sizeOf = async (blob: Blob) => {
    const b = new Uint8Array(await blob.arrayBuffer());
    return jpegSize(b) ?? { width: 64 + (b.length % 61), height: 48 + ((b[b.length - 1] ?? 0) % 37) };
  };
  const formatOf = async (blob: Blob) => sniffPhotoFormat(new Uint8Array(await blob.slice(0, 256).arrayBuffer()));
  g.Image = class {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    naturalWidth = 0;
    naturalHeight = 0;
    set src(url: string) {
      log(`img.src = ${url}`);
      const blob = blobs.get(url);
      void (async () => {
        await new Promise<void>((res) => setImmediate(res));
        const format = blob ? await formatOf(blob) : 'none';
        // A JPEG 1023 px wide stands for a corrupt one: the page can't show it.
        const corrupt = format === 'jpeg' && blob && (await sizeOf(blob)).width === 1023;
        if (blob && shows.has(format) && !corrupt) {
          const s = await sizeOf(blob);
          this.naturalWidth = s.width;
          this.naturalHeight = s.height;
          log(`img load ${format} ${s.width}x${s.height}`);
          this.onload?.();
        } else {
          log(`img error ${format}`);
          this.onerror?.();
        }
      })();
    }
  };
  if (bitmaps) {
    g.createImageBitmap = async (blob: Blob) => {
      const s = await sizeOf(blob);
      log(`createImageBitmap ${blob.size} bytes -> ${s.width}x${s.height}`);
      return { width: s.width, height: s.height, close: () => log('bitmap.close') };
    };
  } else delete g.createImageBitmap;
  g.document = {
    createElement(tag: string) {
      log(`createElement ${tag}`);
      const el = {
        width: 0,
        height: 0,
        getContext(kind: string) {
          log(`getContext ${kind} (canvas ${el.width}x${el.height})`);
          if (!canvas2d) return null;
          return {
            setTransform: (...m: number[]) => log(`setTransform ${m.join(',')}`),
            drawImage: (img: { width: number; height: number }, x: number, y: number) => log(`drawImage ${img.width}x${img.height} at ${x},${y}`),
          };
        },
        toBlob(cb: (b: Blob | null) => void, type: string, quality: number) {
          log(`toBlob ${type} ${quality} (canvas ${el.width}x${el.height})`);
          setImmediate(() => cb(canvasBlob ? new Blob([makeJpeg(el.width, el.height)], { type }) : null));
        },
      };
      return el;
    },
  };
  return () => {
    URL.createObjectURL = saved.create;
    URL.revokeObjectURL = saved.revoke;
    if (saved.Image === undefined) delete g.Image;
    else g.Image = saved.Image;
    if (saved.cib === undefined) delete g.createImageBitmap;
    else g.createImageBitmap = saved.cib;
    if (saved.document === undefined) delete g.document;
    else g.document = saved.document;
    if (saved.reader === undefined) delete g.FileReader;
    else g.FileReader = saved.reader;
  };
}

const CAMERAS = [
  { make: 'Acme', model: 'Acme Pocket 3' },
  { make: 'Lumen', model: 'Lumen R' },
];

/** A synthetic photo file, by kind. */
function photoFile(r: () => number, kind: string): File {
  const cam = pick(r, CAMERAS);
  const orientation = pick(r, [undefined, 1, 3, 6, 8, 2, 5]);
  const exif = () => cameraTiff({ ...cam, orientation, focalMm: pick(r, [4.25, 6, 24]), focal35: pick(r, [26, 52, 77]) });
  const w = 120 + Math.floor(r() * 400);
  const h = 90 + Math.floor(r() * 300);
  switch (kind) {
    case 'jpeg':
      return new File([makeJpeg(w, h, r() < 0.8 ? exif() : undefined)], 'photo-a.jpg', { type: 'image/jpeg' });
    case 'png':
      return new File([makePng(w, h)], 'shot-b.png', { type: 'image/png' });
    case 'gif':
      return new File([makeGif()], 'anim-c.gif', { type: 'image/gif' });
    case 'heif':
      return new File([makeHeif(r() < 0.75 ? exif() : null)], 'img-d.heic', { type: '' });
    case 'tiff':
      return new File([exif()], 'scan-e.tif', { type: 'image/tiff' });
    case 'raw': {
      // A DNG-shaped TIFF: the camera's EXIF, then embedded JPEGs (a thumbnail, maybe a preview).
      const previewExif = r() < 0.5 ? cameraTiff({ ...cam, orientation: pick(r, [1, 3, 6, 8]), focal35: pick(r, [24, 35]) }) : undefined;
      const parts = [makeJpeg(160, 120)];
      const preview = pick(r, ['big', 'big', 'small', 'none', 'grey'] as const);
      if (preview === 'big') parts.push(makeJpeg(pick(r, [640, 1023, 1024, 1600]), pick(r, [480, 683, 1200]), previewExif));
      if (preview === 'small') parts.push(makeJpeg(600, 400));
      if (preview === 'grey') parts.push(makeJpeg(1280, 960, undefined, 1));
      return new File([cameraTiff({ ...cam, orientation, focalMm: 24, focal35: 24 }, concat(...parts))], pick(r, ['raw-f.dng', 'raw-g.nef']), { type: '' });
    }
    case 'jxl':
      return new File([makeJxl(40)], 'pic-h.jxl', { type: 'image/jxl' });
    case 'avif':
      return new File([makeAvif()], 'pic-i.avif', { type: 'image/avif' });
    default:
      return new File([new Uint8Array([0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07])], 'notes.bin', { type: '' });
  }
}

export async function openPhotoCase(make: MakeOpenPhoto, seed: number): Promise<string> {
  const r = rng(seed);
  const lines: string[] = [];
  const log = (l: string) => lines.push(l);
  const timers = new FakeTimers(log);
  const plans: WorkerStep[][] = [];
  const spawn: SpawnDecodeWorker = () => {
    log('spawn');
    return new ScriptedWorker(log, plans.shift() ?? [], timers);
  };
  const restorePage = installPage(r, log);
  timers.install();
  try {
    const mod = await make(spawn);
    const { log: consoleLines } = await capturingConsole(async () => {
      const files = 1 + Math.floor(r() * 2);
      for (let k = 0; k < files; k++) {
        const kind = pick(r, ['jpeg', 'png', 'gif', 'heif', 'heif', 'tiff', 'tiff', 'raw', 'raw', 'raw', 'jxl', 'avif', 'avif', 'unknown'] as const);
        const file = photoFile(r, kind);
        const answer = pick(r, ['jpeg', 'jpeg', 'jpeg', 'garbage', 'error', 'crash'] as const);
        plans.push([
          answer === 'jpeg'
            ? { reply: 'jpeg', width: 100 + Math.floor(r() * 300), height: 80 + Math.floor(r() * 200) }
            : answer === 'garbage'
              ? { reply: 'garbage' }
              : answer === 'error'
                ? { reply: 'error', text: 'HEIF decoding failed' }
                : { crash: 'Decoder worker crashed' },
        ]);
        log(`open ${file.name} (${kind}, ${file.size} bytes); the worker would answer ${answer}`);
        let ending = '';
        try {
          const opened = await mod.openPhoto(file, (message) => log(`busy: ${message}`));
          const { url, width, height, format, fromPreview } = opened;
          log(`opened ${canon({ url, width, height, format, fromPreview })}`);
          log(`  meta ${await outcomeOf(opened.meta)}`);
          log(`  metadata ${await outcomeOf(opened.readMetadata())}`);
          ending = `opened ${format}${fromPreview ? ' (preview)' : ''}`;
        } catch (e) {
          const err = e as Error;
          const what = e instanceof mod.PhotoLoadError ? 'PhotoLoadError' : err.name;
          log(`failed ${what}: ${err.message}`);
          ending = `failed ${what}: ${err.message.replace(/\S+\.(jpg|png|gif|heic|tif|dng|nef|jxl|avif|bin)\b/, '<file>')}`;
        }
        openTally.set(ending, (openTally.get(ending) ?? 0) + 1);
        plans.length = 0;
        await settle(8);
      }
    });
    lines.push(...consoleLines);
    return lines.join('\n');
  } finally {
    timers.restore();
    restorePage();
  }
}
