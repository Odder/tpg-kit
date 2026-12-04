// The grid Line Heat accumulates on, and the two per-line kernels that fill it.
//
// A lines TPG scores a submission on its distance to the NEAREST of the round's
// lines, so "what is good" at a place comes down to two things, both measured
// here over many simulated rounds:
//
//   - Line traffic: how much line passes through a cell — km of line per km²
//     per round. For a disk of radius r the expected number of lines that come
//     within r of its centre is exactly 2r × that density (Crofton: a disk is
//     2r wide in every direction), so this is the value of a photo there.
//   - The gap: the distance from the cell's centre to the nearest line, per
//     round — what you face if all your photos were around that spot.
//
// Cells are square in degrees, rows south → north. Everything is on the unit
// sphere.

import type { Coordinate } from '@tpg-kit/base';

const DEG = Math.PI / 180;
/** The scoring engine's radius (lib/geo/calculations), so gaps read as scores. */
export const EARTH_RADIUS_KM = 6371.0088;

export interface HeatGrid {
  west: number;
  south: number;
  /** Cell size, degrees (same in lat and lng). */
  step: number;
  cols: number;
  rows: number;
}

/** Distance thresholds (km) the gap is counted against, per cell. */
export const WITHIN_KM = [1, 2, 5, 10, 20, 50] as const;

/** Budget for cells: the distance field costs cells × lines every round. */
const MAX_CELLS = 120_000;
const NICE_STEPS = [0.05, 0.1, 0.125, 0.2, 0.25, 0.5, 1, 2];

/**
 * A grid over a lat/lng box: the finest "nice" step that keeps it under the
 * cell budget. The box is snapped outwards to whole steps.
 */
export function gridFor(box: { west: number; south: number; east: number; north: number }): HeatGrid {
  const spanLng = Math.max(1, box.east - box.west);
  const spanLat = Math.max(1, box.north - box.south);
  const step = NICE_STEPS.find((s) => (spanLng / s) * (spanLat / s) <= MAX_CELLS) ?? 2;
  const west = Math.floor(box.west / step) * step;
  const south = Math.max(-90, Math.floor(box.south / step) * step);
  const east = Math.ceil(box.east / step) * step;
  const north = Math.min(90, Math.ceil(box.north / step) * step);
  return { west, south, step, cols: Math.round((east - west) / step), rows: Math.round((north - south) / step) };
}

export const gridEast = (g: HeatGrid) => g.west + g.cols * g.step;
export const gridNorth = (g: HeatGrid) => g.south + g.rows * g.step;

/** Area of one cell in row `row`, km². */
export function cellAreaKm2(g: HeatGrid, row: number): number {
  const s = (g.south + row * g.step) * DEG;
  const n = (g.south + (row + 1) * g.step) * DEG;
  return EARTH_RADIUS_KM * EARTH_RADIUS_KM * g.step * DEG * (Math.sin(n) - Math.sin(s));
}

/** The cell a coordinate falls in, or -1 outside the grid. */
export function cellAt(g: HeatGrid, lat: number, lng: number): number {
  let x = lng - g.west;
  if (x < 0) x += 360;
  const col = Math.floor(x / g.step);
  const row = Math.floor((lat - g.south) / g.step);
  return col >= 0 && col < g.cols && row >= 0 && row < g.rows ? row * g.cols + col : -1;
}

type Vec = [number, number, number];
const toVec = (c: Coordinate): Vec => {
  const la = c.lat * DEG,
    ln = c.lng * DEG,
    cl = Math.cos(la);
  return [cl * Math.cos(ln), cl * Math.sin(ln), Math.sin(la)];
};
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec): Vec => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / l, a[1] / l, a[2] / l];
};

/**
 * Deposit a great-circle segment's length into the cells it crosses (km).
 *
 * Walks the arc in steps of at most `stepKm` and credits each step to the cell
 * under its midpoint. The walk starts at a random phase, so a step straddling
 * a cell edge lands on either side in proportion to its share: the expected
 * deposit in every cell is exactly the length of the arc inside it.
 */
export function depositSegment(g: HeatGrid, acc: Float64Array, a: Coordinate, b: Coordinate, stepKm: number, rng: () => number = Math.random): void {
  const A = toVec(a),
    B = toVec(b);
  const theta = Math.atan2(Math.hypot(...cross(A, B)), dot(A, B));
  if (theta < 1e-12) return;
  // U: the unit tangent at A towards B, so P(t) = A cos t + U sin t.
  const d = dot(A, B);
  const U = norm([B[0] - d * A[0], B[1] - d * A[1], B[2] - d * A[2]]);
  const h = Math.min(stepKm / EARTH_RADIUS_KM, theta);
  // First step is a random fraction of h; every step deposits at its midpoint.
  let t0 = 0;
  let t1 = h * rng();
  if (t1 <= 0) t1 = h;
  while (t0 < theta) {
    const t1c = Math.min(t1, theta);
    const tm = (t0 + t1c) / 2;
    const c = Math.cos(tm),
      s = Math.sin(tm);
    const x = A[0] * c + U[0] * s,
      y = A[1] * c + U[1] * s,
      z = A[2] * c + U[2] * s;
    const cell = cellAt(g, Math.asin(Math.max(-1, Math.min(1, z))) / DEG, Math.atan2(y, x) / DEG);
    if (cell >= 0) acc[cell] += (t1c - t0) * EARTH_RADIUS_KM;
    t0 = t1c;
    t1 = t0 + h;
  }
}

/** A segment pre-solved for the distance field (unit vectors + its plane). */
export interface PreparedSegment {
  A: Vec;
  B: Vec;
  n: Vec;
  /** n × A and B × n: a point Q of the plane is on the arc iff Q·nA ≥ 0 and Q·Bn ≥ 0. */
  nA: Vec;
  Bn: Vec;
  /** A degenerate segment (start = end, or antipodal) is scored as its endpoints. */
  point: boolean;
}

export function prepareSegment(a: Coordinate, b: Coordinate): PreparedSegment {
  const A = toVec(a),
    B = toVec(b);
  const c = cross(A, B);
  const l = Math.hypot(c[0], c[1], c[2]);
  if (l < 1e-12) return { A, B, n: [0, 0, 0], nA: [0, 0, 0], Bn: [0, 0, 0], point: true };
  const n: Vec = [c[0] / l, c[1] / l, c[2] / l];
  return { A, B, n, nA: cross(n, A), Bn: cross(B, n), point: false };
}

/** The unit vector of every cell centre (x, y, z interleaved). */
export function cellCentres(g: HeatGrid): Float64Array {
  const out = new Float64Array(g.cols * g.rows * 3);
  for (let r = 0; r < g.rows; r++) {
    const la = (g.south + (r + 0.5) * g.step) * DEG;
    const cl = Math.cos(la),
      sl = Math.sin(la);
    for (let c = 0; c < g.cols; c++) {
      const ln = (g.west + (c + 0.5) * g.step) * DEG;
      const i = (r * g.cols + c) * 3;
      out[i] = cl * Math.cos(ln);
      out[i + 1] = cl * Math.sin(ln);
      out[i + 2] = sl;
    }
  }
  return out;
}

/**
 * Cosine of the angle from unit vector P to segment `s` — the same geometry as
 * `getDistanceToLineSegment`, in cosine space so it needs no trig: on the arc
 * the nearest point is the projection (cos d = √(1 − (P·n)²)), off it the
 * nearer endpoint (cos d = P·A or P·B).
 */
function cosTo(px: number, py: number, pz: number, s: PreparedSegment): number {
  if (!s.point) {
    const h = px * s.n[0] + py * s.n[1] + pz * s.n[2];
    const qx = px - h * s.n[0],
      qy = py - h * s.n[1],
      qz = pz - h * s.n[2];
    if (qx * s.nA[0] + qy * s.nA[1] + qz * s.nA[2] >= 0 && qx * s.Bn[0] + qy * s.Bn[1] + qz * s.Bn[2] >= 0) {
      return Math.sqrt(Math.max(0, 1 - h * h));
    }
  }
  const ca = px * s.A[0] + py * s.A[1] + pz * s.A[2];
  const cb = px * s.B[0] + py * s.B[1] + pz * s.B[2];
  return ca > cb ? ca : cb;
}

const angleOf = (cos: number) => Math.acos(Math.max(-1, Math.min(1, cos)));

/** Distance (km) from cell centre `i` to the nearest of `segs`, by brute force. */
export function nearestKm(centres: Float64Array, i: number, segs: PreparedSegment[]): number {
  const px = centres[i * 3],
    py = centres[i * 3 + 1],
    pz = centres[i * 3 + 2];
  let best = -1;
  for (const s of segs) {
    const c = cosTo(px, py, pz, s);
    if (c > best) best = c;
  }
  return angleOf(best) * EARTH_RADIUS_KM;
}

/** Fine cells per block side for the distance field's pruning pass. */
const BLOCK = 4;

/**
 * Blocks of BLOCK × BLOCK cells: each block's centre and its radius (the
 * furthest any of its cell centres sits from that centre, radians).
 */
export interface FieldPlan {
  bcols: number;
  brows: number;
  centre: Float64Array;
  radius: Float64Array;
}

export function fieldPlan(g: HeatGrid, centres: Float64Array): FieldPlan {
  const bcols = Math.ceil(g.cols / BLOCK),
    brows = Math.ceil(g.rows / BLOCK);
  const centre = new Float64Array(bcols * brows * 3);
  const radius = new Float64Array(bcols * brows);
  for (let br = 0; br < brows; br++) {
    for (let bc = 0; bc < bcols; bc++) {
      const b = br * bcols + bc;
      const r0 = br * BLOCK,
        r1 = Math.min(g.rows, r0 + BLOCK);
      const c0 = bc * BLOCK,
        c1 = Math.min(g.cols, c0 + BLOCK);
      const la = (g.south + ((r0 + r1) / 2) * g.step) * DEG;
      const ln = (g.west + ((c0 + c1) / 2) * g.step) * DEG;
      const x = Math.cos(la) * Math.cos(ln),
        y = Math.cos(la) * Math.sin(ln),
        z = Math.sin(la);
      centre[b * 3] = x;
      centre[b * 3 + 1] = y;
      centre[b * 3 + 2] = z;
      let minCos = 1;
      for (let r = r0; r < r1; r++)
        for (let c = c0; c < c1; c++) {
          const i = (r * g.cols + c) * 3;
          minCos = Math.min(minCos, x * centres[i] + y * centres[i + 1] + z * centres[i + 2]);
        }
      radius[b] = angleOf(minCos) + 1e-9;
    }
  }
  return { bcols, brows, centre, radius };
}

/**
 * The distance (km) from every cell centre to the nearest segment, exactly.
 *
 * A first pass measures each block's centre against every segment. For a cell
 * centre p within ρ of the block centre c, the triangle inequality gives
 * d(p, L) ≥ d(c, L) − ρ and d(p, L*) ≤ d(c, L*) + ρ, so only segments with
 * d(c, L) ≤ min d(c, ·) + 2ρ can be nearest to any cell of the block — the
 * cells then check just those (a handful, not every line of the round).
 */
export function nearestField(g: HeatGrid, centres: Float64Array, plan: FieldPlan, segs: PreparedSegment[], out: Float64Array): void {
  const dc = new Float64Array(segs.length);
  const cand: PreparedSegment[] = [];
  for (let br = 0; br < plan.brows; br++) {
    for (let bc = 0; bc < plan.bcols; bc++) {
      const b = br * plan.bcols + bc;
      const x = plan.centre[b * 3],
        y = plan.centre[b * 3 + 1],
        z = plan.centre[b * 3 + 2];
      let dmin = Infinity;
      for (let k = 0; k < segs.length; k++) {
        dc[k] = angleOf(cosTo(x, y, z, segs[k]));
        if (dc[k] < dmin) dmin = dc[k];
      }
      const cut = dmin + 2 * plan.radius[b];
      cand.length = 0;
      for (let k = 0; k < segs.length; k++) if (dc[k] <= cut) cand.push(segs[k]);

      const r0 = br * BLOCK,
        r1 = Math.min(g.rows, r0 + BLOCK);
      const c0 = bc * BLOCK,
        c1 = Math.min(g.cols, c0 + BLOCK);
      for (let r = r0; r < r1; r++)
        for (let c = c0; c < c1; c++) {
          const i = r * g.cols + c;
          const px = centres[i * 3],
            py = centres[i * 3 + 1],
            pz = centres[i * 3 + 2];
          let best = -1;
          for (const s of cand) {
            const v = cosTo(px, py, pz, s);
            if (v > best) best = v;
          }
          out[i] = angleOf(best) * EARTH_RADIUS_KM;
        }
    }
  }
}

/** Everything the simulation adds up, per cell. Plain arrays so they transfer. */
export interface HeatSums {
  rounds: number;
  lines: number;
  /** Km of line inside each cell, summed over rounds. */
  length: Float64Array;
  /** Line endpoints that fell in each cell (where the generator draws). */
  ends: Float64Array;
  /** Σ distance to the nearest line, km. */
  gap: Float64Array;
  /** Rounds with a line within WITHIN_KM[k] of the cell centre: k-major, cells inner. */
  within: Float64Array;
}

export function emptySums(g: HeatGrid): HeatSums {
  const n = g.cols * g.rows;
  return {
    rounds: 0,
    lines: 0,
    length: new Float64Array(n),
    ends: new Float64Array(n),
    gap: new Float64Array(n),
    within: new Float64Array(n * WITHIN_KM.length),
  };
}

/** a += b, in place. */
export function addSums(a: HeatSums, b: HeatSums): void {
  a.rounds += b.rounds;
  a.lines += b.lines;
  for (const k of ['length', 'ends', 'gap', 'within'] as const) {
    const x = a[k],
      y = b[k];
    for (let i = 0; i < x.length; i++) x[i] += y[i];
  }
}

export interface RoundLine {
  coord: Coordinate;
  lineEnd: Coordinate;
}

/**
 * Add one round to the sums. A round's lines are given as segments; a wrapped
 * line (drawn past the antipode) arrives as two chained halves and counts as
 * one line.
 */
/** What the distance field needs per grid, built once: centres, blocks, a scratch row. */
export interface FieldContext {
  centres: Float64Array;
  plan: FieldPlan;
  dist: Float64Array;
}

export function fieldContext(g: HeatGrid): FieldContext {
  const centres = cellCentres(g);
  return { centres, plan: fieldPlan(g, centres), dist: new Float64Array(g.cols * g.rows) };
}

export function addRound(
  g: HeatGrid,
  sums: HeatSums,
  segments: RoundLine[],
  lineCount: number,
  field: FieldContext,
  stepKm: number,
  rng: () => number = Math.random,
): void {
  sums.rounds++;
  sums.lines += lineCount;
  const prepared: PreparedSegment[] = [];
  for (const s of segments) {
    depositSegment(g, sums.length, s.coord, s.lineEnd, stepKm, rng);
    prepared.push(prepareSegment(s.coord, s.lineEnd));
  }
  for (const end of lineEnds(segments)) {
    const cell = cellAt(g, end.lat, end.lng);
    if (cell >= 0) sums.ends[cell]++;
  }
  nearestField(g, field.centres, field.plan, prepared, field.dist);
  const n = g.cols * g.rows;
  for (let i = 0; i < n; i++) {
    const d = field.dist[i];
    sums.gap[i] += d;
    for (let k = 0; k < WITHIN_KM.length; k++) if (d <= WITHIN_KM[k]) sums.within[k * n + i]++;
  }
}

/** The free ends of a round's lines: a chained wrapped pair shares its middle point. */
function lineEnds(segments: RoundLine[]): Coordinate[] {
  const out: Coordinate[] = [];
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    const next = segments[i + 1];
    if (next && next.coord.lat === s.lineEnd.lat && next.coord.lng === s.lineEnd.lng) {
      out.push(s.coord, next.lineEnd);
      i++;
    } else {
      out.push(s.coord, s.lineEnd);
    }
  }
  return out;
}
