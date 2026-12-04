// Shared "territory" coverage colouring — one source of truth for both the
// World Cup Players tab and the public leaderboard Players tab. Colours each
// land seed by where a competitor ranks across the whole field at that spot.

import { NO_DATA_DISTANCE_KM } from './simulate';

export const TERRITORY_GOLD = '#f1d77d';
export const TERRITORY_CRIMSON = '#881337';
const GREEN = [34, 197, 94];
const BLUE = [59, 130, 246];
const RED = [239, 68, 68];

function lerpRgb(a: number[], b: number[], t: number): string {
  const c = a.map((v, k) => Math.round(v + (b[k] - v) * t));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

/** Field-rank percentile → band colour. gold = top 3, crimson = bottom 3. */
export function territoryColor(pct: number, rank: number, fieldSize: number): string {
  if (rank < 3) return TERRITORY_GOLD;
  if (rank >= fieldSize - 3) return TERRITORY_CRIMSON;
  if (pct <= 0.25) return lerpRgb(GREEN, GREEN, 0);
  if (pct >= 0.75) return lerpRgb(RED, RED, 0);
  return pct <= 0.5 ? lerpRgb(GREEN, BLUE, (pct - 0.25) / 0.25) : lerpRgb(BLUE, RED, (pct - 0.5) / 0.25);
}

/**
 * Per-seed colours for one competitor: at each seed, count how many of the
 * field are closer, map that rank to a band colour. `goldenShare` = fraction of
 * seeds where they're top-3 on Earth.
 */
export function computeTerritory(myRow: Float64Array, fieldRows: (Float64Array | null)[], seedCount: number): { colors: string[]; goldenShare: number } {
  const n = fieldRows.length;
  const colors: string[] = new Array(seedCount);
  let golden = 0;
  for (let s = 0; s < seedCount; s++) {
    const mine = myRow[s];
    let better = 0;
    for (let j = 0; j < n; j++) {
      const r = fieldRows[j];
      const dist = r ? r[s] : NO_DATA_DISTANCE_KM;
      if (dist < mine) better++;
    }
    if (better < 3) golden++;
    colors[s] = territoryColor(better / Math.max(n - 1, 1), better, n);
  }
  return { colors, goldenShare: golden / seedCount };
}
