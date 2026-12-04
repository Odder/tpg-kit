// The golden cases: settings, seeds and synthetic data the equivalence tests run through the
// generator, and what they pin. The pinned digests in *.golden.test.ts are a recording of these
// same cases run through a reference implementation (the geocoder's loaders stubbed with the fake
// maps below), with robust-predicates 3.0.2. So a passing test says: the same seed gives the same
// targets as the recording, case for case.
//
// A digest is SHA-256 over the JSON of everything a case produced, written with the letters a-p
// for the hex digits 0-f.

import { createHash } from 'node:crypto';
import type * as Targets from './index';
import type { MapIndex, OsmMaps } from './osm-maps';
import { createSeededRng, sha256, utf8 } from './seeded-stream.test-utils';
import type { ExclusionZone, GenerationSettings } from './types';

export const digest = (text: string): string =>
  createHash('sha256')
    .update(text)
    .digest('hex')
    .replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[Number.parseInt(c, 16)]);

/** What the cases call. The package's index, or a reference implementation in the same shape. */
export type GoldenApi = Pick<
  typeof Targets,
  | 'generateTargets'
  | 'samplePointPool'
  | 'prepareGeneration'
  | 'sampleTargetSet'
  | 'sampleReplacement'
  | 'getLandSeedPoolOfSize'
  | 'loadNaturalEarthAreas'
  | 'computeRegionWeights'
  | 'regionsForGeneration'
  | 'regionAt'
  | 'regionsIntersectingPolygon'
  | 'compileMasks'
  | 'countRegionsTouched'
  | 'lengthOverRegions'
  | 'lineStaysWithinRegions'
  | 'generationNeedsBoundaries'
  | 'resolveCountryKeys'
  | 'customRegions'
  | 'parseCustomGeoJson'
>;

// ─── Synthetic data ──────────────────────────────────────────────────────────────────────────

const ring = (w: number, s: number, e: number, n: number): number[][] => [
  [w, s],
  [e, s],
  [e, n],
  [w, n],
  [w, s],
];
const square = (w: number, s: number, e: number, n: number): GeoJSON.Polygon => ({
  type: 'Polygon',
  coordinates: [ring(w, s, e, n)],
});

/**
 * Shaped like the Natural Earth file: iso_a2 / ISO_A2 / admin / NAME properties, a "-99" code, a
 * name that's an old selection key, MultiPolygons, an island group split at the antimeridian, a
 * polar cap and a feature that isn't a polygon (dropped).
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

interface Part {
  feature: number;
  box: [number, number, number, number];
}

function mapIndex(features: { claims: string[]; name: string }[], parts: Part[]): MapIndex {
  const X: number[] = [];
  const Y: number[] = [];
  const ringStart: number[] = [0];
  const polyRings: number[] = [0];
  const polyFeature: number[] = [];
  const bbox: number[] = [];
  for (const p of parts) {
    const [w, s, e, n] = p.box;
    for (const [x, y] of ring(w, s, e, n)) {
      X.push(x);
      Y.push(y);
    }
    ringStart.push(X.length);
    polyRings.push(ringStart.length - 1);
    polyFeature.push(p.feature);
    bbox.push(w, s, e, n);
  }
  const lookupPolygon = (lat: number, lng: number) => parts.findIndex((p) => lng >= p.box[0] && lng <= p.box[2] && lat >= p.box[1] && lat <= p.box[3]);
  return {
    features,
    lookup: (lat, lng) => {
      const i = lookupPolygon(lat, lng);
      return i < 0 ? -1 : parts[i].feature;
    },
    lookupPolygon,
    data: {
      X: Float64Array.from(X),
      Y: Float64Array.from(Y),
      scale: 1,
      ringStart: Int32Array.from(ringStart),
      polyRings: Int32Array.from(polyRings),
      polyFeature: Int32Array.from(polyFeature),
      bbox: Float64Array.from(bbox),
    },
  };
}

/** A country claimed alone, one claimed with a neighbour, land nobody claims, an exclave. */
const FEATURES = [
  { claims: ['FR'], name: 'France' },
  { claims: ['FR', 'ES'], name: 'Disputed strip' },
  { claims: ['ES'], name: 'Spain' },
  { claims: [], name: 'Unclaimed' },
  { claims: ['SO'], name: 'Somalia' },
];
const TERRITORY_PARTS: Part[] = [
  { feature: 0, box: [0, 40, 8, 50] },
  { feature: 0, box: [20, 45, 21, 46] },
  { feature: 1, box: [-1, 40, 0, 43] },
  { feature: 2, box: [-9, 36, -1, 43] },
  { feature: 3, box: [30, 20, 31, 21] },
  { feature: 4, box: [41, -2, 51, 12] },
];
/** The light land shapes: each territory a little smaller. */
const SHAPE_PARTS: Part[] = TERRITORY_PARTS.map((p) => ({
  feature: p.feature,
  box: [p.box[0] + 0.1, p.box[1] + 0.1, p.box[2] - 0.1, p.box[3] - 0.1],
}));

export const COUNTRIES_INFO = {
  shapes: 'shapes-test.bin',
  landKm2: [70000, 9000, 30000, 400, 60000],
  metrics: { FR: { population: 67 }, ES: { population: 47 }, SO: { population: 17 } },
};

/** The coarse coastline: sea south of the equator, north of 60°N, and in a channel at 3-3.4°E. */
export const coarseLand = (lat: number, lng: number): boolean => lat > 0 && lat < 60 && !(lng > 3 && lng < 3.4);
/** The precise coastline: also a bay at 2-4°E north of 45°N, so the final check redraws there. */
export const preciseLand = (lat: number, lng: number): boolean => coarseLand(lat, lng) && !(lng > 2 && lng < 4 && lat > 45);

/** Fake geocoder maps, logging what the land loaders are asked for. */
export function fakeOsmMaps(): { maps: OsmMaps; log: unknown[] } {
  const log: unknown[] = [];
  const territories = mapIndex(FEATURES, TERRITORY_PARTS);
  const shapes = mapIndex(FEATURES, SHAPE_PARTS);
  const maps: OsmMaps = {
    territories: async () => territories,
    countriesInfo: async () => JSON.parse(JSON.stringify(COUNTRIES_INFO)),
    map: async (file) => {
      if (file !== COUNTRIES_INFO.shapes) throw new Error(`no map ${file}`);
      return shapes;
    },
    landCheck: async () => coarseLand,
    preloadLandTiles: async (boxes, max) => {
      log.push(['preload', boxes, max]);
      return true;
    },
    loadLandFor: async (points) => {
      log.push(['loadLandFor', points]);
    },
    preciseLandAt: (lat, lng) => preciseLand(lat, lng),
  };
  return { maps, log };
}

// ─── The cases ───────────────────────────────────────────────────────────────────────────────

/** Two squares and a speck, with a numeric property to bias by (regions shape:0..2). */
const CUSTOM = JSON.stringify({
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', properties: { pop: 1 }, geometry: square(0, 0, 10, 10) },
    { type: 'Feature', properties: { pop: 100 }, geometry: square(10, 0, 20, 10) },
    { type: 'Feature', properties: { pop: 7 }, geometry: square(40, 40, 40.5, 40.5) },
  ],
});
/** A square and an archipelago: two specks 150° apart under one hull. */
const ARCHIPELAGO = JSON.stringify({
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', properties: {}, geometry: square(0, 0, 10, 10) },
    {
      type: 'Feature',
      properties: {},
      geometry: { type: 'MultiPolygon', coordinates: [[ring(-120, 0, -119.5, 0.5)], [ring(30, 10, 30.5, 10.5)]] },
    },
  ],
});

const ZONES: ExclusionZone[] = [
  { id: 'a', kind: 'circle', enabled: true, mode: 'exclude', center: { lat: 5, lng: 5 }, radiusKm: 300 },
  { id: 'b', kind: 'circle', enabled: true, mode: 'discourage', center: { lat: 45, lng: 4 }, radiusKm: 400, weight: 0.1, falloff: 'squared' },
  {
    id: 'c',
    kind: 'polygon',
    enabled: true,
    mode: 'include',
    path: [
      { lat: -60, lng: -170 },
      { lat: -60, lng: 170 },
      { lat: 70, lng: 170 },
      { lat: 70, lng: -170 },
    ],
  },
  {
    id: 'd',
    kind: 'circle',
    enabled: true,
    source: 'carryOver',
    mode: 'discourage',
    center: { lat: 40, lng: 140 },
    radiusKm: 200,
    weight: 0,
    falloff: 'rooted',
  },
  { id: 'e', kind: 'geojson', enabled: true, mode: 'discourage', weight: 0.5, geoJson: JSON.stringify(square(-9, 36, -5, 40)) },
  { id: 'f', kind: 'circle', enabled: false, mode: 'exclude', center: { lat: 0, lng: 0 }, radiusKm: 9000 },
];

const BASE: GenerationSettings = {
  area: 'world',
  countryCodes: [],
  customGeoJson: '',
  customGeoJsonName: '',
  targetMode: 'point',
  targetCount: 6,
  minSeparationKm: 0,
};
const S = (o: Partial<GenerationSettings>): GenerationSettings => ({ ...BASE, ...o });
const line = (o: Partial<GenerationSettings>) => S({ targetMode: 'line', ...o });

export interface GoldenCase {
  name: string;
  settings: GenerationSettings;
  dataset: 'openstreetmap' | 'natural-earth';
  /** Also run with an onProgress callback (the host's yielding path), and log its calls. */
  progress?: boolean;
}

const osm = (name: string, settings: GenerationSettings, progress = false): GoldenCase => ({ name, settings, dataset: 'openstreetmap', progress });
const ne = (name: string, settings: GenerationSettings): GoldenCase => ({ name, settings, dataset: 'natural-earth' });

export const GOLDEN_CASES: GoldenCase[] = [
  // The whole world: every target mode and line anchor.
  osm('world point', S({ targetCount: 12, minSeparationKm: 500 }), true),
  osm('world point leash', S({ targetCount: 8, maxSeparationKm: 2000 })),
  osm('world circle', S({ targetMode: 'circle', circleRadiusKm: 250 })),
  osm('world line endpoints', line({ minLineLengthKm: 100 }), true),
  osm('world line band', line({ minLineLengthKm: 19900, maxLineLengthKm: 20000 })),
  osm('world line wrap', line({ minLineLengthKm: 25000, maxLineLengthKm: 30000 })),
  osm('world line straddle', line({ targetCount: 8, minLineLengthKm: 15000, maxLineLengthKm: 25000 })),
  osm('world line midpoint', line({ lineAnchor: 'midpoint', minLineLengthKm: 500, maxLineLengthKm: 1500, minSeparationKm: 300 })),
  osm('world line midpoint nocross', line({ lineAnchor: 'midpoint', maxLineLengthKm: 4000, lineNoIntersect: true })),
  osm(
    'world line fixed',
    line({
      lineAnchor: 'fixed',
      lineAnchorPoints: [
        { lat: -35, lng: 149 },
        { lat: 90, lng: 0 },
      ],
      minLineLengthKm: 5000,
      maxLineLengthKm: 9000,
    }),
  ),
  osm('world line fixed wrap', line({ lineAnchor: 'fixed', lineAnchorPoints: [{ lat: 10, lng: 10 }], minLineLengthKm: 25000, maxLineLengthKm: 35000 })),
  osm('world line fixed unbanded', line({ lineAnchor: 'fixed', lineAnchorPoints: [{ lat: 10, lng: 10 }] })),
  osm(
    'world line pairs',
    line({
      lineAnchor: 'pairs',
      targetCount: 3,
      lineAnchorPoints: [
        { lat: 0, lng: 0 },
        { lat: 10, lng: 10 },
        { lat: 0, lng: 20 },
        { lat: -10, lng: 5 },
      ],
      maxLineLengthKm: 3000,
    }),
    true,
  ),
  osm(
    'world line pairs nocross',
    line({
      lineAnchor: 'pairs',
      targetCount: 3,
      lineNoIntersect: true,
      lineAnchorPoints: [
        { lat: 0, lng: 0 },
        { lat: 10, lng: 10 },
        { lat: 0, lng: 20 },
        { lat: -10, lng: 5 },
      ],
    }),
  ),
  osm(
    'world line intersect 1',
    line({
      lineAnchor: 'intersect',
      lineAnchorPoints: [
        { lat: 20, lng: 20 },
        { lat: -20, lng: 60 },
      ],
      maxLineLengthKm: 6000,
    }),
  ),
  osm(
    'world line intersect 2',
    line({
      lineAnchor: 'intersect',
      lineIntersectCount: 2,
      targetCount: 2,
      lineAnchorPoints: [
        { lat: 20, lng: 20 },
        { lat: 30, lng: 40 },
        { lat: -10, lng: 0 },
      ],
    }),
  ),
  osm(
    'world line intersect 2 nocross',
    line({
      lineAnchor: 'intersect',
      lineIntersectCount: 2,
      targetCount: 2,
      lineNoIntersect: true,
      lineAnchorPoints: [
        { lat: 20, lng: 20 },
        { lat: 30, lng: 40 },
        { lat: -10, lng: 0 },
        { lat: -30, lng: -60 },
      ],
    }),
  ),
  osm('world line nocross', line({ targetCount: 5, maxLineLengthKm: 3000, lineNoIntersect: true, minSeparationKm: 200 })),
  osm('world masks', S({ targetCount: 10, exclusions: ZONES })),
  osm('world line masks', line({ targetCount: 4, exclusions: ZONES, minLineLengthKm: 1000, maxLineLengthKm: 2000 })),
  // Custom GeoJSON: sampling modes, weights, bias and scopes.
  osm('custom area', S({ area: 'custom', customGeoJson: CUSTOM, targetCount: 10, minSeparationKm: 100 })),
  osm(
    'custom region log bias',
    S({ area: 'custom', customGeoJson: CUSTOM, samplingMode: 'region', biasMode: 'property', biasProperty: 'pop', biasScale: 'log', targetCount: 10 }),
  ),
  osm(
    'custom rank invert clamp',
    S({
      area: 'custom',
      customGeoJson: CUSTOM,
      biasMode: 'property',
      biasProperty: 'pop',
      biasScale: 'rank',
      biasInvert: true,
      biasClamp: true,
      biasFloor: 0.2,
      biasStrength: 2,
      targetCount: 10,
    }),
  ),
  osm(
    'custom manual weights',
    S({
      area: 'custom',
      customGeoJson: CUSTOM,
      regionWeights: [
        { key: 'shape:0', weight: 3 },
        { key: 'shape:2', weight: 0 },
      ],
      excludedRegions: ['shape:1'],
      targetCount: 10,
    }),
  ),
  osm('custom archipelago region', S({ area: 'custom', customGeoJson: ARCHIPELAGO, samplingMode: 'region', targetCount: 20 })),
  osm('custom circle include', S({ area: 'custom', customGeoJson: CUSTOM, targetMode: 'circle', exclusions: ZONES, targetCount: 6 })),
  osm('custom outside', S({ area: 'custom', customGeoJson: CUSTOM, datasetScope: 'outside', targetCount: 8 })),
  osm('custom sampleOutside', S({ area: 'custom', customGeoJson: CUSTOM, sampleOutside: true, targetCount: 8 })),
  osm('custom all', S({ area: 'custom', customGeoJson: CUSTOM, datasetScope: 'all', biasMode: 'property', biasProperty: 'pop', targetCount: 8 })),
  osm(
    'custom line region band',
    line({ area: 'custom', customGeoJson: CUSTOM, samplingMode: 'region', minLineLengthKm: 500, maxLineLengthKm: 3000, targetCount: 4 }),
  ),
  osm(
    'custom line exact',
    line({ area: 'custom', customGeoJson: CUSTOM, samplingMode: 'region', minLineLengthKm: 1000, maxLineLengthKm: 1000, targetCount: 2 }),
  ),
  osm('custom line rules', line({ area: 'custom', customGeoJson: CUSTOM, minRegionsTouched: 2, maxRegionsTouched: 2, minLineLandKm: 200, targetCount: 3 })),
  osm('custom line within', line({ area: 'custom', customGeoJson: CUSTOM, lineKeepWithinRegions: true, targetCount: 3 })),
  // OpenStreetMap countries, land and water (the fake maps).
  osm('osm land', S({ area: 'land', targetCount: 15 }), true),
  osm('osm water', S({ area: 'water', targetCount: 8 })),
  osm('osm countries', S({ area: 'countries', countryCodes: ['FR', 'Somaliland'], targetCount: 12 }), true),
  osm(
    'osm countries region bias',
    S({ area: 'countries', countryCodes: ['FR', 'ES'], samplingMode: 'region', biasMode: 'property', biasProperty: 'population', targetCount: 12 }),
  ),
  osm('osm countries none', S({ area: 'countries', countryCodes: [] })),
  osm('osm countries outside', S({ area: 'countries', countryCodes: ['FR'], datasetScope: 'outside', targetCount: 6 })),
  osm('osm land all', S({ area: 'land', datasetScope: 'all', targetCount: 6 })),
  osm('osm land line', line({ area: 'land', targetCount: 3, maxLineLengthKm: 800 })),
  osm('osm land line fixed', line({ area: 'land', lineAnchor: 'fixed', lineAnchorPoints: [{ lat: 45, lng: 4 }], maxLineLengthKm: 600, targetCount: 3 })),
  osm('osm countries line within', line({ area: 'countries', countryCodes: ['ES'], lineKeepWithinRegions: true, targetCount: 2 })),
  osm('osm world line rules', line({ minLineLandKm: 50, minRegionsTouched: 1, targetCount: 2, maxLineLengthKm: 3000 })),
  osm('osm land masks', S({ area: 'land', exclusions: ZONES, targetCount: 10 })),
  // Natural Earth: Fair Draw's dataset.
  ne('ne land', S({ area: 'land', targetCount: 12 })),
  ne('ne water', S({ area: 'water', targetCount: 8 })),
  ne('ne countries', S({ area: 'countries', countryCodes: ['FR', 'Somaliland', 'FJ'], samplingMode: 'region', targetCount: 12 })),
  ne(
    'ne countries bias',
    S({ area: 'countries', countryCodes: ['FR', 'ES', 'JP'], biasMode: 'property', biasProperty: 'population', biasScale: 'linear', targetCount: 12 }),
  ),
  ne('ne countries outside', S({ area: 'countries', countryCodes: ['JP'], datasetScope: 'outside', targetCount: 6 })),
  ne('ne countries none', S({ area: 'countries', countryCodes: [] })),
  ne('ne land all', S({ area: 'land', datasetScope: 'all', biasMode: 'property', biasProperty: 'gdp_usd', targetCount: 8 })),
  ne('ne world line rules', line({ minRegionsTouched: 1, maxLineLengthKm: 4000, targetCount: 2 })),
  ne('ne world line land', line({ minLineLandKm: 100, maxLineLengthKm: 3000, targetCount: 2 })),
  ne('ne land line within', line({ area: 'land', lineKeepWithinRegions: true, maxLineLengthKm: 1500, targetCount: 2 })),
  ne('ne land masks', S({ area: 'land', exclusions: ZONES, targetCount: 10 })),
  ne('ne world point', S({ targetCount: 6 })),
  ne('ne custom', S({ area: 'custom', customGeoJson: CUSTOM, samplingMode: 'region', targetCount: 6 })),
];

/** Every algorithm a contract can pin, and none (interactive use). */
export const ALGOS = [undefined, 'tpg-gen.v1', 'tpg-gen.v2', 'tpg-gen.v3', 'tpg-gen.v4'];

function mulberry32(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The randomness: two mulberry32 streams and two of Fair Draw's (labelled seeds). */
export const RNGS: [string, () => () => number][] = [
  ['mulberry32 1', () => mulberry32(1)],
  ['mulberry32 2', () => mulberry32(2)],
  ['fairdraw golden-a', () => createSeededRng(sha256(utf8('golden-a')))],
  ['fairdraw golden-b', () => createSeededRng(sha256(utf8('golden-b')))],
];

const settle = async (f: () => unknown): Promise<unknown> => {
  try {
    return await f();
  } catch (e) {
    return `ERR ${(e as Error).message}`;
  }
};

/**
 * Everything one case produces: generateTargets for every algorithm and stream (with the
 * progress calls, if asked), a point pool and the rig's path (prepareGeneration, two target sets
 * and a replacement) with and without the stratified sampler, and what the land loaders were
 * asked for.
 */
export async function runCase(api: GoldenApi, c: GoldenCase, log: unknown[]): Promise<string> {
  log.length = 0;
  const out: unknown[] = [];
  for (const algo of ALGOS) {
    for (const [, rng] of RNGS) {
      // With a progress callback the generator yields a timer tick per target: interactive use
      // only, so only there.
      const progress = c.progress && algo === undefined;
      const calls: number[][] = [];
      const onProgress = progress ? (done: number, total: number) => calls.push([done, total]) : undefined;
      out.push(await settle(() => api.generateTargets(c.settings, onProgress, { algo, dataset: c.dataset, rng: rng() })));
      if (progress) out.push(calls);
    }
  }
  for (const algo of [undefined, 'tpg-gen.v2']) {
    out.push(await settle(() => api.samplePointPool(c.settings, 200, { algo, dataset: c.dataset, rng: mulberry32(7) })));
    out.push(
      await settle(async () => {
        const gen = await api.prepareGeneration(c.settings, { algo, dataset: c.dataset, rng: mulberry32(11) });
        const sets = [api.sampleTargetSet(gen), api.sampleTargetSet(gen)];
        return [sets, api.sampleReplacement(gen, sets[0].slice(1)), api.sampleReplacement(gen, [])];
      }),
    );
  }
  out.push(log.slice());
  return JSON.stringify(out);
}

/**
 * One algorithm's part of runCase: generateTargets for every stream, a point pool and the rig's
 * path. tpg-gen.v5 runs through it in generator.golden.test.ts, next to v4.
 */
export async function runCaseAt(api: GoldenApi, c: GoldenCase, algo: string): Promise<string> {
  const out: unknown[] = [];
  for (const [, rng] of RNGS) out.push(await settle(() => api.generateTargets(c.settings, undefined, { algo, dataset: c.dataset, rng: rng() })));
  out.push(await settle(() => api.samplePointPool(c.settings, 200, { algo, dataset: c.dataset, rng: mulberry32(7) })));
  out.push(
    await settle(async () => {
      const gen = await api.prepareGeneration(c.settings, { algo, dataset: c.dataset, rng: mulberry32(11) });
      const sets = [api.sampleTargetSet(gen), api.sampleTargetSet(gen)];
      return [sets, api.sampleReplacement(gen, sets[0].slice(1)), api.sampleReplacement(gen, [])];
    }),
  );
  return JSON.stringify(out);
}

/** A grid of points over a box, with a margin. */
function grid(box: readonly number[], n = 7): { lat: number; lng: number }[] {
  const [w, s, e, nn] = box;
  const out: { lat: number; lng: number }[] = [];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      out.push({ lat: s - 0.5 + ((nn - s + 1) * i) / (n - 1), lng: w - 0.5 + ((e - w + 1) * j) / (n - 1) });
    }
  }
  return out;
}

/** The OpenStreetMap sampling over the fake maps: its areas, membership, parts and land loaders. */
export async function probeOsm(osm: Awaited<ReturnType<typeof Targets.loadOsmSampling>>, log: unknown[]): Promise<unknown> {
  log.length = 0;
  const areas = osm.areas.map((a) => {
    const inside = osm.containsFor(a);
    const parts = osm.partsFor(a);
    return [
      a.key,
      a.code,
      a.name,
      a.flag,
      a.bbox,
      a.territories,
      a.landKm2,
      a.feature,
      grid(a.bbox).map((c) => inside(c)),
      parts.map((p) => [p.bbox, grid(p.bbox, 5).map((c) => p.contains(c))]),
    ];
  });
  const boxes: [number, number, number, number][] = [
    [0, 40, 8, 50],
    [-9, 36, 0, 43],
  ];
  const preloaded = [await osm.preload(boxes, 40), await osm.preload(boxes)];
  const points = grid([0, 40, 8, 50], 5);
  const precise = await osm.precise(points);
  return [areas, preloaded, points.map((c) => precise(c)), [osm.land(45, 3.2), osm.land(45, 5), osm.land(-1, 5)], log.slice()];
}

/** Labels whose Fair Draw stream the seeded-stream test pins. */
export const STREAM_LABELS = ['golden-a', 'golden-b', 'pole-spread', 'pin-test', 'archipelago', 'region-lines', 'region-lines-v2', 'region-exact', ''];

/** Per label: the first four draws (each as its 53 bits, in hex written a-p) and a digest of 2000. */
export function streamPins(make: (label: string) => () => number): Record<string, string[]> {
  const letters = (x: number) => (x * 2 ** 53).toString(16).replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[Number.parseInt(c, 16)]);
  const out: Record<string, string[]> = {};
  for (const label of STREAM_LABELS) {
    const rng = make(label);
    const draws = Array.from({ length: 2000 }, () => rng());
    out[label] = [...draws.slice(0, 4).map(letters), digest(JSON.stringify(draws))];
  }
  return out;
}

/** The area helpers, on the Natural Earth list and the custom shapes. */
export async function runHelpers(api: GoldenApi): Promise<string> {
  const countries = await api.loadNaturalEarthAreas();
  const custom = api.customRegions(api.parseCustomGeoJson(CUSTOM));
  const points = [
    { lat: 45, lng: 4 },
    { lat: 5, lng: 5 },
    { lat: 40.2, lng: 40.2 },
    { lat: -17, lng: 178 },
    { lat: -80, lng: 0 },
    { lat: 0, lng: -150 },
  ];
  const masks = api.compileMasks(ZONES);
  const lines: [{ lat: number; lng: number }, { lat: number; lng: number }][] = [
    [
      { lat: 5, lng: -5 },
      { lat: 5, lng: 25 },
    ],
    [
      { lat: 45, lng: -20 },
      { lat: 35, lng: 150 },
    ],
    [
      { lat: 1, lng: 1 },
      { lat: 9, lng: 9 },
    ],
  ];
  const weights = [
    {},
    { biasMode: 'property', biasProperty: 'population' },
    { biasMode: 'property', biasProperty: 'population', biasScale: 'log', biasFloor: 0.3 },
    { biasMode: 'property', biasProperty: 'population', biasScale: 'rank', biasInvert: true, biasStrength: -2 },
    {
      biasMode: 'property',
      biasProperty: 'gdp_usd',
      biasClamp: true,
      regionWeights: [
        { key: 'FR', weight: 2 },
        { key: 'JP', weight: 0 },
      ],
    },
  ] as Partial<GenerationSettings>[];
  return JSON.stringify([
    countries,
    weights.map((w) => api.computeRegionWeights(countries, S(w)).map((r) => [r.key, r.weight, r.norm])),
    weights.map((w) => api.computeRegionWeights(custom, S(w)).map((r) => [r.key, r.weight, r.norm])),
    api.regionsForGeneration('countries', ['FR', 'Somaliland', 'Spratly Islands'], '', countries).map((r) => r.key),
    api.regionsForGeneration('land', [], '', countries).map((r) => r.key),
    api.regionsForGeneration('custom', [], CUSTOM, null).map((r) => r.key),
    api.regionsForGeneration('custom', [], 'not json', null),
    points.map((p) => api.regionAt(p, countries)?.key ?? null),
    api.regionsIntersectingPolygon(
      [
        { lat: 35, lng: -10 },
        { lat: 35, lng: 10 },
        { lat: 50, lng: 10 },
        { lat: 50, lng: -10 },
      ],
      countries,
    ),
    points.map((p) => [masks.includes.map((m) => m.contains(p)), masks.excludes.map((m) => m.contains(p)), masks.softs.map((m) => m.factor(p))]),
    lines.map(([a, b]) => [
      api.countRegionsTouched(a, b, countries),
      api.lengthOverRegions(a, b, countries),
      api.lineStaysWithinRegions(a, b, countries),
      api.countRegionsTouched(a, b, custom),
      api.lengthOverRegions(a, b, custom),
      api.lineStaysWithinRegions(a, b, custom),
    ]),
    GOLDEN_CASES.map((c) => api.generationNeedsBoundaries(c.settings)),
    api.resolveCountryKeys(['Somaliland', 'Northern Cyprus', 'Southern Patagonian Ice Field', 'Spratly Islands', 'FR', 'CY']),
  ]);
}
