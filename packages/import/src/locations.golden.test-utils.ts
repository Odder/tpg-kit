// The golden script for the location identifier, the land check and the share template, and how what
// it produces is pinned. The goldens in locations.golden.test.ts are a recording: this same script
// run through a reference location identifier, land check and share template over a reference
// geocoder, bundled with esbuild in a scratch harness. There, `fetch` was this script's fetch over
// @tpg-kit/geodata's real files, there was no `window` (so the maps decoded on the calling thread,
// as they do here with no worker client installed), `import.meta.env.BASE_URL` was '/' and
// `location.href` 'https://example.invalid/' (so the recorded URLs are BASE's), the settings
// store's `geocodingSource` answered the scenario's source, solid-js was the real one, and the perf
// timers were perfRecorder below, as the test makes @tpg-kit/base's timers. So a passing test says: the same
// calls give the same answers, the same keys in the same order, the same mutations, the same
// verdicts and texts, the same fetches, the same perf timers (category, name and details) and the
// same console lines, on the OpenStreetMap map, on the Delusional map and while loads fail.
//
// The coordinates are generated: a whole-degree grid (poles and both sides of the antimeridian
// included), random points on the sphere, points a hair off the poles, the antimeridian, the equator
// and the prime meridian, out-of-range and non-finite ones, borders (bisected, through the
// subject's own answers, between grid neighbours that answer differently), and a lattice inside
// the box of each disputed or unclaimed polygon of the country map (disputedBoxes: all 32 such
// features of geodata's territories.bin). No coordinate is tied to a person.
//
// A section's golden is its line count and the SHA-256 of its text, written with the letters a-p
// for the hex digits 0-f. This file imports types only from the package, so a harness can run it
// against a reference implementation.

import { createHash, type Hash } from 'node:crypto';
import type { Point } from '@tpg-kit/geo';
import type { FetchLike, FetchResponse, GeocoderIndex, GeocodingSource } from '@tpg-kit/geocoder';
import type { LocationInfo } from './location-identifier';
import type { TemplateContext } from './tpg-template';

/** What the script calls: the three modules' exports. */
export type Subject = typeof import('./location-identifier') & typeof import('./land') & typeof import('./tpg-template');

/** Writes one line of the record. */
export type Line = (text: string) => void;

/**
 * What the harness does per scenario: fresh modules, `fetch` and `source` installed where the
 * modules read them, and its perf stand-in (perfRecorder) writing to `line`.
 */
export type Load = (scenario: { source: GeocodingSource; fetch: FetchLike; line: Line }) => Promise<Subject>;

/** Where the script's maps are served. */
export const BASE = 'https://example.invalid/data/';

const letters = (hex: string) => hex.replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[Number.parseInt(c, 16)]);

const bits = (n: number) => {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, n);
  return Array.from(new Uint8Array(view.buffer), (b) => b.toString(16).padStart(2, '0')).join('');
};

/** A bit-exact, order-keeping text for a value (numbers as IEEE-754 bits, objects in key order). */
export function canon(v: unknown): string {
  if (v === null) return 'null';
  if (v === undefined) return 'undef';
  if (typeof v === 'number') return `n:${bits(v)}`;
  if (typeof v === 'string') return `s:${JSON.stringify(v)}`;
  if (typeof v === 'boolean') return `b:${v}`;
  if (typeof v === 'function') return `fn:${JSON.stringify(v.name)}`;
  if (v instanceof Map) return `Map[${canon([...v.entries()])}]`;
  if (v instanceof Error) return `Error(${JSON.stringify(v.name)},${JSON.stringify(v.message)})`;
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .map((k) => `${JSON.stringify(k)}:${canon(o[k])}`)
      .join(',')}}`;
  }
  return `?${typeof v}`;
}

/**
 * The perf timers' stand-in, for @tpg-kit/base here and a reference implementation's timers in
 * the recording: each timer's category, name and details, and each batch line, with every duration
 * 5 ms. The real timers print measured durations, and their numbers through toLocaleString.
 */
export function perfRecorder(line: () => Line) {
  return {
    startTimer(category: string, name: string) {
      line()(`perf start ${category}:${name}`);
      return {
        stop(details?: Record<string, unknown>) {
          line()(`perf stop ${category}:${name} ${canon(details)}`);
          return 5;
        },
        elapsed() {
          line()(`perf elapsed ${category}:${name}`);
          return 5;
        },
      };
    },
    logBatch(operation: string, itemCount: number, durationMs: number, extraDetails?: Record<string, unknown>) {
      line()(`perf batch ${operation} ${canon(itemCount)} ${canon(durationMs)} ${canon(extraDetails)}`);
    },
  };
}

/** Sees every line of the record, with its section (for finding where two runs part). */
export type Trace = (section: string, line: string) => void;

/** The record: sections of lines, each kept as its count and a running hash (and shown to `trace`). */
function recorder(trace?: Trace) {
  const sections = new Map<string, { lines: number; hash: Hash }>();
  let current: { lines: number; hash: Hash } | null = null;
  let name = '';
  const line: Line = (text) => {
    if (!current) throw new Error('no section');
    current.lines++;
    current.hash.update(`${text}\n`);
    trace?.(name, text);
  };
  return {
    line,
    section(next: string) {
      name = next;
      current = { lines: 0, hash: createHash('sha256') };
      sections.set(name, current);
    },
    done(): Record<string, [number, string]> {
      return Object.fromEntries([...sections].map(([name, s]) => [name, [s.lines, letters(s.hash.digest('hex'))]]));
    },
  };
}

const METHODS = ['log', 'info', 'warn', 'error', 'debug'] as const;

/** Every console call becomes a line (until the returned function puts the console back). */
function captureConsole(line: () => Line): () => void {
  const saved = METHODS.map((m) => console[m]);
  for (const m of METHODS) console[m] = (...args: unknown[]) => line()(`console.${m} ${canon(args)}`);
  return () => {
    METHODS.forEach((m, i) => {
      console[m] = saved[i];
    });
  };
}

/**
 * fetch over geodata's files under BASE (the query string is the cache-buster); `fail(n)` makes the
 * n-th request, from 1, answer HTTP 500. Every request is a line.
 */
function diskFetch(read: (path: string) => Uint8Array | null, line: Line, fail: (n: number) => boolean = () => false): FetchLike {
  let n = 0;
  return async (url: string): Promise<FetchResponse> => {
    n++;
    line(`fetch ${url}`);
    const failing = fail(n);
    const path = url.startsWith(BASE) ? url.slice(BASE.length).split('?')[0] : null;
    const body = failing || !path ? null : read(path);
    if (!body) {
      return {
        ok: false,
        status: failing ? 500 : 404,
        json: async () => ({}),
        arrayBuffer: async () => new ArrayBuffer(0),
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => JSON.parse(new TextDecoder().decode(body)),
      arrayBuffer: async () => {
        const copy = new Uint8Array(body.length);
        copy.set(body);
        return copy.buffer;
      },
    };
  };
}

interface LatLng {
  lat: number;
  lng: number;
}

/** mulberry32: a small seeded generator. */
function rng(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Uniform on the sphere. */
function spherePoints(seed: number, n: number): LatLng[] {
  const r = rng(seed);
  return Array.from({ length: n }, () => ({ lat: Math.asin(r() * 2 - 1) * (180 / Math.PI), lng: r() * 360 - 180 }));
}

/** Every whole degree, -90 to 90 and -180 to 180: the poles, and both sides of the antimeridian. */
function gridPoints(): LatLng[] {
  const out: LatLng[] = [];
  for (let lat = -90; lat <= 90; lat++) for (let lng = -180; lng <= 180; lng++) out.push({ lat, lng });
  return out;
}

const OFFSETS = [1e-1, 1e-2, 1e-3, 1e-4, 5e-5, 1e-5, 1e-6, 1e-7, 1e-9];

/** A hair off the poles, the antimeridian, the equator and the prime meridian, and both zeros. */
function edgePoints(): LatLng[] {
  const out: LatLng[] = [];
  for (const d of OFFSETS) {
    for (let lng = -180; lng <= 180; lng += 15) out.push({ lat: 90 - d, lng }, { lat: -90 + d, lng });
    for (let lat = -85; lat <= 85; lat += 5) out.push({ lat, lng: 180 - d }, { lat, lng: -180 + d });
    for (let k = -170; k <= 170; k += 10) out.push({ lat: d, lng: k }, { lat: -d, lng: k + 5 }, { lat: k / 2, lng: d }, { lat: k / 2 + 2.5, lng: -d });
  }
  for (let lng = -180; lng <= 180; lng += 15) out.push({ lat: 90, lng }, { lat: -90, lng });
  out.push({ lat: 0, lng: 0 }, { lat: -0, lng: -0 }, { lat: -0, lng: 0 }, { lat: 0, lng: -0 });
  return out;
}

/** Out of range and non-finite: the identifier passes them through to the geocoder. */
const ODD: LatLng[] = [
  { lat: Number.NaN, lng: 0 },
  { lat: 0, lng: Number.NaN },
  { lat: Number.POSITIVE_INFINITY, lng: 0 },
  { lat: 0, lng: Number.NEGATIVE_INFINITY },
  { lat: 91, lng: 0 },
  { lat: -91, lng: 10 },
  { lat: 150, lng: 30 },
  { lat: 10, lng: 181 },
  { lat: -10, lng: -181 },
  { lat: 45, lng: 360 },
  { lat: -30, lng: 540 },
  { lat: 30, lng: -540 },
  { lat: 1e9, lng: 1e9 },
];

/** The answer the bisection compares: the label, or null at sea. */
const label = (info: LocationInfo | null) => info?.formatted ?? null;

/** Points on both sides of where neighbouring grid points' answers change, and a key's width off. */
async function borderPoints(s: Subject, grid: LatLng[], answers: Map<string, LocationInfo | null>): Promise<LatLng[]> {
  const at = (lat: number, lng: number) => label(answers.get(`${lat.toFixed(4)},${lng.toFixed(4)}`) ?? null);
  const across: [LatLng, LatLng][] = [];
  const along: [LatLng, LatLng][] = [];
  for (const p of grid) {
    if (p.lng < 180 && at(p.lat, p.lng) !== at(p.lat, p.lng + 1)) across.push([p, { lat: p.lat, lng: p.lng + 1 }]);
    if (p.lat < 90 && at(p.lat, p.lng) !== at(p.lat + 1, p.lng)) along.push([p, { lat: p.lat + 1, lng: p.lng }]);
  }
  const pick = <T>(xs: T[], n: number) => Array.from({ length: Math.min(n, xs.length) }, (_, k) => xs[Math.floor((k * xs.length) / Math.min(n, xs.length))]);
  const out: LatLng[] = [];
  for (const [axis, pairs] of [
    ['lng', pick(across, 1200)],
    ['lat', pick(along, 800)],
  ] as const) {
    for (const [a, b] of pairs) {
      const first = label(await s.identifyLocation(a.lat, a.lng));
      let lo = a[axis];
      let hi = b[axis];
      for (let k = 0; k < 34; k++) {
        const mid = (lo + hi) / 2;
        const q = axis === 'lng' ? { lat: a.lat, lng: mid } : { lat: mid, lng: a.lng };
        if (label(await s.identifyLocation(q.lat, q.lng)) === first) lo = mid;
        else hi = mid;
      }
      for (const v of [lo, hi, lo - 1e-4, hi + 1e-4, lo - 1e-5, hi + 1e-5]) out.push(axis === 'lng' ? { lat: a.lat, lng: v } : { lat: v, lng: a.lng });
    }
  }
  return out;
}

/** A box in degrees: west, south, east, north. */
export type Box = [number, number, number, number];

/**
 * The boxes of the country map's disputed and unclaimed polygons (every feature claimed by more
 * than one country, or by none), at most `perFeature` of each feature's polygons, evenly picked.
 * The harness passes the index of geodata's territories.bin, so both sides probe the same boxes.
 */
export function disputedBoxes(index: GeocoderIndex, perFeature = 8): Box[] {
  const { polyFeature, bbox, scale } = index.data;
  const out: Box[] = [];
  index.features.forEach((f, i) => {
    if (f.claims.length === 1) return;
    const polys: number[] = [];
    for (let p = 0; p < polyFeature.length; p++) if (polyFeature[p] === i) polys.push(p);
    const n = Math.min(perFeature, polys.length);
    for (let k = 0; k < n; k++) {
      const o = polys[Math.floor((k * polys.length) / n)] * 4;
      out.push([bbox[o] / scale, bbox[o + 1] / scale, bbox[o + 2] / scale, bbox[o + 3] / scale]);
    }
  });
  return out;
}

/** A 9 x 9 lattice inside each box: points in the disputed or unclaimed area, and around its edges. */
function disputedPoints(boxes: Box[]): LatLng[] {
  const out: LatLng[] = [];
  for (const [w, s, e, n] of boxes) {
    for (let i = 0; i < 9; i++) for (let j = 0; j < 9; j++) out.push({ lat: s + ((i + 0.5) * (n - s)) / 9, lng: w + ((j + 0.5) * (e - w)) / 9 });
  }
  return out;
}

/** How the answers fall: sea, one country, several claimants, no claimant. */
function tally(infos: (LocationInfo | null)[]) {
  const t = { points: infos.length, sea: 0, one: 0, several: 0, unclaimed: 0 };
  for (const i of infos) {
    if (!i) t.sea++;
    else if (i.claims.length === 1) t.one++;
    else if (i.claims.length > 1) t.several++;
    else t.unclaimed++;
  }
  return t;
}

/** A label the geocoder never gives (it sets no region), for the template's region branch. */
const REGION: LocationInfo = {
  countryCode: 'QX',
  claims: ['QX'],
  countryName: 'Country one',
  regionName: 'Region one',
  flag: '🇶🇽',
  formatted: '🇶🇽 Country one, Region one',
};

// 2910.5 km: just over 1808.5 miles, so 1809; a miles factor one digit shorter would give 1808.
const DISTANCES = [0, 0.4, 0.5, 1.5, 2.5, 3.49, 86.5, 42.5, 5927.5, 48315.5, 1e-9, 19.75, 7.5, 2910.5];
const RANKS = [0, 1, 2, 9, 41, -1, 1.5];
const SPECIAL = [-0, 1e-7, -1e-7, 90, -90, 180, -180, 0.5];

const TEMPLATES = [
  '',
  'no placeholders',
  '{{player1.name}}|{{player1.description}}|{{player1.coordinate}}|{{player1.lat}}|{{player1.lng}}|{{player1.flag}}|{{player1.country}}|{{player1.region}}|{{player1.location}}',
  '{{player2.name}}|{{player2.description}}|{{player2.coordinate}}|{{player2.lat}}|{{player2.lng}}|{{player2.flag}}|{{player2.country}}|{{player2.region}}|{{player2.location}}',
  '{{midpoint.coordinate}}|{{midpoint.lat}}|{{midpoint.lng}}|{{midpoint.flag}}|{{midpoint.country}}|{{midpoint.region}}|{{midpoint.location}}',
  '{{distance.km}}|{{distance.miles}}|{{distance.ab.km}}|{{distance.ab.miles}}|{{distance.target.km}}|{{distance.target.miles}}|{{rank}}',
  '{{unknown}} {{player3.name}} {{a.b.c.d}} {{distance}} {{midpoint}}',
  '{{ player1.name }} {{player1..name}} {{.rank}} {{rank.}} {{player1.name {{rank}}} {{{rank}}} {rank} {{}}',
  '{{constructor}} {{toString}} {{__proto__}} {{hasOwnProperty}} {{valueOf}}',
  '$& $1 $$ $` {{rank}}{{rank}}{{rank}}\n{{player1.flag}}🙂\t{{midpoint.flag}}',
];

/** Contexts for the template: generated points with their labels, and every optional part on and off. */
function templateContexts(points: LatLng[], labels: (LocationInfo | null)[]): TemplateContext[] {
  const out: TemplateContext[] = [];
  const at = (k: number): Point => {
    const p = points[k % points.length];
    const i = k % 9;
    const lat = i === 3 ? SPECIAL[k % SPECIAL.length] : p.lat;
    const lng = i === 5 ? SPECIAL[(k + 3) % SPECIAL.length] : p.lng;
    const description = i % 3 === 0 ? `Place ${k}` : i % 3 === 1 ? '' : undefined;
    return description === undefined ? { lat, lng } : { lat, lng, description };
  };
  const loc = (k: number) => (k % 5 === 0 ? REGION : labels[k % labels.length]);
  for (let i = 0; i < 400; i++) {
    const distanceAB = DISTANCES[i % DISTANCES.length];
    const distanceToTarget = i % 3 === 0 ? undefined : DISTANCES[(i * 7) % DISTANCES.length];
    const result = {
      pointA: at(3 * i),
      pointB: at(3 * i + 1),
      midpoint: at(3 * i + 2),
      distanceAB,
      ...(distanceToTarget === undefined ? {} : { distanceToTarget }),
    };
    const team = i % 4 === 0 ? { playerAName: 'player-a', playerBName: 'player-b' } : i % 4 === 1 ? { playerAName: '', playerBName: '' } : undefined;
    out.push({
      result,
      rank: RANKS[i % RANKS.length],
      ...(team ? { team } : {}),
      ...(i % 2 ? { listAName: 'list-a' } : {}),
      ...(i % 3 ? { listBName: 'list-b' } : {}),
      locations: { pointA: loc(3 * i), pointB: loc(3 * i + 1), midpoint: i % 6 === 0 ? null : loc(3 * i + 2) },
    });
  }
  return out;
}

/** settleOrder over one pair of columns; a throw is a line too. */
async function order(s: Subject, line: Line, name: string, lat: ArrayLike<number>, lng: ArrayLike<number>) {
  try {
    line(`${name} ${canon(await s.settleOrder(lat, lng))}`);
  } catch (error) {
    line(`${name} threw ${canon(error)}`);
  }
}

/** The land check's columns: sizes around its sample of 150, mixes of land and sea, both orders, odd rows. */
async function orderCases(s: Subject, line: Line, land: LatLng[], sea: LatLng[], random: LatLng[]) {
  const cols = (ps: LatLng[]) => [ps.map((p) => p.lat), ps.map((p) => p.lng)] as const;
  for (const n of [0, 1, 2, 7, 149, 150, 151, 299, 300, 301, 1000, 4999]) {
    const [lat, lng] = cols(random.slice(0, n));
    await order(s, line, `random ${n}`, lat, lng);
    await order(s, line, `random ${n} swapped`, lng, lat);
  }
  for (const share of [0, 0.1, 0.25, 0.4, 0.5, 0.6, 0.75, 0.9, 1]) {
    const k = Math.round(share * 200);
    const rows = [...land.slice(0, k), ...sea.slice(0, 200 - k)];
    const mixed = rows.map((_, i) => rows[(i * 37) % rows.length]);
    const [lat, lng] = cols(mixed);
    await order(s, line, `land ${share}`, lat, lng);
    await order(s, line, `land ${share} swapped`, lng, lat);
    await order(s, line, `land ${share} typed`, Float64Array.from(lat), Float64Array.from(lng));
  }
  const [lat, lng] = cols(land.slice(0, 120));
  const odd = (f: (i: number) => [number, number] | null) => {
    const a = [...lat];
    const b = [...lng];
    for (let i = 0; i < a.length; i++) {
      const v = f(i);
      if (v) [a[i], b[i]] = v;
    }
    return [a, b] as const;
  };
  await order(s, line, 'nan lat', ...odd((i) => (i % 3 === 0 ? [Number.NaN, lng[i]] : null)));
  await order(s, line, 'nan lng', ...odd((i) => (i % 4 === 0 ? [lat[i], Number.NaN] : null)));
  await order(s, line, 'lng past 90', ...odd((i) => (i % 2 === 0 ? [lat[i], 120 + (i % 50)] : null)));
  await order(s, line, 'lng at 90', ...odd((i) => (i % 2 === 0 ? [lat[i], i % 4 === 0 ? 90 : -90] : null)));
  await order(s, line, 'lat past 90', ...odd((i) => (i % 5 === 0 ? [150, lng[i]] : null)));
  await order(s, line, 'all nan', ...odd(() => [Number.NaN, Number.NaN]));
  await order(s, line, 'zeros', ...odd(() => [-0, 0]));
  await order(s, line, 'short lng', lat, lng.slice(0, 60));
}

/** Runs the script: the record's sections and how the answers fall. `boxes`: disputedBoxes'. */
export async function runScript(load: Load, read: (path: string) => Uint8Array | null, boxes: Box[], trace?: Trace) {
  const rec = recorder(trace);
  const restore = captureConsole(() => rec.line);
  try {
    // OpenStreetMap, the default: the one shared load first, then everything.
    rec.section('osm.load');
    const s = await load({ source: 'openstreetmap', fetch: diskFetch(read, rec.line), line: rec.line });
    rec.line(`ready ${s.areBoundariesLoaded()}`);
    rec.line(`batch of none ${canon(await s.identifyLocationsBatch([]))}`);
    await s.enrichPointsWithLocation([], (p) => rec.line(`progress ${canon(p)}`));
    rec.line(`enrich none, ready ${s.areBoundariesLoaded()}`);
    s.preloadBoundaries();
    rec.line(`preloading, ready ${s.areBoundariesLoaded()}`);
    const random = spherePoints(39, 20_000);
    const [one, few] = await Promise.all([
      s.identifyLocation(random[0].lat, random[0].lng),
      s.identifyLocationsBatch(random.slice(1, 9)),
      s.preloadBoundaries(),
    ]);
    rec.line(`one ${canon(one)}`);
    rec.line(`few ${canon(few)}`);
    rec.line(`ready ${s.areBoundariesLoaded()}`);

    rec.section('osm.points');
    const grid = gridPoints();
    const gridAnswers = await s.identifyLocationsBatch(grid);
    const borders = await borderPoints(s, grid, gridAnswers);
    const found = [...grid, ...random, ...edgePoints(), ...borders];
    const disputed = disputedPoints(boxes);
    const all = [...found, ...disputed, ...ODD];
    rec.line(`grid ${grid.length} random ${random.length} borders ${borders.length} boxes ${boxes.length} disputed ${disputed.length} all ${all.length}`);
    for (const p of borders) rec.line(`border ${canon(p)}`);
    for (const b of boxes) rec.line(`box ${canon(b)}`);

    rec.section('osm.single');
    const labels: (LocationInfo | null)[] = [];
    for (const p of all) {
      const info = await s.identifyLocation(p.lat, p.lng);
      labels.push(info);
      rec.line(canon(info));
    }
    const counts = {
      all: tally(labels),
      borders: tally(labels.slice(found.length - borders.length, found.length)),
      disputed: tally(labels.slice(found.length, found.length + disputed.length)),
    };
    rec.line(`tally ${canon(counts)}`);

    rec.section('osm.batch');
    const batch = await s.identifyLocationsBatch(all);
    rec.line(`size ${batch.size}`);
    for (const entry of batch) rec.line(canon(entry));
    const old = await s.identifyLocations(random.slice(0, 3000), (p) => rec.line(`progress ${canon(p)}`));
    rec.line(`deprecated ${canon(old)}`);

    rec.section('osm.enrich');
    const points = all
      .slice(0, 30_000)
      .map((p, i): LatLng & { location?: string } => (i % 7 === 0 ? { ...p, location: 'preset' } : i % 11 === 0 ? { ...p, location: '' } : { ...p }));
    await s.enrichPointsWithLocation(points, (p) => rec.line(`progress ${canon(p)}`));
    for (const p of points) rec.line(canon(p));

    rec.section('osm.order');
    const land = random.filter((_, i) => labels[grid.length + i] !== null);
    const sea = random.filter((_, i) => labels[grid.length + i] === null);
    await orderCases(s, rec.line, land, sea, random);

    rec.section('osm.template');
    rec.line(canon(s.DEFAULT_TPG_TEMPLATE));
    const sample = all.filter((_, i) => i % 97 === 0);
    const sampleLabels = labels.filter((_, i) => i % 97 === 0);
    for (const ctx of templateContexts(sample, sampleLabels)) {
      const data = s.buildTemplateData(ctx);
      rec.line(canon(data));
      for (const t of [s.DEFAULT_TPG_TEMPLATE, ...TEMPLATES]) rec.line(canon(s.renderTemplate(t, data)));
    }
    const odd = { rank: '$1', 'a.b': '$&', x: '{{rank}}', 'player1.name': '$`' };
    for (const t of TEMPLATES) rec.line(canon(s.renderTemplate(t, odd)));
    rec.line(canon(s.renderTemplate('{{a.b}}{{x}}{{rank}}{{player1.name}}', odd)));

    rec.section('osm.names');
    const codes = new Set<string>(['', 'X', 'XYZ', 'gb', 'Fr', 'QX', 'ZZ', '00', 'éé']);
    for (const l of labels) for (const c of l?.claims ?? []) codes.add(c);
    for (const c of [...codes].sort()) rec.line(`${canon(c)} ${canon(s.getCountryName(c))} ${canon(s.countryCodeToFlag(c))}`);

    // The Delusional map: the same points, a fresh load.
    rec.section('delusional');
    const d = await load({ source: 'delusional', fetch: diskFetch(read, rec.line), line: rec.line });
    rec.line(`ready ${d.areBoundariesLoaded()}`);
    const dBatch = await d.identifyLocationsBatch(all);
    rec.line(`size ${dBatch.size}`);
    for (const entry of dBatch) rec.line(canon(entry));
    const dLabels: (LocationInfo | null)[] = [];
    for (const p of all.slice(0, 20_000)) dLabels.push(await d.identifyLocation(p.lat, p.lng));
    for (const l of dLabels) rec.line(canon(l));
    const dPoints = all.slice(0, 5_000).map((p, i): LatLng & { location?: string } => (i % 5 === 0 ? { ...p, location: 'preset' } : { ...p }));
    await d.enrichPointsWithLocation(dPoints, (p) => rec.line(`progress ${canon(p)}`));
    for (const p of dPoints) rec.line(canon(p));
    await orderCases(d, rec.line, land, sea, random);
    const delusional = tally(dLabels);
    rec.line(`tally ${canon(delusional)}`);

    // Loads that fail (HTTP 500 for the first five requests: one, enrich, batch, then the land
    // check's two batches), then one that works.
    rec.section('failing');
    const f = await load({ source: 'openstreetmap', fetch: diskFetch(read, rec.line, (n) => n <= 5), line: rec.line });
    const twelve = random.slice(0, 12);
    rec.line(`one ${canon(await f.identifyLocation(twelve[0].lat, twelve[0].lng))}`);
    const kept = twelve.map((p, i): LatLng & { location?: string } => (i % 3 === 0 ? { ...p, location: 'preset' } : { ...p }));
    await f.enrichPointsWithLocation(kept, (p) => rec.line(`progress ${canon(p)}`));
    rec.line(`enrich ${canon(kept)}`);
    rec.line(`batch ${canon(await f.identifyLocationsBatch(twelve))}`);
    await order(
      f,
      rec.line,
      'order',
      twelve.map((p) => p.lat),
      twelve.map((p) => p.lng),
    );
    rec.line(`ready ${f.areBoundariesLoaded()}`);
    rec.line(`one ${canon(await f.identifyLocation(twelve[0].lat, twelve[0].lng))}`);
    rec.line(`ready ${f.areBoundariesLoaded()}`);
    await f.enrichPointsWithLocation(kept, (p) => rec.line(`progress ${canon(p)}`));
    rec.line(`enrich ${canon(kept)}`);
    rec.line(`batch ${canon(await f.identifyLocationsBatch(twelve))}`);

    return { sections: rec.done(), counts: { ...counts, delusional } };
  } finally {
    restore();
  }
}
