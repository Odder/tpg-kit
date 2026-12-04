/**
 * What "fair" actually looks like once the exclusion rule is in force.
 *
 * Comparing the continent counts against plain uniform-over-land is the wrong
 * yardstick for a draw that isn't allowed to pick uniformly. The rule doesn't
 * just shuffle the order — it changes which continents are *reachable*. After a
 * round in central Europe, a 5 000 km exclusion removes most of Europe, north
 * Africa and western Asia from the next draw, while leaving every scrap of
 * Oceania available. Small, isolated landmasses are systematically easier to
 * reach than a big continent's own interior, so the rule's stationary
 * distribution is not proportional to area and no closed form gives it to us.
 *
 * So we simulate it: run whole synthetic seasons that obey the rule, on a pool
 * of points drawn uniformly over real land, and read the null distribution off
 * the runs. Continent shares, the χ² p-value and each continent's own p-value
 * all come out of the same simulation, which means they're all answering
 * "compared with a host who followed the rules and picked at random".
 */

import * as turf from '@turf/turf';
import { makeRng } from './stats/tests';
import { CONTINENTS, type Continent, type ContinentIndex } from './continents';

/** Points drawn uniformly over land, with their continent precomputed. */
export interface LandPool {
  lat: Float64Array;
  lng: Float64Array;
  /**
   * Unit vectors for the same points. The simulation asks "are these two
   * further apart than R?" tens of millions of times, and on the sphere that
   * question is `v₁·v₂ ≤ cos(R/earth)` — three multiplies and a compare, with
   * no trigonometry at all. Haversine is only needed for the hops we actually
   * measure, which is one per step instead of one per candidate.
   */
  x: Float64Array;
  y: Float64Array;
  z: Float64Array;
  /** Index into CONTINENTS. */
  continent: Uint8Array;
  size: number;
  /** Uniform-over-land continent shares, straight off the pool. */
  shares: number[];
}

/** Matches the radius `distance()` uses, so the two never disagree. */
const EARTH_RADIUS_KM = 6371;

const yieldToUi = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** One continent polygon, with what's needed to sample points inside it. */
interface WeightedPiece {
  feature: GeoJSON.Feature;
  continent: number;
  /** Cumulative geodesic area up to and including this piece. */
  cumulative: number;
  bbox: [number, number, number, number];
  /** sin(lat) at the bbox edges — area-uniform sampling works in this space. */
  sinLatMin: number;
  sinLatSpan: number;
}

const toRadians = (degrees: number) => (degrees * Math.PI) / 180;

/**
 * Break the land model into area-weighted, individually samplable pieces —
 * one per *polygon*, not per country.
 *
 * Exploding the MultiPolygons matters twice over. A country's overall bounding
 * box is a terrible dartboard: Canada's is mostly Arctic water, and any nation
 * with territory either side of the antimeridian (Fiji, Russia) gets
 * a box spanning the entire globe, in which the land is a rounding error.
 * Per-island boxes hug their island, so almost every dart lands.
 */
function weightedPieces(index: ContinentIndex): WeightedPiece[] {
  const pieces: WeightedPiece[] = [];
  let cumulative = 0;

  const add = (rings: GeoJSON.Position[][], code: number) => {
    const polygon: GeoJSON.Feature = {
      type: 'Feature',
      properties: {},
      geometry: { type: 'Polygon', coordinates: rings },
    };
    let area = 0;
    let bbox: [number, number, number, number];
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      area = turf.area(polygon as any);
      bbox = turf.bbox(polygon as never) as [number, number, number, number];
    } catch {
      return;
    }
    if (!(area > 0) || !bbox.every(Number.isFinite)) return;
    cumulative += area;
    const sinLatMin = Math.sin(toRadians(bbox[1]));
    pieces.push({
      feature: polygon,
      continent: code,
      cumulative,
      bbox,
      sinLatMin,
      sinLatSpan: Math.sin(toRadians(bbox[3])) - sinLatMin,
    });
  };

  CONTINENTS.forEach((name, code) => {
    for (const feature of index.featuresOf(name)) {
      const geometry = feature.geometry as GeoJSON.Polygon | GeoJSON.MultiPolygon | undefined;
      if (!geometry) continue;
      if (geometry.type === 'Polygon') add(geometry.coordinates, code);
      else if (geometry.type === 'MultiPolygon') for (const rings of geometry.coordinates) add(rings, code);
    }
  });
  return pieces;
}

/** First piece whose cumulative area exceeds `value`. */
function pickPiece(pieces: WeightedPiece[], value: number): WeightedPiece {
  let low = 0;
  let high = pieces.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (pieces[mid].cumulative < value) low = mid + 1;
    else high = mid;
  }
  return pieces[low];
}

/**
 * Draw `size` points uniformly over land (Antarctica excluded).
 *
 * The obvious way — fling darts at the whole globe and keep the ones that hit
 * land — costs four point-in-polygon tests per keeper, each scanning a spatial
 * index and then walking a coastline that can run to tens of thousands of
 * vertices. Measured at 24 seconds for a usable pool, which is not a thing to
 * put in front of someone.
 *
 * Instead: pick a country with probability proportional to its area, then throw
 * the dart inside *that* country's bounding box and test against that one
 * polygon. Same uniform-over-land distribution, a fraction of the work, and the
 * continent comes free because we already know which piece we drew from.
 *
 * Sampling within a box is done in sin(latitude), not latitude — the naive
 * version bunches points toward the poles and would hand northern Canada a
 * share of the world it doesn't have.
 */
export async function buildLandPool(index: ContinentIndex, size: number, seed: number, onProgress?: (done: number, total: number) => void): Promise<LandPool> {
  const rng = makeRng(seed);
  const lat = new Float64Array(size);
  const lng = new Float64Array(size);
  const continent = new Uint8Array(size);
  const tally = new Array<number>(CONTINENTS.length).fill(0);

  const pieces = weightedPieces(index);
  const totalArea = pieces.length > 0 ? pieces[pieces.length - 1].cumulative : 0;

  let kept = 0;
  let sinceYield = 0;
  let attempts = 0;
  // A pathological land model shouldn't spin forever.
  const attemptCap = size * 400 + 100000;

  while (kept < size && attempts < attemptCap) {
    attempts++;
    let candidateLat: number;
    let candidateLng: number;
    let code: number;

    if (totalArea > 0) {
      const piece = pickPiece(pieces, rng() * totalArea);
      // Keep throwing darts at *this* piece until one lands. Re-picking the
      // piece on every miss instead would weight each piece by
      // area × (how well it fills its bounding box), quietly starving the
      // sprawling ones — Canada lost a quarter of its rounds to that bug.
      let found = false;
      candidateLat = 0;
      candidateLng = 0;
      for (let attempt = 0; attempt < PIECE_TRIES; attempt++) {
        const tryLat = (Math.asin(piece.sinLatMin + rng() * piece.sinLatSpan) * 180) / Math.PI;
        const tryLng = piece.bbox[0] + rng() * (piece.bbox[2] - piece.bbox[0]);
        let inside = false;
        try {
          inside = turf.booleanPointInPolygon(
            turf.point([tryLng, tryLat]),
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            piece.feature as any,
          );
        } catch {
          inside = false;
        }
        if (inside) {
          candidateLat = tryLat;
          candidateLng = tryLng;
          found = true;
          break;
        }
      }
      if (!found) continue;
      code = piece.continent;
    } else {
      // No polygons to weight (a stub index in tests) — fall back to darts.
      candidateLat = (Math.asin(2 * rng() - 1) * 180) / Math.PI;
      candidateLng = rng() * 360 - 180;
      const hit = index.strictAt(candidateLng, candidateLat);
      if (!hit) continue;
      code = CONTINENTS.indexOf(hit);
    }

    lat[kept] = candidateLat;
    lng[kept] = candidateLng;
    continent[kept] = code;
    tally[code]++;
    kept++;

    // Keep the page interactive — this must not lock the tab.
    if (++sinceYield >= 2000) {
      sinceYield = 0;
      onProgress?.(kept, size);
      await yieldToUi();
    }
  }
  onProgress?.(size, size);

  const found = Math.max(1, kept);
  const x = new Float64Array(kept);
  const y = new Float64Array(kept);
  const z = new Float64Array(kept);
  for (let i = 0; i < kept; i++) {
    const phi = toRadians(lat[i]);
    const lambda = toRadians(lng[i]);
    const cosPhi = Math.cos(phi);
    x[i] = cosPhi * Math.cos(lambda);
    y[i] = cosPhi * Math.sin(lambda);
    z[i] = Math.sin(phi);
  }

  return {
    lat: lat.slice(0, kept),
    lng: lng.slice(0, kept),
    x,
    y,
    z,
    continent: continent.slice(0, kept),
    size: kept,
    shares: tally.map((t) => t / found),
  };
}

export interface SimulationOptions {
  /** Rounds per synthetic season — match the audit's placed count. */
  n: number;
  /**
   * Exclusion radii observed in the real draw, drawn from with replacement.
   * For seasons 0–4 that's 5 000 repeated; for season 5 it's the per-round
   * median submission distances, which is what "estimate the medians from the
   * rounds" buys us — the simulated seasons get the same spread of radii the
   * real one had, rather than one invented average.
   */
  radii: number[];
  /**
   * How often the real draw came in under its radius. Simulated seasons lapse
   * at the same rate, so the null is a host who follows the rule exactly as
   * well as this one did — not an idealised one it could never match.
   */
  lapseRate: number;
  runs: number;
  seed: number;
}

export interface SimulationResult {
  runs: number;
  n: number;
  /** Mean continent share across runs — the rule-aware expectation. */
  shares: number[];
  /** Per-run counts, flat `runs × CONTINENTS.length`. */
  counts: Int32Array;
  /** Uniform-over-land shares, for showing what the rule changed. */
  uniformShares: number[];
  /** Runs that had to settle for the best available step. */
  strained: number;
  /**
   * Back-to-back same-continent pairs in each simulated season, and each
   * season's mean hop. These make the simulation answer the *same* questions
   * the order tests do, so the two can be checked against each other instead of
   * quietly measuring different things.
   */
  repeats: Int32Array;
  meanHops: Float64Array;
}

/** Tries before a step gives up and takes the furthest candidate it saw. */
const MAX_TRIES = 60;

/**
 * Darts thrown at one polygon before giving up on it. Per-island boxes fill
 * well, so this is only reached by slivers whose area is negligible anyway.
 */
const PIECE_TRIES = 400;

/**
 * Run `runs` synthetic seasons under the exclusion rule and tally continents.
 *
 * Each step rejection-samples the pool until it finds a point beyond the
 * current radius. With a 5 000 km exclusion around 85% of land still qualifies,
 * so this costs barely more than one draw per step. A radius wide enough to
 * leave almost nothing (season 5 can produce those when the field scatters)
 * falls back to the furthest candidate it found rather than looping forever —
 * which is also what a host in that position would do.
 */
export async function simulateUnderRule(
  pool: LandPool,
  options: SimulationOptions,
  onProgress?: (done: number, total: number) => void,
): Promise<SimulationResult> {
  const { n, radii, lapseRate, runs, seed } = options;
  const k = CONTINENTS.length;
  const rng = makeRng(seed);
  const counts = new Int32Array(runs * k);
  const repeats = new Int32Array(runs);
  const meanHops = new Float64Array(runs);
  const totals = new Array<number>(k).fill(0);
  let strained = 0;

  const { x, y, z } = pool;
  const dot = (a: number, b: number) => x[a] * x[b] + y[a] * y[b] + z[a] * z[b];
  const hopKm = (a: number, b: number) => EARTH_RADIUS_KM * Math.acos(Math.min(1, Math.max(-1, dot(a, b))));

  // A radius becomes the cosine it has to beat, once, instead of a haversine
  // per candidate. Beyond half the globe nothing can qualify, so clamp.
  const cosineFor = new Map<number, number>();
  const thresholdFor = (radius: number) => {
    let cached = cosineFor.get(radius);
    if (cached === undefined) {
      cached = Math.cos(Math.min(Math.PI, radius / EARTH_RADIUS_KM));
      cosineFor.set(radius, cached);
    }
    return cached;
  };

  const pickRadius = () => (radii.length > 0 ? radii[Math.floor(rng() * radii.length)] : 0);

  for (let run = 0; run < runs; run++) {
    let previous = Math.floor(rng() * pool.size);
    counts[run * k + pool.continent[previous]]++;
    let runRepeats = 0;
    let hopTotal = 0;

    for (let step = 1; step < n; step++) {
      const radius = pickRadius();
      let chosen = -1;

      if (radius <= 0 || rng() < lapseRate) {
        // A lapse: this step ignores the exclusion, as the real draw sometimes
        // did. Still a uniform-over-land draw, just an unconstrained one.
        chosen = Math.floor(rng() * pool.size);
      } else {
        // Far enough apart means a *small* dot product — the further two points
        // are, the closer to −1 it gets.
        const threshold = thresholdFor(radius);
        let bestCandidate = -1;
        let bestDot = 2;
        for (let attempt = 0; attempt < MAX_TRIES; attempt++) {
          const candidate = Math.floor(rng() * pool.size);
          const d = dot(previous, candidate);
          if (d <= threshold) {
            chosen = candidate;
            break;
          }
          if (d < bestDot) {
            bestDot = d;
            bestCandidate = candidate;
          }
        }
        if (chosen < 0) {
          chosen = bestCandidate;
          strained++;
        }
      }

      counts[run * k + pool.continent[chosen]]++;
      if (pool.continent[chosen] === pool.continent[previous]) runRepeats++;
      hopTotal += hopKm(previous, chosen);
      previous = chosen;
    }

    repeats[run] = runRepeats;
    meanHops[run] = n > 1 ? hopTotal / (n - 1) : 0;
    for (let c = 0; c < k; c++) totals[c] += counts[run * k + c];

    if ((run & 255) === 255) {
      onProgress?.(run + 1, runs);
      await yieldToUi();
    }
  }
  onProgress?.(runs, runs);

  const denominator = runs * n;
  return {
    runs,
    n,
    shares: totals.map((t) => t / denominator),
    counts,
    uniformShares: pool.shares,
    strained,
    repeats,
    meanHops,
  };
}

/** Continent → its index in the flat count arrays. */
export const continentIndex = (continent: Continent): number => CONTINENTS.indexOf(continent);
