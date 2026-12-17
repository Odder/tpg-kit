// The world the classic Midpoint pages' golden cases play in (D60): what the pages read beyond the
// page. midpoint.equivalence.test.tsx puts it in (vi.mock of the entries named below):
//
// - the settings (@tpg-kit/shell/settings): a fresh browser's, in kilometres
//   (the recording's defaults: the map theme, the ring and interval presets), with a compute backend and a
//   distance unit a case can set. setSettings is logged.
// - WASM (@tpg-kit/geo-wasm): initWasm is logged and
//   answers as the case says (ready, or not available); the kernels the pages call are logged and
//   answer in JavaScript over @tpg-kit/geo's getMidpoint and getDistance, so the pages' own paths
//   (WASM top N, all midpoints, the JS fallback) are what the cases compare. The merged contours
//   answer null, so the pages take their JavaScript contours, which are the pages' own code.
// - the GPU (@tpg-kit/geo-gpu): not available.
// - the geocoder (@tpg-kit/geocoder) and the location identifier (@tpg-kit/import's): loadGeocoder is
//   logged; places are made up
//   from the coordinates ("Place 49/3").
// - the simulations (@tpg-kit/geo's): canned answers, logged, as a seeded
//   run's; the simulations themselves are pinned in packages/geo.
// - the network: the city data, `<folder>city-data/…` and `city-data-full/…`, answered from
//   @tpg-kit/geodata's data folder (D58), in the site's data folder and at the root (`/city-data/…`).
//   Each fetch is logged by the file it asks for and the folder it asked in ("site" for the site's data
//   folder, "base" for the root), so the equivalence test can pin that the pages ask only in the site's.
//   Anything else is refused.
// - the clipboard and downloads: what a page copies, and the file it offers, go in the log.
// - crypto.randomUUID: numbered, from 1 at each case.
// - the console: the pages' warnings and errors go in the log (the perf module's timings don't).
// - animation frames and timers: a frame runs only when the case waits for the page (`settle`),
//   which also waits for the page's timers (its 50 ms recomputes), so every frame is recorded at the
//   same point of the page's work, whatever the machine's speed.
//
// This module imports none of the entries the equivalence test mocks (it reaches @tpg-kit/geo's
// calculations by their file), so a mock factory can import it.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CombinationResult, Coordinate, Point } from '@tpg-kit/geo';
import { worldValue } from './world-value.test-utils';
import { getDistance, getMidpoint } from '../../../packages/geo/src/calculations';
import {
  convertDistance as convertIn,
  formatDistance as formatIn,
  getDistanceUnitLabel as labelIn,
  kmFromDisplay as kmIn,
} from '../../../packages/base/src/distance-format';

export const digest = (v: unknown): string =>
  createHash('sha256')
    .update(typeof v === 'string' ? v : JSON.stringify(v))
    .digest('hex')
    .slice(0, 16);
/** A coordinate written short (6 decimals), for the log. */
const c6 = (c: Coordinate) => `${c.lat.toFixed(6)},${c.lng.toFixed(6)}`;

// ─── The log ───

let current: ((entry: string) => void) | null = null;
export function setLog(log: ((entry: string) => void) | null): void {
  current = log;
}
export const log = (entry: string): void => current?.(entry);

// ─── The case's setup ───

export interface Setup {
  /** initWasm resolves and the kernels answer (default), or it rejects ("not available"). */
  wasm?: boolean;
  /** The compute backend the settings say (default 'wasm'). */
  backend?: 'wasm' | 'gpu' | 'delusional';
  /** The distance unit the settings say (default 'km'). */
  unit?: 'km' | 'miles';
  /**
   * The precision the settings say. Given, every distance is @tpg-kit/geo's own, kilometres too (the
   * exports' km and fixed-precision cases); left out, smart, with the short km stand-ins below.
   */
  precision?: 'smart' | 'fixed';
}
let setup: Setup = {};
let wasmReady = false;
let uuid = 0;
const realUuid = globalThis.crypto.randomUUID.bind(globalThis.crypto);

/** Before a case mounts its page: the setup, a fresh log of the network, numbered ids. */
export function install(s: Setup, logTo: (entry: string) => void): void {
  setup = s;
  wasmReady = false;
  uuid = 0;
  setBackend(s.backend ?? 'wasm');
  setLandOnly(false);
  setUnit(s.unit ?? 'km');
  setPrecision(s.precision ?? 'smart');
  setLog(logTo);
  installExports();
  globalThis.crypto.randomUUID = (() => `00000000-0000-4000-8000-${String(++uuid).padStart(12, '0')}`) as typeof crypto.randomUUID;
  globalThis.fetch = fakeFetch as typeof fetch;
  console.warn = consoleTo('warn');
  console.error = consoleTo('error');
  frames.length = 0;
  ran = 0;
  window.requestAnimationFrame = (cb: FrameRequestCallback) => frames.push(cb);
  window.cancelAnimationFrame = (id: number) => {
    frames[id - 1] = () => {};
  };
}
/** After a case: the real randomUUID, console and animation frames back, and the log off. */
export function uninstall(): void {
  globalThis.crypto.randomUUID = realUuid;
  console.warn = realWarn;
  console.error = realError;
  window.requestAnimationFrame = realRaf;
  window.cancelAnimationFrame = realCancelRaf;
  uninstallExports();
  setLog(null);
}

// ─── What the pages copy and download ───

// jsdom has no clipboard and can't make a download: the text a page copies goes in the log, and so
// does the file a download link is made for (its name and text; the link isn't followed).
const RealBlob = globalThis.Blob;
const blobText = new WeakMap<Blob, string>();
class TextBlob extends RealBlob {
  constructor(parts?: BlobPart[], options?: BlobPropertyBag) {
    super(parts, options);
    blobText.set(this, (parts ?? []).map(String).join(''));
  }
}
const realCreateObjectURL = URL.createObjectURL;
const realRevokeObjectURL = URL.revokeObjectURL;
const realAnchorClick = HTMLAnchorElement.prototype.click;
const objectText = new Map<string, string>();
function installExports(): void {
  objectText.clear();
  globalThis.Blob = TextBlob;
  URL.createObjectURL = (b: Blob) => {
    const url = `blob:midpoint/${objectText.size + 1}`;
    objectText.set(url, blobText.get(b) ?? '');
    return url;
  };
  URL.revokeObjectURL = () => {};
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    if (!this.download) return realAnchorClick.call(this);
    log(`download ${this.download}:\n${objectText.get(this.href)}`);
  };
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: (text: string) => {
        log(`clipboard:\n${text}`);
        return Promise.resolve();
      },
    },
  });
}
function uninstallExports(): void {
  globalThis.Blob = RealBlob;
  URL.createObjectURL = realCreateObjectURL;
  URL.revokeObjectURL = realRevokeObjectURL;
  HTMLAnchorElement.prototype.click = realAnchorClick;
  delete (navigator as { clipboard?: unknown }).clipboard;
}

// ─── Animation frames ───

// The pages wait for a frame as they mount. A frame comes when the case
// waits for the page (`settle`), never before: so the mount is always recorded before it, whatever
// the machine's speed.
const realRaf = window.requestAnimationFrame;
const realCancelRaf = window.cancelAnimationFrame;
const frames: FrameRequestCallback[] = [];
let ran = 0;
function runFrames(): boolean {
  if (ran >= frames.length) return false;
  while (ran < frames.length) frames[ran++](performance.now());
  return true;
}

// ─── The console ───

const realWarn = console.warn;
const realError = console.error;
/** A page's warnings and errors go in the log (an Error by its message); the perf module's timings don't. */
const consoleTo =
  (kind: 'warn' | 'error') =>
  (...args: unknown[]): void => {
    if (typeof args[0] === 'string' && /^(%c)?\[PERF/.test(args[0])) return;
    log(`console.${kind} ${args.map((a) => (a instanceof Error ? `${a.name}: ${a.message}` : typeof a === 'string' ? a : JSON.stringify(a))).join(' ')}`);
  };

// ─── The settings ───

const THEME = {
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
const [backend, setBackend] = worldValue<'wasm' | 'gpu' | 'delusional'>('wasm');
const [landOnly, setLandOnly] = worldValue(false);
export const mapTheme = () => THEME;
export const defaultMapTheme = THEME;
export const computeBackend = () => backend();
export const landOnlyDerived = () => landOnly();
const [unit, setUnit] = worldValue<'km' | 'miles'>('km');
const [precision, setPrecision] = worldValue<'smart' | 'fixed'>('smart');
export const distanceUnit = () => unit();
export const settings = () => ({ distanceUnit: unit(), precisionMode: precision(), landOnlyDerived: landOnly(), computeBackend: backend(), mapTheme: THEME });
/** The unit and precision the pages pass to @tpg-kit/format's exports (D45). */
export const distanceFormat = () => ({ unit: unit(), precision: precision() });
export function setSettings(update: Record<string, unknown>): void {
  log(`setSettings ${JSON.stringify(update)}`);
  if (update.computeBackend) setBackend(update.computeBackend as 'wasm' | 'gpu' | 'delusional');
  if (typeof update.landOnlyDerived === 'boolean') setLandOnly(update.landOnlyDerived);
}
// In kilometres, the short stand-ins the goldens were recorded with. In another unit, or with a precision
// the case gives, @tpg-kit/geo's own, so the recording's exports (which read these) and the pages'
// (@tpg-kit/format, given the page's distanceFormat()) write the same text.
const km = () => unit() === 'km' && setup.precision === undefined;
export const formatDistance = (d: number): string => (km() ? `${d.toFixed(1)} km` : formatIn(d, distanceFormat()));
export const convertDistance = (d: number): number => (km() ? d : convertIn(d, distanceFormat()));
export const kmFromDisplay = (value: number): number => (km() ? value : kmIn(value, distanceFormat()));
export const getDistanceUnitLabel = (): string => (km() ? 'km' : labelIn(distanceFormat()));
export const intervalPresets = () => [100, 200, 500, 1000, 2000].map((n) => ({ display: n, km: n }));
export const ringPresets = () => [500, 1000, 2000, 3000, 5000, 7500, 10000].map((n) => ({ display: n, km: n }));
/** Every point is on land: the land check's answer before its data is in (fail-open). */
export const filterLandOnly = <T>(points: T[]): T[] => points;
export const isPointOnLand = (): boolean => true;

// ─── WASM, Delusional and the GPU ───

export async function initWasm(): Promise<boolean> {
  log('initWasm');
  await Promise.resolve();
  if (setup.wasm === false) throw new Error('WebAssembly is not available here');
  wasmReady = true;
  return true;
}
export const isWasmReady = (): boolean => wasmReady;

const pairs = (a: (Coordinate | Point)[], b: (Coordinate | Point)[], minDist: number): CombinationResult[] => {
  const out: CombinationResult[] = [];
  for (const pointA of a)
    for (const pointB of b) {
      const distanceAB = getDistance(pointA, pointB);
      if (minDist > 0 && distanceAB < minDist) continue;
      out.push({ pointA, pointB, midpoint: getMidpoint(pointA, pointB), distanceAB });
    }
  return out;
};
const top = (a: (Coordinate | Point)[], b: (Coordinate | Point)[], t: Coordinate, limit: number, minDist: number): CombinationResult[] =>
  pairs(a, b, minDist)
    .map((r) => ({ ...r, distanceToTarget: getDistance(r.midpoint, t) }))
    .sort((x, y) => x.distanceToTarget - y.distanceToTarget)
    .slice(0, limit);

export function wasmFindTopMidpoints(a: (Coordinate | Point)[], b: (Coordinate | Point)[], t: Coordinate, limit: number, minDist = 0): CombinationResult[] {
  log(`wasmFindTopMidpoints ${a.length}×${b.length} to ${c6(t)} limit ${limit} min ${minDist}`);
  return top(a, b, t, limit, minDist);
}
/** MidpointDataView's reads, over results in JavaScript (as the pages' own JS view). */
export function wasmComputeAllMidpointsFast(a: (Coordinate | Point)[], b: (Coordinate | Point)[]) {
  log(`wasmComputeAllMidpointsFast ${a.length}×${b.length}`);
  const results = pairs(a, b, 0);
  return {
    length: results.length,
    getResult: (i: number) => results[i],
    getMidpoint: (i: number) => results[i].midpoint,
    getAllMidpoints: () => results.map((r) => r.midpoint),
    map: <T>(fn: (r: CombinationResult, i: number) => T) => results.map(fn),
    slice: (start: number, end?: number) => results.slice(start, end),
  };
}
export function wasmGenerateMergedContours(sources: unknown[], t: Coordinate, thresholds: number[], numPoints: number): null {
  log(`wasmGenerateMergedContours ${sources.length} sources to ${c6(t)} at ${thresholds.length} thresholds, ${numPoints} points: null`);
  return null;
}
export async function initDelusional(): Promise<boolean> {
  log('initDelusional');
  throw new Error('Delusional WASM is not available here');
}
export const isDelusionalReady = (): boolean => false;
export function delusionalFindTopMidpoints(): CombinationResult[] {
  throw new Error('Delusional WASM is not available here');
}
export async function initGpu(): Promise<boolean> {
  log('initGpu');
  throw new Error('WebGPU is not available here');
}
export const isGpuReady = (): boolean => false;
export const isGpuAvailable = (): boolean => false;
export async function gpuFindTopMidpoints(): Promise<CombinationResult[]> {
  throw new Error('WebGPU is not available here');
}

// ─── The geocoder and places ───

export async function loadGeocoder(): Promise<void> {
  log('loadGeocoder');
}
export const geocoderReady = (): boolean => true;
const keyOf = (lat: number, lng: number) => `${lat.toFixed(4)},${lng.toFixed(4)}`;
export async function identifyLocationsBatch(coords: Array<{ lat: number; lng: number }>) {
  log(`identifyLocationsBatch ${coords.length}`);
  const out = new Map<string, { countryCode: string; claims: string[]; countryName: string; flag: string; formatted: string } | null>();
  for (const { lat, lng } of coords) {
    const name = `Place ${Math.round(lat)}/${Math.round(lng)}`;
    out.set(keyOf(lat, lng), Math.abs(lat) > 80 ? null : { countryCode: '', claims: [], countryName: name, flag: '', formatted: name });
  }
  return out;
}

// ─── The simulations (canned) ───

const progress = (onProgress?: (p: number) => void) => {
  onProgress?.(50);
  onProgress?.(100);
};
type ByTeam = Map<string, Coordinate[]>;
export async function runTPGSimulation(byTeam: ByTeam, configurations: number, onProgress?: (p: number) => void) {
  const ids = [...byTeam.keys()];
  log(`runTPGSimulation ${ids.length} teams (${ids.map((id) => byTeam.get(id)?.length).join(', ')} midpoints) × ${configurations}`);
  progress(onProgress);
  return {
    results: ids.map((teamId, i) => ({
      teamId,
      configurationsPlayed: configurations,
      avgPosition: 1 + i * 0.5,
      avgPoints: 10 - i,
      winRate: 0.6 - i * 0.2,
      podiumRate: 0.9 - i * 0.1,
      positionDistribution: ids.map((_, j) => (j === i ? configurations : 0)),
    })),
  };
}
export async function runCoverageSimulation(midpoints: { id: string }[], samples: number, onProgress?: (p: number) => void) {
  const ids = [...new Set(midpoints.map((m) => m.id))];
  log(`runCoverageSimulation ${midpoints.length} midpoints of ${ids.length} teams × ${samples}`);
  progress(onProgress);
  return {
    results: ids.map((id, i) => ({ id, totalWins: 60 - i * 20, landWins: 30 - i * 10, totalPercent: 60 - i * 20, landPercent: 50 - i * 10 })),
    totalLandSamples: 40,
  };
}
export async function runDistanceSimulationPerTeam(byTeam: ByTeam, samples: number, onProgress?: (p: number) => void) {
  const ids = [...byTeam.keys()];
  log(`runDistanceSimulationPerTeam ${ids.length} teams × ${samples}`);
  progress(onProgress);
  return { results: ids.map((id, i) => ({ id, avgDistance: 2500 + i * 250, avgLandDistance: 1500 + i * 250 })), landSamples: 40 };
}
export async function runGauntletSimulation(byTeam: ByTeam, gauntlets: number, onProgress?: (p: number) => void) {
  const ids = [...byTeam.keys()];
  log(`runGauntletSimulation ${ids.length} teams × ${gauntlets}`);
  progress(onProgress);
  return {
    results: ids.map((id, i) => ({
      id,
      gauntletsPlayed: gauntlets,
      avgRank: 1 + i,
      winRate: 0.5 - i * 0.25,
      avgRoundsLasted: 3 - i,
      rankDistribution: ids.map((_, j) => (j === i ? gauntlets : 0)),
    })),
  };
}
export async function runDistanceSimulation(coords: Coordinate[], samples: number, onProgress?: (p: number) => void) {
  log(`runDistanceSimulation ${coords.length} midpoints × ${samples}`);
  progress(onProgress);
  return { avgDistance: 2345.6, avgLandDistance: 1234.5, samples, landSamples: Math.round(samples * 0.3) };
}

// ─── The network: the city data ───

/** @tpg-kit/geodata's data folder, where the city files are (D58). By path: jsdom's URL isn't Node's. */
const DATA = join(dirname(fileURLToPath(import.meta.url)), '../../../packages/geodata/data');
/** The data folder on the test site (site.platform.dataUrl). */
export const SITE_DATA = 'https://site.example.invalid/data/';

async function fakeFetch(input: unknown): Promise<Response> {
  const url = String(input);
  const m = /^(?:https:\/\/site\.example\.invalid\/data\/|\/)(city-data(?:-full)?\/[\w.]+\.json)$/.exec(url);
  if (!m) {
    log(`fetch refused: ${url}`);
    return new Response('', { status: 503 });
  }
  const where = url.startsWith(SITE_DATA) ? 'site' : 'base';
  const file = join(DATA, m[1]);
  const ok = existsSync(file);
  log(`fetch ${m[1]} (${where}): ${ok ? 200 : 404}`);
  await Promise.resolve();
  return ok ? new Response(readFileSync(file), { status: 200, headers: { 'Content-Type': 'application/json' } }) : new Response('', { status: 404 });
}

// ─── The locale ───

/** Numbers print in en-US where the pages call toLocaleString() without one (pair and city counts, presets). */
export function pinLocale(): () => void {
  const original = Number.prototype.toLocaleString;
  Number.prototype.toLocaleString = function (this: number, locales?: Intl.LocalesArgument, options?: Intl.NumberFormatOptions) {
    return original.call(this, locales ?? 'en-US', options);
  };
  return () => {
    Number.prototype.toLocaleString = original;
  };
}

// ─── Waiting for the page ───

const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
/** The page's timers not yet fired or cleared (its 50 ms recompute, its mount's setTimeout 0). */
const pending = new Set<unknown>();
globalThis.setTimeout = ((fn: (...a: unknown[]) => void, ms?: number, ...args: unknown[]) => {
  const handle: unknown = realSetTimeout(() => {
    pending.delete(handle);
    fn(...args);
  }, ms);
  pending.add(handle);
  return handle;
}) as unknown as typeof setTimeout;
globalThis.clearTimeout = ((handle: unknown) => {
  pending.delete(handle);
  realClearTimeout(handle as Parameters<typeof clearTimeout>[0]);
}) as typeof clearTimeout;
const pause = (ms: number) => new Promise<void>((r) => realSetTimeout(r, ms));

/** Wait until the page is still: its animation frames run, no timer of its pending, and the body unchanged for a while. */
export async function settle(what: string): Promise<void> {
  const until = Date.now() + 60_000;
  let calm = 0;
  let last = '';
  while (Date.now() < until) {
    await pause(5);
    const framed = runFrames();
    const now = document.body.innerHTML;
    if (framed || pending.size > 0 || now !== last) {
      last = now;
      calm = 0;
      continue;
    }
    if (++calm >= 4) return;
  }
  throw new Error(`the page never got to: ${what}`);
}
