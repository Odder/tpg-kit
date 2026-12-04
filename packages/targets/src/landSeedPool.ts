/**
 * Generates a deterministic, cached pool of land coordinates uniformly
 * distributed on the globe — used as the empirical distribution of "future
 * seeds" by the strategy worker.
 *
 * Why this exists: the original strategy used the union of all teams'
 * submitted points as the seed pool, which biased the simulation toward
 * regions where players are well-covered. Real seeds are uniform on land,
 * so the strategy needs a uniform-on-land sample to predict future rounds
 * honestly.
 *
 * Implementation: the host generator's own "all land" draw (OpenStreetMap
 * countries and coastline), with a deterministic PRNG (mulberry32, fixed
 * seed) — so the pool is exactly where a real round's targets come from.
 * Cached for the lifetime of the app — same input, same output, every time.
 */

import { samplePointPool } from './generator';
import type { GenerationSettings } from './types';
import type { Coordinate } from '@tpg-kit/base';

// Larger pool gives a faithful approximation of "uniform on land" for the
// strategy worker to sample from. Note: this doesn't directly reduce sampling
// variance (that's controlled by sample counts in `precompute.ts`), but it
// does reduce *bias* — 10k random points are a closer approximation of the
// true uniform-on-land distribution than 800.
//
// Generation cost: ~33k sphere candidates (Earth is ~30% land), each
// requiring ~100 turf point-in-polygon checks. ~600–2400 ms on first load,
// then cached for the rest of the app session.
const POOL_SIZE = 10000;

const cachedPools = new Map<number, Coordinate[]>();
const inflightLoads = new Map<number, Promise<Coordinate[]>>();

/**
 * Pool of `size` uniform-on-land coordinates. The PRNG stream is fixed, so a
 * larger pool is a strict superset of a smaller one (same seed, same
 * rejection-sampling sequence). Cached per size; concurrent callers share the
 * in-flight load.
 */
export function getLandSeedPoolOfSize(size: number): Promise<Coordinate[]> {
  const cached = cachedPools.get(size);
  if (cached) return Promise.resolve(cached);
  const inflight = inflightLoads.get(size);
  if (inflight) return inflight;

  const load = (async () => {
    let pool: Coordinate[];
    try {
      pool = await generateLandPool(size);
    } catch (err) {
      inflightLoads.delete(size);
      // The maps failed to load. Fall back to uniform-on-sphere so the caller
      // still gets a pool, but do NOT cache it — otherwise one transient
      // failure would poison every seed pool for the rest of the session (the
      // world cup would keep seeding the ocean even after the network recovers).
      // Leaving it uncached means the next request retries the land load.
      console.warn('[landSeedPool] Could not load the land maps, falling back to uniform-on-sphere (not cached — will retry)', err);
      return generateUniformSpherePool(size);
    }
    inflightLoads.delete(size);
    cachedPools.set(size, pool);
    return pool;
  })();

  inflightLoads.set(size, load);
  return load;
}

/** The default strategy-worker pool (10k points). */
export function getLandSeedPool(): Promise<Coordinate[]> {
  return getLandSeedPoolOfSize(POOL_SIZE);
}

/** True if the default pool is ready and `getLandSeedPool` resolves synchronously. */
export function isLandSeedPoolReady(): boolean {
  return cachedPools.has(POOL_SIZE);
}

// ─────────────────────────────────────────────────────────────────────────
// Internals
// ─────────────────────────────────────────────────────────────────────────

const POOL_SEED = 1337;

const ALL_LAND = {
  area: 'land',
  countryCodes: [],
  customGeoJson: '',
  customGeoJsonName: '',
  targetCount: 1,
  targetMode: 'point',
  minSeparationKm: 0,
} as unknown as GenerationSettings;

function generateLandPool(size: number): Promise<Coordinate[]> {
  return samplePointPool(ALL_LAND, size, { rng: createRng(POOL_SEED) });
}

function generateUniformSpherePool(size: number): Coordinate[] {
  const rand = createRng(POOL_SEED);
  const out: Coordinate[] = new Array(size);
  for (let i = 0; i < size; i++) out[i] = randomSpherePointWithRng(rand);
  return out;
}

/** Uniform random point on a sphere using the given PRNG. */
function randomSpherePointWithRng(rand: () => number): Coordinate {
  const lng = rand() * 360 - 180;
  const lat = Math.asin(rand() * 2 - 1) * (180 / Math.PI);
  return { lat, lng };
}

/** mulberry32 — small, deterministic PRNG. */
function createRng(seed: number): () => number {
  let t = seed >>> 0;
  return function () {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}
