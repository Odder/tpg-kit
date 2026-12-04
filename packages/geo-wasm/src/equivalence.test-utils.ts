// Shared by the equivalence tests: seeded synthetic points, the WASM bytes, and the tolerances,
// each derived from what the kernels actually do.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Coordinate } from '@tpg-kit/geo';

/** The committed geo-wasm binary, as bytes. */
export const geoWasmBytes = (): Uint8Array => readFileSync(new URL('./wasm/geo_wasm_bg.wasm', import.meta.url));

/** A Delusional package's .wasm, as bytes. */
export function delusionalBytes(pkg: 'midpoint-proximity' | 'point-proximity'): Uint8Array {
  const require = createRequire(import.meta.url);
  const file = pkg === 'midpoint-proximity' ? 'delusional_geo_midpoint_proximity_bg.wasm' : 'delusional_geo_point_proximity_bg.wasm';
  return readFileSync(require.resolve(`@delusional/${pkg}/${file}`));
}

/** mulberry32: a small seeded generator, so every run sees the same points. */
export function rng(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A point uniform on the sphere. */
export const randomPoint = (r: () => number): Coordinate => ({
  lat: (Math.asin(2 * r() - 1) * 180) / Math.PI,
  lng: r() * 360 - 180,
});

export const randomPoints = (r: () => number, n: number): Coordinate[] => Array.from({ length: n }, () => randomPoint(r));

// ── Tolerances ────────────────────────────────────────────────────────────────

/**
 * Distances. WASM's haversine uses R = 6371.0 km, geo's turf path R = 6371.0088 km, so every
 * WASM distance is 1.3813e-6 smaller, relatively.
 */
export const DISTANCE_REL = 2e-6;

/** Midpoints: both are the great-circle midpoint; they agree to about 1e-11 km. */
export const MIDPOINT_KM = 1e-9;

/**
 * find_best_pair's ranking. lib.rs ranks pairs by the squared chord from the target to a
 * midpoint normalised with fast_inv_sqrt, whose relative error is up to 1.75e-3 (always low). A
 * pair's metric is then c(1+e) + e^2 for its true squared chord c and some e in [-1.75e-3, 0],
 * so the pair it picks can have a true squared chord up to (c + E^2) / (1 - E) for the best c.
 * (find_top_midpoints ranks by -dot|dot|/|a+b|^2, which is exact: see TIE_KM.)
 */
export const RANK_E = 1.75e-3;

/** find_top_midpoints: two pairs this close (km) to the target may swap ranks by rounding. */
export const TIE_KM = 1e-6;

const R_TURF = 6371.0088;

/** The squared chord, on the unit sphere, of a great-circle distance in km. */
export function chordSq(km: number): number {
  const c = 2 * Math.sin(km / (2 * R_TURF));
  return c * c;
}

/** Could find_best_pair pick a pair whose true squared chord is `cw` when the best one has `cj`? */
export const withinRankBand = (cw: number, cj: number): boolean => cw <= (cj + RANK_E * RANK_E) / (1 - RANK_E) + 1e-15;
