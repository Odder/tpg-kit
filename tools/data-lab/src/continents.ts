/**
 * The continent model behind the Data Lab audit.
 *
 * The whole point of the audit is comparing *where rounds landed* against *how
 * much land there is*. Those two numbers have to come from the same map, or the
 * comparison is meaningless — so both the per-continent land area and the
 * "which continent is this point in?" lookup are derived here from one source:
 * the bundled Natural Earth 10m country set (`src/lib/host/areas.ts`), already
 * downloaded and cached for the Host generator.
 *
 * Areas are geodesic (turf measures on the ellipsoid), not projected — a
 * Mercator pixel count would hand Europe and Canada an enormous free lunch.
 *
 * ── The transcontinental problem ──
 * Natural Earth files each country under exactly one continent, which puts all
 * 16.9 M km² of Russia — Vladivostok included — in *Europe*. That single choice
 * decides the answer: under it Europe looks fine, and split at the Urals it is
 * 2.4× over-represented. So the model is a switch the reader controls rather
 * than an assumption buried in the code, and `SPLITS` below carves the three
 * countries where the conventional dividing line is not in dispute.
 */

import * as turf from '@turf/turf';
import type { CountryArea } from '@tpg-kit/targets';
import { loadCountryAreas } from '@tpg-kit/targets';
import { buildPolygonIndex, type PolygonIndex } from '@tpg-kit/geo';
import { distance } from '@tpg-kit/geo';

export const CONTINENTS = ['Africa', 'Asia', 'Europe', 'North America', 'Oceania', 'South America'] as const;

export type Continent = (typeof CONTINENTS)[number];

/** How to file countries that straddle a continental boundary. */
export type ContinentModel = 'split' | 'whole';

/**
 * What "fair" is being measured against.
 *
 * `rule` is `area` plus the draw's own exclusion rule, and needs a simulation
 * rather than a formula — see `simulate.ts`.
 */
export type NullModel = 'area' | 'population' | 'rule';

/** Continent → the page's colour for it. Distinct at a glance on dark tiles. */
export const CONTINENT_COLORS: Record<Continent, string> = {
  Africa: '#f59e0b',
  Asia: '#ef4444',
  Europe: '#3b82f6',
  'North America': '#22c55e',
  Oceania: '#06b6d4',
  'South America': '#a855f7',
};

/**
 * Antarctica is excluded by request — nobody hosts a round there, and leaving
 * its 12.3 M km² in the denominator would make every other continent look
 * over-represented by ~9%.
 */
const ANTARCTICA = 'Antarctica';

/**
 * Natural Earth files nine scattered island territories under no continent at
 * all. Their combined 14 000 km² is a rounding error in the denominator, but
 * dropping them silently loses whole *rounds* — World TPG has landed in the
 * Maldives — so each one is placed by hand.
 *
 * The sub-Antarctic three (TF Kerguelen/Crozet, HM Heard, GS South Georgia) are
 * deliberately absent: they belong with Antarctica, which is excluded.
 * Clipperton carries iso_a2 "FR", which is harmless — this table is only ever
 * consulted for features Natural Earth left continent-less, and France is not
 * one of them.
 */
const OCEAN_ISLANDS: Record<string, Continent> = {
  MV: 'Asia', // Maldives
  IO: 'Africa', // British Indian Ocean Territory (Chagos)
  SC: 'Africa', // Seychelles
  MU: 'Africa', // Mauritius
  SH: 'Africa', // Saint Helena, Ascension and Tristan da Cunha
  FR: 'North America', // Clipperton Island
};

const NO_CONTINENT = 'Seven seas (open ocean)';

interface SplitPart {
  continent: Continent;
  /** [minLng, minLat, maxLng, maxLat] — the carved-out region. */
  bbox: [number, number, number, number];
  /** Share of the country's people living in this part (see note below). */
  populationShare: number;
}

interface SplitRule {
  /** Where everything outside the carved parts belongs. */
  rest: Continent;
  parts: SplitPart[];
}

/**
 * Only the three splits that are geographic convention rather than opinion.
 *
 * Kazakhstan is deliberately left whole in Asia: its European sliver depends on
 * following the Ural *river*, which no bounding box approximates honestly, and
 * at ~0.4% of world land it cannot move a verdict.
 *
 * `populationShare` cannot come from area — three quarters of Russians live in
 * the quarter of Russia west of the Urals — so these are the published
 * splits, rounded, and they only matter under the "population" null.
 */
const SPLITS: Record<string, SplitRule> = {
  // Urals ≈ 60°E; the western bound keeps Chukotka (≈ −175°) out of Europe.
  RU: { rest: 'Asia', parts: [{ continent: 'Europe', bbox: [19, -90, 60, 90], populationShare: 0.77 }] },
  // East Thrace + the European bank of the Bosphorus, north of the Marmara.
  TR: { rest: 'Asia', parts: [{ continent: 'Europe', bbox: [25, 40.4, 29.2, 42.5], populationShare: 0.13 }] },
  // Sinai, east of the canal. The Halayeb triangle sits far to the south, so
  // the latitude floor is what keeps it in Africa where it belongs.
  EG: { rest: 'Africa', parts: [{ continent: 'Asia', bbox: [32.4, 27.6, 180, 90], populationShare: 0.006 }] },
};

/** How far off the coast a target may sit and still be claimed by a country. */
const COASTAL_TOLERANCE_KM = 100;
/** Bbox padding used to shortlist candidates for that coastal fallback. */
const COASTAL_TOLERANCE_DEG = 1.5;

export interface ContinentHit {
  continent: Continent;
  country: string;
  /** True when the point fell outside every polygon and was snapped to a coast. */
  coastal: boolean;
}

export interface ContinentIndex {
  model: ContinentModel;
  /** Geodesic land area, km², Antarctica excluded. */
  areaKm2: Record<Continent, number>;
  population: Record<Continent, number>;
  /** Which continent a coordinate falls in, or null for open ocean. */
  at(lng: number, lat: number): ContinentHit | null;
  /**
   * Like `at`, but strictly inside a polygon — no coastal rescue, no country
   * name. For bulk sampling, where most candidates are open ocean and the
   * coastal fallback's scan would dominate everything.
   */
  strictAt(lng: number, lat: number): Continent | null;
  /** Continent shares under the chosen null, in CONTINENTS order, summing to 1. */
  shares(nullModel: NullModel): number[];
  /** Polygons belonging to a continent — clipped, so the map matches the maths. */
  featuresOf(continent: Continent): GeoJSON.Feature[];
  /** Share of all land north of the equator / east of Greenwich. */
  hemispheres: { north: number; east: number };
}

const emptyTally = (): Record<Continent, number> => Object.fromEntries(CONTINENTS.map((c) => [c, 0])) as Record<Continent, number>;

const isContinent = (value: string): value is Continent => (CONTINENTS as readonly string[]).includes(value);

/** Natural Earth's continent for a country feature, or null if we skip it. */
function baseContinent(area: CountryArea): Continent | null {
  const raw = String((area.feature.properties as Record<string, unknown> | null)?.continent ?? '');
  if (!raw || raw === ANTARCTICA) return null;
  if (raw === NO_CONTINENT) return OCEAN_ISLANDS[area.code ?? ''] ?? null;
  return isContinent(raw) ? raw : null;
}

function populationOf(area: CountryArea): number {
  const value = (area.feature.properties as Record<string, unknown> | null)?.population;
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

const inBbox = (lng: number, lat: number, b: [number, number, number, number]): boolean => lng >= b[0] && lng <= b[2] && lat >= b[1] && lat <= b[3];

/**
 * Clip a feature to a bbox, returning null when nothing survives.
 *
 * `bboxClip` keeps a slot for every sub-polygon it was given, so clipping a
 * MultiPolygon leaves an empty `[]` wherever a piece fell outside the box —
 * and Russia arrives with several hundred islands. Those empties are legal
 * enough for turf's area sum but they crash MapLibre's tile worker, so they
 * get pruned here rather than at the one call site that happened to notice.
 */
function clip(feature: GeoJSON.Feature, bbox: [number, number, number, number]): GeoJSON.Feature | null {
  let clipped: GeoJSON.Feature;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    clipped = turf.bboxClip(feature as any, bbox) as GeoJSON.Feature;
  } catch {
    return null;
  }
  const geom = clipped?.geometry as GeoJSON.Polygon | GeoJSON.MultiPolygon | undefined;
  if (!geom) return null;

  // A ring needs four positions to close a triangle; anything less is a sliver
  // the clip produced along an edge, with no area to contribute.
  const keepRings = (rings: GeoJSON.Position[][]) => rings.filter((ring) => ring.length >= 4);

  if (geom.type === 'Polygon') {
    const rings = keepRings(geom.coordinates);
    if (rings.length === 0) return null;
    return { ...clipped, geometry: { type: 'Polygon', coordinates: rings } };
  }

  const polygons = geom.coordinates.map(keepRings).filter((rings) => rings.length > 0);
  if (polygons.length === 0) return null;
  return { ...clipped, geometry: { type: 'MultiPolygon', coordinates: polygons } };
}

/** Difference of a feature and a set of bboxes, as the leftover clipped pieces. */
function outside(feature: GeoJSON.Feature, bboxes: [number, number, number, number][]): GeoJSON.Feature[] {
  // Every part we carve is a longitude/latitude box, so the remainder is just
  // the complementary boxes — cheaper and far more robust than a polygon
  // difference on 10m coastlines with thousands of islands.
  let regions: [number, number, number, number][] = [[-180, -90, 180, 90]];
  for (const [minLng, minLat, maxLng, maxLat] of bboxes) {
    const next: [number, number, number, number][] = [];
    for (const [rMinLng, rMinLat, rMaxLng, rMaxLat] of regions) {
      // No overlap → the region survives whole.
      if (maxLng <= rMinLng || minLng >= rMaxLng || maxLat <= rMinLat || minLat >= rMaxLat) {
        next.push([rMinLng, rMinLat, rMaxLng, rMaxLat]);
        continue;
      }
      const cutMinLng = Math.max(rMinLng, minLng);
      const cutMaxLng = Math.min(rMaxLng, maxLng);
      const cutMinLat = Math.max(rMinLat, minLat);
      const cutMaxLat = Math.min(rMaxLat, maxLat);
      if (rMinLng < cutMinLng) next.push([rMinLng, rMinLat, cutMinLng, rMaxLat]);
      if (cutMaxLng < rMaxLng) next.push([cutMaxLng, rMinLat, rMaxLng, rMaxLat]);
      if (rMinLat < cutMinLat) next.push([cutMinLng, rMinLat, cutMaxLng, cutMinLat]);
      if (cutMaxLat < rMaxLat) next.push([cutMinLng, cutMaxLat, cutMaxLng, rMaxLat]);
    }
    regions = next;
  }
  return regions.map((b) => clip(feature, b)).filter((f): f is GeoJSON.Feature => f !== null);
}

/** km² of a feature, geodesic. */
const areaKm2Of = (feature: GeoJSON.Feature): number => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return turf.area(feature as any) / 1e6;
  } catch {
    return 0;
  }
};

/**
 * A country's land, km², and a piece of it: OpenStreetMap countries carry
 * their land area (their shapes are light, a small island's a rough
 * triangle), so a piece takes its share of that by its shape's share.
 */
const landKm2Of = (country: CountryArea): number => country.landKm2 ?? areaKm2Of(country.feature);
const pieceKm2Of = (country: CountryArea, piece: GeoJSON.Feature): number => {
  const shape = areaKm2Of(country.feature);
  return shape > 0 ? (areaKm2Of(piece) * landKm2Of(country)) / shape : 0;
};

/** Shortest distance from a point to any vertex of a feature, km. */
function nearestVertexKm(feature: GeoJSON.Feature, lng: number, lat: number): number {
  const geom = feature.geometry as GeoJSON.Polygon | GeoJSON.MultiPolygon | undefined;
  if (!geom) return Infinity;
  const polygons = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
  const from = { lat, lng };
  let best = Infinity;
  for (const polygon of polygons) {
    for (const ring of polygon) {
      for (const [vLng, vLat] of ring) {
        const d = distance(from, { lat: vLat, lng: vLng });
        if (d < best) best = d;
      }
    }
  }
  return best;
}

const cache = new Map<ContinentModel, Promise<ContinentIndex>>();

/**
 * Build (once per model) the land model the audit measures against. Shares the
 * Host generator's cached country download, so this costs nothing extra after
 * the first visit.
 */
export function loadContinentIndex(model: ContinentModel): Promise<ContinentIndex> {
  const hit = cache.get(model);
  if (hit) return hit;

  const built = loadCountryAreas().then((countries) => buildContinentIndex(countries, model));
  built.catch(() => cache.delete(model));
  cache.set(model, built);
  return built;
}

/** Exported for tests — production callers want the cached `loadContinentIndex`. */
export function buildContinentIndex(countries: CountryArea[], model: ContinentModel): ContinentIndex {
  const areaKm2 = emptyTally();
  const population = emptyTally();
  const features: Record<Continent, GeoJSON.Feature[]> = Object.fromEntries(CONTINENTS.map((c) => [c, [] as GeoJSON.Feature[]])) as Record<
    Continent,
    GeoJSON.Feature[]
  >;

  const land: GeoJSON.Feature[] = [];
  /** Country key → its split rule, only when the split model is active. */
  const splitOf = new Map<string, SplitRule>();

  for (const country of countries) {
    const base = baseContinent(country);
    if (!base) continue;
    // A country with no land shape (atolls too thin for the coarse
    // coastline, like Tokelau) adds nothing here, and an empty polygon would
    // trip MapLibre.
    const geom = country.feature.geometry as GeoJSON.Polygon | GeoJSON.MultiPolygon | null;
    if (!geom || geom.coordinates.length === 0) continue;
    land.push(country.feature);

    const rule = model === 'split' && country.code ? SPLITS[country.code] : undefined;
    const people = populationOf(country);

    if (!rule) {
      areaKm2[base] += landKm2Of(country);
      population[base] += people;
      features[base].push(country.feature);
      continue;
    }

    splitOf.set(country.key, rule);
    let carvedShare = 0;
    for (const part of rule.parts) {
      const piece = clip(country.feature, part.bbox);
      if (piece) {
        areaKm2[part.continent] += pieceKm2Of(country, piece);
        features[part.continent].push(piece);
      }
      population[part.continent] += people * part.populationShare;
      carvedShare += part.populationShare;
    }
    for (const piece of outside(
      country.feature,
      rule.parts.map((p) => p.bbox),
    )) {
      areaKm2[rule.rest] += pieceKm2Of(country, piece);
      features[rule.rest].push(piece);
    }
    population[rule.rest] += people * Math.max(0, 1 - carvedShare);
  }

  const index: PolygonIndex = buildPolygonIndex({ type: 'FeatureCollection', features: land });
  // The index hands back the feature object it was given, so identity is the
  // cheapest way home to the country it came from.
  const byFeature = new Map<GeoJSON.Feature, CountryArea>(countries.map((c) => [c.feature, c]));

  /** Resolve a country to its continent at this exact point. */
  const continentOfCountry = (country: CountryArea, lng: number, lat: number): Continent | null => {
    const rule = splitOf.get(country.key);
    if (rule) {
      for (const part of rule.parts) if (inBbox(lng, lat, part.bbox)) return part.continent;
      return rule.rest;
    }
    return baseContinent(country);
  };

  const strictAt = (lng: number, lat: number): Continent | null => {
    const found = index.find(lng, lat);
    if (!found) return null;
    const country = byFeature.get(found as GeoJSON.Feature);
    return country ? continentOfCountry(country, lng, lat) : null;
  };

  // The same coordinates get looked up by every pass over the rounds, and a
  // miss can cost a coastal scan — worth remembering the answer.
  const hits = new Map<string, ContinentHit | null>();

  const at = (lng: number, lat: number): ContinentHit | null => {
    const key = `${lng},${lat}`;
    const cached = hits.get(key);
    if (cached !== undefined) return cached;
    const value = lookup(lng, lat);
    hits.set(key, value);
    return value;
  };

  const lookup = (lng: number, lat: number): ContinentHit | null => {
    const found = index.find(lng, lat);
    if (found) {
      const country = byFeature.get(found as GeoJSON.Feature) ?? null;
      if (country) {
        const continent = continentOfCountry(country, lng, lat);
        if (continent) return { continent, country: country.name, coastal: false };
      }
      return null;
    }
    // Coastlines are generalised, so a genuine land target can sit just outside
    // the polygon. Claim it for the nearest country within tolerance rather
    // than dropping the round — silently losing data would bias the counts.
    let best: { country: CountryArea; km: number } | null = null;
    for (const country of countries) {
      const [minLng, minLat, maxLng, maxLat] = country.bbox;
      if (
        lng < minLng - COASTAL_TOLERANCE_DEG ||
        lng > maxLng + COASTAL_TOLERANCE_DEG ||
        lat < minLat - COASTAL_TOLERANCE_DEG ||
        lat > maxLat + COASTAL_TOLERANCE_DEG
      )
        continue;
      if (!baseContinent(country)) continue;
      const km = nearestVertexKm(country.feature, lng, lat);
      if (km <= COASTAL_TOLERANCE_KM && (!best || km < best.km)) best = { country, km };
    }
    if (!best) return null;
    const continent = continentOfCountry(best.country, lng, lat);
    return continent ? { continent, country: best.country.name, coastal: true } : null;
  };

  // Land either side of the equator and the prime meridian, for the hemisphere
  // tests. Only countries that actually straddle a line need clipping — the
  // rest are assigned whole, which keeps this off the critical path.
  const halfShare = (
    straddles: (bbox: [number, number, number, number]) => boolean,
    onFirstSide: (bbox: [number, number, number, number]) => boolean,
    firstSideBbox: [number, number, number, number],
  ): number => {
    let first = 0;
    let total = 0;
    for (const country of countries) {
      if (!baseContinent(country)) continue;
      const whole = landKm2Of(country);
      total += whole;
      if (!straddles(country.bbox)) {
        if (onFirstSide(country.bbox)) first += whole;
        continue;
      }
      const piece = clip(country.feature, firstSideBbox);
      if (piece) first += pieceKm2Of(country, piece);
    }
    return total > 0 ? first / total : 0;
  };

  const hemispheres = {
    north: halfShare(
      (b) => b[1] < 0 && b[3] > 0,
      (b) => b[1] >= 0,
      [-180, 0, 180, 90],
    ),
    east: halfShare(
      (b) => b[0] < 0 && b[2] > 0,
      (b) => b[0] >= 0,
      [0, -90, 180, 90],
    ),
  };

  const shares = (nullModel: NullModel): number[] => {
    // 'rule' has no closed form — a caller without a simulation to hand gets
    // the plain land shares, which is what the rule perturbs.
    const source = nullModel === 'population' ? population : areaKm2;
    const total = CONTINENTS.reduce((sum, c) => sum + source[c], 0);
    if (total <= 0) return CONTINENTS.map(() => 0);
    return CONTINENTS.map((c) => source[c] / total);
  };

  return {
    model,
    areaKm2,
    population,
    at,
    strictAt,
    shares,
    featuresOf: (continent: Continent) => features[continent],
    hemispheres,
  };
}
