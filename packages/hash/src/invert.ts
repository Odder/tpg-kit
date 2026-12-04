// Reverse hashing. The sheet's hash is linear over GF(2) — output = M·input ⊕ c
// for a 46×49 bit matrix M of rank 46 (sheet.ts) — so inverting it is linear
// algebra, not search:
//
//   - every output has exactly 8 preimage cells (a 3-dimensional kernel), and
//     each cell is two places on the map, east and west (the longitude's sign
//     never enters the hash);
//   - for any box of input cells (a map pixel, the screen) the set of outputs
//     it can reach is an affine subspace, and the reachable output nearest the
//     target is found exactly by branch and bound over the output's digits in
//     order of significance, bounding each branch by the exact spherical
//     distance from the target to the lat/lng box its decided digits allow.
//
// An input cell: the latitude sign s, latitude digits N (|sin φ| ∈ (N, N+1]·2⁻²⁴)
// and longitude digits M (|λ|/180° ∈ (M, M+1]·2⁻²⁴), as the words
// a = s·2²⁴ + N and b = M. A dyadic BOX fixes s, the top p latitude digits and
// the top q longitude digits.

import { CONSTANT_COLUMN, INPUT_COLUMNS, IN_BITS, OUT_BITS, decodeOutput, hashWords, inputWords, type SheetHash } from './sheet';
import { work } from './work';

export const EARTH_RADIUS_KM = 6371.0088;
const IN_SCALE = 2 ** IN_BITS;
const OUT_SCALE = 2 ** OUT_BITS;
const OUT_TOP = OUT_SCALE - 1;
const TWO_PI = 2 * Math.PI;
const DEG = Math.PI / 180;

// ── the search order ──
//
// Output digits are decided in order: σ (lat sign), τ (lng sign), then lat and
// lng digit 1, digit 2, … interleaved. Order position t lives in two words:
// t 0–22 in h (bit 22 − t), t 23–45 in l (bit 45 − t), so "earliest
// position" is "highest bit".
const POSITIONS = 2 * (OUT_BITS + 1);

/** The P/Q slot of order position t: [word (0 = P, 1 = Q), bit]. */
function slotOf(t: number): [0 | 1, number] {
  if (t === 0) return [0, OUT_BITS];
  if (t === 1) return [1, OUT_BITS];
  const k = t >> 1;
  return [(t & 1) as 0 | 1, OUT_BITS - k];
}

// P/Q → order layout, eight bits at a time
const PERM_H = new Int32Array(6 * 256);
const PERM_L = new Int32Array(6 * 256);
(() => {
  const posOf = new Int32Array(2 * 32).fill(-1);
  for (let t = 0; t < POSITIONS; t++) {
    const [w, bit] = slotOf(t);
    posOf[w * 32 + bit] = t;
  }
  for (let chunk = 0; chunk < 6; chunk++) {
    const w = chunk < 3 ? 0 : 1;
    const base = (chunk % 3) * 8;
    for (let v = 0; v < 256; v++) {
      let h = 0;
      let l = 0;
      for (let bit = 0; bit < 8; bit++) {
        if (!(v & (1 << bit)) || base + bit > OUT_BITS) continue;
        const t = posOf[w * 32 + base + bit];
        if (t < 23) h |= 1 << (22 - t);
        else l |= 1 << (45 - t);
      }
      PERM_H[chunk * 256 + v] = h;
      PERM_L[chunk * 256 + v] = l;
    }
  }
})();

function orderH(p: number, q: number): number {
  return (
    PERM_H[p & 255] ^
    PERM_H[256 + ((p >>> 8) & 255)] ^
    PERM_H[512 + ((p >>> 16) & 255)] ^
    PERM_H[768 + (q & 255)] ^
    PERM_H[1024 + ((q >>> 8) & 255)] ^
    PERM_H[1280 + ((q >>> 16) & 255)]
  );
}
function orderL(p: number, q: number): number {
  return (
    PERM_L[p & 255] ^
    PERM_L[256 + ((p >>> 8) & 255)] ^
    PERM_L[512 + ((p >>> 16) & 255)] ^
    PERM_L[768 + (q & 255)] ^
    PERM_L[1024 + ((q >>> 8) & 255)] ^
    PERM_L[1280 + ((q >>> 16) & 255)]
  );
}

const bitAt = (h: number, l: number, t: number) => (t < 23 ? (h >>> (22 - t)) & 1 : (l >>> (45 - t)) & 1);
const topPosition = (h: number, l: number) => (h ? Math.clz32(h) - 9 : 23 + Math.clz32(l) - 9);

/** Input index i (0 = lat sign, 1–24 lat digits, 25–48 lng digits) as a/b words. */
function inputUnit(i: number): [number, number] {
  if (i === 0) return [IN_SCALE, 0];
  if (i <= IN_BITS) return [2 ** (IN_BITS - i), 0];
  return [0, 2 ** (2 * IN_BITS - i)];
}

// ── the reachable outputs of a box: a basis in reduced row echelon form ──

interface LevelBasis {
  size: number;
  h: Int32Array;
  l: Int32Array;
  /** the input bits each vector is made of */
  a: Int32Array;
  b: Int32Array;
  pivot: Int8Array;
  /** vector index per order position, −1 where none starts */
  at: Int8Array;
  /** the first free position at or after t (POSITIONS when none), t = 0…POSITIONS */
  next: Int8Array;
}

/** Reduced echelon basis of the outputs spanned by the given input indices. */
function basisOf(inputs: number[]): LevelBasis {
  const vecs: { h: number; l: number; a: number; b: number; t: number }[] = [];
  for (const i of inputs) {
    const [p, q] = INPUT_COLUMNS[i];
    let h = orderH(p, q);
    let l = orderL(p, q);
    let [a, b] = inputUnit(i);
    for (const v of vecs) {
      if (bitAt(h, l, v.t)) {
        h ^= v.h;
        l ^= v.l;
        a ^= v.a;
        b ^= v.b;
      }
    }
    if (!(h | l)) continue;
    const t = topPosition(h, l);
    for (const v of vecs) {
      if (bitAt(v.h, v.l, t)) {
        v.h ^= h;
        v.l ^= l;
        v.a ^= a;
        v.b ^= b;
      }
    }
    vecs.push({ h, l, a, b, t });
  }
  vecs.sort((x, y) => x.t - y.t);
  const n = vecs.length;
  const basis: LevelBasis = {
    size: n,
    h: Int32Array.from(vecs, (v) => v.h),
    l: Int32Array.from(vecs, (v) => v.l),
    a: Int32Array.from(vecs, (v) => v.a),
    b: Int32Array.from(vecs, (v) => v.b),
    pivot: Int8Array.from(vecs, (v) => v.t),
    at: new Int8Array(POSITIONS).fill(-1),
    next: new Int8Array(POSITIONS + 1).fill(POSITIONS),
  };
  vecs.forEach((v, k) => (basis.at[v.t] = k));
  for (let t = POSITIONS - 1; t >= 0; t--) basis.next[t] = basis.at[t] >= 0 ? t : basis.next[t + 1];
  return basis;
}

const levelCache = new Map<number, LevelBasis>();
/** The basis for boxes fixing the top p lat digits and top q lng digits (and the lat sign). */
export function levelBasis(p: number, q: number): LevelBasis {
  const key = p * 32 + q;
  let basis = levelCache.get(key);
  if (!basis) {
    const free: number[] = [];
    for (let k = p + 1; k <= IN_BITS; k++) free.push(k);
    for (let k = q + 1; k <= IN_BITS; k++) free.push(IN_BITS + k);
    basis = basisOf(free);
    levelCache.set(key, basis);
  }
  return basis;
}

// ── targets and the box bound ──

export interface PreparedTarget {
  phi: number;
  lam: number;
  sinPhi: number;
  cosPhi: number;
}

export function prepareTargets(targets: readonly { lat: number; lng: number }[]): PreparedTarget[] {
  return targets.map((t) => {
    const phi = t.lat * DEG;
    let lam = t.lng * DEG;
    lam -= TWO_PI * Math.round(lam / TWO_PI);
    return { phi, lam, sinPhi: Math.sin(phi), cosPhi: Math.cos(phi) };
  });
}

/**
 * sin²(d/2) for the nearest target to the box sin φ ∈ [sLo, sHi],
 * λ ∈ [lamLo, lamHi] (radians, no wrap) — exactly, as a quarter of the
 * squared chord, in the target's own frame (T = (cos φt, 0, sin φt)) and
 * written so nothing cancels at street scale. The box's latitude stays a sine:
 * that is what the output's digits are, so no asin is needed.
 */
export function boxHav(targets: readonly PreparedTarget[], sLo: number, sHi: number, lamLo: number, lamHi: number): number {
  let best = Infinity;
  for (let i = 0; i < targets.length; i++) {
    const t = targets[i];
    const st = t.sinPhi;
    const ct = t.cosPhi;
    let a: number;
    if (t.lam >= lamLo && t.lam <= lamHi) {
      // the target's own meridian crosses the box: only latitude separates them
      const s = st < sLo ? sLo : st > sHi ? sHi : st;
      if (s === st) {
        a = 0;
      } else {
        const c = Math.sqrt((1 - s) * (1 + s));
        const dc = ((st - s) * (st + s)) / (c + ct);
        const ds = s - st;
        a = (dc * dc + ds * ds) / 4;
      }
    } else {
      // otherwise the nearest point is on the nearer meridian edge: where that
      // meridian passes closest to the target, or the end of the edge nearest it
      let dLo = t.lam - lamLo;
      dLo -= TWO_PI * Math.round(dLo / TWO_PI);
      let dHi = t.lam - lamHi;
      dHi -= TWO_PI * Math.round(dHi / TWO_PI);
      const dl = Math.abs(dLo) < Math.abs(dHi) ? dLo : dHi;
      const hs = Math.sin(dl / 2);
      const hc = Math.cos(dl / 2);
      const sinD = 2 * hs * hc;
      const x = ct * (1 - 2 * hs * hs);
      let s: number;
      let foot = false;
      if (x > 0) {
        const r = Math.sqrt(x * x + st * st);
        const sf = st / r;
        if (sf > sLo && sf < sHi) {
          // 1 − r = (cos φt sin Δ)² / (1 + r): the chord to the meridian's closest point
          const e = ct * sinD;
          a = (e * e) / (2 * (1 + r));
          foot = true;
        }
        s = sf <= sLo ? sLo : sHi;
      } else {
        // closest beyond the pole: the end towards it
        s = st >= 0 ? sHi : sLo;
      }
      if (!foot) {
        const c = Math.sqrt((1 - s) * (1 + s));
        const dx = ((st - s) * (st + s)) / (c + ct) - 2 * c * hs * hs;
        const dy = c * sinD;
        const dz = s - st;
        a = (dx * dx + dy * dy + dz * dz) / 4;
      }
    }
    if (a! < best) best = a!;
  }
  return best;
}

/** Central angle (radians) for a boxHav value. */
export const havToAngle = (a: number) => 2 * Math.asin(Math.min(1, Math.sqrt(a)));
/** boxHav value for a central angle. */
export const angleToHav = (d: number) => (d >= Math.PI ? 1 : Math.sin(d / 2) ** 2);

// ── branch and bound over one box ──

export interface CellBest {
  /** Central angle (radians) from the nearest target to the best reachable output. */
  angle: number;
  /** The input cell that reaches it. */
  a: number;
  b: number;
}

// search state, module-level: the recursion is the hot loop of every tile
let sTargets: readonly PreparedTarget[] = [];
let sBasis: LevelBasis = levelBasis(IN_BITS, IN_BITS);
/** best so far, as boxHav */
let bestHav = Infinity;
let bestA = 0;
let bestB = 0;
/** the best leaf's value — bestHav itself drops to −∞ to end a firstOnly search */
let foundHav = Infinity;
let firstOnly = false;
/** nodes visited by this search, added to `work` at its end */
let visited = 0;

const LAM_STEP = Math.PI / OUT_SCALE;
const POW2 = Float64Array.from({ length: OUT_BITS + 1 }, (_, i) => 2 ** i);
/** Lat / lng digits among the first n order positions. */
const LAT_DECIDED = Int8Array.from({ length: POSITIONS + 1 }, (_, n) => Math.max(0, Math.floor((n - 1) / 2)));
const LNG_DECIDED = Int8Array.from({ length: POSITIONS + 1 }, (_, n) => Math.max(0, Math.floor((n - 2) / 2)));

// The 22 lat digits (U) and lng digits (V) of an order-layout vector, a byte
// at a time: h holds positions 0–22 (bits 22…0), l positions 23–45.
const U_OF = new Int32Array(6 * 256);
const V_OF = new Int32Array(6 * 256);
(() => {
  for (let chunk = 0; chunk < 6; chunk++) {
    for (let x = 0; x < 256; x++) {
      let u = 0;
      let v = 0;
      for (let bit = 0; bit < 8; bit++) {
        if (!(x & (1 << bit))) continue;
        const wordBit = (chunk % 3) * 8 + bit;
        if (wordBit > 22) continue;
        const t = chunk < 3 ? 22 - wordBit : 45 - wordBit;
        if (t < 2) continue;
        const k = t >> 1;
        if (t & 1) v |= 1 << (OUT_BITS - k);
        else u |= 1 << (OUT_BITS - k);
      }
      U_OF[chunk * 256 + x] = u;
      V_OF[chunk * 256 + x] = v;
    }
  }
})();

/**
 * Lower bound (boxHav) for the vector (h, l) with its first n positions
 * decided: the box its decided digits allow.
 */
function boundOf(h: number, l: number, n: number): number {
  let sLo = -1;
  let sHi = 1;
  let lamLo = -Math.PI;
  let lamHi = Math.PI;
  if (n > 0) {
    const un = LAT_DECIDED[n];
    const free = OUT_BITS - un;
    const u =
      (U_OF[h & 255] |
        U_OF[256 + ((h >>> 8) & 255)] |
        U_OF[512 + ((h >>> 16) & 255)] |
        U_OF[768 + (l & 255)] |
        U_OF[1024 + ((l >>> 8) & 255)] |
        U_OF[1280 + ((l >>> 16) & 255)]) >>>
      free;
    const span = POW2[free];
    const lo = (u * span) / OUT_SCALE;
    const hi = (u * span + span - 1) / OUT_SCALE;
    const sig = (h >>> 22) & 1;
    sLo = sig ? lo : -hi;
    sHi = sig ? hi : -lo;
  }
  if (n > 1) {
    const vn = LNG_DECIDED[n];
    const free = OUT_BITS - vn;
    const v =
      (V_OF[h & 255] |
        V_OF[256 + ((h >>> 8) & 255)] |
        V_OF[512 + ((h >>> 16) & 255)] |
        V_OF[768 + (l & 255)] |
        V_OF[1024 + ((l >>> 8) & 255)] |
        V_OF[1280 + ((l >>> 16) & 255)]) >>>
      free;
    const span = POW2[free];
    const lo = v * span;
    const hi = lo + span - 1;
    const tau = (h >>> 21) & 1;
    lamLo = tau ? lo * LAM_STEP : -hi * LAM_STEP;
    lamHi = tau ? hi * LAM_STEP : -lo * LAM_STEP;
  }
  return boxHav(sTargets, sLo, sHi, lamLo, lamHi);
}

/**
 * Branch and bound from free position t (or the end): the digit at t both
 * ways — 0 as it is (canonical), 1 with t's basis vector — each child bounded
 * by everything decided up to the next free position, nearer first, pruned
 * against the best so far. Digits between free positions are forced, so the
 * vector already holds them.
 */
function descend(t: number, h: number, l: number, a: number, b: number, bound: number): void {
  visited++;
  if (t === POSITIONS) {
    // every digit decided: the box is the output point, its bound the distance
    if (bound < bestHav) {
      bestHav = firstOnly ? -Infinity : bound;
      foundHav = bound;
      bestA = a;
      bestB = b;
    }
    return;
  }
  const k = sBasis.at[t];
  const n = sBasis.next[t + 1];
  const h1 = h ^ sBasis.h[k];
  const l1 = l ^ sBasis.l[k];
  const d0 = boundOf(h, l, n);
  const d1 = boundOf(h1, l1, n);
  if (d0 <= d1) {
    if (d0 < bestHav) descend(n, h, l, a, b, d0);
    if (d1 < bestHav) descend(n, h1, l1, a ^ sBasis.a[k], b ^ sBasis.b[k], d1);
  } else {
    if (d1 < bestHav) descend(n, h1, l1, a ^ sBasis.a[k], b ^ sBasis.b[k], d1);
    if (d0 < bestHav) descend(n, h, l, a, b, d0);
  }
}

/**
 * The output nearest the targets that any input in the box reaches, and an
 * input cell reaching it. The box fixes the lat sign and top p lat digits
 * (the top bits of `a`) and the top q lng digits (of `b`); lower bits of a
 * and b are ignored. `within`: only outputs nearer than this angle count.
 * `firstOnly`: any such output will do — stop at the first (a yes/no test).
 */
export function bestInBox(targets: readonly PreparedTarget[], a: number, b: number, p: number, q: number, within = Infinity, first = false): CellBest {
  const basis = levelBasis(p, q);
  work.searches++;
  work.searched += 2 ** (2 * IN_BITS - p - q);
  const aFixed = a - (a % 2 ** (IN_BITS - p));
  const bFixed = b - (b % 2 ** (IN_BITS - q));
  const { p: P, q: Q } = hashWords(aFixed, bFixed);
  let h = orderH(P, Q);
  let l = orderL(P, Q);
  let ia = aFixed;
  let ib = bFixed;
  // canonical: zero at every pivot, so a pivot's digit is "this vector or not"
  for (let k = 0; k < basis.size; k++) {
    if (bitAt(h, l, basis.pivot[k])) {
      h ^= basis.h[k];
      l ^= basis.l[k];
      ia ^= basis.a[k];
      ib ^= basis.b[k];
    }
  }
  sTargets = targets;
  sBasis = basis;
  bestHav = angleToHav(within);
  foundHav = Infinity;
  firstOnly = first;
  bestA = -1;
  bestB = -1;
  const t = basis.next[0];
  const bound = boundOf(h, l, t);
  visited = 0;
  if (bound < bestHav) descend(t, h, l, ia, ib, bound);
  work.nodes += visited;
  return { angle: bestA < 0 ? Infinity : havToAngle(foundHav), a: bestA, b: bestB };
}

// ── whole-space inversion: the preimages of one output ──

/** Echelon basis of all 49 input columns over P/Q, plus the kernel. */
const FULL = (() => {
  const rows: { p: number; q: number; a: number; b: number; top: number }[] = [];
  const kernel: [number, number][] = [];
  const top = (p: number, q: number) => (p ? 23 + (31 - Math.clz32(p)) : q ? 31 - Math.clz32(q) : -1);
  const has = (p: number, q: number, bit: number) => (bit >= 23 ? (p >>> (bit - 23)) & 1 : (q >>> bit) & 1);
  for (let i = 0; i < INPUT_COLUMNS.length; i++) {
    let [p, q] = INPUT_COLUMNS[i];
    let [a, b] = inputUnit(i);
    for (const r of rows) {
      if (has(p, q, r.top)) {
        p ^= r.p;
        q ^= r.q;
        a ^= r.a;
        b ^= r.b;
      }
    }
    if (p | q) {
      const t = top(p, q);
      for (const r of rows) {
        if (has(r.p, r.q, t)) {
          r.p ^= p;
          r.q ^= q;
          r.a ^= a;
          r.b ^= b;
        }
      }
      rows.push({ p, q, a, b, top: t });
    } else {
      kernel.push([a, b]);
    }
  }
  return { rows, kernel, has };
})();

/** The rank of the hash (46: every output is reached). */
export const HASH_RANK = FULL.rows.length;
/** Input combinations that change nothing — 2^(this) preimages per output. */
export const KERNEL: readonly [number, number][] = FULL.kernel;

/** Every input cell (a, b) whose hash is the output (p, q). */
export function preimages(p: number, q: number): { a: number; b: number }[] {
  let yp = p ^ CONSTANT_COLUMN[0];
  let yq = q ^ CONSTANT_COLUMN[1];
  let a = 0;
  let b = 0;
  for (const r of FULL.rows) {
    if (FULL.has(yp, yq, r.top)) {
      yp ^= r.p;
      yq ^= r.q;
      a ^= r.a;
      b ^= r.b;
    }
  }
  if (yp | yq) return [];
  const out: { a: number; b: number }[] = [];
  for (let mask = 0; mask < 1 << KERNEL.length; mask++) {
    let ma = a;
    let mb = b;
    KERNEL.forEach(([ka, kb], j) => {
      if (mask & (1 << j)) {
        ma ^= ka;
        mb ^= kb;
      }
    });
    out.push({ a: ma, b: mb });
  }
  return out;
}

// ── outputs near a target ──

/** Output words for a hashed coordinate on the output lattice. */
export function outputWords(sigma: number, u: number, tau: number, v: number): { p: number; q: number } {
  return { p: sigma * OUT_SCALE + u, q: tau * OUT_SCALE + v };
}

export function centralAngle(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const p1 = lat1 * DEG;
  const p2 = lat2 * DEG;
  const s = Math.sin((p2 - p1) / 2);
  const sl = Math.sin(((lng2 - lng1) * DEG) / 2);
  return 2 * Math.asin(Math.min(1, Math.sqrt(s * s + Math.cos(p1) * Math.cos(p2) * sl * sl)));
}

/** The `count` outputs nearest the target — the best any submission can do. */
export function nearestOutputs(target: { lat: number; lng: number }, count = 4): { p: number; q: number; hashed: SheetHash; km: number }[] {
  const s = Math.abs(Math.sin(target.lat * DEG));
  const e = Math.abs(target.lng / 180);
  const around = (x: number) => {
    const c = Math.floor(x * OUT_SCALE);
    const out: number[] = [];
    for (let d = -2; d <= 3; d++) {
      const n = c + d;
      if (n >= 0 && n <= OUT_TOP) out.push(n);
    }
    return out;
  };
  const seen = new Map<string, { p: number; q: number; hashed: SheetHash; km: number }>();
  for (const sigma of [0, 1])
    for (const u of around(s))
      for (const tau of [0, 1])
        for (const v of around(e)) {
          const { p, q } = outputWords(sigma, u, tau, v);
          const hashed = decodeOutput(p, q);
          const km = centralAngle(target.lat, target.lng, hashed.lat, hashed.lng) * EARTH_RADIUS_KM;
          seen.set(`${p},${q}`, { p, q, hashed, km });
        }
  return [...seen.values()].sort((x, y) => x.km - y.km).slice(0, count);
}

// ── input cells as places ──

export interface CellPlace {
  /** The cell's middle, east (or the only one when it touches lng 0 from one side). */
  lat: number;
  lng: number;
  /** Bounds, degrees. */
  latMin: number;
  latMax: number;
  lngMin: number;
  lngMax: number;
}

/** The lat range of the cell's latitude word a. */
export function cellLatRange(a: number): [number, number] {
  const s = a >= IN_SCALE ? 1 : 0;
  const n = a % IN_SCALE;
  const lo = (Math.asin(n / IN_SCALE) * 180) / Math.PI;
  const hi = (Math.asin(Math.min(1, (n + 1) / IN_SCALE)) * 180) / Math.PI;
  return s ? [lo, hi] : [-hi, -lo];
}

/** The input cell (a, b) on one side of the prime meridian (east = +1, west = −1). */
export function cellPlace(a: number, b: number, side: 1 | -1): CellPlace {
  const [latMin, latMax] = cellLatRange(a);
  const s = a >= IN_SCALE ? 1 : -1;
  const n = a % IN_SCALE;
  const lat = (s * Math.asin((n + 0.5) / IN_SCALE) * 180) / Math.PI;
  const w = 180 / IN_SCALE;
  const lng = side * (b + 0.5) * w;
  const [lngMin, lngMax] = side > 0 ? [b * w, (b + 1) * w] : [-(b + 1) * w, -b * w];
  return { lat, lng, latMin, latMax, lngMin, lngMax };
}

/**
 * The shortest decimal coordinates (among the allowed numbers of places) that
 * land in the cell — the middle of the cell, rounded. A cell is at least
 * ~3.4e-6° tall and ~1.1e-5° wide, so its middle survives rounding to 6
 * places: every count from 6 up works. Checked by hashing the text back.
 */
export function cellCoordinates(a: number, b: number, side: 1 | -1, decimals: readonly number[] = [6, 7, 8, 9]): { lat: string; lng: string } {
  const c = cellPlace(a, b, side);
  for (const d of [...decimals].sort((x, y) => x - y)) {
    const lat = c.lat.toFixed(d);
    const lng = c.lng.toFixed(d);
    const w = inputWords(parseFloat(lat), parseFloat(lng));
    if (w.a === a && w.b === b) return { lat, lng };
  }
  return { lat: String(c.lat), lng: String(c.lng) };
}
