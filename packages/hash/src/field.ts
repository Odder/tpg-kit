// "What good looks like": for every map pixel, the best hash a photo taken
// inside it can be submitted as. Rendered per Web Mercator tile, coloured in
// the worker, two ways:
//
// Zoomed in (while a tile's cells fit the budget): every input cell in reach is
// hashed — the hash is affine, so a cell's output is its row's part XOR its
// column's — and a pixel takes the best cell within the fudge of it (the rules
// let a submission sit a couple of metres from the photo). Exact to the cell,
// fudge and all: a winning cell lights up as the rounded patch to stand in.
//
// Zoomed out: the exact minimum over the pixel's own input cells by branch and
// bound (bestInBox), so a bright pixel really does hide a spot that close, and
// a dark one really doesn't. A pixel there is many times the fudge, which it
// leaves out. A pixel column is exactly one longitude cell at level
// q = z + n − 1; a pixel row covers a latitude span and takes the coarsest
// latitude level whose cells are no smaller than the row and the min over the
// one or two of them it touches — never less than the row itself.
//
// Two images per tile. The wash: every lit pixel, see-through (the layer's
// opacity) so a crowd of spots doesn't hide the map. The marks: a spot on its
// own is a few pixels wide when zoomed out — honest, but it reads as grain on
// the screen — so where the field is calm a mark is drawn solid at its true
// size, and a small one (or a small group) on its own gets a ring around it.
// The ring is only a marker: it sits in empty space and never covers the
// field. A tile computes a margin past its edges so rings and marks agree
// across tile seams.

import { IN_BITS, OUT_BITS, hashWords } from './sheet';
import { EARTH_RADIUS_KM, bestInBox, type PreparedTarget } from './invert';
import { LNG_CELL, cellWords } from './fudge';
import { work } from './work';

const IN_SCALE = 2 ** IN_BITS;
const OUT_SCALE = 2 ** OUT_BITS;
const OUT_MASK = OUT_SCALE - 1;
const DEG = Math.PI / 180;

/** Field pixels per tile side, as log2 (2⁷ = 128). */
export type FieldDetail = 6 | 7 | 8;

/**
 * Best hashed distance (km) reachable in each pixel of tile z/x/y, rows top
 * down; Infinity where nothing gets within `withinKm`. `fudgeKm`: how far a
 * submission may sit from the photo (counted where the field goes cell by cell).
 * With a margin: the tile and `margin` pixels past each side, (2ⁿ + 2·margin)²
 * values, wrapping east–west, Infinity past the map's top and bottom.
 */
export function fieldValues(
  targets: readonly PreparedTarget[],
  withinKm: number,
  n: FieldDetail,
  z: number,
  x: number,
  y: number,
  fudgeKm = 0,
  margin = 0,
): Float32Array {
  const exact = cellField(targets, withinKm, fudgeKm, n, z, x, y, margin);
  if (exact) return exact;
  const size = 2 ** n;
  const W = size + 2 * margin;
  const world = size * 2 ** z;
  const gx0 = x * size - margin;
  const gy0 = y * size - margin;
  const out = new Float32Array(W * W).fill(Infinity);
  const within = withinKm / EARTH_RADIUS_KM;

  // columns: one longitude cell each
  const q = Math.min(IN_BITS, z + n - 1);
  const qScale = 2 ** q;
  const colB = new Float64Array(W);
  for (let i = 0; i < W; i++) {
    const gx = (((gx0 + i) % world) + world) % world;
    const e = Math.abs((2 * (gx + 0.5)) / world - 1);
    colB[i] = Math.min(qScale - 1, Math.floor(e * qScale)) * 2 ** (IN_BITS - q);
  }

  // rows of latitude cells, shared by the pixel rows that touch them
  const rows = new Map<string, Float32Array>();
  const cellRow = (sign: number, p: number, k: number): Float32Array => {
    const key = `${sign}:${p}:${k}`;
    let row = rows.get(key);
    if (row) return row;
    row = new Float32Array(W);
    const a = sign * IN_SCALE + k * 2 ** (IN_BITS - p);
    // mirrored columns (and columns sharing a cell past q = 24) cost once
    const seen = new Map<number, number>();
    for (let i = 0; i < W; i++) {
      const b = colB[i];
      let km = seen.get(b);
      if (km === undefined) {
        const best = bestInBox(targets, a, b, p, q, within);
        km = best.angle * EARTH_RADIUS_KM;
        seen.set(b, km);
      }
      row[i] = km;
    }
    rows.set(key, row);
    return row;
  };

  for (let j = 0; j < W; j++) {
    const gy = gy0 + j;
    if (gy < 0 || gy >= world) continue;
    // sin(latitude) of a Mercator y is tanh(π(1 − 2y))
    const sTop = Math.tanh(Math.PI * (1 - (2 * gy) / world));
    const sBottom = Math.tanh(Math.PI * (1 - (2 * (gy + 1)) / world));
    // a row never straddles the equator: it is a pixel edge at every zoom
    const north = sTop + sBottom > 0;
    const lo = north ? sBottom : -sTop;
    const hi = north ? sTop : -sBottom;
    const p = Math.max(0, Math.min(IN_BITS, Math.floor(-Math.log2(Math.max(hi - lo, 2 ** -IN_BITS)))));
    const pScale = 2 ** p;
    const k0 = Math.min(pScale - 1, Math.floor(lo * pScale));
    const k1 = Math.min(pScale - 1, Math.max(k0, Math.ceil(hi * pScale) - 1));
    const first = cellRow(north ? 1 : 0, p, k0);
    const o = j * W;
    if (k1 === k0) {
      out.set(first, o);
    } else {
      const second = cellRow(north ? 1 : 0, p, k1);
      for (let i = 0; i < W; i++) out[o + i] = Math.min(first[i], second[i]);
    }
  }
  return out;
}

// ── zoomed in: cell by cell ──

/**
 * Cells a tile may hash one by one (~25 ns each) before branch and bound is
 * the cheaper way: 1 M at detail 6 up to 4 M (and 16 MB of scratch) at 8 —
 * from about zoom 15–16, where a pixel is a few times the fudge.
 */
const cellBudget = (n: FieldDetail) => 2 ** (n + 14);
let scratch = new Float32Array(0);

// cos/sin of an output longitude, its 22 digits split 11 + 11: two lookups and the sum formula
const HALF = 2 ** 11;
const COS_HI = new Float64Array(HALF);
const SIN_HI = new Float64Array(HALF);
const COS_LO = new Float64Array(HALF);
const SIN_LO = new Float64Array(HALF);
for (let k = 0; k < HALF; k++) {
  COS_HI[k] = Math.cos((k * Math.PI) / HALF);
  SIN_HI[k] = Math.sin((k * Math.PI) / HALF);
  COS_LO[k] = Math.cos((k * Math.PI) / OUT_SCALE);
  SIN_LO[k] = Math.sin((k * Math.PI) / OUT_SCALE);
}

/** Cells of longitude within `rad` (radians) of a point at latitude with cosine `cosLat`. */
function lngReach(rad: number, cosLat: number): number {
  if (!(rad > 0)) return 0;
  const s = Math.sin(rad);
  return (s < cosLat ? Math.asin(s / cosLat) : Math.PI) / (LNG_CELL * DEG);
}

/**
 * The field of tile z/x/y (and its margin) from every cell within the fudge
 * of it — or null when that is more cells than the budget.
 */
function cellField(
  targets: readonly PreparedTarget[],
  withinKm: number,
  fudgeKm: number,
  n: FieldDetail,
  z: number,
  x: number,
  y: number,
  margin: number,
): Float32Array | null {
  const size = 2 ** n;
  const W = size + 2 * margin;
  const world = size * 2 ** z;
  const gx0 = x * size - margin;
  const gy0 = y * size - margin;
  const d = Math.max(0, fudgeKm) / EARTH_RADIUS_KM;

  // the window (cut at the map's top and bottom), grown by the fudge: rows i (sin φ·2²⁴ ∈ [i, i+1])
  // and columns j (λ/180°·2²⁴ ∈ [j, j+1], running on past ±180°: cellWords wraps them)
  const north = Math.asin(Math.tanh(Math.PI * (1 - (2 * Math.max(0, gy0)) / world)));
  const south = Math.asin(Math.tanh(Math.PI * (1 - (2 * Math.min(world, gy0 + W)) / world)));
  const lo = Math.max(-Math.PI / 2, south - d);
  const hi = Math.min(Math.PI / 2, north + d);
  const iLo = Math.max(-IN_SCALE, Math.floor(Math.sin(lo) * IN_SCALE) - 1);
  const iHi = Math.min(IN_SCALE - 1, Math.ceil(Math.sin(hi) * IN_SCALE));
  const kMax = lngReach(d, Math.cos(Math.max(Math.abs(lo), Math.abs(hi))));
  const wWest = ((gx0 / world) * 360 - 180) / LNG_CELL;
  const wEast = (((gx0 + W) / world) * 360 - 180) / LNG_CELL;
  const jLo = Math.floor(wWest - kMax);
  const jHi = Math.ceil(wEast + kMax) - 1;
  const nR = iHi - iLo + 1;
  const nC = jHi - jLo + 1;
  if (nR <= 0 || nC <= 0 || nR * nC > cellBudget(n) * (W / size) ** 2) return null;
  work.hashed += nR * nC;

  // a cell's output: its row's part XOR its column's (the hash is affine over its bits)
  const zero = hashWords(0, 0);
  const rowP = new Int32Array(nR);
  const rowQ = new Int32Array(nR);
  for (let r = 0; r < nR; r++) {
    const h = hashWords(cellWords(iLo + r, 0).a, 0);
    rowP[r] = h.p;
    rowQ[r] = h.q;
  }
  const colP = new Int32Array(nC);
  const colQ = new Int32Array(nC);
  for (let c = 0; c < nC; c++) {
    const h = hashWords(0, cellWords(0, jLo + c).b);
    colP[c] = h.p ^ zero.p;
    colQ[c] = h.q ^ zero.q;
  }
  const nT = targets.length;
  const TX = Float64Array.from(targets, (t) => t.cosPhi * Math.cos(t.lam));
  const TY = Float64Array.from(targets, (t) => t.cosPhi * Math.sin(t.lam));
  const TZ = Float64Array.from(targets, (t) => t.sinPhi);

  // every cell's squared chord to the nearest target, Infinity past the limit
  const within = withinKm / EARTH_RADIUS_KM;
  const limit = within >= Math.PI ? Infinity : (2 * Math.sin(within / 2)) ** 2;
  const reach = Math.sqrt(limit);
  if (scratch.length < nR * nC) scratch = new Float32Array(nR * nC);
  const cells = scratch;
  for (let r = 0; r < nR; r++) {
    const P0 = rowP[r];
    const Q0 = rowQ[r];
    const o = r * nC;
    for (let c = 0; c < nC; c++) {
      const p = P0 ^ colP[c];
      // the output's sin φ alone rules out almost every cell (the chord is at least its difference)
      const sz = (((p >>> OUT_BITS) & 1) * 2 - 1) * ((p & OUT_MASK) / OUT_SCALE);
      let near = false;
      for (let t = 0; t < nT; t++) if (Math.abs(sz - TZ[t]) < reach) near = true;
      if (!near) {
        cells[o + c] = Infinity;
        continue;
      }
      const q = Q0 ^ colQ[c];
      const v = q & OUT_MASK;
      const h = v >>> 11;
      const l = v & (HALF - 1);
      const cl = COS_HI[h] * COS_LO[l] - SIN_HI[h] * SIN_LO[l];
      const sl = (SIN_HI[h] * COS_LO[l] + COS_HI[h] * SIN_LO[l]) * (((q >>> OUT_BITS) & 1) * 2 - 1);
      const rho = Math.sqrt(1 - sz * sz);
      const X = rho * cl;
      const Y = rho * sl;
      let best = Infinity;
      for (let t = 0; t < nT; t++) {
        const dx = X - TX[t];
        const dy = Y - TY[t];
        const dz = sz - TZ[t];
        const c2 = dx * dx + dy * dy + dz * dz;
        if (c2 < best) best = c2;
      }
      cells[o + c] = best < limit ? best : Infinity;
    }
  }

  // each pixel: the best cell within the fudge of it
  const edge = new Float64Array(nR + 1);
  for (let k = 0; k <= nR; k++) edge[k] = Math.asin(Math.max(-1, Math.min(1, (iLo + k) / IN_SCALE)));
  const w0 = new Float64Array(W);
  const w1 = new Float64Array(W);
  for (let c = 0; c < W; c++) {
    w0[c] = (((gx0 + c) / world) * 360 - 180) / LNG_CELL;
    w1[c] = (((gx0 + c + 1) / world) * 360 - 180) / LNG_CELL;
  }
  const out = new Float32Array(W * W).fill(Infinity);
  const best = new Float64Array(W);
  for (let r = 0; r < W; r++) {
    const gy = gy0 + r;
    if (gy < 0 || gy >= world) continue;
    const top = Math.asin(Math.tanh(Math.PI * (1 - (2 * gy) / world)));
    const bottom = Math.asin(Math.tanh(Math.PI * (1 - (2 * (gy + 1)) / world)));
    best.fill(Infinity);
    const kFrom = Math.max(0, Math.floor(Math.sin(Math.max(-Math.PI / 2, bottom - d)) * IN_SCALE) - 1 - iLo);
    const kTo = Math.min(nR - 1, Math.ceil(Math.sin(Math.min(Math.PI / 2, top + d)) * IN_SCALE) - iLo);
    for (let k = kFrom; k <= kTo; k++) {
      const la = edge[k];
      const lb = edge[k + 1];
      // the latitude gap, and where the two come closest (the poleward end: longitude reaches furthest there)
      const overlaps = lb > bottom && la < top;
      let gap = 0;
      let at: number;
      if (overlaps) {
        at = Math.max(Math.abs(Math.max(la, bottom)), Math.abs(Math.min(lb, top)));
      } else if (lb <= bottom) {
        gap = bottom - lb;
        at = Math.max(Math.abs(lb), Math.abs(bottom));
      } else {
        gap = la - top;
        at = Math.max(Math.abs(la), Math.abs(top));
      }
      if (!overlaps && !(gap < d)) continue;
      const kc = lngReach(Math.sqrt(Math.max(0, d * d - gap * gap)), Math.cos(at));
      const o = k * nC;
      for (let c = 0; c < W; c++) {
        const from = Math.max(0, Math.floor(w0[c] - kc) - jLo);
        const to = Math.min(nC - 1, Math.ceil(w1[c] + kc) - 1 - jLo);
        let m = best[c];
        for (let t = from; t <= to; t++) {
          const v = cells[o + t];
          if (v < m) m = v;
        }
        best[c] = m;
      }
    }
    const o = r * W;
    for (let c = 0; c < W; c++) {
      const c2 = best[c];
      out[o + c] = c2 < limit ? 2 * Math.asin(Math.min(1, Math.sqrt(c2) / 2)) * EARTH_RADIUS_KM : Infinity;
    }
  }
  return out;
}

// ── colouring ──

/** Colour stops over "how many decades under the limit": 0 = at the limit, 1 = 1000× closer. */
const RAMP: [number, [number, number, number]][] = [
  [0, [124, 58, 237]],
  [0.34, [219, 39, 119]],
  [0.67, [249, 115, 22]],
  [1, [253, 224, 71]],
];
const DECADES = 3;

/** The ramp's colour for `km` into px[o..o+2]. */
function paint(px: Uint8ClampedArray, o: number, km: number, withinKm: number) {
  const t = km <= 0 ? 1 : Math.min(1, Math.max(0, Math.log10(withinKm / km) / DECADES));
  let s = 1;
  while (s < RAMP.length - 1 && t > RAMP[s][0]) s++;
  const [t0, c0] = RAMP[s - 1];
  const [t1, c1] = RAMP[s];
  const f = t1 > t0 ? (t - t0) / (t1 - t0) : 0;
  px[o] = c0[0] + (c1[0] - c0[0]) * f;
  px[o + 1] = c0[1] + (c1[1] - c0[1]) * f;
  px[o + 2] = c0[2] + (c1[2] - c0[2]) * f;
}

/**
 * The wash: RGBA for the tile's own pixels (inside the margin), opaque inside
 * the limit (the layer's opacity does the rest), clear outside.
 */
export function colourField(values: Float32Array, withinKm: number, size = Math.sqrt(values.length), margin = 0): Uint8ClampedArray<ArrayBuffer> {
  const W = size + 2 * margin;
  const px = new Uint8ClampedArray(size * size * 4);
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const km = values[(r + margin) * W + c + margin];
      if (!(km < withinKm)) continue;
      const o = (r * size + c) * 4;
      paint(px, o, km, withinKm);
      px[o + 3] = 255;
    }
  }
  return px;
}

// The marks, in screen pixels: a tile spans MARK_SIZE of them at its own zoom.

/** The marks image's side: a pixel per screen pixel. */
export const MARK_SIZE = 512;
/** A mark no bigger than this either way is small: solid all through. A group this small gets a ring. */
const SMALL = 24;
/** Marks this close together are one group: one ring round a pair, not none for being near each other. */
const GROUP_GAP = 8;
/** A bigger one is solid this deep inside its edge; deeper in, the wash shows the map. */
const SOLID = 3;
/** The ring's radius: at least this, and RING_GAP clear of the mark's corners. */
const RING_MIN = 7;
const RING_GAP = 3;
const RING_W = 2;
/** Nothing else lit within this much past the ring: a ring marks one spot, not a crowd. */
const RING_LONE = 6;
const RING_MAX = Math.max(RING_MIN, (SMALL * Math.SQRT2) / 2 + RING_GAP);
/** How far around a pixel the field is judged calm or busy. */
const BUSY_R = 24;
/** Busy: lit/unlit boundary per area (1/px) past these… */
const BUSY_LO = 0.04;
const BUSY_HI = 0.08;
/** …or this much of the area lit (a lit sea with holes in it). */
const FULL_LO = 0.6;
const FULL_HI = 0.8;

const smooth = (lo: number, hi: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
};

/**
 * Field pixels a tile computes past each side so its marks match its
 * neighbours': a ring reaching in from next door, and the look around that
 * ring's mark for company.
 */
export function fieldMargin(n: FieldDetail): number {
  const ppf = MARK_SIZE / 2 ** n;
  return Math.ceil(Math.max(2 * RING_MAX + RING_W / 2 + RING_LONE, BUSY_R) / ppf) + 1;
}

/**
 * The marks over the tile's values (with their margin): RGBA, `side`² — 1×1
 * and clear when there are none. Where the field is calm, a small mark is
 * solid and a big one solid along its edge, and a small group on its own gets
 * a ring; where it's busy (a crowd, or a lit sea) the wash alone shows it.
 */
export function colourMarks(values: Float32Array, withinKm: number, size: number, margin: number): { marks: Uint8ClampedArray<ArrayBuffer>; side: number } {
  const W = size + 2 * margin;
  const N = W * W;
  const ppf = MARK_SIZE / size;
  const lit = new Uint8Array(N);
  let any = false;
  for (let i = 0; i < N; i++) {
    if (values[i] < withinKm) {
      lit[i] = 1;
      any = true;
    }
  }
  if (!any) return { marks: new Uint8ClampedArray(4), side: 1 };

  // summed-area tables: lit pixels, and lit/unlit boundary (the window's own edge isn't any)
  const W1 = W + 1;
  const litSum = new Int32Array(W1 * W1);
  const edgeSum = new Int32Array(W1 * W1);
  for (let r = 0; r < W; r++) {
    let lits = 0;
    let edges = 0;
    for (let c = 0; c < W; c++) {
      const i = r * W + c;
      if (lit[i]) {
        lits++;
        if (c > 0 && !lit[i - 1]) edges++;
        if (c < W - 1 && !lit[i + 1]) edges++;
        if (r > 0 && !lit[i - W]) edges++;
        if (r < W - 1 && !lit[i + W]) edges++;
      }
      litSum[(r + 1) * W1 + c + 1] = litSum[r * W1 + c + 1] + lits;
      edgeSum[(r + 1) * W1 + c + 1] = edgeSum[r * W1 + c + 1] + edges;
    }
  }
  const k = Math.ceil(BUSY_R / ppf);
  const calm = (r: number, c: number) => {
    const r0 = Math.max(0, r - k);
    const r1 = Math.min(W, r + k + 1);
    const c0 = Math.max(0, c - k);
    const c1 = Math.min(W, c + k + 1);
    const box = (t: Int32Array) => t[r1 * W1 + c1] - t[r0 * W1 + c1] - t[r1 * W1 + c0] + t[r0 * W1 + c0];
    const area = (r1 - r0) * (c1 - c0);
    return (1 - smooth(BUSY_LO, BUSY_HI, box(edgeSum) / (area * ppf))) * (1 - smooth(FULL_LO, FULL_HI, box(litSum) / area));
  };

  // the marks (8-connected), and the groups they make
  const marks = pieces(lit, values, W, 1, ppf);
  const groups = pieces(lit, values, W, Math.floor(GROUP_GAP / ppf) + 1, ppf);

  const px = new Uint8ClampedArray(MARK_SIZE * MARK_SIZE * 4);
  let drawn = false;

  // solid: all of a small mark, the edge of a big one
  const R = Math.ceil(SOLID / ppf);
  const near: number[] = [];
  for (let fr = margin; fr < margin + size; fr++) {
    for (let fc = margin; fc < margin + size; fc++) {
      const i = fr * W + fc;
      if (!lit[i]) continue;
      const whole = marks.small[marks.label[i]] === 1;
      near.length = 0;
      if (!whole) {
        for (let dr = -R; dr <= R; dr++) {
          for (let dc = -R; dc <= R; dc++) if (!lit[i + dr * W + dc]) near.push(dr, dc);
        }
        if (!near.length) continue;
      }
      const quiet = calm(fr, fc);
      if (!(quiet > 0)) continue;
      const bx = (fc - margin) * ppf;
      const by = (fr - margin) * ppf;
      for (let iy = 0; iy < ppf; iy++) {
        for (let ix = 0; ix < ppf; ix++) {
          let a = quiet;
          if (!whole) {
            const X = ix + 0.5;
            const Y = iy + 0.5;
            let depth = Infinity;
            for (let t = 0; t < near.length; t += 2) {
              const gy = near[t] * ppf;
              const gx = near[t + 1] * ppf;
              depth = Math.min(depth, Math.hypot(Math.max(gx - X, 0, X - gx - ppf), Math.max(gy - Y, 0, Y - gy - ppf)));
            }
            a *= Math.min(1, SOLID + 0.5 - depth);
          }
          if (!(a > 0)) continue;
          const o = ((by + iy) * MARK_SIZE + bx + ix) * 4;
          paint(px, o, values[i], withinKm);
          px[o + 3] = a * 255;
          drawn = true;
        }
      }
    }
  }

  // rings: round each small group with nothing else near it, in the empty space only
  const { label, top, bottom, left, right, best, small } = groups;
  const rgb = new Uint8ClampedArray(3);
  for (let l = 0; l < small.length; l++) {
    if (!small[l]) continue;
    const w = (right[l] - left[l] + 1) * ppf;
    const h = (bottom[l] - top[l] + 1) * ppf;
    const cx = ((left[l] + right[l] + 1) / 2 - margin) * ppf;
    const cy = ((top[l] + bottom[l] + 1) / 2 - margin) * ppf;
    const rad = Math.max(RING_MIN, Math.hypot(w, h) / 2 + RING_GAP);
    const out = rad + RING_W;
    if (cx + out < 0 || cy + out < 0 || cx - out > MARK_SIZE || cy - out > MARK_SIZE) continue;
    const look = rad + RING_LONE;
    let alone = true;
    const r0 = Math.max(0, Math.floor((cy - look) / ppf) + margin);
    const r1 = Math.min(W - 1, Math.floor((cy + look) / ppf) + margin);
    const c0 = Math.max(0, Math.floor((cx - look) / ppf) + margin);
    const c1 = Math.min(W - 1, Math.floor((cx + look) / ppf) + margin);
    for (let r = r0; r <= r1 && alone; r++) {
      for (let c = c0; c <= c1; c++) {
        const i = r * W + c;
        if (!lit[i] || label[i] === l) continue;
        const gx = (c - margin) * ppf;
        const gy = (r - margin) * ppf;
        if (Math.hypot(Math.max(gx - cx, 0, cx - gx - ppf), Math.max(gy - cy, 0, cy - gy - ppf)) < look) {
          alone = false;
          break;
        }
      }
    }
    if (!alone) continue;
    paint(rgb, 0, best[l], withinKm);
    const x0 = Math.max(0, Math.floor(cx - out));
    const x1 = Math.min(MARK_SIZE - 1, Math.ceil(cx + out));
    const y0 = Math.max(0, Math.floor(cy - out));
    const y1 = Math.min(MARK_SIZE - 1, Math.ceil(cy + out));
    for (let iy = y0; iy <= y1; iy++) {
      for (let ix = x0; ix <= x1; ix++) {
        const a = Math.min(1, RING_W / 2 + 0.5 - Math.abs(Math.hypot(ix + 0.5 - cx, iy + 0.5 - cy) - rad));
        if (!(a > 0)) continue;
        if (lit[(Math.floor(iy / ppf) + margin) * W + Math.floor(ix / ppf) + margin]) continue;
        const o = (iy * MARK_SIZE + ix) * 4;
        if (a * 255 <= px[o + 3]) continue;
        px[o] = rgb[0];
        px[o + 1] = rgb[1];
        px[o + 2] = rgb[2];
        px[o + 3] = a * 255;
        drawn = true;
      }
    }
  }
  return drawn ? { marks: px, side: MARK_SIZE } : { marks: new Uint8ClampedArray(4), side: 1 };
}

/**
 * The lit set's pieces: pixels within `reach` of each other (rows and columns;
 * 1 is 8-connected) are one. With each piece's box, its best value, and
 * whether it is small: SMALL or less both ways, and wholly in the window (the
 * margin sees all of any that matters).
 */
function pieces(lit: Uint8Array, values: Float32Array, W: number, reach: number, ppf: number) {
  const N = W * W;
  const label = new Int32Array(N).fill(-1);
  const parent: number[] = [];
  const find = (a: number) => {
    while (parent[a] !== a) a = parent[a] = parent[parent[a]];
    return a;
  };
  for (let r = 0; r < W; r++) {
    for (let c = 0; c < W; c++) {
      if (!lit[r * W + c]) continue;
      // every pixel already seen within reach: the rows above, and this one's left
      let l = -1;
      for (let rr = Math.max(0, r - reach); rr <= r; rr++) {
        const to = rr === r ? c - 1 : Math.min(W - 1, c + reach);
        for (let cc = Math.max(0, c - reach); cc <= to; cc++) {
          const j = rr * W + cc;
          if (label[j] < 0) continue;
          const a = find(label[j]);
          if (l < 0) l = a;
          else if (a !== l) parent[a] = l;
        }
      }
      if (l < 0) {
        l = parent.length;
        parent.push(l);
      }
      label[r * W + c] = l;
    }
  }
  const L = parent.length;
  const top = new Int32Array(L).fill(W);
  const bottom = new Int32Array(L).fill(-1);
  const left = new Int32Array(L).fill(W);
  const right = new Int32Array(L).fill(-1);
  const best = new Float64Array(L).fill(Infinity);
  for (let i = 0; i < N; i++) {
    if (!lit[i]) continue;
    const l = (label[i] = find(label[i]));
    const r = Math.floor(i / W);
    const c = i - r * W;
    top[l] = Math.min(top[l], r);
    bottom[l] = Math.max(bottom[l], r);
    left[l] = Math.min(left[l], c);
    right[l] = Math.max(right[l], c);
    best[l] = Math.min(best[l], values[i]);
  }
  const small = new Uint8Array(L);
  for (let l = 0; l < L; l++) {
    if (bottom[l] < 0 || top[l] === 0 || left[l] === 0 || bottom[l] === W - 1 || right[l] === W - 1) continue;
    small[l] = (right[l] - left[l] + 1) * ppf <= SMALL && (bottom[l] - top[l] + 1) * ppf <= SMALL ? 1 : 0;
  }
  return { label, top, bottom, left, right, best, small };
}

/**
 * Tile z/x/y ready to draw: the wash (2ⁿ pixels a side) and the marks
 * (`side`), and how long the hashing and the drawing took (ms).
 */
export function fieldTile(
  targets: readonly PreparedTarget[],
  withinKm: number,
  n: FieldDetail,
  z: number,
  x: number,
  y: number,
  fudgeKm = 0,
): { wash: Uint8ClampedArray<ArrayBuffer>; size: number; marks: Uint8ClampedArray<ArrayBuffer>; side: number; hashMs: number; drawMs: number } {
  const t0 = performance.now();
  const margin = fieldMargin(n);
  const values = fieldValues(targets, withinKm, n, z, x, y, fudgeKm, margin);
  const t1 = performance.now();
  const size = 2 ** n;
  const wash = colourField(values, withinKm, size, margin);
  const marks = colourMarks(values, withinKm, size, margin);
  return { wash, size, ...marks, hashMs: t1 - t0, drawMs: performance.now() - t1 };
}

/** The legend's colours, for the page: [fraction of decades, css colour]. */
export const FIELD_LEGEND: { at: number; css: string }[] = RAMP.map(([at, [r, g, b]]) => ({ at, css: `rgb(${r}, ${g}, ${b})` }));
export const FIELD_DECADES = DECADES;
