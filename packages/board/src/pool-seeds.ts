// The board's seed pool, baked at publish time.
//
// The Players/Seeds/Head-to-head analysis rates coverage against the
// competition's real target distribution. That used to mean embedding round
// 1's raw generator settings — including multi-MB custom GeoJSONs — in the
// public snapshot, and having every viewer re-run the constrained sampling.
// Publishing failed the Worker's snapshot cap, and the page paid for it.
//
// Instead the HOST samples the pool once when publishing/updating the board,
// and the snapshot carries only the sampled coordinates (~150 KB at 8k points).
// Nothing goes stale: the pool is a static property of the draw area, and the
// per-viewer rank computation (live player sheets → distance rows) is
// unchanged — as is its IndexedDB cache/cooldown, since that part still costs
// real time.

import type { Coordinate } from '@tpg-kit/geo';
import type { HostRound } from '@tpg-kit/scoring';
import type { GenerationSettings } from '@tpg-kit/targets';
import { samplePointPool } from '@tpg-kit/targets';

/**
 * Pool size for a competition's own draw area. The area is usually far smaller
 * than the world, so 8k is much denser than the 40k-on-all-land fallback pool.
 */
export const POOL_SEED_COUNT = 8_000;

// 4 decimals ≈ 11 m — noise at the km scale the coverage analysis works on,
// and it keeps the baked pool compact in JSON.
const PRECISION = 1e4;

/** Pack pool coordinates for the snapshot: a flat [lat, lng, lat, lng, …] array. */
export function encodePoolSeeds(points: Coordinate[]): number[] {
  const out = new Array<number>(points.length * 2);
  for (let i = 0; i < points.length; i++) {
    out[i * 2] = Math.round(points[i].lat * PRECISION) / PRECISION;
    out[i * 2 + 1] = Math.round(points[i].lng * PRECISION) / PRECISION;
  }
  return out;
}

/** Unpack a snapshot's baked pool (inverse of `encodePoolSeeds`). */
export function decodePoolSeeds(flat: number[]): Coordinate[] {
  const out = new Array<Coordinate>(Math.floor(flat.length / 2));
  for (let i = 0; i < out.length; i++) out[i] = { lat: flat[i * 2], lng: flat[i * 2 + 1] };
  return out;
}

/**
 * The generator whose distribution the board should be rated against: round
 * 1's, and only for point draws. (Line pools would need a full constrained
 * line draw per entry — far too slow at pool sizes; those boards use the world
 * land pool.) Mirrors what the snapshot used to decide when embedding raw
 * generation settings.
 *
 * Deliberately the UNRESOLVED settings — a round snapshot stores the
 * carry-over RECIPE, not the zones a particular round carried, and nothing
 * here materializes it. The pool describes the competition's draw area, which
 * is a fixed property of the game; carry-over only conditions where any single
 * round lands, and over a season a repulsion rule covers the same ground. If
 * this baked a conditioned pool instead, every player's coverage rating would
 * shift on each publish for reasons no viewer could see.
 */
export function poolGenerationOf(rounds: HostRound[]): GenerationSettings | null {
  const first = rounds.filter((r) => r.status === 'locked' && r.outcome)[0]?.snapshot;
  return first?.targetMode === 'point' && first.generation?.targetMode === 'point' ? first.generation : null;
}

/**
 * Sample the board's seed pool from the competition's own draw, encoded for the
 * snapshot. Undefined when the competition isn't a point draw — or when
 * sampling fails, where the board falls back to the world land pool exactly as
 * it would have when sampling in the viewer failed.
 */
export async function bakePoolSeeds(rounds: HostRound[], size: number = POOL_SEED_COUNT): Promise<number[] | undefined> {
  const gen = poolGenerationOf(rounds);
  if (!gen) return undefined;
  try {
    return encodePoolSeeds(await samplePointPool(gen, size));
  } catch (e) {
    console.warn('[leaderboard] baking the seed pool failed — the board will use the land pool:', e);
    return undefined;
  }
}
