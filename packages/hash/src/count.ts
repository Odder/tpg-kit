// Every input cell on Earth whose hash lands within a distance of a target,
// counted exactly. The hash is affine and onto (rank 46 over its 46 output
// bits), so every output has exactly 8 input words — a coset of the 3-bit
// kernel — and each word is two cells, east and west (the sheet drops the
// longitude's sign). So the cells are the output points in the circle, ×16.
// Those sit on a grid of sin φ × λ: rows of sin φ, and in each row a run of
// longitudes in reach, its ends settled with the distance the scoring uses.

import { IN_BITS, OUT_BITS, decodeOutput } from './sheet';
import { EARTH_RADIUS_KM, HASH_RANK, KERNEL, centralAngle } from './invert';

const OUT_SCALE = 2 ** OUT_BITS;
const OUT_TOP = OUT_SCALE - 1;
const DEG = Math.PI / 180;

/** Input words per output: 8. */
export const WORDS_PER_OUTPUT = 2 ** KERNEL.length;
/** Every cell on Earth: 2⁴⁹ input words, east and west. */
export const ALL_CELLS = 2 ** (2 * IN_BITS + 2);
/** A cell's area, m² — the same everywhere (sin φ × λ is an equal-area grid): ~0.45 m². */
export const CELL_AREA_M2 = (4 * Math.PI * (EARTH_RADIUS_KM * 1000) ** 2) / ALL_CELLS;

export interface CellCount {
  km: number;
  /** Distinct hashes (output points) within km of a target. */
  outputs: number;
  /** Cells on the map whose hash is one of them: 16 each. */
  cells: number;
  ms: number;
}

/** Cells whose hash lands within `km` of the nearest target (≤, as the scoring counts it). */
export function countWithin(targets: readonly { lat: number; lng: number }[], km: number): CellCount {
  const t0 = performance.now();
  // onto, or some outputs have no inputs and the ×16 is wrong
  if (HASH_RANK !== 2 * (OUT_BITS + 1)) throw new Error(`the hash is not onto (rank ${HASH_RANK})`);
  const d = km / EARTH_RADIUS_KM;
  // per row and side (sign of sin φ, its digits, sign of λ): runs of λ digits in reach
  const runs = new Map<number, [number, number][]>();
  const add = (key: number, run: [number, number]) => {
    const list = runs.get(key);
    if (list) list.push(run);
    else runs.set(key, [run]);
  };

  for (const t of targets) {
    const inReach = (p: number, q: number) => {
      const h = decodeOutput(p, q);
      return centralAngle(h.lat, h.lng, t.lat, t.lng) * EARTH_RADIUS_KM <= km;
    };
    const phi = t.lat * DEG;
    const sLo = Math.sin(Math.max(-Math.PI / 2, phi - d));
    const sHi = Math.sin(Math.min(Math.PI / 2, phi + d));
    for (const sigma of [0, 1]) {
      // rows u: sin φ = ±u·2⁻²², a row past each end in case of rounding
      const from = sigma ? Math.max(0, sLo) : Math.max(0, -sHi);
      const to = sigma ? Math.max(0, sHi) : Math.max(0, -sLo);
      const uLo = Math.max(0, Math.floor(from * OUT_SCALE) - 1);
      const uHi = Math.min(OUT_TOP, Math.ceil(to * OUT_SCALE) + 1);
      for (let u = uLo; u <= uHi; u++) {
        const sinPhi = ((sigma ? 1 : -1) * u) / OUT_SCALE;
        const cosPhi = Math.sqrt(1 - sinPhi * sinPhi);
        // half the run, degrees: cos Δλ ≥ c
        const c = (Math.cos(d) - sinPhi * Math.sin(phi)) / (cosPhi * Math.cos(phi));
        const w = c <= -1 ? 180 : c >= 1 ? 0 : Math.acos(c) / DEG;
        for (const tau of [0, 1]) {
          const key = ((sigma * OUT_SCALE + u) << 1) | tau;
          const p = sigma * OUT_SCALE + u;
          const q = (v: number) => tau * OUT_SCALE + v;
          if (w >= 180) {
            add(key, [0, OUT_TOP]);
            continue;
          }
          // [λ − w, λ + w] on the circle: the copies a turn either way catch the antimeridian
          for (const turn of [-360, 0, 360]) {
            const lo = t.lng - w + turn;
            const hi = t.lng + w + turn;
            // this side's digits: λ = ±v·180°/2²²
            const vFrom = tau ? (lo * OUT_SCALE) / 180 : (-hi * OUT_SCALE) / 180;
            const vTo = tau ? (hi * OUT_SCALE) / 180 : (-lo * OUT_SCALE) / 180;
            if (vTo < -1 || vFrom > OUT_TOP + 1) continue;
            let v0 = Math.max(0, Math.floor(vFrom) - 1);
            let v1 = Math.min(OUT_TOP, Math.ceil(vTo) + 1);
            // the ends exactly: in reach is one run along a row's side, so trim and grow from the ends
            while (v0 <= v1 && !inReach(p, q(v0))) v0++;
            while (v1 >= v0 && !inReach(p, q(v1))) v1--;
            if (v0 > v1) continue;
            while (v0 > 0 && inReach(p, q(v0 - 1))) v0--;
            while (v1 < OUT_TOP && inReach(p, q(v1 + 1))) v1++;
            add(key, [v0, v1]);
          }
        }
      }
    }
  }

  // runs of different targets (or turns) may overlap: merge, then count
  let outputs = 0;
  for (const list of runs.values()) {
    list.sort((x, y) => x[0] - y[0]);
    let [a, b] = list[0];
    for (let i = 1; i < list.length; i++) {
      const [c, e] = list[i];
      if (c <= b + 1) b = Math.max(b, e);
      else {
        outputs += b - a + 1;
        a = c;
        b = e;
      }
    }
    outputs += b - a + 1;
  }
  return { km, outputs, cells: outputs * WORDS_PER_OUTPUT * 2, ms: performance.now() - t0 };
}
