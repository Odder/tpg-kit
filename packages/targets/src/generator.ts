/**
 * Random coordinate generation for hosts. All sampling is uniform over the
 * sphere's surface area (not lat/lng space — that would over-sample the poles),
 * with rejection sampling against polygons for land / country / custom areas.
 *
 * On top of plain area sampling the host can shape a round:
 * - sampling mode: equal-area, or equal-probability-per-region;
 * - per-region weights and per-region exclusion;
 * - "don't pick here" zones (circles or GeoJSON);
 * - minimum separation, and a maximum "stay near a neighbor" leash;
 * - for lines, a minimum / maximum number of distinct regions the line crosses.
 *
 * Countries and land come from OpenStreetMap (osm-sampling.ts — the geocoder's
 * own maps, so a target drawn in a country is labelled that country). Fair
 * Draw passes dataset: 'natural-earth' and keeps the frozen Natural Earth map.
 */

import * as turf from '@turf/turf';
import { convertDistance, type Coordinate, type DistanceUnit, getDistanceUnitLabel } from '@tpg-kit/base';
import type { GeneratedTarget, GenerationSettings, GenLineAnchor, GenTargetMode, SamplingMode } from './types';
import { distance, normalizeLng, isValidCoordinate, round6 } from '@tpg-kit/geo';
import {
  loadNaturalEarthAreas,
  resolveCountryKeys,
  type NaturalEarthOrder,
  parseCustomGeoJson,
  customRegions,
  compileMasks,
  type CountryArea,
  type CompiledExclusion,
  type CompiledMask,
  type CompiledSoft,
} from './areas';
import type { OsmSampling } from './osm-sampling';

/**
 * A source of uniform randomness in [0, 1) — a drop-in for `Math.random`.
 * When Fair Draw is active this is a deterministic, drand-seeded stream, so the
 * exact same target set can be reproduced (and independently verified) from the
 * committed settings + the public beacon. Omitted → plain `Math.random` and the
 * generator behaves exactly as it always has.
 *
 * The SEQUENCE of rng() calls made across a generation run is part of the
 * versioned algorithm (see the `algo` field on FairDrawContract): reordering or
 * adding draws changes the output, so any such change must bump that version.
 */
export type Rng = () => number;

/**
 * Generation-algorithm ids. A Fair Draw contract pins one of these; the pinned
 * id must replay its exact rng-call sequence forever (see lib/fairdraw/contract).
 * - v1: pure rejection sampling everywhere.
 * - v2: line draws with a length range sample the far end directly on the
 *   allowed distance ring (annulus) instead of hoping a blind draw lands in it,
 *   and may wrap past the antipode (a "long way round" line is emitted as two
 *   chained segments sharing the path's midpoint). Also covers 'intersect'
 *   line anchoring (lines pass THROUGH fixed points rather than ending on them).
 * - v3: 'inside'-scope sampling is stratified end to end. Regions sample
 *   part-by-part (each polygon under its own tight bbox — a scattered
 *   archipelago's hull bbox neither poisons its hit rate nor its
 *   region-equal weight; see SamplableArea.parts), and banded far ends pick
 *   a region by weight FIRST, then reject-sample it (see
 *   drawBandedRegionPoint) instead of thinning a blind ring draw by
 *   density-over-global-max — which collapsed under region-equal weighting
 *   across mismatched region sizes.
 * - v4: 'discourage' masks (soft zones — see CompiledSoft). A candidate that
 *   lands in one is accepted with its odds factor, which costs one extra rng()
 *   draw. No v1–v3 settings can express a soft zone, so those replay
 *   bit-identically; the bump exists so an older verifier REFUSES a contract
 *   with soft zones rather than silently drawing without them.
 * - v5: Natural Earth draws keep the file's own country order instead of
 *   sorting by name under the default locale, so the same contract draws the
 *   same on every machine (see naturalEarthOrder). Nothing else differs from v4.
 */
export const GEN_ALGO_V1 = 'tpg-gen.v1';
export const GEN_ALGO_V2 = 'tpg-gen.v2';
export const GEN_ALGO_V3 = 'tpg-gen.v3';
export const GEN_ALGO_V4 = 'tpg-gen.v4';
export const GEN_ALGO_V5 = 'tpg-gen.v5';

/** The Natural Earth order a draw uses: v1–v4 (and no id) by name, as drawn; v5 on, the file's. */
export function naturalEarthOrder(algo?: string): NaturalEarthOrder {
  return algo === undefined || algo === GEN_ALGO_V1 || algo === GEN_ALGO_V2 || algo === GEN_ALGO_V3 || algo === GEN_ALGO_V4 ? 'by-name' : 'file';
}

/** Earth radius used by coord-utils' haversine `distance` — ring sampling must
 *  build points on the SAME sphere or constructed lengths drift out of range. */
const EARTH_R_KM = 6371;
/** The antipodal distance — the longest SHORT-ARC line between two points (km). */
export const MAX_SHORT_LINE_KM = Math.PI * EARTH_R_KM;
/** The full circumference — the longest wrapped line the generator draws (km). */
export const MAX_LINE_KM = 2 * Math.PI * EARTH_R_KM;
/** Wrap cap in radians: just shy of a full loop, so a wrapped line's two halves
 *  are never exactly antipodal pairs (whose short arc would be ambiguous). */
const WRAP_MAX_RAD = 2 * Math.PI - 1e-6;
/** Minimum km an 'intersect' line continues past an anchor, so the anchor is
 *  strictly interior — never a de-facto endpoint. */
const MIN_INTERSECT_OVERSHOOT_KM = 1;

type Bbox = [number, number, number, number];
const unionBbox = (boxes: Bbox[]): Bbox =>
  boxes.reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])], [
    Infinity,
    Infinity,
    -Infinity,
    -Infinity,
  ] as Bbox);
const intersectBbox = (a: Bbox, b: Bbox): Bbox | null => {
  const r: Bbox = [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
  return r[0] < r[2] && r[1] < r[3] ? r : null;
};

/** One polygon of a (possibly Multi-) region, with its own sampling bbox. */
interface SamplablePart {
  /** The polygon (turf-tested) — or `contains`, for OpenStreetMap parts. */
  feature?: GeoJSON.Feature;
  contains?: (c: Coordinate) => boolean;
  /** The part's bbox, pre-clipped to the include zone when one is drawn. */
  bbox: [number, number, number, number];
  /** Spherical area of that bbox — the part-selection weight. */
  bbA: number;
}

interface SamplableArea {
  key: string;
  feature: GeoJSON.Feature;
  bbox: [number, number, number, number];
  /**
   * v3 'inside'-scope sampling: the region's individual polygons, each with
   * its own tight bbox. A scattered archipelago (US Minor Outlying Islands:
   * 28 km² of land inside a Pacific-wide hull bbox) is unsample-able through
   * its hull — and under region-equal weighting its hull-bbox/area ratio
   * (~4×10⁶) hogs virtually ALL pick weight, starving every draw. Sampling
   * part-by-part keeps both the hit rate and the weights sane. Absent on
   * v1/v2 replay paths and on outside/all-scope reject sets.
   */
  parts?: SamplablePart[];
  /** Σ parts.bbA — the part-pick normalizer. */
  partsBbA?: number;
  /** OpenStreetMap areas: membership (country map + coastline) instead of turf on `feature`. */
  contains?: (c: Coordinate) => boolean;
  /** OpenStreetMap areas: their polygons, as parts (see osm-sampling). */
  osmParts?: () => { bbox: Bbox; contains: (c: Coordinate) => boolean }[];
  /** OpenStreetMap areas: land area, m² (their shapes are too light to measure). */
  areaM2?: number;
}

/** Per-draw rejection budget (small area inside a big bbox, tight exclusions). */
const MAX_ATTEMPTS_PER_POINT = 20000;
/** Per-target budget for satisfying separation / region-touch constraints. */
const MAX_CONSTRAINT_ATTEMPTS = 4000;

const DEG = Math.PI / 180;

/** Uniform random point on the whole sphere. */
function randomWorldPoint(rng: Rng): Coordinate {
  return {
    lat: Math.asin(2 * rng() - 1) / DEG,
    lng: rng() * 360 - 180,
  };
}

/**
 * Uniform random point within a lat/lng bbox, area-weighted on the sphere
 * (latitude drawn from the sine distribution, not linearly).
 */
function randomPointInBbox(bbox: [number, number, number, number], rng: Rng): Coordinate {
  const [minLng, minLat, maxLng, maxLat] = bbox;
  const sinMin = Math.sin(minLat * DEG);
  const sinMax = Math.sin(maxLat * DEG);
  return {
    lat: Math.asin(sinMin + rng() * (sinMax - sinMin)) / DEG,
    lng: minLng + rng() * (maxLng - minLng),
  };
}

/** True spherical area of a bbox / feature, m² — used for sampling weights. */
function bboxAreaM2(bbox: [number, number, number, number]): number {
  try {
    return turf.area(turf.bboxPolygon(bbox));
  } catch {
    return 0;
  }
}
function featureAreaM2(feature: GeoJSON.Feature): number {
  try {
    return turf.area(feature);
  } catch {
    return 0;
  }
}

function pointInArea(coord: Coordinate, area: SamplableArea): boolean {
  const [minLng, minLat, maxLng, maxLat] = area.bbox;
  if (coord.lat < minLat || coord.lat > maxLat || coord.lng < minLng || coord.lng > maxLng) {
    return false;
  }
  if (area.contains) return area.contains(coord);
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return turf.booleanPointInPolygon(turf.point([coord.lng, coord.lat]), area.feature as any);
  } catch {
    return false;
  }
}

const toArea = (r: { key: string; feature: GeoJSON.Feature; bbox: [number, number, number, number] }): SamplableArea => ({
  key: r.key,
  feature: r.feature,
  bbox: r.bbox,
});

/**
 * Split a region into its individual polygons, each with a tight bbox clipped
 * to the include zone. Parts whose bbox misses the zone (or is degenerate)
 * are dropped — they can never yield a point anyway.
 */
function decomposeParts(feature: GeoJSON.Feature, includeBbox: Bbox | null): SamplablePart[] {
  let polys: GeoJSON.Feature[];
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    polys = turf.flatten(feature as any).features;
  } catch {
    polys = [feature];
  }
  const parts: SamplablePart[] = [];
  for (const poly of polys) {
    let bbox: Bbox;
    try {
      bbox = turf.bbox(poly) as Bbox;
    } catch {
      continue;
    }
    const eff = includeBbox ? intersectBbox(bbox, includeBbox) : bbox;
    if (!eff) continue;
    const bbA = bboxAreaM2(eff);
    if (bbA <= 0) continue;
    parts.push({ feature: poly, bbox: eff, bbA });
  }
  return parts;
}

/** Pick one of a region's parts, weighted by part-bbox area (one rng draw). */
function pickPart(area: SamplableArea, rng: Rng): SamplablePart {
  const parts = area.parts!;
  let pick = rng() * (area.partsBbA ?? 1);
  let idx = 0;
  for (; idx < parts.length - 1; idx++) {
    pick -= parts[idx].bbA;
    if (pick <= 0) break;
  }
  return parts[idx];
}

/** OpenStreetMap parts, clipped to the include zone, with their bbox areas. */
function osmParts(area: SamplableArea, includeBbox: Bbox | null): SamplablePart[] {
  const parts: SamplablePart[] = [];
  for (const part of area.osmParts!()) {
    const eff = includeBbox ? intersectBbox(part.bbox, includeBbox) : part.bbox;
    if (!eff) continue;
    const bbA = bboxAreaM2(eff);
    if (bbA <= 0) continue;
    parts.push({ bbox: eff, bbA, contains: part.contains });
  }
  return parts;
}

/** Is the point inside this specific part polygon (bbox-prefiltered)? */
function pointInPart(coord: Coordinate, part: SamplablePart): boolean {
  const [minLng, minLat, maxLng, maxLat] = part.bbox;
  if (coord.lat < minLat || coord.lat > maxLat || coord.lng < minLng || coord.lng > maxLng) {
    return false;
  }
  if (part.contains) return part.contains(coord);
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return turf.booleanPointInPolygon(turf.point([coord.lng, coord.lat]), part.feature as any);
  } catch {
    return false;
  }
}

interface ResolvedArea {
  /** Regions to sample / reject / bias by; null = whole world. */
  regions: SamplableArea[] | null;
  /** How the regions relate to sampling. */
  scope: 'inside' | 'outside' | 'all';
  /** Set when the regions are OpenStreetMap countries / land. */
  osm?: OsmSampling;
}

/** Which map the countries and land come from. Fair Draw pins 'natural-earth'. */
export type GenDataset = 'openstreetmap' | 'natural-earth';

type Scope = 'inside' | 'outside' | 'all';
function effectiveScope(settings: GenerationSettings): Scope {
  if (settings.datasetScope) return settings.datasetScope;
  if (settings.area === 'water' || settings.sampleOutside) return 'outside';
  return 'inside';
}

/** Resolve the polygon set + scope for the chosen dataset (null regions = whole world). */
export async function resolveAreas(settings: GenerationSettings, dataset: GenDataset = 'openstreetmap', algo?: string): Promise<ResolvedArea> {
  if (dataset === 'openstreetmap' && settings.area !== 'world' && settings.area !== 'custom') {
    return resolveOsmAreas(settings);
  }
  const scope = effectiveScope(settings);
  const order = naturalEarthOrder(algo);
  switch (settings.area) {
    case 'world':
      return { regions: null, scope: 'inside' };
    case 'water':
      return { regions: (await loadNaturalEarthAreas(order)).map(toArea), scope: 'outside' };
    case 'land':
      return { regions: (await loadNaturalEarthAreas(order)).map(toArea), scope };
    case 'countries': {
      const countries = await loadNaturalEarthAreas(order);
      // "Outside" means open water — outside all land, not just the selection.
      if (scope === 'outside') return { regions: countries.map(toArea), scope: 'outside' };
      const selected = countries.filter((c: CountryArea) => settings.countryCodes.includes(c.key)).map(toArea);
      if (selected.length === 0) throw new Error('No countries selected — pick at least one.');
      return { regions: selected, scope };
    }
    case 'custom': {
      if (!settings.customGeoJson.trim()) {
        throw new Error('No custom GeoJSON loaded — paste or upload one first.');
      }
      const regions = customRegions(parseCustomGeoJson(settings.customGeoJson)).map(toArea);
      return { regions, scope };
    }
  }
}

/**
 * The OpenStreetMap version: countries are the country map's areas (a country
 * includes every disputed area it claims), land is the coastline. "Outside"
 * is open sea: not land, anywhere.
 */
async function resolveOsmAreas(settings: GenerationSettings): Promise<ResolvedArea> {
  const { loadOsmSampling } = await import('./osm-sampling');
  const osm = await loadOsmSampling();
  const scope = effectiveScope(settings);
  const land: SamplableArea = {
    key: '__land__',
    feature: { type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates: [] } },
    bbox: [-180, -90, 180, 90],
    contains: (c) => osm.land(c.lat, c.lng),
  };
  const country = (a: CountryArea): SamplableArea => ({
    key: a.key,
    feature: a.feature,
    bbox: a.bbox,
    contains: osm.containsFor(a),
    osmParts: () => osm.partsFor(a),
    ...(a.landKm2 != null ? { areaM2: a.landKm2 * 1e6 } : {}),
  });
  if (settings.area === 'water' || scope === 'outside') return { regions: [land], scope: 'outside', osm };
  if (settings.area === 'land') return { regions: osm.areas.map(country), scope, osm };
  const keys = resolveCountryKeys(settings.countryCodes);
  const selected = osm.areas.filter((c) => keys.includes(c.key)).map(country);
  if (selected.length === 0) throw new Error('No countries selected — pick at least one.');
  return { regions: selected, scope, osm };
}

// ─── Per-region weighting (manual × property bias) ───────────

export interface WeightedRegion {
  key: string;
  feature: GeoJSON.Feature;
  bbox: [number, number, number, number];
  /** Final multiplier (≥ 0): manual weight × property-bias factor. */
  weight: number;
  /** 0..1 normalized weight for the bias-heat ramp (hottest active region = 1). */
  norm: number;
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
/** Nearest-rank quantile of a pre-sorted ascending array. */
const quantile = (sorted: number[], p: number) => sorted[Math.floor(p * (sorted.length - 1))];

/**
 * Combine manual per-region weights with property-based bias into one multiplier
 * per included region. Shared by the sampler and the bias-heat choropleth so the
 * picture on the map always matches what generation will do. Excluded regions are
 * dropped before normalizing so they can't skew the property min/max.
 *
 * The metric → weight transform is configurable:
 *   raw → normalize to 0–1 (linear | log | rank, optionally clamping outliers)
 *       → invert (favor low) → strength^contrast → map into the [floor, 1] band.
 */
export function computeRegionWeights(
  regions: { key: string; feature: GeoJSON.Feature; bbox: [number, number, number, number] }[],
  settings: GenerationSettings,
): WeightedRegion[] {
  const manual = new Map((settings.regionWeights ?? []).map((w) => [w.key, w.weight]));
  // A region is off when its weight is 0 (the unified on/off), or via the
  // legacy excludedRegions list (kept readable so old contexts still load).
  const legacyExcluded = new Set(settings.excludedRegions ?? []);
  const active = regions.filter((r) => !legacyExcluded.has(r.key) && manual.get(r.key) !== 0);

  let propFactor: (r: { feature: GeoJSON.Feature }) => number = () => 1;
  const field = settings.biasProperty;
  if ((settings.biasMode ?? 'none') === 'property' && field) {
    const readRaw = (f: GeoJSON.Feature): number | null => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const v = Number((f.properties as any)?.[field]);
      return Number.isFinite(v) ? v : null;
    };
    const valid = active.map((r) => readRaw(r.feature)).filter((v): v is number => v != null);
    const strength = Math.abs(settings.biasStrength ?? 1);

    if (valid.length > 0 && strength > 0) {
      const sorted = [...valid].sort((a, b) => a - b);
      // Negative legacy strength still inverts; the explicit toggle XORs it.
      const invert = (settings.biasInvert ?? false) !== (settings.biasStrength ?? 1) < 0;
      const floor = clamp01(settings.biasFloor ?? 0.05);
      const scale = settings.biasScale ?? 'linear';
      const clamp = !!settings.biasClamp && sorted.length >= 5;
      const lo = clamp ? quantile(sorted, 0.05) : sorted[0];
      const hi = clamp ? quantile(sorted, 0.95) : sorted[sorted.length - 1];

      // Fraction of values strictly below v (rank scale), via binary search.
      const rankFrac = (v: number) => {
        if (sorted.length <= 1) return 0.5;
        let a = 0,
          b = sorted.length;
        while (a < b) {
          const m = (a + b) >> 1;
          if (sorted[m] < v) a = m + 1;
          else b = m;
        }
        return a / (sorted.length - 1);
      };

      const normalize = (raw: number): number => {
        let v = raw;
        if (clamp) v = Math.min(hi, Math.max(lo, v));
        if (scale === 'rank') return rankFrac(v);
        if (scale === 'log') return hi > lo ? Math.log1p(v - lo) / Math.log1p(hi - lo) : 0.5;
        return hi > lo ? (v - lo) / (hi - lo) : 0.5; // linear
      };

      propFactor = (r) => {
        let t = clamp01(normalize(readRaw(r.feature) ?? sorted[0])); // missing → lowest
        if (invert) t = 1 - t;
        return floor + (1 - floor) * Math.pow(t, strength);
      };
    }
  }

  const weights = active.map((r) => Math.max(0, manual.get(r.key) ?? 1) * propFactor(r));
  const maxWeight = Math.max(0, ...weights);
  return active.map((r, i) => ({
    key: r.key,
    feature: r.feature,
    bbox: r.bbox,
    weight: weights[i],
    norm: maxWeight > 0 ? weights[i] / maxWeight : 0,
  }));
}

/**
 * Selection weight for one region under the chosen sampling mode.
 *
 * When an include zone is drawn we only ever sample the slice of the region that
 * falls inside that zone (drawPoint clips to `bbox ∩ includeBbox`), so the weight
 * MUST be computed against that same clipped bbox. Weighting by the full bbox
 * while sampling the clipped one breaks the bbox-cancellation that makes area
 * mode equal-area: a country mostly outside the zone (France's overseas-spanning
 * bbox, Russia's reach into Siberia) keeps its full-area weight and gets wildly
 * overrepresented in-zone. Returns 0 when the region doesn't reach the zone.
 */
function selectionWeight(area: SamplableArea, mode: SamplingMode, mult: number, includeBbox: Bbox | null): number {
  if (mult <= 0) return 0;
  const effBbox = includeBbox ? intersectBbox(area.bbox, includeBbox) : area.bbox;
  if (!effBbox) return 0; // region's bbox doesn't overlap the include zone
  const bbA = bboxAreaM2(effBbox);
  if (mode === 'area') {
    // Realized ∝ polygon area: weight ∝ bbox area cancels the bbox hit-rate.
    return bbA * mult;
  }
  // 'region': realized ∝ mult per region — divide out the polygon's hit-rate.
  const polyA = area.areaM2 ?? featureAreaM2(area.feature);
  return polyA > 0 ? (mult * bbA) / polyA : 0;
}

interface DrawContext {
  resolved: ResolvedArea;
  /** Regions: sampled (inside), rejected (outside), or used as a bias lookup (all). */
  regions: SamplableArea[];
  weights: number[];
  totalWeight: number;
  /**
   * Realized per-m² pick density of each region under drawPoint (weight over
   * its sampled bbox area), plus the max — lets the ring sampler accept a
   * constructed candidate with exactly drawPoint's probability. 'inside' only.
   */
  densities: number[];
  maxDensity: number;
  /** Per-region bias weight (for 'all' rejection sampling), aligned with `regions`. */
  biasWeights: number[];
  maxBias: number;
  oceanWeight: number;
  /** Drawn "only pick inside" masks — a point must be inside one (if any exist). */
  includes: CompiledMask[];
  /** Bounding box of all include masks — sampled from directly so a small mask stays fast. */
  includeBbox: Bbox | null;
  /** "Never pick inside" masks (circles / GeoJSON / drawn polygons). */
  excludes: CompiledExclusion[];
  /** "Less likely inside" masks — thinned probabilistically, not rejected. */
  softs: CompiledSoft[];
  /** How many masks were carried in from earlier rounds — named in the
   *  "couldn't place it" error, since that's usually the culprit. */
  carriedZones: number;
  /** Uniform randomness source — deterministic under Fair Draw, else Math.random. */
  rng: Rng;
  /** v3+: banded far ends over 'inside' regions use the stratified sampler
   *  (drawBandedRegionPoint). False replays the v2 density-thinning path. */
  bandStratified: boolean;
}

/** The bias weight of the region a point falls in, or the ocean baseline. */
function regionBiasAt(ctx: DrawContext, coord: Coordinate): number {
  for (let i = 0; i < ctx.regions.length; i++) {
    const a = ctx.regions[i];
    const [minLng, minLat, maxLng, maxLat] = a.bbox;
    if (coord.lat < minLat || coord.lat > maxLat || coord.lng < minLng || coord.lng > maxLng) continue;
    if (pointInArea(coord, a)) return ctx.biasWeights[i];
  }
  return ctx.oceanWeight;
}

/**
 * Roll against the soft ("discourage") masks: a point inside one survives with
 * its odds factor, overlapping zones multiplying. Costs one rng() draw — but
 * ONLY when a factor actually bites, so a draw with no soft zones (every
 * pre-v4 contract) keeps its exact rng sequence.
 */
function softAccept(ctx: DrawContext, coord: Coordinate): boolean {
  if (ctx.softs.length === 0) return true;
  let factor = 1;
  for (const s of ctx.softs) {
    factor *= s.factor(coord);
    if (factor <= 0) return false; // a zero-weight zone: never, no draw needed
  }
  return factor >= 1 || ctx.rng() < factor;
}

function pickRegion(ctx: DrawContext): SamplableArea {
  let pick = ctx.rng() * ctx.totalWeight;
  let idx = 0;
  for (; idx < ctx.regions.length - 1; idx++) {
    pick -= ctx.weights[idx];
    if (pick <= 0) break;
  }
  return ctx.regions[idx];
}

/** Draw one point honoring the dataset scope, include bbox, and all draw masks. */
function drawPoint(ctx: DrawContext): Coordinate {
  const inc = ctx.includeBbox;
  const scope = ctx.resolved.scope;
  const insideRegions = ctx.resolved.regions !== null && scope === 'inside';
  for (let attempt = 0; attempt < MAX_ATTEMPTS_PER_POINT; attempt++) {
    let coord: Coordinate;
    if (insideRegions) {
      // Region-weighted sampling, clipped to the include bbox when one is drawn.
      const area = pickRegion(ctx);
      if (area.parts) {
        // v3: one part by bbox weight, one candidate under its tight bbox.
        const part = pickPart(area, ctx.rng);
        coord = randomPointInBbox(part.bbox, ctx.rng);
        if (!pointInPart(coord, part)) continue;
      } else {
        const bbox = inc ? intersectBbox(area.bbox, inc) : area.bbox;
        if (!bbox) continue; // region doesn't overlap the include area
        coord = randomPointInBbox(bbox, ctx.rng);
        if (!pointInArea(coord, area)) continue;
      }
    } else {
      // world / outside / all → sample the area (include bbox, else whole world)
      coord = inc ? randomPointInBbox(inc, ctx.rng) : randomWorldPoint(ctx.rng);
      if (scope === 'outside' && ctx.regions.some((a) => pointInArea(coord, a))) continue;
      if (scope === 'all' && ctx.regions.length > 0) {
        // Rejection-bias by which region the point lands in.
        if (ctx.rng() * ctx.maxBias > regionBiasAt(ctx, coord)) continue;
      }
    }
    if (inc && !ctx.includes.some((m) => m.contains(coord))) continue;
    if (ctx.excludes.some((m) => m.contains(coord))) continue;
    if (!softAccept(ctx, coord)) continue;
    return coord;
  }
  throw new Error(
    'Could not find a point inside the area and your draw masks — loosen the include/exclude areas' +
      (ctx.carriedZones > 0 ? `, shorten the "avoid recent rounds" look-back (${ctx.carriedZones} zone${ctx.carriedZones === 1 ? '' : 's'} carried in)` : '') +
      ', or check the polygon.',
  );
}

/**
 * Would `drawPoint` accept this coordinate — with the same probability density?
 * Used by the ring sampler: a candidate CONSTRUCTED at the right distance must
 * still honor the area, scope, per-region weights, bias and draw masks.
 * Weighted regions accept probabilistically (density over max density) so a
 * banded draw keeps exactly the distribution rejection sampling produces.
 * (Overlapping regions sum their densities, capped at certainty.)
 */
function pointAllowed(ctx: DrawContext, coord: Coordinate): boolean {
  const scope = ctx.resolved.scope;
  if (ctx.resolved.regions && scope === 'inside') {
    let density = 0;
    for (let i = 0; i < ctx.regions.length; i++) {
      const a = ctx.regions[i];
      const [minLng, minLat, maxLng, maxLat] = a.bbox;
      if (coord.lat < minLat || coord.lat > maxLat || coord.lng < minLng || coord.lng > maxLng) continue;
      if (pointInArea(coord, a)) density += ctx.densities[i];
    }
    if (density <= 0) return false;
    if (density < ctx.maxDensity && ctx.rng() * ctx.maxDensity >= density) return false;
  } else if (scope === 'outside') {
    if (ctx.regions.some((a) => pointInArea(coord, a))) return false;
  } else if (scope === 'all' && ctx.regions.length > 0) {
    // Rejection-bias by which region the point lands in (mirrors drawPoint).
    if (ctx.rng() * ctx.maxBias > regionBiasAt(ctx, coord)) return false;
  }
  if (ctx.includeBbox && !ctx.includes.some((m) => m.contains(coord))) return false;
  if (ctx.excludes.some((m) => m.contains(coord))) return false;
  return softAccept(ctx, coord);
}

/**
 * The allowed travel angles θ for a line, as up to two monotone cos-θ pieces:
 * the short side (θ ≤ π, cos decreasing) and the wrap side (θ > π, cos
 * increasing — the line continues past the antipode and comes back around).
 * Each piece's `weight` is its share of ∫|sin θ|dθ, i.e. its share of the
 * annulus AREA — picking a piece by weight then cos-uniform within it samples
 * lines uniformly by (bearing × ring area), the same uniformity short bands
 * have always had.
 */
interface BandPiece {
  lo: number;
  hi: number;
  weight: number;
  wrap: boolean;
}
interface LengthBand {
  pieces: BandPiece[];
}

/** What one banded draw produced: the far end, the travel length, and — for a
 *  wrapped line — the path midpoint the emitted segment pair chains through. */
interface AnnulusDraw {
  end: Coordinate;
  mid?: Coordinate;
  lengthKm: number;
}

/** Great-circle destination on the same R=6371 sphere `distance` measures — so
 *  a point constructed L km away really measures L km (within float dust). */
function sphericalDestination(from: Coordinate, distKm: number, bearingDeg: number): Coordinate {
  const delta = distKm / EARTH_R_KM;
  // From a pole the general formula degenerates: cos(lat) rounds to ~0, the
  // longitude term becomes atan2(~0, 0), and every bearing collapses onto the
  // ±90° meridians. Use the exact pole limit instead — leaving a pole, the
  // bearing IS the destination longitude (λ+180−θ from the north pole, λ+θ
  // from the south, the formula's limit as lat→±90). Travel past 180° (a
  // wrapped line) continues over the far pole up the opposite meridian.
  if (Math.abs(from.lat) >= 90 - 1e-9) {
    const north = from.lat > 0;
    const degs = (delta / DEG) % 360;
    const colat = degs <= 180 ? degs : 360 - degs;
    const flip = degs > 180 ? 180 : 0;
    return {
      lat: Math.max(-90, Math.min(90, north ? 90 - colat : -90 + colat)),
      lng: normalizeLng((north ? from.lng + 180 - bearingDeg : from.lng + bearingDeg) + flip),
    };
  }
  const theta = bearingDeg * DEG;
  const phi1 = from.lat * DEG;
  const sinPhi2 = Math.sin(phi1) * Math.cos(delta) + Math.cos(phi1) * Math.sin(delta) * Math.cos(theta);
  const phi2 = Math.asin(Math.max(-1, Math.min(1, sinPhi2)));
  const lambda2 = from.lng * DEG + Math.atan2(Math.sin(theta) * Math.sin(delta) * Math.cos(phi1), Math.cos(delta) - Math.sin(phi1) * sinPhi2);
  return { lat: phi2 / DEG, lng: normalizeLng(lambda2 / DEG) };
}

/**
 * Initial great-circle bearing from → to (degrees). Combined with
 * `sphericalDestination`, this + 180° extends the arc THROUGH `from` away from
 * `to` — exact geometry on the same sphere, no densification or rejection.
 */
function sphericalBearing(from: Coordinate, to: Coordinate): number {
  const phi1 = from.lat * DEG;
  const phi2 = to.lat * DEG;
  const dLambda = (to.lng - from.lng) * DEG;
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  return Math.atan2(y, x) / DEG;
}

/**
 * One candidate for a line's far end, drawn DIRECTLY on the spherical annulus
 * of allowed lengths around `center` (uniform by area: cos θ uniform, bearing
 * uniform), then filtered through the same area/weight/mask acceptance as
 * drawPoint — so the accepted distribution matches rejection sampling exactly.
 * Returns null when the candidate lands where drawPoint would never pick; the
 * caller counts that against its attempt budget.
 *
 * This is what makes near-antipodal ranges (say 19999–20000 km) generatable:
 * a blind draw would have to hit a ~1 km-wide ring on the far side of the
 * planet, which no attempt budget will ever do.
 *
 * Bands past the antipode (wrapped lines) pick a band piece by annulus-area
 * weight first, then travel θ ∈ (π, 2π) the long way round; the caller gets
 * the path midpoint so it can emit the line as two chained segments.
 */
function drawAnnulusPoint(ctx: DrawContext, center: Coordinate, band: LengthBand): AnnulusDraw | null {
  if (ctx.bandStratified && ctx.resolved.regions && ctx.resolved.scope === 'inside') {
    return drawBandedRegionPoint(ctx, center, band);
  }
  let piece = band.pieces[0];
  if (band.pieces.length > 1) {
    const total = band.pieces.reduce((s, p) => s + p.weight, 0);
    let pick = ctx.rng() * total;
    for (const p of band.pieces) {
      piece = p;
      pick -= p.weight;
      if (pick <= 0) break;
    }
  }
  const cos = piece.lo + ctx.rng() * (piece.hi - piece.lo);
  const acos = Math.acos(Math.max(-1, Math.min(1, cos)));
  const theta = piece.wrap ? 2 * Math.PI - acos : acos;
  const bearing = ctx.rng() * 360;
  const end = sphericalDestination(center, theta * EARTH_R_KM, bearing);
  if (!pointAllowed(ctx, end)) return null;
  const mid = piece.wrap ? sphericalDestination(center, (theta / 2) * EARTH_R_KM, bearing) : undefined;
  return { end, ...(mid ? { mid } : {}), lengthKm: theta * EARTH_R_KM };
}

/** Per-call budgets for the stratified banded far end. Each try is one region
 *  pick + one candidate, exactly like drawPoint's loop — a null just burns one
 *  of the caller's constraint attempts. */
const BAND_BBOX_TRIES = 30;
const BAND_RING_TRIES = 30;

/** Does an include mask (if any), every exclude mask, and the soft-mask roll
 *  allow this point? */
function masksAllow(ctx: DrawContext, c: Coordinate): boolean {
  if (ctx.includeBbox && !ctx.includes.some((m) => m.contains(c))) return false;
  if (ctx.excludes.some((m) => m.contains(c))) return false;
  return softAccept(ctx, c);
}

/**
 * v3 banded far end over 'inside' regions — stratified like drawPoint.
 *
 * The v2 approach constructed a candidate anywhere on the length ring and
 * thinned it by (its region's realized density / the GLOBAL max density).
 * Under 'region' (region-equal) weighting the max density belongs to the
 * smallest selected region, so a candidate landing in a large one survived
 * with probability ≈ (smallest region's area / its own) — with all countries
 * selected that's ~1e-8 and every draw died in "could not find a point".
 *
 * Instead, mirror drawPoint's stratification: each try picks ONE region by
 * selection weight, then makes ONE candidate for it —
 *
 *  Phase 1 (bbox): a uniform point in the region's bbox, accepted by polygon
 *  membership + short-arc distance in band + masks. The single-candidate-per-
 *  pick shape is load-bearing: the polygon miss-rate is what cancels the bbox
 *  area out of the selection weight (same cancellation as drawPoint), so
 *  region-equal stays region-equal. Handles every band a region can satisfy,
 *  including regions far too small for a blind ring draw to ever hit.
 *
 *  Phase 2 (ring): construct on the ring (cos-uniform in a weight-picked band
 *  piece) and accept only if it lands in the picked region + masks. Rescues
 *  bands too narrow for bbox sampling (19999–20000 km) and is the only source
 *  of wrapped lines. Within-region the candidate is uniform over
 *  region ∩ ring, but across regions this weights by ring overlap rather
 *  than exact drawPoint density — a deliberate approximation, only reached
 *  when phase 1 found nothing.
 */
function drawBandedRegionPoint(ctx: DrawContext, center: Coordinate, band: LengthBand): AnnulusDraw | null {
  const inc = ctx.includeBbox;
  const short = band.pieces.find((p) => !p.wrap);

  if (short) {
    const dMin = Math.acos(Math.max(-1, Math.min(1, short.hi))) * EARTH_R_KM;
    const dMax = Math.acos(Math.max(-1, Math.min(1, short.lo))) * EARTH_R_KM;
    for (let i = 0; i < BAND_BBOX_TRIES; i++) {
      const area = pickRegion(ctx);
      let c: Coordinate;
      if (area.parts) {
        const part = pickPart(area, ctx.rng);
        c = randomPointInBbox(part.bbox, ctx.rng);
        if (!pointInPart(c, part)) continue;
      } else {
        const bbox = inc ? intersectBbox(area.bbox, inc) : area.bbox;
        if (!bbox) continue;
        c = randomPointInBbox(bbox, ctx.rng);
        if (!pointInArea(c, area)) continue;
      }
      const d = distance(center, c);
      if (d < dMin || d > dMax) continue;
      if (!masksAllow(ctx, c)) continue;
      return { end: c, lengthKm: d };
    }
  }

  for (let i = 0; i < BAND_RING_TRIES; i++) {
    const area = pickRegion(ctx);
    const bbox = inc ? intersectBbox(area.bbox, inc) : area.bbox;
    if (!bbox) continue;
    let piece = band.pieces[0];
    if (band.pieces.length > 1) {
      const total = band.pieces.reduce((s, p) => s + p.weight, 0);
      let pick = ctx.rng() * total;
      for (const p of band.pieces) {
        piece = p;
        pick -= p.weight;
        if (pick <= 0) break;
      }
    }
    const cos = piece.lo + ctx.rng() * (piece.hi - piece.lo);
    const acos = Math.acos(Math.max(-1, Math.min(1, cos)));
    const theta = piece.wrap ? 2 * Math.PI - acos : acos;
    const bearing = ctx.rng() * 360;
    const end = sphericalDestination(center, theta * EARTH_R_KM, bearing);
    const [minLng, minLat, maxLng, maxLat] = bbox;
    if (end.lat < minLat || end.lat > maxLat || end.lng < minLng || end.lng > maxLng) continue;
    if (!pointInArea(end, area)) continue;
    if (!masksAllow(ctx, end)) continue;
    const mid = piece.wrap ? sphericalDestination(center, (theta / 2) * EARTH_R_KM, bearing) : undefined;
    return { end, ...(mid ? { mid } : {}), lengthKm: theta * EARTH_R_KM };
  }
  return null;
}

function bboxesOverlap(a: number[], b: number[]): boolean {
  return !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3]);
}

/**
 * Pick a midpoint-line length, uniform across the range. A single bound still
 * yields variety (min → min..2×min, max → 0..max), and nothing set spans
 * 0..2000 km — so lines aren't all the same length. Equal min == max = fixed.
 */
function pickLineLength(minLen: number, maxLen: number, rng: Rng): number {
  let lo = Math.max(0, minLen);
  let hi = Math.max(0, maxLen);
  if (lo > 0 && hi > 0) {
    if (hi < lo) {
      const t = lo;
      lo = hi;
      hi = t;
    }
  } else if (hi > 0)
    lo = 0; // only max → 0..max
  else if (lo > 0)
    hi = lo * 2; // only min → min..2×min
  else {
    lo = 0;
    hi = 2000;
  } // nothing set → 0..2000
  return lo + rng() * (hi - lo);
}

/**
 * Pick the TOTAL length of an 'intersect' line whose anchored core (sampled
 * end → anchor, or anchor → anchor) is already `coreKm` long, uniform across
 * what the host's length range still allows. With no max the line extends by
 * up to the core again (mirror-bounded, scale-free — same spirit as
 * pickLineLength's single-bound defaults). Hard-capped just under the antipodal
 * distance: a longer a→b arc would render the other way round and miss the
 * anchors. Returns null when the core + minimum overshoot can't fit.
 */
function pickIntersectLength(gen: GenerationContext, coreKm: number, overshoots: 1 | 2): number | null {
  const need = coreKm + overshoots * MIN_INTERSECT_OVERSHOOT_KM;
  const cap = Math.min(gen.maxLen > 0 ? gen.maxLen : Math.max(2 * coreKm, 2 * gen.minLen), MAX_SHORT_LINE_KM - 1);
  const lo = Math.max(gen.minLen, need);
  if (lo > cap) return null;
  return lo + gen.draw.rng() * (cap - lo);
}

/**
 * Great-circle line feature a→b, densified by length (32–128 points), with a
 * straight-line fallback when turf can't build the arc (e.g. antipodal points).
 */
function greatCircleLine(a: Coordinate, b: Coordinate): GeoJSON.Feature {
  const npoints = Math.min(128, Math.max(32, Math.round(distance(a, b) / 100)));
  try {
    return turf.greatCircle(turf.point([a.lng, a.lat]), turf.point([b.lng, b.lat]), { npoints });
  } catch {
    return turf.lineString([
      [a.lng, a.lat],
      [b.lng, b.lat],
    ]);
  }
}

/**
 * Count how many of `regions` a great-circle line between two points crosses.
 * The path is densified so the count follows the true geodesic, and each region
 * is bbox-prefiltered before the polygon intersection test.
 */
export function countRegionsTouched(a: Coordinate, b: Coordinate, regions: { feature: GeoJSON.Feature; bbox: [number, number, number, number] }[]): number {
  if (regions.length === 0) return 0;
  const line = greatCircleLine(a, b);
  const lineBbox = turf.bbox(line);
  let count = 0;
  for (const region of regions) {
    if (!bboxesOverlap(lineBbox, region.bbox)) continue;
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      if (turf.booleanIntersects(line as any, region.feature as any)) count++;
    } catch {
      /* skip a degenerate polygon */
    }
  }
  return count;
}

/** Great-circle km of the line a→b that lie over (inside) any of the regions. */
export function lengthOverRegions(a: Coordinate, b: Coordinate, regions: { feature: GeoJSON.Feature; bbox: [number, number, number, number] }[]): number {
  const total = distance(a, b);
  if (regions.length === 0 || total === 0) return 0;
  const npoints = Math.min(256, Math.max(32, Math.round(total / 50)));
  let coords: number[][];
  try {
    const gc = turf.greatCircle(turf.point([a.lng, a.lat]), turf.point([b.lng, b.lat]), { npoints });
    const g = gc.geometry as GeoJSON.LineString | GeoJSON.MultiLineString;
    coords = g.type === 'MultiLineString' ? (g.coordinates as number[][][]).flat() : (g.coordinates as number[][]);
  } catch {
    coords = [
      [a.lng, a.lat],
      [b.lng, b.lat],
    ];
  }
  const overLand = (lng: number, lat: number) =>
    regions.some((r) => {
      const [minLng, minLat, maxLng, maxLat] = r.bbox;
      if (lat < minLat || lat > maxLat || lng < minLng || lng > maxLng) return false;
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return turf.booleanPointInPolygon(turf.point([lng, lat]), r.feature as any);
      } catch {
        return false;
      }
    });
  let km = 0;
  for (let i = 0; i < coords.length - 1; i++) {
    const [lng1, lat1] = coords[i];
    const [lng2, lat2] = coords[i + 1];
    if (overLand((lng1 + lng2) / 2, (lat1 + lat2) / 2)) {
      km += distance({ lat: lat1, lng: lng1 }, { lat: lat2, lng: lng2 });
    }
  }
  return km;
}

/**
 * Does the great-circle line a→b stay inside the regions for its whole length?
 * Densifies the geodesic the same way as `lengthOverRegions` and bails as soon
 * as a segment midpoint falls outside every region — so a water-crossing line is
 * rejected fast. The densification resolution bounds how thin a strait this can
 * catch (a narrow channel between two segment midpoints can be missed).
 */
export function lineStaysWithinRegions(a: Coordinate, b: Coordinate, regions: { feature: GeoJSON.Feature; bbox: [number, number, number, number] }[]): boolean {
  const total = distance(a, b);
  // No regions to measure against, or a degenerate line → nothing to enforce.
  if (regions.length === 0 || total === 0) return true;
  const npoints = Math.min(256, Math.max(32, Math.round(total / 50)));
  let coords: number[][];
  try {
    const gc = turf.greatCircle(turf.point([a.lng, a.lat]), turf.point([b.lng, b.lat]), { npoints });
    const g = gc.geometry as GeoJSON.LineString | GeoJSON.MultiLineString;
    coords = g.type === 'MultiLineString' ? (g.coordinates as number[][][]).flat() : (g.coordinates as number[][]);
  } catch {
    coords = [
      [a.lng, a.lat],
      [b.lng, b.lat],
    ];
  }
  const inside = (lng: number, lat: number) =>
    regions.some((r) => {
      const [minLng, minLat, maxLng, maxLat] = r.bbox;
      if (lat < minLat || lat > maxLat || lng < minLng || lng > maxLng) return false;
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return turf.booleanPointInPolygon(turf.point([lng, lat]), r.feature as any);
      } catch {
        return false;
      }
    });
  for (let i = 0; i < coords.length - 1; i++) {
    const [lng1, lat1] = coords[i];
    const [lng2, lat2] = coords[i + 1];
    if (!inside((lng1 + lng2) / 2, (lat1 + lat2) / 2)) return false;
  }
  return true;
}

/** A placed line plus its great-circle geometry, kept so later lines can be
 *  tested for crossings against it. */
interface PlacedLine {
  a: Coordinate;
  b: Coordinate;
  feature: GeoJSON.Feature;
  bbox: [number, number, number, number];
}

/** Build the crossing-test record for the line a→b. */
function makePlacedLine(a: Coordinate, b: Coordinate): PlacedLine {
  const feature = greatCircleLine(a, b);
  return { a, b, feature, bbox: turf.bbox(feature) as [number, number, number, number] };
}

/**
 * Does `pl` cross any already-placed line? Intersections that sit on a shared
 * endpoint are treated as mere touching and ignored, so fixed/pairs lines that
 * fan out from a common anchor aren't rejected — only genuine interior crossings
 * count. Each pair is bbox-prefiltered before the (costlier) intersection test.
 */
function lineCrosses(pl: PlacedLine, placed: PlacedLine[]): boolean {
  const EPS_KM = 1; // an intersection this close to an endpoint counts as touching
  for (const other of placed) {
    if (!bboxesOverlap(pl.bbox, other.bbox)) continue;
    let hits: GeoJSON.Feature<GeoJSON.Point>[];
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      hits = turf.lineIntersect(pl.feature as any, other.feature as any).features;
    } catch {
      continue;
    }
    if (hits.length === 0) continue;
    const ends = [pl.a, pl.b, other.a, other.b];
    for (const h of hits) {
      const [lng, lat] = h.geometry.coordinates;
      if (!ends.some((e) => distance(e, { lat, lng }) < EPS_KM)) return true;
    }
  }
  return false;
}

/**
 * Generate a full round of targets per the settings. In line mode each target
 * gets two independent endpoints from the same area. Separation and region-touch
 * constraints are enforced between/within the generated targets.
 */
/**
 * Everything a generation run needs that's invariant across attempts: the
 * resolved/weighted draw context, the region set for line constraints, and the
 * numeric constraint scalars. Build it ONCE with `prepareGeneration`, then call
 * `sampleTargetSet` as many times as you like — this is what lets the rig try
 * hundreds of target sets without re-resolving areas + weights every time.
 */
export interface GenerationContext {
  draw: DrawContext;
  /** Regions for the line "regions touched" / "length over land" checks. */
  touchRegions: SamplableArea[];
  targetMode: GenTargetMode;
  count: number;
  minSep: number;
  maxSep: number;
  minLen: number;
  maxLen: number;
  circleRadius: number;
  midpointLine: boolean;
  /** Which line-anchoring strategy is active (line mode only). */
  lineMode: GenLineAnchor;
  /** Fixed geographic points for 'fixed'/'pairs'/'intersect' anchoring (validated, in-range). */
  anchorPoints: Coordinate[];
  /** 'intersect' anchoring: how many anchor points each line passes through. */
  intersectPer: 1 | 2;
  minTouch: number;
  maxTouch: number;
  minLand: number;
  wantRegionTouch: boolean;
  wantLand: boolean;
  /** Reject lines whose path leaves the regions (e.g. cross water). */
  wantWithin: boolean;
  /** Reject a line that crosses any already-placed line in the set. */
  noCross: boolean;
  /** Allowed-length ring for the far end (endpoints/fixed, v2) — null = draw freely. */
  band: LengthBand | null;
  /**
   * OpenStreetMap draws: the maps, and what a sampled point must be when its
   * precise coastline is checked at the end (true land, false sea; null: no
   * check — the whole world, or a bias rather than a rule).
   */
  osm?: OsmSampling;
  pointsOnLand: boolean | null;
  /** The unit for the distances in an error's words (default km). */
  unit?: DistanceUnit;
}

/** Options shared by the generation entry points. */
export interface GenerationOptions {
  /** Deterministic randomness source (Fair Draw). Defaults to `Math.random`. */
  rng?: Rng;
  /**
   * Pinned algorithm id (Fair Draw contracts pass their committed `algo`).
   * 'tpg-gen.v1' replays the original pure-rejection sampling, 'tpg-gen.v2'
   * the density-thinned ring sampling; anything else — including interactive
   * use — gets the current algorithm (v3 stratified ring sampling).
   */
  algo?: string;
  /** The map for countries and land: OpenStreetMap unless Fair Draw pins Natural Earth. */
  dataset?: GenDataset;
  /** The unit for the distances in an error's words (default km). The settings are in km whatever it is. */
  unit?: DistanceUnit;
}

/** A distance in an error's words: as it's set, in km, or converted to one decimal. */
function inWords(km: number, unit: DistanceUnit = 'km'): string {
  const value = unit === 'km' ? km : Math.round(convertDistance(km, { unit }) * 10) / 10;
  return `${value} ${getDistanceUnitLabel({ unit })}`;
}

/** Resolve areas, weights, masks and constraints once — the heavy setup. */
export async function prepareGeneration(settings: GenerationSettings, opts: GenerationOptions = {}): Promise<GenerationContext> {
  const rng: Rng = opts.rng ?? Math.random;
  const dataset = opts.dataset ?? 'openstreetmap';
  const resolved = await resolveAreas(settings, dataset, opts.algo);

  // Compile the draw masks up front: the include bbox feeds region weighting so
  // each region is weighted by its area *inside* the zone, not its full area.
  const { includes, excludes, softs } = compileMasks(settings.exclusions);
  const includeBbox = includes.length > 0 ? unionBbox(includes.map((m) => m.bbox)) : null;
  const carriedZones = (settings.exclusions ?? []).filter((z) => z.enabled && z.source === 'carryOver').length;

  // Active regions + per-region weights (selection weights for 'inside',
  // bias weights for 'all', reject set for 'outside').
  let regions: SamplableArea[] = [];
  let weights: number[] = [];
  let totalWeight = 0;
  let densities: number[] = [];
  let maxDensity = 0;
  let biasWeights: number[] = [];
  let maxBias = 1;
  let oceanWeight = 1;
  if (resolved.regions && resolved.scope === 'inside') {
    const weighted = computeRegionWeights(resolved.regions, settings);
    if (weighted.length === 0) {
      throw new Error('Every region is excluded — include at least one to sample from.');
    }
    const mode: SamplingMode = settings.samplingMode ?? 'area';
    const stratified = opts.algo !== GEN_ALGO_V1 && opts.algo !== GEN_ALGO_V2;
    // Drop regions that don't reach the include zone so they're never picked.
    const resolvedByKey = new Map(resolved.regions.map((r) => [r.key, r]));
    const usable = weighted
      .map((w) => {
        const from = resolvedByKey.get(w.key);
        const area: SamplableArea = { key: w.key, feature: w.feature, bbox: w.bbox, contains: from?.contains, osmParts: from?.osmParts, areaM2: from?.areaM2 };
        if (stratified) {
          // v3: sample part-by-part (each polygon under its own tight bbox)
          // and weight by the Σ of PART bboxes. Weighting by the hull bbox
          // made region-equal explode on scattered archipelagos — US Minor
          // Outlying Islands is 28 km² of land under a Pacific-wide hull, a
          // bbox/area ratio of ~4×10⁶ that hogged nearly all pick weight and
          // then could never be hit.
          const parts = area.osmParts ? osmParts(area, includeBbox) : decomposeParts(w.feature, includeBbox);
          const partsBbA = parts.reduce((s, p) => s + p.bbA, 0);
          if (parts.length === 0 || partsBbA <= 0) return { area, weight: 0, density: 0 };
          area.parts = parts;
          area.partsBbA = partsBbA;
          let weight = 0;
          if (mode === 'area') {
            weight = partsBbA * w.weight; // realized ∝ polygon area × mult
          } else {
            const polyA = area.areaM2 ?? featureAreaM2(w.feature);
            weight = polyA > 0 ? (w.weight * partsBbA) / polyA : 0; // realized ∝ mult
          }
          return { area, weight, density: partsBbA > 0 ? weight / partsBbA : 0 };
        }
        const weight = selectionWeight(area, mode, w.weight, includeBbox);
        // drawPoint samples a picked region uniformly over this bbox — the
        // region's realized per-m² density, needed by the ring sampler.
        const effBbox = includeBbox ? intersectBbox(w.bbox, includeBbox) : w.bbox;
        const density = weight > 0 && effBbox ? weight / bboxAreaM2(effBbox) : 0;
        return { area, weight, density };
      })
      .filter((x) => x.weight > 0);
    if (usable.length === 0) {
      throw new Error(
        includeBbox
          ? 'No selected region overlaps your include zone — widen the zone or change the selection.'
          : 'The selected regions have no usable surface to sample (check weights / polygons).',
      );
    }
    regions = usable.map((x) => x.area);
    weights = usable.map((x) => x.weight);
    totalWeight = weights.reduce((sum, w) => sum + w, 0);
    densities = usable.map((x) => x.density);
    maxDensity = Math.max(...densities, 0);
  } else if (resolved.regions && resolved.scope === 'all') {
    // Sample everywhere; the regions just bias the distribution by their weight.
    const weighted = computeRegionWeights(resolved.regions, settings);
    const resolvedByKey = new Map(resolved.regions.map((r) => [r.key, r]));
    regions = weighted.map((w) => ({ key: w.key, feature: w.feature, bbox: w.bbox, contains: resolvedByKey.get(w.key)?.contains }));
    biasWeights = weighted.map((w) => w.weight);
    maxBias = biasWeights.length ? Math.max(...biasWeights) : 1;
    if (maxBias <= 0) maxBias = 1;
    oceanWeight = biasWeights.length ? Math.min(...biasWeights) : 1;
  } else if (resolved.regions) {
    regions = resolved.regions; // 'outside' reject set
  }

  const draw: DrawContext = {
    resolved,
    regions,
    weights,
    totalWeight,
    densities,
    maxDensity,
    biasWeights,
    maxBias,
    oceanWeight,
    includes,
    includeBbox,
    excludes,
    softs,
    carriedZones,
    rng,
    // v1/v2 contracts must replay their exact rng sequences; everything else
    // (including interactive use) gets the v3 stratified banded far end.
    bandStratified: opts.algo !== GEN_ALGO_V1 && opts.algo !== GEN_ALGO_V2,
  };

  // Region set used for the line "regions touched" + "length over land" constraints.
  const minTouch = Math.max(0, Math.floor(settings.minRegionsTouched ?? 0));
  const maxTouch = Math.max(0, Math.floor(settings.maxRegionsTouched ?? 0));
  const minLand = Math.max(0, settings.minLineLandKm ?? 0);
  const wantRegionTouch = settings.targetMode === 'line' && (minTouch > 0 || maxTouch > 0);
  const wantLand = settings.targetMode === 'line' && minLand > 0;
  const wantWithin = settings.targetMode === 'line' && !!settings.lineKeepWithinRegions;
  const noCross = settings.targetMode === 'line' && !!settings.lineNoIntersect;
  let touchRegions: SamplableArea[] = [];
  if (wantRegionTouch || wantLand || wantWithin) {
    // Line rules measure against the country shapes (turf on `feature`; for
    // OpenStreetMap, each country's light land shape — a few km, no islets
    // under 50 km²: fine at line scale).
    const shapes = (): SamplableArea[] => regions.map((r) => ({ key: r.key, feature: r.feature, bbox: r.bbox }));
    touchRegions =
      resolved.regions && resolved.scope === 'inside'
        ? resolved.osm
          ? shapes()
          : regions
        : (dataset === 'openstreetmap'
            ? (await (await import('./osm-sampling')).loadOsmSampling()).areas
            : await loadNaturalEarthAreas(naturalEarthOrder(opts.algo))
          ).map(toArea); // world / outside / all → countries
  }

  const lineMode: GenLineAnchor = settings.targetMode === 'line' ? (settings.lineAnchor ?? 'endpoints') : 'endpoints';
  const anchorPoints: Coordinate[] = (settings.lineAnchorPoints ?? [])
    .filter((p) => isValidCoordinate(p.lat, p.lng))
    .map((p) => ({ lat: p.lat, lng: normalizeLng(p.lng) }));

  // An inverted or unreachable length range is an impossible filter everywhere
  // except midpoint mode (which deliberately swaps the bounds) — fail fast with
  // the real fix instead of burning 4000 attempts and blaming "the constraints".
  const minLenRaw = Math.max(0, settings.minLineLengthKm ?? 0);
  const maxLenRaw = Math.max(0, settings.maxLineLengthKm ?? 0);
  // Wrapped (past-the-antipode) lines exist only where the ring sampler does:
  // endpoints/fixed draws on the current algorithm. v1 and pairs mode measure
  // short arcs, so the antipodal distance stays their hard ceiling.
  const bandable = settings.targetMode === 'line' && (lineMode === 'endpoints' || lineMode === 'fixed');
  const wrapCapable = bandable && opts.algo !== GEN_ALGO_V1;
  if (settings.targetMode === 'line' && lineMode !== 'midpoint') {
    if (minLenRaw > 0 && maxLenRaw > 0 && minLenRaw > maxLenRaw) {
      throw new Error(
        `The minimum line length (${inWords(minLenRaw, opts.unit)}) is above the maximum (${inWords(maxLenRaw, opts.unit)}) — swap or loosen them.`,
      );
    }
    if (!wrapCapable && minLenRaw >= MAX_SHORT_LINE_KM) {
      throw new Error(
        `The minimum line length (${inWords(minLenRaw, opts.unit)}) is at or beyond the antipodal maximum ` +
          `(~${inWords(Math.floor(MAX_SHORT_LINE_KM), opts.unit)}) — no two points on Earth are that far apart.`,
      );
    }
    if (wrapCapable && minLenRaw >= MAX_LINE_KM) {
      throw new Error(
        `The minimum line length (${inWords(minLenRaw, opts.unit)}) is at or beyond Earth's full circumference ` +
          `(~${inWords(Math.floor(MAX_LINE_KM), opts.unit)}) — even a fully wrapped line can't be that long.`,
      );
    }
  }

  // Length-banded endpoints/fixed draws sample the far end directly on the
  // allowed distance ring (v2) — a blind draw can't hit a tight band like
  // 19999–20000 km. Lengths past the antipode wrap the long way round. A range
  // with no explicit maximum keeps the classic short-arc ceiling unless the
  // minimum itself demands wrapping. v1 contracts must replay pure rejection
  // sampling, so the ring sampler is gated on the pinned algorithm id.
  let band: LengthBand | null = null;
  if (wrapCapable && (minLenRaw > 0 || maxLenRaw > 0)) {
    const thetaMin = minLenRaw / EARTH_R_KM;
    let thetaMax = maxLenRaw > 0 ? maxLenRaw / EARTH_R_KM : thetaMin >= Math.PI ? WRAP_MAX_RAD : Math.PI;
    thetaMax = Math.min(thetaMax, WRAP_MAX_RAD);
    // An exact length (min == max) is a zero-width band — give it a hair of
    // width so a piece exists; the draw is still the requested length ± dust.
    if (thetaMax - thetaMin < 1e-9) thetaMax = thetaMin + 1e-9;
    const pieces: BandPiece[] = [];
    const a1 = Math.min(thetaMin, Math.PI);
    const b1 = Math.min(thetaMax, Math.PI);
    if (b1 > a1) pieces.push({ lo: Math.cos(b1), hi: Math.cos(a1), weight: Math.cos(a1) - Math.cos(b1), wrap: false });
    const a2 = Math.max(thetaMin, Math.PI);
    const b2 = thetaMax;
    if (b2 > a2) pieces.push({ lo: Math.cos(a2), hi: Math.cos(b2), weight: Math.cos(b2) - Math.cos(a2), wrap: true });
    if (pieces.length > 0) band = { pieces };
  }

  // A small selection (a country or a few) gets its precise coastline up front,
  // so the sampler's land test is exact there; bigger ones use the coarse
  // coastline and generateTargets re-checks the finished draw.
  if (resolved.osm && resolved.scope === 'inside' && settings.area === 'countries') {
    const boxes = regions.flatMap((r) => (r.parts ?? []).map((p) => p.bbox));
    await resolved.osm.preload(boxes, 40);
  }
  const pointsOnLand = !resolved.osm ? null : resolved.scope === 'inside' ? true : resolved.scope === 'outside' ? false : null;

  return {
    osm: resolved.osm,
    pointsOnLand,
    unit: opts.unit,
    draw,
    touchRegions,
    targetMode: settings.targetMode,
    count: Math.max(1, Math.min(100, Math.floor(settings.targetCount))),
    minSep: Math.max(0, settings.minSeparationKm),
    maxSep: Math.max(0, settings.maxSeparationKm ?? 0),
    minLen: Math.max(0, settings.minLineLengthKm ?? 0),
    maxLen: Math.max(0, settings.maxLineLengthKm ?? 0),
    circleRadius: Math.max(0, settings.circleRadiusKm ?? 500),
    midpointLine: lineMode === 'midpoint',
    lineMode,
    anchorPoints,
    intersectPer: settings.lineIntersectCount === 2 ? 2 : 1,
    minTouch,
    maxTouch,
    minLand,
    wantRegionTouch,
    wantLand,
    wantWithin,
    noCross,
    band,
  };
}

/** Why one placement attempt was rejected — tallied so an exhausted draw can
 *  name the constraint that actually killed it instead of a generic shrug. */
type RejectReason = 'separation' | 'leash' | 'too-short' | 'too-long' | 'area' | 'out-of-bounds' | 'region-span' | 'land-length' | 'crossing';

/**
 * How many regions the whole path a→(via→)b touches — a region crossed by
 * either half of a wrapped line counts once, never twice.
 */
function regionsTouchedByPath(
  a: Coordinate,
  b: Coordinate,
  via: Coordinate | undefined,
  regions: { feature: GeoJSON.Feature; bbox: [number, number, number, number] }[],
): number {
  if (regions.length === 0) return 0;
  if (!via) return countRegionsTouched(a, b, regions);
  const halves = [greatCircleLine(a, via), greatCircleLine(via, b)].map((line) => ({ line, bbox: turf.bbox(line) }));
  let count = 0;
  for (const region of regions) {
    for (const h of halves) {
      if (!bboxesOverlap(h.bbox, region.bbox)) continue;
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        if (turf.booleanIntersects(h.line as any, region.feature as any)) {
          count++;
          break;
        }
      } catch {
        /* skip a degenerate polygon */
      }
    }
  }
  return count;
}

/** Line constraint check (stay within regions + regions touched + length over
 *  land), following the full path — both halves for a wrapped line (`via` =
 *  the path midpoint). Returns the reason the line fails, or null when fine. */
function lineReject(gen: GenerationContext, a: Coordinate, b: Coordinate, via?: Coordinate): RejectReason | null {
  // Cheapest rejection first: a water-crossing line bails on its first offshore segment.
  if (gen.wantWithin) {
    const within = via
      ? lineStaysWithinRegions(a, via, gen.touchRegions) && lineStaysWithinRegions(via, b, gen.touchRegions)
      : lineStaysWithinRegions(a, b, gen.touchRegions);
    if (!within) return 'out-of-bounds';
  }
  if (gen.wantRegionTouch) {
    const touched = regionsTouchedByPath(a, b, via, gen.touchRegions);
    if (gen.minTouch > 0 && touched < gen.minTouch) return 'region-span';
    if (gen.maxTouch > 0 && touched > gen.maxTouch) return 'region-span';
  }
  if (gen.wantLand) {
    const km = via ? lengthOverRegions(a, via, gen.touchRegions) + lengthOverRegions(via, b, gen.touchRegions) : lengthOverRegions(a, b, gen.touchRegions);
    if (km < gen.minLand) return 'land-length';
  }
  return null;
}

/** Host-facing description of the constraint behind a RejectReason. */
function rejectHint(gen: GenerationContext, reason: RejectReason): string {
  switch (reason) {
    case 'separation':
      return `the ≥ ${inWords(gen.minSep, gen.unit)} separation between targets`;
    case 'leash':
      return `the ≤ ${inWords(gen.maxSep, gen.unit)} "stay near a neighbor" leash`;
    case 'too-short':
      return `the ${inWords(gen.minLen, gen.unit)} minimum line length${gen.lineMode === 'fixed' ? ' (measured from the fixed anchor)' : ''}`;
    case 'too-long':
      return `the ${inWords(gen.maxLen, gen.unit)} maximum line length${
        gen.lineMode === 'fixed'
          ? ' (measured from the fixed anchor — can the sampled area reach it?)'
          : gen.lineMode === 'intersect'
            ? ' (the sampled end plus the continuation past the anchor must fit inside it)'
            : ''
      }`;
    case 'area':
      return 'finding a far end inside the area at the allowed lengths — the length range may only reach outside the sampled area';
    case 'out-of-bounds':
      return `"keep lines within the boundaries"${gen.lineMode === 'fixed' || gen.lineMode === 'intersect' ? ' (is a fixed anchor outside the area?)' : ''}`;
    case 'region-span':
      return 'the regions-touched range';
    case 'land-length':
      return `the ≥ ${inWords(gen.minLand, gen.unit)} over land requirement`;
    case 'crossing':
      return '"no lines may intersect"';
  }
}

/**
 * Place one target honoring separation + line/circle constraints. `anchors`
 * holds the points already placed this set (endpoints, circle centers, or
 * midpoints) so separation is measured against them.
 */
function sampleOneTarget(
  gen: GenerationContext,
  anchors: Coordinate[],
  fixedAnchor?: Coordinate,
  placedLines: PlacedLine[] = [],
): { made: GeneratedTarget[]; anchors: Coordinate[]; lines: PlacedLine[] } {
  // Tally why attempts die, so an exhausted draw can name the actual culprit.
  const rejects = new Map<RejectReason, number>();
  const reject = (r: RejectReason) => {
    rejects.set(r, (rejects.get(r) ?? 0) + 1);
  };
  // Separation checks applied to a sampled anchor/end (shared by every branch).
  const sepBad = (c: Coordinate): boolean => {
    if (gen.minSep > 0 && anchors.some((a) => distance(a, c) < gen.minSep)) {
      reject('separation');
      return true;
    }
    // "Stay near a neighbor": within maxSep of at least one already-placed anchor.
    if (gen.maxSep > 0 && anchors.length > 0 && !anchors.some((a) => distance(a, c) <= gen.maxSep)) {
      reject('leash');
      return true;
    }
    return false;
  };

  // Emit one line — a wrapped line (drawn past the antipode) becomes two
  // chained segments through the path midpoint `via`, an EXACT decomposition
  // of the long arc that every consumer (scoring, maps, exports) already
  // understands. Crossing checks skip the sibling half (one line can't cross
  // itself; complementary arcs of one great circle only graze numerically).
  const emitLine = (
    a: Coordinate,
    end: Coordinate,
    via: Coordinate | undefined,
    sepAnchors: Coordinate[],
  ): { made: GeneratedTarget[]; anchors: Coordinate[]; lines: PlacedLine[] } | null => {
    const segs = gen.noCross ? (via ? [makePlacedLine(a, via), makePlacedLine(via, end)] : [makePlacedLine(a, end)]) : [];
    if (segs.some((s) => lineCrosses(s, placedLines))) {
      reject('crossing');
      return null;
    }
    const made: GeneratedTarget[] = via
      ? [
          { coord: a, lineEnd: via },
          { coord: via, lineEnd: end },
        ]
      : [{ coord: a, lineEnd: end }];
    return { made, anchors: sepAnchors, lines: segs };
  };

  for (let attempt = 0; attempt < MAX_CONSTRAINT_ATTEMPTS; attempt++) {
    if (gen.lineMode === 'fixed' && fixedAnchor) {
      // One end is the fixed anchor; the free end is sampled — directly on the
      // allowed-length ring when a length range is set (see drawAnnulusPoint).
      // Separation is measured on the free end (the anchor is shared).
      let p: Coordinate;
      let via: Coordinate | undefined;
      if (gen.band) {
        const drawn = drawAnnulusPoint(gen.draw, fixedAnchor, gen.band);
        if (!drawn) {
          reject('area');
          continue;
        }
        p = drawn.end;
        via = drawn.mid;
      } else {
        p = drawPoint(gen.draw);
      }
      if (sepBad(p)) continue;
      if (!gen.band) {
        // Unbanded draws filter by length; banded ones are built in-range.
        const len = distance(fixedAnchor, p);
        if (gen.minLen > 0 && len < gen.minLen) {
          reject('too-short');
          continue;
        }
        if (gen.maxLen > 0 && len > gen.maxLen) {
          reject('too-long');
          continue;
        }
      }
      const bad = lineReject(gen, fixedAnchor, p, via);
      if (bad) {
        reject(bad);
        continue;
      }
      const out = emitLine(fixedAnchor, p, via, [p]);
      if (out) return out;
      continue;
    }

    if (gen.lineMode === 'intersect' && fixedAnchor) {
      // The anchor is INTERIOR: one end is sampled in the area, the other is
      // the exact great-circle continuation past the anchor, sized so the
      // total length honors the length range. Separation is measured on both
      // ends (the anchor is shared, like 'fixed').
      const near = drawPoint(gen.draw);
      if (sepBad(near)) continue;
      const core = distance(near, fixedAnchor);
      // On top of the anchor — the line's direction is undefined; redraw.
      if (core < MIN_INTERSECT_OVERSHOOT_KM) continue;
      const total = pickIntersectLength(gen, core, 1);
      if (total === null) {
        reject('too-long');
        continue;
      }
      const far = sphericalDestination(fixedAnchor, total - core, sphericalBearing(fixedAnchor, near) + 180);
      if (gen.minSep > 0 && anchors.some((a) => distance(a, far) < gen.minSep)) {
        reject('separation');
        continue;
      }
      const bad = lineReject(gen, near, far);
      if (bad) {
        reject(bad);
        continue;
      }
      const out = emitLine(near, far, undefined, [near, far]);
      if (out) return out;
      continue;
    }

    const p = drawPoint(gen.draw);
    if (sepBad(p)) continue;

    if (gen.midpointLine) {
      // The midpoint is the source of truth; derive the ends from a length + a
      // random direction. Region constraints apply to the resulting line.
      const len = pickLineLength(gen.minLen, gen.maxLen, gen.draw.rng);
      const bearing = gen.draw.rng() * 360;
      const half = len / 2;
      const origin = turf.point([p.lng, p.lat]);
      const a = turf.destination(origin, half, bearing, { units: 'kilometers' });
      const b = turf.destination(origin, half, bearing - 180, { units: 'kilometers' });
      // turf.destination can return longitudes outside ±180 when the line reaches
      // across the antimeridian; normalize so the coords survive the store's
      // parse/validate round-trip (an out-of-range lng is rejected → lineEnd lost
      // → the line collapses to a point).
      const coord: Coordinate = { lat: a.geometry.coordinates[1], lng: normalizeLng(a.geometry.coordinates[0]) };
      const lineEnd: Coordinate = { lat: b.geometry.coordinates[1], lng: normalizeLng(b.geometry.coordinates[0]) };
      const bad = lineReject(gen, coord, lineEnd);
      if (bad) {
        reject(bad);
        continue;
      }
      const line = gen.noCross ? makePlacedLine(coord, lineEnd) : undefined;
      if (line && lineCrosses(line, placedLines)) {
        reject('crossing');
        continue;
      }
      // Separation is between midpoints.
      return { made: [{ coord, lineEnd }], anchors: [p], lines: line ? [line] : [] };
    } else if (gen.targetMode === 'line') {
      // Far end: on the allowed-length ring around `p` when a range is set.
      let lineEnd: Coordinate;
      let via: Coordinate | undefined;
      if (gen.band) {
        const drawn = drawAnnulusPoint(gen.draw, p, gen.band);
        if (!drawn) {
          reject('area');
          continue;
        }
        lineEnd = drawn.end;
        via = drawn.mid;
      } else {
        lineEnd = drawPoint(gen.draw);
        const len = distance(p, lineEnd);
        if (gen.minLen > 0 && len < gen.minLen) {
          reject('too-short');
          continue;
        }
        if (gen.maxLen > 0 && len > gen.maxLen) {
          reject('too-long');
          continue;
        }
      }
      // Both ends must clear the min-separation radius from every other line's
      // ends — `p` was checked at the top of the loop, now check the far end.
      if (gen.minSep > 0 && anchors.some((a) => distance(a, lineEnd) < gen.minSep)) {
        reject('separation');
        continue;
      }
      const bad = lineReject(gen, p, lineEnd, via);
      if (bad) {
        reject(bad);
        continue;
      }
      const out = emitLine(p, lineEnd, via, [p, lineEnd]);
      if (out) return out;
      continue;
    } else if (gen.targetMode === 'circle') {
      return { made: [{ coord: p, radius: gen.circleRadius }], anchors: [p], lines: [] };
    } else {
      return { made: [{ coord: p }], anchors: [p], lines: [] };
    }
  }

  // Name the constraint that killed the most attempts — "loosen everything" is
  // useless when one rule (say, a max length no point in the area can reach
  // from a fixed anchor) rejected 100% of the draw.
  const top = [...rejects.entries()].sort((a, b) => b[1] - a[1])[0];
  const detail = top ? ` ${Math.round((top[1] / MAX_CONSTRAINT_ATTEMPTS) * 100)}% of attempts failed ${rejectHint(gen, top[0])}.` : '';
  throw new Error(
    `Couldn't place ${gen.count} target${gen.count === 1 ? '' : 's'} under the current constraints.${detail}` +
      ' Loosen that (or lower the count) and try again.',
  );
}

/** The anchor a given target index uses ('fixed' end, or 'intersect' through
 *  one point), round-robin over the anchor set. */
function fixedAnchorFor(gen: GenerationContext, index: number): Coordinate | undefined {
  const wantsAnchor = gen.lineMode === 'fixed' || (gen.lineMode === 'intersect' && gen.intersectPer === 1);
  if (!wantsAnchor || gen.anchorPoints.length === 0) return undefined;
  return gen.anchorPoints[index % gen.anchorPoints.length];
}

/** True when the line set is built combinatorially from the anchor set in one
 *  pass ('pairs', and 'intersect' through 2 points) — no per-target sampling
 *  loop, and no meaningful single-target swap for the rig's local search. */
function isCombinatorial(gen: GenerationContext): boolean {
  return gen.lineMode === 'pairs' || (gen.lineMode === 'intersect' && gen.intersectPer === 2);
}

/** Dispatch to the right combinatorial builder (guarded by isCombinatorial). */
function sampleCombinatorialSet(gen: GenerationContext): GeneratedTarget[] {
  return gen.lineMode === 'pairs' ? samplePairsSet(gen) : sampleIntersectPairsSet(gen);
}

/**
 * Build a 'pairs' line set: every line is a unique unordered pair of anchor
 * points. No sampling — we enumerate all pairs, drop those failing the length /
 * region constraints, shuffle, and take `count`. Throws if too few pairs fit.
 */
function samplePairsSet(gen: GenerationContext): GeneratedTarget[] {
  const pts = gen.anchorPoints;
  if (pts.length < 2) {
    throw new Error('Pairs mode needs at least 2 anchor points — add more, or switch the line anchor.');
  }
  const eligible: GeneratedTarget[] = [];
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      const a = pts[i];
      const b = pts[j];
      const len = distance(a, b);
      if (gen.minLen > 0 && len < gen.minLen) continue;
      if (gen.maxLen > 0 && len > gen.maxLen) continue;
      if (lineReject(gen, a, b)) continue;
      eligible.push({ coord: a, lineEnd: b });
    }
  }
  // Fisher–Yates shuffle so repeated runs vary which pairs are chosen.
  for (let i = eligible.length - 1; i > 0; i--) {
    const j = Math.floor(gen.draw.rng() * (i + 1));
    [eligible[i], eligible[j]] = [eligible[j], eligible[i]];
  }
  if (eligible.length < gen.count) {
    throw new Error(
      `Only ${eligible.length} unique line${eligible.length === 1 ? '' : 's'} fit the constraints between ` +
        `${pts.length} anchor points, but ${gen.count} were requested — add points, lower the count, ` +
        'or loosen the length/region constraints.',
    );
  }
  if (!gen.noCross) return eligible.slice(0, gen.count);
  // No-intersect: greedily accept shuffled pairs that don't cross an accepted one.
  const chosen: GeneratedTarget[] = [];
  const placed: PlacedLine[] = [];
  for (const e of eligible) {
    const pl = makePlacedLine(e.coord, e.lineEnd!);
    if (lineCrosses(pl, placed)) continue;
    chosen.push(e);
    placed.push(pl);
    if (chosen.length === gen.count) break;
  }
  if (chosen.length < gen.count) {
    throw new Error(
      `Only ${chosen.length} non-crossing line${chosen.length === 1 ? '' : 's'} fit between ` +
        `${pts.length} anchor points, but ${gen.count} were requested — add points, lower the count, ` +
        'or turn off "No lines may intersect".',
    );
  }
  return chosen;
}

/**
 * Build an 'intersect' ×2 line set: every line passes THROUGH a unique unordered
 * pair of anchor points, extending a random distance beyond each (a repeated
 * pair would ride the same great circle and overlap, so pairs are unique like
 * 'pairs' mode). Same shape as samplePairsSet — enumerate, shuffle, take
 * `count` — except each chosen pair gets a few extension draws to satisfy the
 * path constraints before it's skipped.
 */
function sampleIntersectPairsSet(gen: GenerationContext): GeneratedTarget[] {
  const pts = gen.anchorPoints;
  if (pts.length < 2) {
    throw new Error('Intersecting 2 points per line needs at least 2 anchor points — add more, or switch to 1 point per line.');
  }
  // Pairs whose anchored core can fit inside the length cap at all.
  const pairs: { a: Coordinate; b: Coordinate; core: number }[] = [];
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      const core = distance(pts[i], pts[j]);
      // Duplicate (or antipode-hugging) anchors give no usable direction / room.
      if (core < MIN_INTERSECT_OVERSHOOT_KM || core + 2 * MIN_INTERSECT_OVERSHOOT_KM > MAX_SHORT_LINE_KM - 1) continue;
      if (gen.maxLen > 0 && core + 2 * MIN_INTERSECT_OVERSHOOT_KM > gen.maxLen) continue;
      pairs.push({ a: pts[i], b: pts[j], core });
    }
  }
  // Fisher–Yates shuffle so repeated runs vary which pairs are chosen.
  for (let i = pairs.length - 1; i > 0; i--) {
    const j = Math.floor(gen.draw.rng() * (i + 1));
    [pairs[i], pairs[j]] = [pairs[j], pairs[i]];
  }
  const chosen: GeneratedTarget[] = [];
  const placed: PlacedLine[] = [];
  // Extension redraws per pair before giving up on it — the free variables are
  // just the total length and its split, so a few tries either fit or never will.
  const PER_PAIR_ATTEMPTS = 40;
  for (const pair of pairs) {
    for (let attempt = 0; attempt < PER_PAIR_ATTEMPTS; attempt++) {
      const total = pickIntersectLength(gen, pair.core, 2);
      if (total === null) break; // no extension fits the length range — redraws won't help
      // Split the slack randomly between the two sides, each ≥ the overshoot floor.
      const slack = total - pair.core;
      const e1 = MIN_INTERSECT_OVERSHOOT_KM + gen.draw.rng() * (slack - 2 * MIN_INTERSECT_OVERSHOOT_KM);
      const end1 = sphericalDestination(pair.a, e1, sphericalBearing(pair.a, pair.b) + 180);
      const end2 = sphericalDestination(pair.b, slack - e1, sphericalBearing(pair.b, pair.a) + 180);
      if (lineReject(gen, end1, end2)) continue;
      if (gen.noCross) {
        // Anchors are interior here, so lines sharing an anchor genuinely
        // cross at it — unlike 'pairs', where a shared anchor merely touches.
        const pl = makePlacedLine(end1, end2);
        if (lineCrosses(pl, placed)) continue;
        placed.push(pl);
      }
      chosen.push({ coord: end1, lineEnd: end2 });
      break;
    }
    if (chosen.length === gen.count) break;
  }
  if (chosen.length < gen.count) {
    throw new Error(
      `Only ${chosen.length} line${chosen.length === 1 ? '' : 's'} through ${pts.length} anchor points fit the ` +
        `constraints, but ${gen.count} were requested — add points, lower the count, or loosen the length/path rules.`,
    );
  }
  return chosen;
}

/**
 * Clamp an emitted target to 6 decimal places (~0.1 m) so the coordinate a
 * host displays, copies, and links (gmaps) is exactly the coordinate scored.
 * Only the RETURNED targets are rounded — sampling internals keep full
 * precision, so the draw order (and Fair Draw reproducibility) is unchanged.
 */
function clampTarget(t: GeneratedTarget): GeneratedTarget {
  return {
    ...t,
    coord: { lat: round6(t.coord.lat), lng: round6(t.coord.lng) },
    ...(t.lineEnd ? { lineEnd: { lat: round6(t.lineEnd.lat), lng: round6(t.lineEnd.lng) } } : {}),
  };
}

/**
 * Sample ONE fresh target that's valid alongside `keep` (honoring separation
 * against the kept anchors). Used by the rig's local search to swap out a single
 * target. Returns null if no valid placement was found.
 */
export function sampleReplacement(gen: GenerationContext, keep: GeneratedTarget[]): GeneratedTarget | null {
  // Combinatorial sets ('pairs', intersect ×2) are a fixed whole — there's no
  // meaningful single swap, so the rig falls back to full restarts.
  if (isCombinatorial(gen)) return null;
  const anchors: Coordinate[] = keep.flatMap((t) => {
    if (gen.midpointLine && t.lineEnd) {
      const m = turf.midpoint(turf.point([t.coord.lng, t.coord.lat]), turf.point([t.lineEnd.lng, t.lineEnd.lat]));
      return [{ lat: m.geometry.coordinates[1], lng: m.geometry.coordinates[0] }];
    }
    // Fixed lines separate on their free end; endpoints lines on both ends.
    if (gen.lineMode === 'fixed' && t.lineEnd) return [t.lineEnd];
    if (gen.targetMode === 'line' && t.lineEnd) return [t.coord, t.lineEnd];
    return [t.coord];
  });
  // A fixed/intersect-anchor replacement keeps variety by picking a random anchor.
  const fixedAnchor =
    (gen.lineMode === 'fixed' || gen.lineMode === 'intersect') && gen.anchorPoints.length
      ? gen.anchorPoints[Math.floor(gen.draw.rng() * gen.anchorPoints.length)]
      : undefined;
  // A wrap-capable band can emit a two-segment pair — no meaningful single
  // swap exists for that either, so the rig falls back to full restarts.
  if (gen.band?.pieces.some((p) => p.wrap)) return null;
  // The replacement must also not cross the lines we're keeping.
  const placedLines = gen.noCross ? keep.filter((t) => t.lineEnd).map((t) => makePlacedLine(t.coord, t.lineEnd!)) : [];
  try {
    return clampTarget(sampleOneTarget(gen, anchors, fixedAnchor, placedLines).made[0]);
  } catch {
    return null;
  }
}

/** Sample a full target set synchronously from a prepared context (the rig's hot path). */
export function sampleTargetSet(gen: GenerationContext): GeneratedTarget[] {
  if (isCombinatorial(gen)) return sampleCombinatorialSet(gen).map(clampTarget);
  const targets: GeneratedTarget[] = [];
  const anchors: Coordinate[] = [];
  const placedLines: PlacedLine[] = [];
  for (let i = 0; i < gen.count; i++) {
    const { made, anchors: placed, lines } = sampleOneTarget(gen, anchors, fixedAnchorFor(gen, i), placedLines);
    targets.push(...made);
    anchors.push(...placed);
    placedLines.push(...lines);
  }
  return targets.map(clampTarget);
}

/**
 * Sample a plain pool of points from a draw's distribution — same areas,
 * weights, masks and bias as the real generator, but with no per-target
 * constraints (count cap, separation, …). Used as the empirical "future
 * targets" distribution when rating players against a specific competition
 * (e.g. a Japan-only game rates coverage of Japan, not the whole world).
 *
 * Point sampling only: one drawPoint per pool entry. Line pools would need a
 * full constrained line draw per entry — far too slow at pool sizes.
 * Yields to the main thread every few hundred points so the UI stays live.
 */
export async function samplePointPool(settings: GenerationSettings, size: number, opts: GenerationOptions = {}): Promise<Coordinate[]> {
  const gen = await prepareGeneration({ ...settings, targetMode: 'point', targetCount: 1, minSeparationKm: 0, maxSeparationKm: 0 }, opts);
  const out: Coordinate[] = new Array(size);
  const YIELD_EVERY = 500;
  for (let i = 0; i < size; i++) {
    out[i] = drawPoint(gen.draw);
    if ((i + 1) % YIELD_EVERY === 0) await new Promise<void>((r) => setTimeout(r, 0));
  }
  return out;
}

/**
 * The points of a target that were drawn from the area (and so must be land,
 * or sea): fixed anchors and constructed ends aren't. Wrapped lines and
 * midpoint lines are left alone.
 */
function drawnPoints(gen: GenerationContext, t: GeneratedTarget): Coordinate[] {
  if (gen.targetMode !== 'line') return [t.coord];
  if (gen.midpointLine || gen.band?.pieces.some((p) => p.wrap) || !t.lineEnd) return [];
  if (gen.lineMode === 'endpoints') return [t.coord, t.lineEnd];
  if (gen.lineMode === 'fixed') return [t.lineEnd];
  if (gen.lineMode === 'intersect') return [t.coord];
  return [];
}

/**
 * OpenStreetMap draws over a big area sample against the coarse coastline
 * (the precise one is too big to load whole): check the finished targets
 * against the precise coastline, and redraw any that fail. Each round loads
 * only the tiles at the targets.
 */
async function preciseCheck(gen: GenerationContext, targets: GeneratedTarget[]): Promise<GeneratedTarget[]> {
  if (!gen.osm || gen.pointsOnLand === null || isCombinatorial(gen)) return targets;
  const out = targets.slice();
  for (let round = 0; round < 60; round++) {
    const points = out.flatMap((t) => drawnPoints(gen, t));
    if (points.length === 0) return out;
    const isLand = await gen.osm.precise(points);
    const bad = out.findIndex((t) =>
      drawnPoints(gen, t).some((c) => {
        const v = isLand(c);
        return v !== null && v !== gen.pointsOnLand;
      }),
    );
    if (bad < 0) return out;
    const replacement = sampleReplacement(
      gen,
      out.filter((_, i) => i !== bad),
    );
    if (!replacement) return out;
    out[bad] = replacement;
  }
  return out;
}

export async function generateTargets(
  settings: GenerationSettings,
  onProgress?: (done: number, total: number) => void,
  opts: GenerationOptions = {},
): Promise<GeneratedTarget[]> {
  const gen = await prepareGeneration(settings, opts);
  // 'pairs' / intersect ×2 are a single combinatorial build, not per-target sampling.
  if (isCombinatorial(gen)) {
    const set = sampleCombinatorialSet(gen).map(clampTarget);
    onProgress?.(set.length, set.length);
    return set;
  }
  const targets: GeneratedTarget[] = [];
  const anchors: Coordinate[] = [];
  const placedLines: PlacedLine[] = [];
  // Yield to the main thread between targets so the UI stays responsive and the
  // progress overlay updates — only when a progress callback is wired (tests run sync).
  const tick = onProgress ? () => new Promise<void>((r) => setTimeout(r, 0)) : null;
  for (let i = 0; i < gen.count; i++) {
    const { made, anchors: placed, lines } = sampleOneTarget(gen, anchors, fixedAnchorFor(gen, i), placedLines);
    targets.push(...made);
    anchors.push(...placed);
    placedLines.push(...lines);
    // Progress counts LINES, not emitted entries (a wrapped line is two).
    onProgress?.(i + 1, gen.count);
    if (tick) await tick();
  }
  return preciseCheck(gen, targets.map(clampTarget));
}
