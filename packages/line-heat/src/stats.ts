// What the page shows, read off the simulation's sums.

import { cellAreaKm2, cellAt, WITHIN_KM, type HeatGrid, type HeatSums } from './grid';

export type HeatMetric = 'traffic' | 'within' | 'gap';

/** Km of line per km² per round, per cell. */
export function trafficOf(g: HeatGrid, s: HeatSums): Float32Array {
  const out = new Float32Array(g.cols * g.rows);
  if (s.rounds === 0) return out;
  for (let r = 0; r < g.rows; r++) {
    const per = 1 / (cellAreaKm2(g, r) * s.rounds);
    for (let c = 0; c < g.cols; c++) out[r * g.cols + c] = s.length[r * g.cols + c] * per;
  }
  return out;
}

/**
 * The average place in the game: traffic averaged by area over the cells the
 * generator drew line ends in. "2×" on the map means twice what that gets.
 */
export function drawAreaMean(g: HeatGrid, s: HeatSums, traffic: Float32Array): number {
  let sum = 0,
    area = 0;
  for (let r = 0; r < g.rows; r++) {
    const a = cellAreaKm2(g, r);
    for (let c = 0; c < g.cols; c++) {
      const i = r * g.cols + c;
      if (s.ends[i] > 0) {
        sum += traffic[i] * a;
        area += a;
      }
    }
  }
  return area > 0 ? sum / area : 0;
}

/** Share of rounds with a line within WITHIN_KM[k] of the cell centre. */
export function withinOf(g: HeatGrid, s: HeatSums, k: number): Float32Array {
  const n = g.cols * g.rows;
  const out = new Float32Array(n);
  if (s.rounds === 0) return out;
  for (let i = 0; i < n; i++) out[i] = s.within[k * n + i] / s.rounds;
  return out;
}

/** Mean distance to the nearest line, km. */
export function gapOf(g: HeatGrid, s: HeatSums): Float32Array {
  const n = g.cols * g.rows;
  const out = new Float32Array(n);
  if (s.rounds === 0) return out;
  for (let i = 0; i < n; i++) out[i] = s.gap[i] / s.rounds;
  return out;
}

/** The p-quantile of `values` over cells where `keep` holds. */
export function quantile(values: Float32Array, p: number, keep?: (i: number) => boolean): number {
  const xs: number[] = [];
  for (let i = 0; i < values.length; i++) if (!keep || keep(i)) xs.push(values[i]);
  if (xs.length === 0) return 0;
  xs.sort((a, b) => a - b);
  return xs[Math.min(xs.length - 1, Math.floor(p * (xs.length - 1)))];
}

export interface HeatReadout {
  /** Km of line per 1,000 km² per round. */
  trafficPer1000: number;
  /** Traffic over the game's average. */
  relative: number;
  /** Expected lines passing within 1 km of the spot per round (2 × 1 km × traffic). */
  within1Expected: number;
  /** Share of rounds with a line within each WITHIN_KM. */
  within: number[];
  /** Mean distance to the nearest line, km. */
  gapKm: number;
}

export function readoutAt(g: HeatGrid, s: HeatSums, mean: number, lat: number, lng: number): HeatReadout | null {
  const i = cellAt(g, lat, lng);
  if (i < 0 || s.rounds === 0) return null;
  const row = Math.floor(i / g.cols);
  const traffic = s.length[i] / (cellAreaKm2(g, row) * s.rounds);
  const n = g.cols * g.rows;
  return {
    trafficPer1000: traffic * 1000,
    relative: mean > 0 ? traffic / mean : 0,
    within1Expected: 2 * traffic,
    within: WITHIN_KM.map((_, k) => s.within[k * n + i] / s.rounds),
    gapKm: s.gap[i] / s.rounds,
  };
}
