/**
 * Area data for the Host generator: country polygons for "land" and
 * "countries" modes, plus parsing of user-supplied custom GeoJSON.
 *
 * Countries come from OpenStreetMap (countries.ts: loadCountryAreas), the
 * same maps the geocoder uses, so a target drawn in a country is labelled that
 * country. Fair Draw keeps the frozen Natural Earth 10m map, here
 * (loadNaturalEarthAreas): its proofs pin that file's bytes, and its offline
 * verifier bundles this module, so nothing here may pull in the map loaders.
 */

import * as turf from '@turf/turf';
import { getCountryName, countryCodeToFlag } from '@tpg-kit/geo';
import { distance } from '@tpg-kit/geo';
import type { Coordinate } from '@tpg-kit/base';
import type { CurveShape, ExclusionZone } from './types';

export interface CountryArea {
  /** Stable selection key — the ISO code when valid, otherwise the name. */
  key: string;
  code: string | null;
  name: string;
  flag: string;
  feature: GeoJSON.Feature;
  /** [minLng, minLat, maxLng, maxLat] — precomputed for fast sampling. */
  bbox: [number, number, number, number];
  /**
   * OpenStreetMap countries: the country map's features (territories.ts) this
   * country is made of, its own and every disputed area it claims. The
   * generator samples these. Absent on the Natural Earth set.
   */
  territories?: number[];
  /**
   * OpenStreetMap countries: land area, km² (the coarse coastline's, before
   * the shape was lightened: a small island's shape is a rough triangle).
   */
  landKm2?: number;
}

let countriesCache: CountryArea[] | null = null;
let neCache: CountryArea[] | null = null;
let neFile: CountryArea[] | null = null;
let nePromise: Promise<CountryArea[]> | null = null;

/**
 * Where the frozen Natural Earth 10m boundaries come from: a loader the app
 * installs (D31). The site fetches its copy of countries-10m.geojson (with
 * ?v=COUNTRIES_VERSION); the offline verifier reads the copy baked into its
 * file. Install it before the first draw. With none installed, a draw that
 * needs the boundaries fails, as when they couldn't be loaded.
 */
export type BoundariesLoader = () => Promise<GeoJSON.FeatureCollection>;
let boundariesLoader: BoundariesLoader | null = null;

export function setBoundariesLoader(load: BoundariesLoader | null): void {
  boundariesLoader = load;
}

/**
 * The OpenStreetMap country list lives in countries.ts (it needs the map
 * loaders, which Fair Draw's offline verifier must not bundle); it hands its
 * list here so name lookups (countriesLoaded) work without importing it.
 */
export function registerCountryAreas(list: CountryArea[]): void {
  countriesCache = list;
}

/** The OpenStreetMap country list, if countries.ts has loaded it (for name lookups). */
export function countriesLoaded(): CountryArea[] | null {
  return countriesCache;
}

/**
 * Selection keys from the Natural Earth days that aren't keys any more: areas
 * it had no ISO code for. Each maps to the country now holding it ([] drops a
 * key whose area is only reachable through its claimants, like the Spratlys).
 */
const LEGACY_KEYS: Record<string, string[]> = {
  Somaliland: ['SO'],
  'Northern Cyprus': ['CY'],
  'Cyprus U.N. Buffer Zone': ['CY'],
  Akrotiri: ['CY'],
  Dhekelia: ['CY'],
  'US Naval Base Guantanamo Bay': ['CU'],
  'Siachen Glacier': ['IN'],
  'Southern Patagonian Ice Field': ['AR', 'CL'],
  'Spratly Islands': [],
  'Scarborough Reef': [],
  'Bajo Nuevo Bank (Petrel Islands)': [],
  'Serranilla Bank': [],
};

/** A saved selection's keys, as today's keys. */
export function resolveCountryKeys(keys: readonly string[]): string[] {
  return [...new Set(keys.flatMap((k) => LEGACY_KEYS[k] ?? [k]))];
}

/**
 * True when generating with these settings must load the country boundaries —
 * sampling in land/water/countries, or line path rules that measure against
 * countries (when the dataset's own inside-regions don't apply).
 */
export function generationNeedsBoundaries(g: {
  area: string;
  targetMode?: string;
  minLineLandKm?: number;
  lineKeepWithinRegions?: boolean;
  minRegionsTouched?: number;
  maxRegionsTouched?: number;
  datasetScope?: string;
  sampleOutside?: boolean;
}): boolean {
  if (g.area === 'land' || g.area === 'water' || g.area === 'countries') return true;
  const lineRules =
    g.targetMode === 'line' && ((g.minLineLandKm ?? 0) > 0 || !!g.lineKeepWithinRegions || (g.minRegionsTouched ?? 0) > 0 || (g.maxRegionsTouched ?? 0) > 0);
  if (!lineRules) return false;
  const scope = g.datasetScope ?? (g.sampleOutside ? 'outside' : 'inside');
  return g.area === 'world' || scope !== 'inside';
}

function isPolygonal(feature: GeoJSON.Feature): boolean {
  const t = feature.geometry?.type;
  return t === 'Polygon' || t === 'MultiPolygon';
}

function normalizeFeature(feature: GeoJSON.Feature): CountryArea | null {
  if (!isPolygonal(feature)) return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const props: any = feature.properties ?? {};
  // Natural Earth uses iso_a2/admin; the local TPG dataset uses {c}.
  const rawCode = (props.c || props.iso_a2 || props.ISO_A2 || '').toUpperCase();
  const code = /^[A-Z]{2}$/.test(rawCode) ? rawCode : null;
  const name = (code ? getCountryName(code) : '') || props.name || props.admin || props.NAME || 'Unknown';
  return {
    key: code ?? name,
    code,
    name,
    flag: code ? countryCodeToFlag(code) : '🌍',
    feature,
    bbox: turf.bbox(feature) as [number, number, number, number],
  };
}

/**
 * How a draw orders the Natural Earth list; the order feeds the region pick.
 * - 'by-name' (tpg-gen.v1–v4): sorted by name under the default locale, as
 *   those contracts were drawn. It follows the machine's collation (cs, lt and
 *   others order the names differently: fairdraw's README, Known limits).
 * - 'file' (tpg-gen.v5 on): the file's own order, which the contract's
 *   dataset.countriesVersion pins byte for byte. No sort, no collation.
 */
export type NaturalEarthOrder = 'by-name' | 'file';

/**
 * The frozen Natural Earth 10m country list, in a draw's order (above): Fair
 * Draw draws and their verifier only — everything else uses loadCountryAreas.
 */
export function loadNaturalEarthAreas(order: NaturalEarthOrder = 'by-name'): Promise<CountryArea[]> {
  if (order === 'file') return loadNaturalEarthFile();
  if (neCache) return Promise.resolve(neCache);
  return loadNaturalEarthFile().then((areas) => (neCache ??= [...areas].sort((a, b) => a.name.localeCompare(b.name))));
}

/** The list in the file's order, loaded once (both orders share its areas). */
function loadNaturalEarthFile(): Promise<CountryArea[]> {
  if (neFile) return Promise.resolve(neFile);
  if (nePromise) return nePromise;

  nePromise = (async () => {
    if (!boundariesLoader) throw new Error('No country boundaries are installed (setBoundariesLoader).');
    const geojson = await boundariesLoader();
    const areas: CountryArea[] = [];
    for (const feature of geojson!.features ?? []) {
      const area = normalizeFeature(feature);
      if (area) areas.push(area);
    }
    neFile = areas;
    return areas;
  })();
  nePromise.catch(() => {
    nePromise = null;
  });

  return nePromise;
}

/**
 * Parse user-supplied GeoJSON text into polygon features. Accepts a
 * FeatureCollection, a single Feature, or a bare (Multi)Polygon geometry.
 * Throws with a readable message on anything else.
 */
export function parseCustomGeoJson(text: string): GeoJSON.Feature[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Not valid JSON — paste or upload a GeoJSON file.');
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const obj = parsed as any;

  let features: GeoJSON.Feature[] = [];
  if (obj?.type === 'FeatureCollection' && Array.isArray(obj.features)) {
    features = obj.features;
  } else if (obj?.type === 'Feature') {
    features = [obj];
  } else if (obj?.type === 'Polygon' || obj?.type === 'MultiPolygon') {
    features = [{ type: 'Feature', geometry: obj, properties: {} }];
  } else {
    throw new Error('Expected a FeatureCollection, Feature, or (Multi)Polygon.');
  }

  const polygons = features.filter(isPolygonal);
  if (polygons.length === 0) {
    throw new Error('No polygons found — the GeoJSON needs Polygon or MultiPolygon geometry to sample inside.');
  }
  return polygons;
}

/** Wrap polygon features with precomputed bboxes for the generator. */
export function toSamplableAreas(features: GeoJSON.Feature[]): { feature: GeoJSON.Feature; bbox: [number, number, number, number] }[] {
  return features.map((feature) => ({
    feature,
    bbox: turf.bbox(feature) as [number, number, number, number],
  }));
}

// ─── Regions (selectable / weightable shapes within an area) ──

/** One pickable shape: a country, or a single feature of a custom overlay. */
export interface GenRegion {
  /** Stable selection key. */
  key: string;
  name: string;
  flag?: string;
  feature: GeoJSON.Feature;
  bbox: [number, number, number, number];
}

const featureName = (feature: GeoJSON.Feature, index: number): string => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const props: any = feature.properties ?? {};
  return String(props.name ?? props.NAME ?? props.title ?? props.id ?? feature.id ?? `Shape ${index + 1}`);
};

/** Turn parsed custom GeoJSON features into keyed, named regions. */
export function customRegions(features: GeoJSON.Feature[]): GenRegion[] {
  return features.map((feature, i) => ({
    // Index-based key keeps it stable for unnamed shapes; name when present.
    key: feature.id != null ? String(feature.id) : `shape:${i}`,
    name: featureName(feature, i),
    feature,
    bbox: turf.bbox(feature) as [number, number, number, number],
  }));
}

/** A country as a region. */
export function countryRegion(area: CountryArea): GenRegion {
  return { key: area.key, name: area.name, flag: area.flag, feature: area.feature, bbox: area.bbox };
}

/**
 * The discrete, pickable regions for the current area: selected countries, or
 * the shapes of a custom overlay. World / water / land have no short region
 * list to weight (land would be every country), so this returns [].
 */
export function regionsForGeneration(area: string, countryCodes: string[], customGeoJson: string, countries: CountryArea[] | null): GenRegion[] {
  // 'land' is the "all countries selected" shorthand → every country is a region.
  if (area === 'land') return countries ? countries.map(countryRegion) : [];
  if (area === 'countries') {
    if (!countries) return [];
    const keys = resolveCountryKeys(countryCodes);
    return countries.filter((c) => keys.includes(c.key)).map(countryRegion);
  }
  if (area === 'custom' && customGeoJson.trim()) {
    try {
      return customRegions(parseCustomGeoJson(customGeoJson));
    } catch {
      return [];
    }
  }
  return [];
}

/** Keys of every region whose polygon intersects the drawn path (bbox-prefiltered). */
export function regionsIntersectingPolygon(path: Coordinate[], regions: GenRegion[]): string[] {
  if (path.length < 3) return [];
  let poly: GeoJSON.Feature;
  try {
    const ring = path.map((p) => [p.lng, p.lat]);
    ring.push(ring[0]);
    poly = turf.polygon([ring]);
  } catch {
    return [];
  }
  const [bMinLng, bMinLat, bMaxLng, bMaxLat] = turf.bbox(poly);
  const keys: string[] = [];
  for (const r of regions) {
    const [minLng, minLat, maxLng, maxLat] = r.bbox;
    if (maxLng < bMinLng || minLng > bMaxLng || maxLat < bMinLat || minLat > bMaxLat) continue;
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      if (turf.booleanIntersects(poly as any, r.feature as any)) keys.push(r.key);
    } catch {
      /* skip */
    }
  }
  return keys;
}

/**
 * The region whose polygon contains the coordinate (bbox-prefiltered); the
 * smallest one when several do — an enclave drawn over the country around it
 * (Vatican over Italy's light shape) is the one clicked.
 */
export function regionAt(coord: Coordinate, regions: GenRegion[]): GenRegion | null {
  let best: GenRegion | null = null;
  let bestSize = Infinity;
  for (const region of regions) {
    const [minLng, minLat, maxLng, maxLat] = region.bbox;
    if (coord.lat < minLat || coord.lat > maxLat || coord.lng < minLng || coord.lng > maxLng) continue;
    const size = (maxLng - minLng) * (maxLat - minLat);
    if (size >= bestSize) continue;
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      if (turf.booleanPointInPolygon(turf.point([coord.lng, coord.lat]), region.feature as any)) {
        best = region;
        bestSize = size;
      }
    } catch {
      /* skip */
    }
  }
  return best;
}

// ─── Spatial masks (include / exclude zones) ─────────────────

export interface CompiledExclusion {
  contains: (coord: Coordinate) => boolean;
}

/** An include mask also carries a bbox so the sampler can draw points inside it. */
export interface CompiledMask extends CompiledExclusion {
  bbox: [number, number, number, number];
}

/**
 * A soft mask: instead of rejecting a point outright it returns how likely that
 * point should be, 0 (never) to 1 (unaffected). The sampler multiplies these
 * together and accepts with the resulting probability, which thins the
 * distribution exactly — no grid, no post-hoc reweighting.
 */
export interface CompiledSoft {
  factor: (coord: Coordinate) => number;
}

type Bbox = [number, number, number, number];

const polyContains = (polys: { feature: GeoJSON.Feature; bbox: Bbox }[]) => (c: Coordinate) =>
  polys.some((p) => {
    const [minLng, minLat, maxLng, maxLat] = p.bbox;
    if (c.lat < minLat || c.lat > maxLat || c.lng < minLng || c.lng > maxLng) return false;
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return turf.booleanPointInPolygon(turf.point([c.lng, c.lat]), p.feature as any);
    } catch {
      return false;
    }
  });

const unionBbox = (boxes: Bbox[]): Bbox =>
  boxes.reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])], [
    Infinity,
    Infinity,
    -Infinity,
    -Infinity,
  ] as Bbox);

/** Compile one zone to a point-in-zone test + bbox, or null if it isn't usable yet. */
function zoneCompiled(zone: ExclusionZone): CompiledMask | null {
  if (zone.kind === 'circle' && zone.center && zone.radiusKm && zone.radiusKm > 0) {
    const center = zone.center;
    const radius = zone.radiusKm;
    const dLat = radius / 110.574;
    const dLng = radius / (111.32 * Math.max(0.01, Math.cos((center.lat * Math.PI) / 180)));
    const bbox: Bbox = [center.lng - dLng, center.lat - dLat, center.lng + dLng, center.lat + dLat];
    return { contains: (c) => distance(center, c) <= radius, bbox };
  }
  if (zone.kind === 'polygon' && zone.path && zone.path.length >= 3) {
    try {
      const ring = zone.path.map((p) => [p.lng, p.lat]);
      ring.push(ring[0]); // close the ring
      const feature = turf.polygon([ring]);
      const bbox = turf.bbox(feature) as Bbox;
      return { contains: polyContains([{ feature, bbox }]), bbox };
    } catch {
      return null;
    }
  }
  if (zone.kind === 'geojson' && zone.geoJson?.trim()) {
    try {
      const polys = parseCustomGeoJson(zone.geoJson).map((feature) => ({
        feature,
        bbox: turf.bbox(feature) as Bbox,
      }));
      return { contains: polyContains(polys), bbox: unionBbox(polys.map((p) => p.bbox)) };
    } catch {
      return null;
    }
  }
  return null;
}

/** Map a 0–1 fraction through a curve — the same shapes the scoring formula
 *  offers, so "squared" means the same thing to a host in both places. */
function applyShape(frac: number, shape: CurveShape = 'linear'): number {
  const f = Math.max(0, Math.min(1, frac));
  switch (shape) {
    case 'squared':
      return f * f;
    case 'rooted':
      return Math.sqrt(f);
    case 'log':
      return Math.log1p(f * (Math.E - 1));
    default:
      return f;
  }
}

/**
 * Compile a 'discourage' zone into its odds factor. A circle fades from
 * `weight` at the centre back to 1 at the radius along `falloff`; anything else
 * (GeoJSON / a drawn polygon) has no natural distance, so it applies `weight`
 * flatly inside and 1 outside.
 */
function softCompiled(zone: ExclusionZone, compiled: CompiledMask): CompiledSoft | null {
  const w = Math.max(0, Math.min(1, zone.weight ?? 0.2));
  if (w >= 1) return null; // a weight of 1 changes nothing — don't pay for it
  if (zone.kind === 'circle' && zone.center && (zone.radiusKm ?? 0) > 0) {
    const center = zone.center;
    const radius = zone.radiusKm!;
    const shape = zone.falloff;
    return {
      factor: (c) => {
        const d = distance(center, c);
        if (d >= radius) return 1;
        return w + (1 - w) * applyShape(d / radius, shape);
      },
    };
  }
  return { factor: (c) => (compiled.contains(c) ? w : 1) };
}

/**
 * Split the enabled zones into include masks ("only pick inside one of these"),
 * exclude masks ("never pick inside") and soft masks ("less likely inside").
 * Circles/GeoJSON default to exclude.
 */
export function compileMasks(zones: ExclusionZone[] | undefined): {
  includes: CompiledMask[];
  excludes: CompiledExclusion[];
  softs: CompiledSoft[];
} {
  const includes: CompiledMask[] = [];
  const excludes: CompiledExclusion[] = [];
  const softs: CompiledSoft[] = [];
  for (const zone of zones ?? []) {
    if (!zone.enabled) continue;
    const compiled = zoneCompiled(zone);
    if (!compiled) continue;
    if (zone.mode === 'include') includes.push(compiled);
    else if (zone.mode === 'discourage') {
      const soft = softCompiled(zone, compiled);
      if (soft) softs.push(soft);
    } else excludes.push({ contains: compiled.contains });
  }
  return { includes, excludes, softs };
}

/** Back-compat: just the exclude masks. */
export function compileExclusions(zones: ExclusionZone[] | undefined): CompiledExclusion[] {
  return compileMasks(zones).excludes;
}
