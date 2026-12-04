// Player × land-seed distance matrix.
//
// For each matched player we compute the closest distance from their coverage
// to every seed in the uniform-on-land pool, in one WASM batch call per player
// (seeds as "points", the player's coverage as "targets"). Everything the tab
// shows — odds, match probabilities, win maps — is derived from this matrix.

import type { Coordinate, Point } from '@tpg-kit/geo';
import { batchClosestDistances } from '@tpg-kit/geo';

export interface MatrixProgress {
  done: number;
  total: number;
  playerName: string;
}

/**
 * Build distance rows for each named point set. Yields to the event loop
 * between players so progress can paint.
 */
export async function buildDistanceRows(
  playerPoints: Map<string, Point[]>,
  seeds: Coordinate[],
  onProgress?: (p: MatrixProgress) => void,
  signal?: { cancelled: boolean },
): Promise<Map<string, Float64Array>> {
  const rows = new Map<string, Float64Array>();
  const total = playerPoints.size;
  let done = 0;

  for (const [name, points] of playerPoints) {
    if (signal?.cancelled) break;
    onProgress?.({ done, total, playerName: name });

    if (points.length > 0) {
      const targets = points.map((p) => ({ coord: { lat: p.lat, lng: p.lng } }));
      const result = batchClosestDistances(seeds, targets, 'point');
      const row = new Float64Array(seeds.length);
      for (let i = 0; i < result.length; i++) row[i] = result[i].distance;
      rows.set(name, row);
    }

    done++;
    onProgress?.({ done, total, playerName: name });
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  return rows;
}

/** Median of a distance row — a player's "coverage rating" in km. */
export function medianDistance(row: Float64Array): number {
  const sorted = Float64Array.from(row).sort();
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Percentile (0–100) of a distance row. */
export function percentileDistance(row: Float64Array, pct: number): number {
  const sorted = Float64Array.from(row).sort();
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.round((pct / 100) * (sorted.length - 1))));
  return sorted[idx];
}
