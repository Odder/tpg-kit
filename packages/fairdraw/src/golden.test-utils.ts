// The golden cases: generated contracts, labels, seeds and synthetic data, and the runners that
// turn them into digests. fairdraw.golden.test.ts, drand.test.ts, replay.test.ts and
// describe.test.ts pin what these runners give over this package. The pinned digests are a
// recording of the same runners over a reference Fair Draw (with @noble/hashes 2.2.0 and
// robust-predicates 3.0.2), under the en-US default locale (default-locale.test-utils.ts), with
// its drand code reading a stubbed global fetch and its areas code fetching the Natural Earth
// data from it. So a passing test says: the same contract gives the same canonical JSON, hashes,
// stream, seed and targets as the recording, case for case.
//
// buildContract writes tpg-gen.v5. The runners still build the contracts they pin as v4
// (PORTED_ALGO), as the recording did, so those pins hold; passed V5, the same runners give the
// v5 pins, which come from this package (the recording has no v5).
//
// A digest is SHA-256 over the JSON of everything a section produced, written with the letters
// a-p for the hex digits 0-f.

import { createHash } from 'node:crypto';
import type { ExclusionZone, GenerationSettings } from '@tpg-kit/targets';
import type * as Fairdraw from './index';

export const digest = (text: string): string =>
  createHash('sha256')
    .update(text)
    .digest('hex')
    .replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[Number.parseInt(c, 16)]);

/** What the runners call: the package's index, or a reference implementation in the same shape. */
export type FairdrawApi = Pick<
  typeof Fairdraw,
  | 'sha256'
  | 'utf8'
  | 'bytesToHex'
  | 'hexToBytes'
  | 'concatBytes'
  | 'canonicalize'
  | 'canonicalizeToBytes'
  | 'ByteStream'
  | 'createStream'
  | 'DOMAIN_SEP'
  | 'deriveSeed'
  | 'deriveMultiRoundSeed'
  | 'createSeededRng'
  | 'QUICKNET'
  | 'DEFAULT_RELAYS'
  | 'timeToRound'
  | 'roundToTime'
  | 'verifyRoundForTime'
  | 'roundUrl'
  | 'extractRandomness'
  | 'ALGO_VERSION'
  | 'KNOWN_ALGO_VERSIONS'
  | 'ROUND_RULE'
  | 'BITS_PER_ROUND'
  | 'estimateEntropyBits'
  | 'requiredRounds'
  | 'entropyLeadSeconds'
  | 'buildContract'
  | 'contractHash'
  | 'contractRounds'
  | 'contractAnchorRound'
  | 'contractRoundTime'
  | 'beaconReadyTime'
  | 'publishedRounds'
  | 'deriveContractSeed'
  | 'runContract'
  | 'describeContract'
>;

/** A fetch as the relays are asked: one URL, no options. */
// biome-ignore lint/suspicious/noExplicitAny: what a DOM Response's json() returns
export type Fetcher = (url: string) => Promise<{ ok: boolean; status: number; json(): Promise<any> }>;

/**
 * The network calls, with the fetch to use. The package takes it as an option; a reference that
 * reads the global fetch has it installed there for the call.
 */
export interface FetchApi {
  fetchRound(round: number, options: Omit<Fairdraw.FetchRoundOptions, 'fetch'>, fetch: Fetcher): Promise<Fairdraw.FetchRoundResult>;
  fetchRoundWithWait(
    round: number,
    options: Omit<Fairdraw.FetchRoundOptions, 'fetch'> & { maxWait?: number; pollInterval?: number },
    fetch: Fetcher,
  ): Promise<Fairdraw.FetchRoundResult>;
  fetchContractBeacon(
    contract: Fairdraw.FairDrawContract,
    opts: Omit<Fairdraw.FetchBeaconOptions, 'fetch'>,
    fetch: Fetcher,
  ): Promise<{ randomness: string[]; relays: string[]; rounds: number[] }>;
}

// ─── Small helpers ────────────────────────────────────────────────────────────────────────────

function mulberry32(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const errorOf = (e: unknown): { error: string } => ({ error: e instanceof Error ? e.message : String(e) });

function attempt<T>(f: () => T): T | { error: string } {
  try {
    return f();
  } catch (e) {
    return errorOf(e);
  }
}

async function attemptAsync<T>(f: () => Promise<T>): Promise<T | { error: string }> {
  try {
    return await f();
  } catch (e) {
    return errorOf(e);
  }
}

const bytesFrom = (rng: () => number, n: number): Uint8Array => {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.floor(rng() * 256);
  return out;
};

const hexOf = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

/** JSON that keeps -0, NaN and the infinities apart, for what a section records. */
const record = (value: unknown): string =>
  JSON.stringify(value, (_k, v) => {
    if (typeof v === 'number' && !Number.isFinite(v)) return `#${String(v)}`;
    if (Object.is(v, -0)) return '#-0';
    if (v instanceof Uint8Array) return `#bytes:${hexOf(v)}`;
    return v;
  });

// ─── Labels: host notes, domain separators, names ─────────────────────────────────────────────

/** Edge-case labels: empty, whitespace, case, NFC and NFD, emoji, controls, a lone surrogate, quoting. */
export const LABELS: string[] = [
  '',
  ' ',
  'note-a',
  'Note-A',
  'note-b',
  'é',
  'é',
  '😀',
  '👩‍👩‍👧',
  '中文',
  'אב',
  '\u0000',
  '\u0000\u0000',
  '\ud800',
  '\udfff',
  'tab\there',
  'line\nbreak',
  '\r\n',
  '  ',
  '﻿',
  '"quoted"',
  'back\\slash',
  'a/b',
  '<&>',
  'x'.repeat(10_000),
];

const DOMAIN_SEPS: (string | undefined)[] = [undefined, 'TPG-FairDraw v1', '', 'other', '\u0000', 'é', 'TPG-FairDraw v2'];

// ─── Synthetic data ───────────────────────────────────────────────────────────────────────────

const ring = (w: number, s: number, e: number, n: number): number[][] => [
  [w, s],
  [e, s],
  [e, n],
  [w, n],
  [w, s],
];
const square = (w: number, s: number, e: number, n: number): GeoJSON.Polygon => ({ type: 'Polygon', coordinates: [ring(w, s, e, n)] });

/**
 * Shaped like the Natural Earth file (iso_a2 / ISO_A2 / admin / NAME properties, a "-99" code
 * with a name that's an old selection key, MultiPolygons, an island group split at the
 * antimeridian, a polar cap and a feature that isn't a polygon). Its names sort the same under
 * every locale's collation.
 */
export const NATURAL_EARTH: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', properties: { iso_a2: 'FR', admin: 'France', population: 67, gdp_usd: 3 }, geometry: square(0, 40, 8, 50) },
    { type: 'Feature', properties: { iso_a2: 'ES', admin: 'Spain', population: 47, gdp_usd: 1.5 }, geometry: square(-9, 36, 0, 43) },
    { type: 'Feature', properties: { iso_a2: '-99', admin: 'Somaliland', name: 'Somaliland', population: 4 }, geometry: square(43, 8, 48, 11) },
    {
      type: 'Feature',
      properties: { ISO_A2: 'fj', NAME: 'Fiji', population: 0.9 },
      geometry: { type: 'MultiPolygon', coordinates: [[ring(177, -19, 179.9, -16)], [ring(-180, -17, -179, -16)]] },
    },
    {
      type: 'Feature',
      properties: { iso_a2: 'JP', admin: 'Japan', population: 125 },
      geometry: { type: 'MultiPolygon', coordinates: [[ring(130, 31, 141, 41)], [ring(141, 41, 145, 45)]] },
    },
    { type: 'Feature', properties: { iso_a2: 'BR', admin: 'Brazil', population: 216, gdp_usd: 2 }, geometry: square(-60, -25, -40, -5) },
    { type: 'Feature', properties: { iso_a2: 'AQ', admin: 'Antarctica' }, geometry: square(-180, -90, 180, -70) },
    {
      type: 'Feature',
      properties: { iso_a2: 'XX', admin: 'Lineland' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [0, 0],
          [1, 1],
        ],
      },
    },
  ],
};

/** A custom GeoJSON: three shapes with a property to bias on, one a MultiPolygon. */
export const CUSTOM = JSON.stringify({
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', properties: { pop: 10, name: 'shape-a' }, geometry: square(-10, 35, 5, 45) },
    { type: 'Feature', properties: { pop: 1000, name: 'shape-b' }, geometry: square(20, -10, 40, 10) },
    {
      type: 'Feature',
      properties: { pop: 50, name: 'shape-c' },
      geometry: { type: 'MultiPolygon', coordinates: [[ring(100, 0, 110, 8)], [ring(115, -5, 120, 0)]] },
    },
  ],
});

const ZONES: ExclusionZone[] = [
  { id: 'a', kind: 'circle', enabled: true, mode: 'exclude', center: { lat: 48, lng: 2 }, radiusKm: 800 },
  {
    id: 'b',
    kind: 'polygon',
    enabled: true,
    mode: 'exclude',
    path: [
      { lat: -30, lng: -70 },
      { lat: -30, lng: -40 },
      { lat: 0, lng: -40 },
      { lat: 0, lng: -70 },
    ],
  },
  { id: 'c', kind: 'circle', enabled: true, mode: 'discourage', center: { lat: 0, lng: 100 }, radiusKm: 3000, weight: 0.1, falloff: 'squared' },
  { id: 'd', kind: 'circle', enabled: false, mode: 'exclude', center: { lat: 0, lng: 0 }, radiusKm: 9000 },
];

/** Carry-over as the host materialises it: discourage circles around earlier rounds' targets. */
const CARRIED: ExclusionZone[] = [
  {
    id: 'carry-1',
    kind: 'circle',
    enabled: true,
    mode: 'discourage',
    source: 'carryOver',
    center: { lat: 40, lng: -100 },
    radiusKm: 1500,
    weight: 0.2,
    falloff: 'linear',
  },
  {
    id: 'carry-2',
    kind: 'circle',
    enabled: true,
    mode: 'discourage',
    source: 'carryOver',
    center: { lat: -20, lng: 30 },
    radiusKm: 1500,
    weight: 0.2,
    falloff: 'linear',
  },
  {
    id: 'carry-3',
    kind: 'circle',
    enabled: true,
    mode: 'discourage',
    source: 'carryOver',
    center: { lat: 35, lng: 135 },
    radiusKm: 1500,
    weight: 0.2,
    falloff: 'linear',
  },
];

const BASE: GenerationSettings = {
  area: 'world',
  countryCodes: [],
  customGeoJson: '',
  customGeoJsonName: '',
  targetMode: 'point',
  targetCount: 4,
  minSeparationKm: 0,
};
const S = (o: Partial<GenerationSettings>): GenerationSettings => ({ ...BASE, ...o });
const line = (o: Partial<GenerationSettings>) => S({ targetMode: 'line', ...o });

/** The draws: every target mode and line anchor, custom, and the Natural Earth areas. */
export const DRAW_CASES: { name: string; generation: GenerationSettings }[] = [
  { name: 'world point', generation: S({ targetCount: 8, minSeparationKm: 500 }) },
  { name: 'world point leash', generation: S({ targetCount: 5, maxSeparationKm: 3000 }) },
  { name: 'world one point', generation: S({ targetCount: 1 }) },
  { name: 'world circle', generation: S({ targetMode: 'circle', circleRadiusKm: 250 }) },
  { name: 'world line endpoints', generation: line({ targetCount: 3, minLineLengthKm: 200, maxLineLengthKm: 3000 }) },
  { name: 'world line midpoint', generation: line({ lineAnchor: 'midpoint', minLineLengthKm: 500, maxLineLengthKm: 1500 }) },
  {
    name: 'world line fixed',
    generation: line({
      lineAnchor: 'fixed',
      lineAnchorPoints: [
        { lat: -35, lng: 149 },
        { lat: 51, lng: 0, label: 'anchor-a' },
      ],
      minLineLengthKm: 2000,
      maxLineLengthKm: 6000,
    }),
  },
  {
    name: 'world line pairs',
    generation: line({
      lineAnchor: 'pairs',
      targetCount: 2,
      lineAnchorPoints: [
        { lat: 0, lng: 0 },
        { lat: 10, lng: 10 },
        { lat: 0, lng: 20 },
        { lat: -10, lng: 5 },
      ],
      maxLineLengthKm: 4000,
    }),
  },
  {
    name: 'world line intersect 1',
    generation: line({
      lineAnchor: 'intersect',
      lineAnchorPoints: [
        { lat: 20, lng: 20 },
        { lat: -20, lng: 60 },
      ],
      maxLineLengthKm: 6000,
    }),
  },
  {
    name: 'world line intersect 2',
    generation: line({
      lineAnchor: 'intersect',
      lineIntersectCount: 2,
      targetCount: 2,
      lineAnchorPoints: [
        { lat: 20, lng: 20 },
        { lat: 30, lng: 40 },
        { lat: -10, lng: 0 },
      ],
    }),
  },
  { name: 'world line nocross', generation: line({ targetCount: 4, maxLineLengthKm: 3000, lineNoIntersect: true, minSeparationKm: 200 }) },
  { name: 'world masks', generation: S({ targetCount: 6, exclusions: ZONES }) },
  {
    name: 'world carry-over',
    generation: S({ targetCount: 6, exclusions: CARRIED, carryOver: { lookback: 3, radius: 'discourage', radiusKm: 1500, minWeight: 0.2, falloff: 'linear' } }),
  },
  { name: 'world big round', generation: line({ targetCount: 30, maxLineLengthKm: 2000 }) },
  { name: 'custom area', generation: S({ area: 'custom', customGeoJson: CUSTOM, customGeoJsonName: 'Custom é 中', targetCount: 6, minSeparationKm: 100 }) },
  {
    name: 'custom region log bias',
    generation: S({
      area: 'custom',
      customGeoJson: CUSTOM,
      samplingMode: 'region',
      biasMode: 'property',
      biasProperty: 'pop',
      biasScale: 'log',
      targetCount: 6,
    }),
  },
  {
    name: 'custom weights',
    generation: S({
      area: 'custom',
      customGeoJson: CUSTOM,
      regionWeights: [
        { key: 'shape:0', weight: 3 },
        { key: 'shape:2', weight: 0 },
      ],
      excludedRegions: ['shape:1'],
      targetCount: 6,
    }),
  },
  { name: 'custom outside', generation: S({ area: 'custom', customGeoJson: CUSTOM, datasetScope: 'outside', targetCount: 5 }) },
  {
    name: 'custom line region band',
    generation: line({ area: 'custom', customGeoJson: CUSTOM, samplingMode: 'region', minLineLengthKm: 300, maxLineLengthKm: 2000, targetCount: 3 }),
  },
  { name: 'custom empty', generation: S({ area: 'custom', customGeoJson: '' }) },
  { name: 'ne land', generation: S({ area: 'land', targetCount: 8 }) },
  { name: 'ne water', generation: S({ area: 'water', targetCount: 5 }) },
  { name: 'ne countries', generation: S({ area: 'countries', countryCodes: ['FR', 'Somaliland', 'FJ'], samplingMode: 'region', targetCount: 8 }) },
  {
    name: 'ne countries bias',
    generation: S({
      area: 'countries',
      countryCodes: ['FR', 'ES', 'JP', 'BR'],
      biasMode: 'property',
      biasProperty: 'population',
      biasScale: 'linear',
      targetCount: 8,
    }),
  },
  { name: 'ne countries outside', generation: S({ area: 'countries', countryCodes: ['JP'], datasetScope: 'outside', targetCount: 4 }) },
  { name: 'ne countries none', generation: S({ area: 'countries', countryCodes: [] }) },
  { name: 'ne land line', generation: line({ area: 'land', maxLineLengthKm: 800, targetCount: 2 }) },
  { name: 'ne world line rules', generation: line({ minRegionsTouched: 1, maxLineLengthKm: 4000, targetCount: 2 }) },
  { name: 'ne land masks', generation: S({ area: 'land', exclusions: ZONES, targetCount: 6 }) },
];

/** Every algorithm a contract could pin up to v4; older contracts carry theirs. */
export const ALGOS = ['tpg-gen.v1', 'tpg-gen.v2', 'tpg-gen.v3', 'tpg-gen.v4'];
/**
 * What buildContract wrote before v5. The runners build existing contracts with it, so the
 * recorded pins keep holding now that buildContract writes v5.
 */
export const PORTED_ALGO = 'tpg-gen.v4';
/** v5: Natural Earth draws in the file's own order. Its pins come from this package. */
export const V5 = 'tpg-gen.v5';

const DRAW_TIMES = [
  '2030-01-01T00:00:00.000Z',
  '2030-01-01T00:00:00Z',
  '2030-01-01T00:00:01.000Z',
  '2030-01-01T00:00:02.999Z',
  '2030-06-15T12:34:56.789Z',
  '2030-01-01T01:00:00+01:00',
  '2030-01-01',
  '2023-08-23T15:09:27Z',
  '2023-08-23T15:09:26Z',
  '2020-01-01T00:00:00Z',
  '2099-12-31T23:59:59.999Z',
];

/** A chain that isn't quicknet, for the parts that take one. */
const OTHER_CHAIN: Fairdraw.ChainConfig = {
  chainHash: 'ab'.repeat(32),
  publicKey: 'cd'.repeat(48),
  genesisTime: 1_000_000_000,
  period: 30,
  schemeId: 'test-scheme',
};

// ─── Sections ─────────────────────────────────────────────────────────────────────────────────

/** RFC 8785: edge values, key order, errors, and generated nested values. */
export function jcsSection(api: FairdrawApi): string {
  const fixed: unknown[] = [
    null,
    true,
    false,
    0,
    -0,
    1,
    -1,
    0.5,
    0.25,
    1e21,
    1e20,
    1e-7,
    1e-6,
    5e-324,
    2 ** 53,
    -(2 ** 31),
    1 / 3,
    2 / 3,
    '',
    'a',
    '"',
    '\\',
    '/',
    '\u0000',
    '\u001f',
    '\u007f',
    '\u0080',
    ' ',
    '\ud800',
    '\udfff',
    '😀',
    'é',
    'é',
    '\t\n\r\b\f',
    '﻿',
    [],
    {},
    [[]],
    [{}],
    { b: 1, a: 2 },
    { a: 2, b: 1 },
    { a: undefined, b: 1 },
    { '': 0, A: 1, a: 2, _: 3, 'é': 4, 'é': 5, '😀': 6, '￿': 7, '10': 8, '2': 9, '1': 10 },
    { nested: { z: [1, { y: null, x: -0 }], a: 'a' } },
  ];
  const errors: unknown[] = [
    undefined,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    () => 1,
    Symbol('s'),
    1n,
    [undefined],
    { a: Number.NaN },
    [1, [2, Number.POSITIVE_INFINITY]],
  ];
  const rng = mulberry32(8785);
  const keyChars = ['a', 'b', 'Z', '_', '0', 'é', '中', '😀', ' ', '"'];
  const gen = (depth: number): unknown => {
    const r = rng();
    if (depth > 2 || r < 0.35) {
      const k = Math.floor(rng() * 6);
      if (k === 0) return (rng() - 0.5) * 10 ** Math.floor(rng() * 30 - 10);
      if (k === 1) return Math.floor(rng() * 1e9) - 5e8;
      if (k === 2) return LABELS[Math.floor(rng() * (LABELS.length - 1))];
      if (k === 3) return rng() < 0.5;
      if (k === 4) return null;
      return keyChars.slice(0, 1 + Math.floor(rng() * keyChars.length)).join('');
    }
    if (r < 0.6) return Array.from({ length: Math.floor(rng() * 4) }, () => gen(depth + 1));
    const o: Record<string, unknown> = {};
    const n = Math.floor(rng() * 5);
    for (let i = 0; i < n; i++) {
      const key = Array.from({ length: 1 + Math.floor(rng() * 3) }, () => keyChars[Math.floor(rng() * keyChars.length)]).join('');
      o[key] = rng() < 0.1 ? undefined : gen(depth + 1);
    }
    return o;
  };
  const generated = Array.from({ length: 300 }, () => gen(0));
  const out = [...fixed, ...errors, ...generated].map((v) => attempt(() => [api.canonicalize(v), hexOf(api.canonicalizeToBytes(v))]));
  return digest(record(out));
}

/** SHA-256, UTF-8, hex both ways, concatenation. */
export function hashSection(api: FairdrawApi): string {
  const rng = mulberry32(256);
  const sha = Array.from({ length: 300 }, (_, n) => api.bytesToHex(api.sha256(bytesFrom(rng, n))));
  const utf = LABELS.map((s) => api.bytesToHex(api.utf8(s)));
  const hexIn = ['', '00', 'ff', 'FF', '0x', '0x00', '0xAbCdEf', 'abcdef01ab', 'zz', '0g', 'g0', '1', '0x1', '000', ' 00', '00 ', '0X00', 'x0'];
  const fromHex = hexIn.map((h) => attempt(() => Array.from(api.hexToBytes(h))));
  const concat = [
    api.concatBytes(),
    api.concatBytes(new Uint8Array(0)),
    api.concatBytes(new Uint8Array([1]), new Uint8Array(0), new Uint8Array([2, 3])),
    api.concatBytes(bytesFrom(rng, 33), bytesFrom(rng, 31), bytesFrom(rng, 64)),
  ].map((b) => api.bytesToHex(b));
  return digest(record({ sha, utf, fromHex, concat }));
}

/** Expand.v1: reads of every size between floats, over seeds of 32 to 800 bytes, and the refusals. */
export function streamSection(api: FairdrawApi): string {
  const rng = mulberry32(53);
  const seeds: Uint8Array[] = [];
  for (const len of [32, 32, 64, 96, 128, 800]) seeds.push(bytesFrom(rng, len));
  for (const label of LABELS.slice(0, 12)) seeds.push(api.sha256(api.utf8(label)));
  const sizes = [0, 1, 2, 7, 31, 32, 33, 63, 64, 65, 100, 257];
  const reads = seeds.map((seed) => {
    const s = new api.ByteStream(seed);
    const ops: string[] = [];
    for (let i = 0; i < 600; i++) {
      if (rng() < 0.5) ops.push(String(s.readUniformFloat()));
      else ops.push(api.bytesToHex(s.read(sizes[Math.floor(rng() * sizes.length)])));
    }
    const viaCreate = api.createStream(seed);
    return { ops, first: api.bytesToHex(viaCreate.read(100)) };
  });
  const floats = seeds.map((seed) => {
    const r = api.createSeededRng(seed);
    return Array.from({ length: 2000 }, () => r());
  });
  const refused = [0, 1, 31, 33, 63, 65].map((n) => ({
    stream: attempt(() => api.createStream(new Uint8Array(n)).read(1)),
    rng: attempt(() => api.createSeededRng(new Uint8Array(n))()),
  }));
  return digest(record({ reads, floats, refused }));
}

/** DeriveSeed: single and multi-round, every label and domain separator, and the refusal. */
export function mixerSection(api: FairdrawApi): string {
  const rng = mulberry32(1);
  const single = LABELS.flatMap((label, i) =>
    DOMAIN_SEPS.map((sep) => {
      const spec = api.sha256(api.utf8(`spec-${i}`));
      const beacon = bytesFrom(rng, 32);
      return api.bytesToHex(sep === undefined ? api.deriveSeed(spec, label, beacon) : api.deriveSeed(spec, label, beacon, sep));
    }),
  );
  const odd = [api.deriveSeed(new Uint8Array(0), '', new Uint8Array(0)), api.deriveSeed(bytesFrom(rng, 31), 'note-a', bytesFrom(rng, 48))].map((b) =>
    api.bytesToHex(b),
  );
  const multi = Array.from({ length: 26 }, (_, n) => {
    const spec = bytesFrom(rng, 32);
    const beacons = Array.from({ length: n }, () => bytesFrom(rng, 32));
    return attempt(() => api.bytesToHex(api.deriveMultiRoundSeed(spec, LABELS[n % LABELS.length], beacons, n % 2 ? undefined : 'other')));
  });
  return digest(record({ single, odd, multi, sep: api.DOMAIN_SEP }));
}

/** The round maths, on quicknet and another chain. */
export function roundsSection(api: FairdrawApi): string {
  const out: unknown[] = [];
  for (const chain of [api.QUICKNET, OTHER_CHAIN]) {
    const g = chain.genesisTime;
    const times = [g - 100, g - 1, g, g + 0.5, g + 1, g + 2, g + 3, g + 3.5, g + 4, g + 1e6, g + 1e8 + 0.25, -5, 0];
    for (const t of times) {
      const r = api.timeToRound(t, chain);
      out.push([
        t,
        r,
        api.roundToTime(r, chain),
        api.verifyRoundForTime(r, t, chain),
        api.verifyRoundForTime(r + 1, t, chain),
        api.verifyRoundForTime(Math.max(1, r - 1), t, chain),
      ]);
    }
    for (const r of [0, 1, 2, 3, 1000, 29_000_000]) out.push([r, api.roundToTime(r, chain), api.verifyRoundForTime(r, g, chain)]);
    for (const n of [0, 1, 2, 25, 100]) out.push(['lead', n, api.entropyLeadSeconds(n, chain)]);
    const rounds = Array.from({ length: 30 }, (_, i) => 100 + i);
    for (const k of [0, 10, 25, 29, 30, 31])
      out.push([
        'published',
        k,
        api.publishedRounds(rounds, api.roundToTime(100 + k, chain) * 1000, chain),
        api.publishedRounds(rounds, api.roundToTime(100 + k, chain) * 1000 - 1, chain),
      ]);
  }
  out.push([
    'default-chain',
    api.timeToRound(api.QUICKNET.genesisTime + 7),
    api.roundToTime(5),
    api.verifyRoundForTime(5, api.roundToTime(5)),
    api.entropyLeadSeconds(4),
    api.publishedRounds([1, 2, 3], api.roundToTime(2) * 1000),
  ]);
  // The version constants as the recording had them; the live ones are asserted on their own.
  out.push(['constants', api.QUICKNET, api.DEFAULT_RELAYS, PORTED_ALGO, ALGOS, api.ROUND_RULE, api.BITS_PER_ROUND]);
  return digest(record(out));
}

/** Pasting a round yourself, and the round's URL. */
export function beaconSection(api: FairdrawApi): string {
  const rng = mulberry32(96);
  const hex = (n: number) => api.bytesToHex(bytesFrom(rng, n));
  const r64 = hex(32);
  const s96 = hex(48);
  const inputs = [
    '',
    '   ',
    'not hex at all',
    'abcdef',
    r64,
    r64.toUpperCase(),
    `0x${r64}`,
    `  0x${r64.toUpperCase()}  `,
    `${r64.slice(0, 32)} ${r64.slice(32)}`,
    `${r64.slice(0, 32)}\n${r64.slice(32)}`,
    s96,
    s96.toUpperCase(),
    `0x${s96}`,
    `${r64}0`,
    r64.slice(1),
    hex(40),
    hex(64),
    `{"round":1,"randomness":"${r64}"}`,
    `{"round":1,"randomness":"${r64.toUpperCase()}"}`,
    `{"round":1,"randomness":" ${r64} "}`,
    `{"round":2,"signature":"${s96}"}`,
    `{"round":2,"signature":"${s96.toUpperCase()}"}`,
    `{"signature":"${s96}","randomness":"${r64}"}`,
    `{"randomness":"zz","signature":"${s96}"}`,
    `{"randomness":"${r64}0"}`,
    '{"round":5}',
    '{"round":',
    '"abc"',
    `"${r64}"`,
    `[${r64}]`,
    `${r64}:`,
    'null',
    '{}',
    `{ "round": 7, "signature": "${s96}", "previous_signature": "${s96}" }`,
  ];
  const extracted = inputs.map((t) => api.extractRandomness(t));
  const urls = [
    api.roundUrl(1),
    api.roundUrl(29_168_212),
    api.roundUrl(5, 'https://relay-a.example.invalid'),
    api.roundUrl(5, 'https://relay-a.example.invalid/'),
    api.roundUrl(5, 'https://relay-a.example.invalid//'),
    api.roundUrl(5, 'https://relay-a.example.invalid', OTHER_CHAIN.chainHash),
  ];
  return digest(record({ extracted, urls }));
}

/** A spread of contracts: every draw time, label, override and generation, before any draw. */
export function contractInputs(): Fairdraw.BuildContractInput[] {
  const inputs: Fairdraw.BuildContractInput[] = [];
  DRAW_CASES.forEach((c, i) => {
    inputs.push({ drawTimeUtc: DRAW_TIMES[i % DRAW_TIMES.length], seed: LABELS[i % LABELS.length], generation: c.generation });
  });
  DRAW_TIMES.forEach((t, i) => {
    inputs.push({ drawTimeUtc: t, seed: `note-${i}`, generation: DRAW_CASES[i].generation });
  });
  LABELS.forEach((label, i) => {
    inputs.push({ drawTimeUtc: DRAW_TIMES[0], seed: label, generation: DRAW_CASES[(i * 7) % DRAW_CASES.length].generation });
  });
  inputs.push(
    { drawTimeUtc: DRAW_TIMES[0], seed: 'note-a', generation: DRAW_CASES[0].generation, chain: OTHER_CHAIN },
    { drawTimeUtc: DRAW_TIMES[4], seed: 'note-a', generation: DRAW_CASES[13].generation, chain: OTHER_CHAIN },
    {
      drawTimeUtc: DRAW_TIMES[0],
      seed: 'note-a',
      generation: DRAW_CASES[0].generation,
      relayUrls: ['https://relay-a.example.invalid', 'https://relay-b.example.invalid/'],
    },
    { drawTimeUtc: DRAW_TIMES[0], seed: 'note-a', generation: DRAW_CASES[0].generation, relayUrls: [] },
    { drawTimeUtc: DRAW_TIMES[0], seed: 'note-a', generation: DRAW_CASES[0].generation, roundCount: 3 },
    { drawTimeUtc: DRAW_TIMES[0], seed: 'note-a', generation: DRAW_CASES[13].generation, roundCount: 1 },
    { drawTimeUtc: DRAW_TIMES[0], seed: 'note-a', generation: DRAW_CASES[0].generation, roundCount: 0 },
    { drawTimeUtc: DRAW_TIMES[9], seed: 'note-a', generation: DRAW_CASES[13].generation },
    { drawTimeUtc: DRAW_TIMES[0], seed: 'note-a', generation: S({ targetCount: 0 }) },
    { drawTimeUtc: DRAW_TIMES[0], seed: 'note-a', generation: S({ targetCount: 1000 }) },
    { drawTimeUtc: DRAW_TIMES[0], seed: 'note-a', generation: S({ targetCount: 2.7 }) },
    { drawTimeUtc: DRAW_TIMES[0], seed: 'note-a', generation: S({ targetCount: Number.NaN }) },
    { drawTimeUtc: DRAW_TIMES[0], seed: 'note-a', generation: line({ lineAnchor: 'fixed', targetCount: 7 }) },
    { drawTimeUtc: DRAW_TIMES[0], seed: 'note-a', generation: line({ lineAnchor: 'pairs', targetCount: 7 }) },
    { drawTimeUtc: DRAW_TIMES[0], seed: 'note-a', generation: line({ lineAnchor: 'intersect', lineIntersectCount: 2, targetCount: 7 }) },
    { drawTimeUtc: DRAW_TIMES[0], seed: 'note-a', generation: line({ lineAnchor: 'intersect', lineIntersectCount: 1, targetCount: 7 }) },
    { drawTimeUtc: DRAW_TIMES[0], seed: 'note-a', generation: S({ targetMode: 'circle', targetCount: 7 }) },
  );
  return inputs;
}

/** Canonical JSON, the commitment and everything derived from a contract, without drawing. */
export function contractsSection(api: FairdrawApi, algo = PORTED_ALGO): string {
  const out = contractInputs().map((input, i) => {
    const built = attempt(() => ({ ...api.buildContract(input), algo }));
    if ('error' in built) return built;
    const contracts = [built, ...ALGOS.map((algo) => ({ ...built, algo }))];
    return contracts.map((c) =>
      attempt(() => {
        const chain = input.chain;
        const rounds = chain ? api.contractRounds(c, chain) : api.contractRounds(c);
        const beacon = api.bytesToHex(api.sha256(api.utf8(`beacon-${i}`)));
        const beacons = rounds.map((r) => api.bytesToHex(api.sha256(api.utf8(`beacon-${i}-${r}`))));
        return {
          canonical: api.canonicalize(c),
          bytes: digest(hexOf(api.canonicalizeToBytes(c))),
          hash: api.contractHash(c).hex,
          hashBytes: hexOf(api.contractHash(c).bytes),
          bits: api.estimateEntropyBits(c.generation),
          required: api.requiredRounds(c.generation),
          rounds: [rounds.length, rounds[0], rounds[rounds.length - 1]],
          anchor: chain ? api.contractAnchorRound(c, chain) : api.contractAnchorRound(c),
          roundTime: chain ? api.contractRoundTime(c, chain) : api.contractRoundTime(c),
          ready: chain ? api.beaconReadyTime(c, chain) : api.beaconReadyTime(c),
          seedOne: api.bytesToHex(api.deriveContractSeed(c, beacon)),
          seedOneArray: api.bytesToHex(api.deriveContractSeed(c, [beacon])),
          seedAll: api.bytesToHex(api.deriveContractSeed(c, beacons)),
        };
      }),
    );
  });
  const invalid = ['not a date', '', '2030-13-01T00:00:00Z'].map((t) => attempt(() => api.buildContract({ drawTimeUtc: t, seed: 'note-a', generation: BASE })));
  return digest(record({ out, invalid }));
}

/** The beacon randomness the draw cases use: one value per round, from the case and the round. */
export function drawBeacons(api: FairdrawApi, c: Fairdraw.FairDrawContract, label: string): string[] {
  return api.contractRounds(c).map((r) => api.bytesToHex(api.sha256(api.utf8(`beacon-${label}-${r}`))));
}

/** One draw case, every algorithm: the targets and the progress calls. */
export async function drawCase(api: FairdrawApi, i: number, algos = ALGOS): Promise<string> {
  const { name, generation } = DRAW_CASES[i];
  const built = api.buildContract({ drawTimeUtc: DRAW_TIMES[i % 5], seed: `draw-${name}`, generation });
  const runs = [];
  for (const algo of algos) {
    const c = { ...built, algo };
    const beacons = drawBeacons(api, c, `${name}-${algo}`);
    const progress: [number, number][] = [];
    const targets = await attemptAsync(() => api.runContract(c, beacons, (done, total) => progress.push([done, total])));
    const single = beacons.length === 1 ? await attemptAsync(() => api.runContract(c, beacons[0])) : null;
    runs.push({ algo, hash: api.contractHash(c).hex, targets, progress, single });
  }
  return digest(record(runs));
}

/** Contracts pinning an algorithm this code doesn't know: the refusal. */
export async function unknownAlgoCase(api: FairdrawApi): Promise<string> {
  const built = api.buildContract({ drawTimeUtc: DRAW_TIMES[0], seed: 'draw-unknown', generation: BASE });
  return digest(
    record(
      await Promise.all(['tpg-gen.v9', '', 'tpg-gen.v4 '].map((algo) => attemptAsync(() => api.runContract({ ...built, algo }, drawBeacons(api, built, 'x'))))),
    ),
  );
}

/** The draws: every case under every algorithm, and the unknown algorithms. */
export async function drawsSection(api: FairdrawApi): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  for (let i = 0; i < DRAW_CASES.length; i++) result[DRAW_CASES[i].name] = await drawCase(api, i);
  result['unknown algo'] = await unknownAlgoCase(api);
  return result;
}

/** describeContract over every contract input and the draw cases. */
export function describeSection(api: FairdrawApi): string {
  const out = [...contractInputs(), ...DRAW_CASES.map(({ generation }) => ({ drawTimeUtc: DRAW_TIMES[0], seed: 'note-a', generation }))].map((input) =>
    attempt(() => api.describeContract(api.buildContract(input))),
  );
  const extra = [
    S({ targetMode: 'line', minLineLengthKm: 500 }),
    S({ targetMode: 'line', maxLineLengthKm: 900 }),
    S({ targetMode: 'line', minRegionsTouched: 1 }),
    S({ targetMode: 'line', maxRegionsTouched: 3 }),
    S({ targetMode: 'line', minRegionsTouched: 2, maxRegionsTouched: 4, minLineLandKm: 50, lineKeepWithinRegions: true, lineNoIntersect: true }),
    S({ targetMode: 'circle' }),
    S({ area: 'land', datasetScope: 'outside', samplingMode: 'region', biasMode: 'property', biasProperty: 'gdp_usd' }),
    S({ area: 'water', targetCount: 1 }),
    S({ area: 'countries', countryCodes: ['FR', 'ES', 'JP', 'BR', 'FJ'] }),
    S({ area: 'countries', countryCodes: ['FR', 'ES'] }),
    S({ area: 'custom' }),
    S({
      exclusions: [...ZONES, ...CARRIED],
      regionWeights: [
        { key: 'a', weight: 0 },
        { key: 'b', weight: 1 },
        { key: 'c', weight: 0 },
      ],
    }),
    S({ exclusions: [{ ...CARRIED[0], mode: 'exclude' }] }),
    S({ exclusions: [CARRIED[0]] }),
    S({ minSeparationKm: 0.5, maxSeparationKm: 999 }),
  ].map((generation) => attempt(() => api.describeContract(api.buildContract({ drawTimeUtc: DRAW_TIMES[0], seed: '', generation }))));
  return digest(record({ out, extra }));
}

/** describeContract, case by case: each draw's settings and the recorded words for them. */
export const DESCRIBE_CASES: { name: string; generation: GenerationSettings }[] = [
  { name: 'one point', generation: S({ targetCount: 1 }) },
  { name: 'circles', generation: S({ targetMode: 'circle', targetCount: 3 }) },
  { name: 'circles sized', generation: S({ targetMode: 'circle', circleRadiusKm: 1200, targetCount: 2, minSeparationKm: 0.5 }) },
  {
    name: 'lines with every rule',
    generation: line({
      area: 'land',
      targetCount: 3,
      minLineLengthKm: 500,
      maxLineLengthKm: 1500,
      minRegionsTouched: 2,
      maxRegionsTouched: 4,
      minLineLandKm: 50,
      lineKeepWithinRegions: true,
      lineNoIntersect: true,
      minSeparationKm: 300,
      maxSeparationKm: 2000,
    }),
  },
  { name: 'lines at least', generation: line({ minLineLengthKm: 250, minRegionsTouched: 1 }) },
  { name: 'lines at most', generation: line({ area: 'water', maxLineLengthKm: 900, maxRegionsTouched: 1 }) },
  { name: 'countries', generation: S({ area: 'countries', countryCodes: ['FR', 'ES'] }) },
  { name: 'many countries', generation: S({ area: 'countries', countryCodes: ['FR', 'ES', 'JP', 'BR', 'FJ', 'Somaliland'] }) },
  { name: 'no countries', generation: S({ area: 'countries', countryCodes: [] }) },
  { name: 'custom named', generation: S({ area: 'custom', customGeoJson: CUSTOM, customGeoJsonName: 'shapes-a' }) },
  { name: 'custom unnamed', generation: S({ area: 'custom', customGeoJson: CUSTOM, datasetScope: 'outside' }) },
  { name: 'region sampling and bias', generation: S({ area: 'land', samplingMode: 'region', biasMode: 'property', biasProperty: 'gdp_usd' }) },
  {
    name: 'own zones and carry-over',
    generation: S({
      exclusions: [...ZONES, ...CARRIED],
      regionWeights: [
        { key: 'FR', weight: 0 },
        { key: 'ES', weight: 2 },
        { key: 'JP', weight: 0 },
      ],
    }),
  },
  { name: 'carry-over that blocks', generation: S({ exclusions: [{ ...CARRIED[0], mode: 'exclude' }] }) },
  { name: 'one carried target', generation: S({ exclusions: [CARRIED[0]], regionWeights: [{ key: 'FR', weight: 0 }] }) },
];

/** A synthetic country list, for the names countriesLoaded() finds once the app has loaded one. */
export const DESCRIBE_COUNTRIES = [
  { key: 'FR', code: 'FR', name: 'France' },
  { key: 'ES', code: 'ES', name: 'Spain' },
  { key: 'JP', code: 'JP', name: 'Japan' },
  { key: 'BR', code: 'BR', name: 'Brazil' },
];

// ─── The relays ───────────────────────────────────────────────────────────────────────────────

const RELAY_KINDS = ['ok', 'ok-rand', 'other', 'bad', 'throw', 'json-error', 'empty'] as const;
type RelayKind = (typeof RELAY_KINDS)[number];

/** A relay's answer for a round: a signature from the round (randomness from it, as quicknet). */
export function relaySignature(api: FairdrawApi, round: number, variant = ''): string {
  return api.bytesToHex(api.concatBytes(api.sha256(api.utf8(`signature-${variant}${round}`)), api.sha256(api.utf8(`tail-${round}`)).slice(0, 16)));
}

/**
 * A fake relay network: the kind is the URL's first host label (https://<kind>-<n>.example.invalid),
 * and every other host (the default relays) answers like 'ok'. Each answer settles after a number
 * of microtask turns that depends on the URL, so relays finish out of order, the same way every run.
 */
export function relayNetwork(api: FairdrawApi): { fetch: Fetcher; calls: string[] } {
  const calls: string[] = [];
  const fetch: Fetcher = async (url) => {
    calls.push(url);
    const host = /^https?:\/\/([^/.]+)/.exec(url)?.[1] ?? '';
    const kind = (RELAY_KINDS.find((k) => host === k || host.startsWith(`${k}-`)) ?? 'ok') as RelayKind;
    const round = Number(/\/rounds\/(\d+)$/.exec(url)?.[1] ?? 0);
    let turns = 0;
    for (let i = 0; i < url.length; i++) turns = (turns * 31 + url.charCodeAt(i)) % 7;
    for (let i = 0; i < turns; i++) await null;
    if (kind === 'throw') throw new Error(`network down: ${host}`);
    if (kind === 'bad') return { ok: false, status: 503, json: async () => ({}) };
    const json = async () => {
      if (kind === 'json-error') throw new Error('Unexpected token < in JSON');
      if (kind === 'empty') return { round };
      const signature = relaySignature(api, round, kind === 'other' ? 'forged-' : '');
      if (kind === 'ok-rand') return { round, randomness: api.bytesToHex(api.sha256(api.hexToBytes(signature))), signature };
      return { round, signature };
    };
    return { ok: true, status: 200, json };
  };
  return { fetch, calls };
}

const relay = (kind: RelayKind, n: number, slash = false) => `https://${kind}-${n}.example.invalid${slash ? '/' : ''}`;

/** fetchRound over relay mixes, fetchContractBeacon over windows of 1 to 25 rounds, fetchRoundWithWait on a fake clock. */
export async function drandSection(api: FairdrawApi, net: FetchApi): Promise<Record<string, string>> {
  const rng = mulberry32(2);
  const scenarios: { relays?: string[]; minMatching?: number; round: number; chain?: Fairdraw.ChainConfig }[] = [
    { round: 1 },
    { round: 29_168_212 },
    { round: 7, relays: [relay('ok', 1), relay('ok', 2, true)] },
    { round: 7, relays: [relay('ok', 1), relay('ok-rand', 2), relay('ok', 3)] },
    { round: 7, relays: [relay('ok', 1), relay('other', 2), relay('other', 3), relay('ok', 4)] },
    { round: 7, relays: [relay('other', 1), relay('ok', 2), relay('ok', 3), relay('other', 4), relay('other', 5)] },
    { round: 7, relays: [relay('ok', 1), relay('bad', 2), relay('throw', 3), relay('json-error', 4)] },
    { round: 7, relays: [relay('empty', 1), relay('empty', 2), relay('ok', 3)] },
    { round: 7, relays: [relay('bad', 1), relay('throw', 2)] },
    { round: 7, relays: [] },
    { round: 7, relays: [relay('ok', 1)], minMatching: 1 },
    { round: 7, relays: [relay('ok', 1)], minMatching: 0 },
    { round: 7, relays: [relay('ok', 1), relay('ok', 2), relay('ok', 3)], minMatching: 4 },
    { round: 9, relays: [relay('ok', 1), relay('ok', 2)], chain: { ...api.QUICKNET, chainHash: 'ef'.repeat(32) } },
  ];
  for (let i = 0; i < 30; i++) {
    const n = 1 + Math.floor(rng() * 6);
    scenarios.push({
      round: 1 + Math.floor(rng() * 1e7),
      relays: Array.from({ length: n }, (_, j) => relay(RELAY_KINDS[Math.floor(rng() * RELAY_KINDS.length)], j, rng() < 0.3)),
      ...(rng() < 0.4 ? { minMatching: Math.floor(rng() * 4) } : {}),
    });
  }
  const rounds = [];
  for (const s of scenarios) {
    const { fetch, calls } = relayNetwork(api);
    const { round, ...options } = s;
    const result = await attemptAsync(() => net.fetchRound(round, options, fetch));
    rounds.push({ calls, result });
  }

  const beacons = [];
  for (const [i, generation] of [S({ targetCount: 1 }), S({ targetCount: 7 }), S({ targetCount: 12 }), line({ targetCount: 30 })].entries()) {
    const c = api.buildContract({ drawTimeUtc: DRAW_TIMES[i], seed: `beacon-${i}`, generation });
    for (const relays of [undefined, [relay('ok', 1), relay('other', 2), relay('ok-rand', 3)]]) {
      const contract = relays ? { ...c, beacon: { ...c.beacon, relayUrls: relays } } : c;
      const { fetch, calls } = relayNetwork(api);
      const progress: [number, number][] = [];
      const result = await attemptAsync(() => net.fetchContractBeacon(contract, { onProgress: (d, t) => progress.push([d, t]) }, fetch));
      beacons.push({ calls, progress, result });
    }
    const { fetch, calls } = relayNetwork(api);
    beacons.push({ calls, quiet: await attemptAsync(() => net.fetchContractBeacon(c, {}, fetch)) });
  }
  // A window where one round can't be agreed on: the error, and the progress up to it.
  {
    const c = api.buildContract({ drawTimeUtc: DRAW_TIMES[0], seed: 'beacon-fail', generation: S({ targetCount: 12 }) });
    const { fetch: base, calls } = relayNetwork(api);
    const failing = c.target.roundCount > 2 ? api.contractRounds(c)[2] : -1;
    const fetch: Fetcher = (url) => (url.endsWith(`/rounds/${failing}`) ? Promise.reject(new Error('relay down')) : base(url));
    const progress: [number, number][] = [];
    const result = await attemptAsync(() => net.fetchContractBeacon(c, { onProgress: (d, t) => progress.push([d, t]) }, fetch));
    beacons.push({ calls, progress, result });
  }
  // On another chain, and with relays the contract doesn't list.
  {
    const c = api.buildContract({ drawTimeUtc: DRAW_TIMES[4], seed: 'beacon-chain', generation: S({ targetCount: 5 }), chain: OTHER_CHAIN });
    const { fetch, calls } = relayNetwork(api);
    const progress: [number, number][] = [];
    const result = await attemptAsync(() => net.fetchContractBeacon(c, { chain: OTHER_CHAIN, onProgress: (d, t) => progress.push([d, t]) }, fetch));
    beacons.push({ calls, progress, result });
  }

  // fetchRoundWithWait on a clock that moves 250 ms each time drand.ts reads it (anything else,
  // such as a test runner, reads the real clock). Chain: genesis 1000 s, a round a second; the
  // clock starts at 2000 s, so round 1001 is past and round 1002 a second away.
  const waits = [];
  const chain: Fairdraw.ChainConfig = { ...OTHER_CHAIN, genesisTime: 1000, period: 1 };
  const realNow = Date.now;
  const fromDrand = () => /drand\.ts/.test(new Error().stack ?? '');
  const cases: { round: number; failures: number; maxWait?: number; pollInterval?: number; relays: string[] }[] = [
    { round: 1001, failures: 0, relays: [relay('ok', 1), relay('ok', 2)] },
    { round: 1001, failures: 3, pollInterval: 1, relays: [relay('ok', 1), relay('ok', 2)] },
    { round: 1001, failures: 1000, pollInterval: 1, maxWait: 2000, relays: [relay('ok', 1), relay('ok', 2)] },
    { round: 1001, failures: 1000, pollInterval: 1, maxWait: 0, relays: [relay('ok', 1), relay('ok', 2)] },
    { round: 1050, failures: 0, maxWait: 30_000, relays: [relay('ok', 1), relay('ok', 2)] },
    { round: 1050, failures: 0, relays: [relay('ok', 1), relay('ok', 2)] },
    { round: 1002, failures: 0, maxWait: 5000, relays: [relay('ok', 1), relay('ok', 2)] },
    { round: 1001, failures: 0, pollInterval: 1, maxWait: 1000, relays: [relay('ok', 1), relay('other', 2)] },
  ];
  for (const w of cases) {
    let t = 2_000_000;
    Date.now = () => {
      if (!fromDrand()) return realNow();
      t += 250;
      return t;
    };
    try {
      const { fetch: base, calls } = relayNetwork(api);
      let failures = w.failures;
      const fetch: Fetcher = (url) => (failures-- > 0 ? Promise.reject(new Error('not yet')) : base(url));
      const { round, failures: _f, ...rest } = w;
      const result = await attemptAsync(() => net.fetchRoundWithWait(round, { ...rest, chain }, fetch));
      waits.push({ calls: calls.length, result, clock: t });
    } finally {
      Date.now = realNow;
    }
  }
  return { rounds: digest(record(rounds)), beacons: digest(record(beacons)), waits: digest(record(waits)) };
}

// ─── The end-to-end replay ────────────────────────────────────────────────────────────────────

/**
 * Real-shaped generation settings: every field the host's settings carry (as a saved context
 * holds them), with carry-over materialised into discourage zones the way the host resolves it.
 */
const HOST: GenerationSettings = {
  area: 'land',
  countryCodes: [],
  customGeoJson: '',
  customGeoJsonName: '',
  targetMode: 'line',
  targetCount: 6,
  minSeparationKm: 500,
  maxSeparationKm: 0,
  samplingMode: 'area',
  excludedRegions: [],
  regionWeights: [],
  exclusions: CARRIED,
  carryOver: { lookback: 3, radius: 'discourage', radiusKm: 1500, region: 'off', minWeight: 0.2, falloff: 'linear' },
  minRegionsTouched: 0,
  maxRegionsTouched: 0,
  sampleOutside: false,
  datasetScope: 'inside',
  circleRadiusKm: 500,
  minLineLengthKm: 300,
  maxLineLengthKm: 1500,
  minLineLandKm: 0,
  lineKeepWithinRegions: false,
  lineNoIntersect: true,
  lineAnchor: 'endpoints',
  lineAnchorPoints: [],
  lineIntersectCount: 1,
  biasMode: 'none',
  biasProperty: '',
  biasStrength: 1,
  biasScale: 'linear',
  biasFloor: 0,
  biasClamp: false,
  biasInvert: false,
};

/** The replayed rounds: lines over land, countries by region, water, and a 25-round world draw. */
export const REPLAY_ROUNDS: { name: string; drawTimeUtc: string; seed: string; generation: GenerationSettings }[] = [
  { name: 'land lines', drawTimeUtc: '2030-03-14T19:00:00+01:00', seed: 'replay-note-a', generation: HOST },
  {
    name: 'countries points',
    drawTimeUtc: '2030-03-21T18:00:00.000Z',
    seed: 'replay-note-b é',
    generation: {
      ...HOST,
      area: 'countries',
      countryCodes: ['FR', 'DE', 'IT', 'ES', 'PT'],
      targetMode: 'point',
      targetCount: 10,
      minSeparationKm: 100,
      samplingMode: 'region',
      exclusions: [],
      lineNoIntersect: false,
    },
  },
  {
    name: 'water circles',
    drawTimeUtc: '2030-03-28T18:00:00.000Z',
    seed: 'replay-note-c',
    generation: { ...HOST, area: 'water', targetMode: 'circle', circleRadiusKm: 250, targetCount: 3, datasetScope: 'outside' },
  },
  {
    name: 'world big round',
    drawTimeUtc: '2030-04-04T18:00:00.000Z',
    seed: 'replay-note-d',
    generation: { ...HOST, area: 'world', targetCount: 30, minSeparationKm: 0, minLineLengthKm: 0, maxLineLengthKm: 2000, lineNoIntersect: false },
  },
];

/**
 * A round from commit to verification, as the host and a verifier run it: build and hash, the
 * Worker's store and fetch (JSON both ways), the round rule, the beacon pasted by hand and fetched
 * from the relays, the seed, the targets the host drew and the targets the verifier draws.
 */
export async function replaySection(
  api: FairdrawApi,
  net: FetchApi,
  algo = PORTED_ALGO,
): Promise<{ digests: Record<string, string>; checks: Record<string, Record<string, boolean>> }> {
  const result: Record<string, string> = {};
  const checks: Record<string, Record<string, boolean>> = {};
  for (const round of REPLAY_ROUNDS) {
    const contract = { ...api.buildContract({ drawTimeUtc: round.drawTimeUtc, seed: round.seed, generation: round.generation }), algo };
    const commitment = {
      specHash: api.contractHash(contract).hex,
      roundNumber: api.contractAnchorRound(contract),
      roundCount: contract.target.roundCount,
      drawTimeUtc: contract.target.drawTimeUtc,
      algo: contract.algo,
    };
    // POST /fairdraw { contract } → R2 holds JSON.stringify(contract) → GET serves it back.
    const posted = JSON.parse(JSON.stringify({ contract })).contract;
    const served = JSON.parse(JSON.stringify(posted));
    const fetched: Fairdraw.FairDrawContract = served.contract ?? served;
    const drawUnix = Math.floor(new Date(fetched.target.drawTimeUtc).getTime() / 1000);
    const rounds = api.contractRounds(fetched);
    const anchor = rounds[rounds.length - 1];
    // The host waits for the beacon and draws; the verifier fetches it, or pastes each round.
    const { fetch, calls } = relayNetwork(api);
    const progress: [number, number][] = [];
    const beacon = await net.fetchContractBeacon(fetched, { onProgress: (d, t) => progress.push([d, t]) }, fetch);
    const pasted = rounds.map((r) => api.extractRandomness(JSON.stringify({ round: r, signature: relaySignature(api, r) })));
    const hostTargets = await api.runContract(contract, beacon.randomness);
    const drawProgress: [number, number][] = [];
    const verified = await api.runContract(fetched, pasted as string[], (d, t) => drawProgress.push([d, t]));
    checks[round.name] = {
      storedUnchanged: api.canonicalize(fetched) === api.canonicalize(contract),
      hashVerifies: api.contractHash(fetched).hex === commitment.specHash,
      anchorIsCommitted: anchor === commitment.roundNumber,
      roundRuleHolds: api.verifyRoundForTime(anchor, drawUnix).valid,
      pastedEqualsFetched: pasted.length === beacon.randomness.length && pasted.every((r, i) => r === beacon.randomness[i]),
      verifierDrawsHostTargets: record(verified) === record(hostTargets),
      pinsDataset: fetched.dataset.countriesVersion.length === 8,
    };
    result[round.name] = digest(
      record({
        canonical: api.canonicalize(contract),
        fetchedCanonical: api.canonicalize(fetched) === api.canonicalize(contract),
        commitment,
        verifiedHash: api.contractHash(fetched).hex === commitment.specHash,
        rule: api.verifyRoundForTime(anchor, drawUnix),
        rounds,
        calls: calls.length,
        progress,
        beacon,
        pastedMatches: pasted.every((r, i) => r === beacon.randomness[i]),
        seed: api.bytesToHex(api.deriveContractSeed(fetched, pasted as string[])),
        hostTargets,
        verified,
        drawProgress,
        describe: api.describeContract(fetched),
      }),
    );
  }
  return { digests: result, checks };
}
