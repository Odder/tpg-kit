// The pool of places a TPG target could actually land.
//
// The shared land pool is uniform over every landmass, Antarctica included.
// Real rounds never go there — there's nothing to photograph and nobody to
// guess it — and leaving it in quietly rewards whoever happens to have a pin
// nearest the ice, which is noise, not skill. So the tournament scores every
// matchup over land *excluding* Antarctica.

import { getLandSeedPoolOfSize } from '@tpg-kit/targets';
import type { Coordinate } from '@tpg-kit/base';

/**
 * The Antarctic Treaty boundary. A round line rather than the Antarctic Circle
 * (66.56°S) because it's the boundary the continent is normally defined by, and
 * it keeps the southern tips of South America and New Zealand comfortably in.
 */
export const ANTARCTIC_LIMIT_LAT = -60;

export function isAntarctic(c: Coordinate): boolean {
  return c.lat < ANTARCTIC_LIMIT_LAT;
}

/**
 * `size` possible targets, uniform on land, with Antarctica dropped. The
 * underlying pool is deterministic and a larger one is a strict superset of a
 * smaller one, so we over-request and take the first `size` survivors — you
 * get the number you asked for, not the number that happened to be left.
 */
export async function getTargetPool(size: number): Promise<Coordinate[]> {
  // Antarctica is roughly a tenth of the world's land; ask for a fifth extra
  // so one round of over-requesting is virtually always enough.
  let request = Math.ceil(size * 1.2);
  for (let attempt = 0; attempt < 3; attempt++) {
    const pool = await getLandSeedPoolOfSize(request);
    const kept = pool.filter((c) => !isAntarctic(c));
    if (kept.length >= size || attempt === 2) return kept.slice(0, size);
    request = Math.ceil(request * (size / Math.max(kept.length, 1)) * 1.1);
  }
  return [];
}
