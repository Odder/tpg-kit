import { batchClosestDistances } from '@tpg-kit/geo';
import type { Coordinate, ClosestGroup, ClosestGroupMember, TargetMode } from '@tpg-kit/geo';
import type { StrategyAlgorithm, WorkerInput, WorkerMember, WorkerTeam } from './types';

const MAX_SEED_POOL = 1500;
const NUM_FUTURE_SAMPLES = 2000;
const DEFAULT_MAX_ITERATIONS = 10;
const DEFAULT_SAMPLING_SEED = 42;
// Depth-4 lookahead config — see docs/group-mode-strategy.md
const DEFAULT_LOOKAHEAD_DEPTH: 1 | 2 | 3 | 4 = 4;
// Refine every eligible candidate, not just the top few. The worker caps this
// at the actual eligible count via Math.min, so 8 is effectively "all members"
// for any realistic team size.
const DEFAULT_REFINEMENT_K = 8;
// Sample counts and inner-FP iterations are tuned for variance vs compute.
// All top-K candidates share the same round-2/round-3/round-4 seed indices
// (CRN), so these values directly control how many distinct simulated futures
// we average across, not how many we sample independently per candidate.
//
// Effective phase-2 sample count = R2S × R3S × R4S = 16 × 10 × 6 = 960 distinct
// nested simulations per refined candidate. ~8× more than the previous tuning.
const DEFAULT_ROUND2_SAMPLES = 16;
const DEFAULT_ROUND3_SAMPLES = 10;
const DEFAULT_ROUND4_SAMPLES = 6;
const DEFAULT_INNER_FP_ITERATIONS = 6;
// numFutureSamples for hungarianFutureValue calls inside the depth-2/3/4 nests.
// The deeper compute calls Hungarian many more times, so this is lower than
// the outer NUM_FUTURE_SAMPLES. Bumped to 100 to halve leaf-level variance.
const DEFAULT_INNER_HUNGARIAN_SAMPLES = 100;

export interface PrecomputeOptions {
  currentTarget: Coordinate;
  targetMode: TargetMode;
  circleRadius?: number;
  lineEnd?: Coordinate | null;
  myGroupId: string;
  /** All groups in the match (mine + opponents). Empty groups are filtered internally. */
  allGroups: ClosestGroup[];
  /** Coordinates used as the empirical future-seed distribution */
  seedPool: Coordinate[];
  requestId: number;
  /** Worker PRNG seed. Vary to re-roll sampling; hold constant for reproducibility. */
  samplingSeed?: number;
  /** Cap on fictitious-play iterations. Default 10. */
  maxIterations?: number;
  /** Compute mode. Defaults to "deep". */
  algorithm?: StrategyAlgorithm;
}

/**
 * Per-member cache for `poolDistances`. The pool itself is fixed for the
 * lifetime of the app (loaded once via `getLandSeedPool`), so a member's
 * pool-distances only need to be recomputed when that member's underlying
 * point set actually changes. The current target distance still has to be
 * recomputed on every call (it's cheap), but the heavy pool work is amortized
 * across input changes that don't touch rosters.
 *
 * Without this cache, bumping `POOL_SIZE` to 10k would make every target
 * move block the main thread for several seconds.
 *
 * Cache key includes a small content fingerprint so a member whose points
 * are mutated in place (same id, same length, different coords) misses the
 * cache. Pool reference change clears the whole cache.
 */
interface PoolDistanceCacheEntry {
  fingerprint: string;
  poolDistances: Float64Array;
}
const poolDistanceCache = new Map<string, PoolDistanceCacheEntry>();
let cachedPoolRef: Coordinate[] | null = null;

function memberFingerprint(member: ClosestGroupMember): string {
  const pts = member.data.points;
  if (pts.length === 0) return 'empty';
  // Cheap content fingerprint: length + first/last/middle coords (rounded)
  const first = pts[0];
  const last = pts[pts.length - 1];
  const mid = pts[Math.floor(pts.length / 2)];
  return `${pts.length}|${first.lat.toFixed(2)},${first.lng.toFixed(2)}|${mid.lat.toFixed(2)},${mid.lng.toFixed(2)}|${last.lat.toFixed(2)},${last.lng.toFixed(2)}`;
}

/**
 * Heavy distance precompute that needs WASM access. Runs on the main thread,
 * produces a compact payload the worker can chew on without ever touching
 * the geo libraries.
 *
 * Cost: roughly one batched `batchClosestDistances` call per member of every
 * team (~120 calls for an N=20, M=6 game). Heavy on first call but cached
 * across subsequent calls — only members whose data actually changed get
 * recomputed.
 */
export function precomputeWorkerInput(opts: PrecomputeOptions): WorkerInput {
  const { currentTarget, targetMode, circleRadius, lineEnd, myGroupId, allGroups, seedPool, requestId } = opts;

  // Cap the pool to keep memory + worker transfer reasonable.
  // Reservoir-sample if oversized so the distribution stays representative.
  const pool = capSeedPool(seedPool, MAX_SEED_POOL);

  // Pool reference changed → invalidate the entire pool-distance cache
  if (pool !== cachedPoolRef) {
    poolDistanceCache.clear();
    cachedPoolRef = pool;
  }

  const currentTargetArr = [{ coord: currentTarget, lineEnd: lineEnd ?? undefined }];
  const teams: WorkerTeam[] = [];

  for (const group of allGroups) {
    const members: WorkerMember[] = [];
    for (const member of group.members) {
      const eligible = member.enabled && member.data.points.length > 0;
      // currentDistance always recomputes — depends on the live target & is cheap
      const currentDistance = eligible ? bestDistanceMemberToTarget(member, currentTargetArr, targetMode, circleRadius) : Infinity;

      let poolDistances: Float64Array;
      if (!eligible || pool.length === 0) {
        poolDistances = new Float64Array(pool.length);
        poolDistances.fill(Infinity);
      } else {
        // Try the cache first
        const fingerprint = memberFingerprint(member);
        const cached = poolDistanceCache.get(member.id);
        if (cached && cached.fingerprint === fingerprint && cached.poolDistances.length === pool.length) {
          poolDistances = cached.poolDistances;
        } else {
          // Compute and cache. Flip the batchClosest call: pool entries become
          // "points," member points become "targets." Result per pool entry =
          // distance from that seed to the closest member point.
          poolDistances = new Float64Array(pool.length);
          const memberTargets = member.data.points.map((p) => ({ coord: p }));
          const results = batchClosestDistances(pool, memberTargets, 'point');
          for (let i = 0; i < pool.length; i++) {
            poolDistances[i] = results[i]?.distance ?? Infinity;
          }
          poolDistanceCache.set(member.id, { fingerprint, poolDistances });
        }
      }

      members.push({
        id: member.id,
        name: member.name,
        enabled: member.enabled,
        hasPoints: member.data.points.length > 0,
        currentDistance,
        poolDistances,
      });
    }

    teams.push({
      id: group.id,
      name: group.name,
      members,
    });
  }

  return {
    requestId,
    myTeamId: myGroupId,
    teams,
    poolSize: pool.length,
    numFutureSamples: NUM_FUTURE_SAMPLES,
    maxIterations: opts.maxIterations ?? DEFAULT_MAX_ITERATIONS,
    samplingSeed: opts.samplingSeed ?? DEFAULT_SAMPLING_SEED,
    refinementK: DEFAULT_REFINEMENT_K,
    round2Samples: DEFAULT_ROUND2_SAMPLES,
    round3Samples: DEFAULT_ROUND3_SAMPLES,
    round4Samples: DEFAULT_ROUND4_SAMPLES,
    innerFpIterations: DEFAULT_INNER_FP_ITERATIONS,
    innerHungarianSamples: DEFAULT_INNER_HUNGARIAN_SAMPLES,
    lookaheadDepth: DEFAULT_LOOKAHEAD_DEPTH,
    algorithm: opts.algorithm ?? 'deep',
  };
}

function bestDistanceMemberToTarget(
  member: ClosestGroupMember,
  targetArr: Array<{ coord: Coordinate; lineEnd?: Coordinate }>,
  mode: TargetMode,
  circleRadius?: number,
): number {
  if (member.data.points.length === 0) return Infinity;
  const results = batchClosestDistances(member.data.points, targetArr, mode, circleRadius);
  let min = Infinity;
  for (const r of results) if (r.distance < min) min = r.distance;
  return min;
}

function capSeedPool(pool: Coordinate[], maxSize: number): Coordinate[] {
  if (pool.length <= maxSize) return pool;
  const out: Coordinate[] = new Array(maxSize);
  for (let i = 0; i < maxSize; i++) out[i] = pool[i];
  for (let i = maxSize; i < pool.length; i++) {
    const j = Math.floor(Math.random() * (i + 1));
    if (j < maxSize) out[j] = pool[i];
  }
  return out;
}

/**
 * Build the seed pool from all enabled members across all teams. Used by both
 * the strategy effect and any future tests.
 */
export function buildSeedPool(allGroups: ClosestGroup[]): Coordinate[] {
  const pool: Coordinate[] = [];
  for (const g of allGroups) {
    for (const m of g.members) {
      if (m.enabled && m.data.points.length > 0) {
        for (const p of m.data.points) pool.push(p);
      }
    }
  }
  return pool;
}
