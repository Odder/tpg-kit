/**
 * ============================================================================
 * RADIUS CONTOURS — the exact outline of "within R of any point"
 * ============================================================================
 *
 * The union of equal circles around N points is the set of places whose
 * NEAREST point is within R. Inside point i's spherical Voronoi cell the
 * nearest point is i itself, so there the union's outline is exactly
 * circle(i, R) clipped to the cell. One model, no grids, no polygon booleans:
 *
 * 1. NEIGHBOURS — the spherical Delaunay graph (= Voronoi adjacency), read off
 *    a planar Delaunay of the stereographic projection from one point (that
 *    point's own neighbours are the planar hull). O(n log n), independent of R,
 *    so it is built once per point set and reused for every radius.
 * 2. ARCS — each neighbour j cuts circle i with the bisector half-space
 *    x·(p_i − p_j) ≥ 0, removing one angular interval. What survives the union
 *    of those intervals is i's share of the outline: arcs that enter from one
 *    neighbour's side and exit to another's.
 * 3. RINGS — an arc of i that exits to k continues as the arc of k entering
 *    from i (both end at the same circle–circle crossing), so following the
 *    links closes every ring, oriented with the union on its left.
 * 4. MAP GEOMETRY — rings are cut at the antimeridian and rejoined along the
 *    world's edge, so pole caps, bands round the globe and world-sized unions
 *    all come out as plain planar polygons; holes find their exterior by
 *    point-in-polygon.
 *
 * Output size is bounded by a vertex budget shared by all arcs in proportion
 * to their length.
 */

import { Delaunay } from 'd3-delaunay';

/** Mean Earth radius — the one calculations.ts measures distances with. */
const EARTH_RADIUS_KM = 6371.0088;
const TWO_PI = 2 * Math.PI;
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

/** Vertices (roughly) across the whole outline. */
const DEFAULT_BUDGET = 500_000;
/** Segments per full circle: the floor keeps lone circles round-ish when the
 *  budget is stretched thin, the ceiling stops huge circles over-sampling. */
const MIN_SEGMENTS = 8;
const MAX_SEGMENTS = 720;
/** Big circles get a segment per this many km of circumference, at least 64. */
const CHORD_KM = 15;
const BASE_SEGMENTS = 64;
/** Longest longitude step between consecutive vertices. Keeps antimeridian
 *  crossings unambiguous (a jump > 180° can only mean a crossing). */
const MAX_STEP_LNG = 45;

export interface RadiusGraph {
  /** Distinct points (duplicates within ~1 cm collapsed). */
  n: number;
  x: Float64Array;
  y: Float64Array;
  z: Float64Array;
  /** Delaunay neighbours of point i: adj[adjStart[i] .. adjStart[i + 1]). */
  adjStart: Uint32Array;
  adj: Uint32Array;
  /** Delaunay triangles [a, b, c, …], counter-clockwise seen from outside the
   *  sphere — one per Voronoi vertex (its circumcentre). */
  faces: Uint32Array;
}

export interface RadiusGeometry {
  radiusKm: number;
  /** [lng, lat, …] for every ring and line below. Rings are closed. */
  coords: Float64Array;
  /** [firstVertex, vertexCount] per polygon ring. */
  rings: Uint32Array;
  /** [firstRing, ringCount] per polygon — exterior first, then its holes. */
  polygons: Uint32Array;
  /** 1 when a polygon's rings are all real outline (stroke the polygon itself);
   *  0 when it has synthetic edges along the world's edge (fill only — its
   *  outline is in `lines`). */
  stroked: Uint8Array;
  /** [firstVertex, vertexCount] per outline drawn as a line. */
  lines: Uint32Array;
  /** Distinct points the outline was built from. */
  sites: number;
}

// ─── Neighbour graph ────────────────────────────────────────────────────────

/** Build the neighbour graph from flat [lat, lng, lat, lng, …] degrees. */
export function buildRadiusGraph(latlng: ArrayLike<number>): RadiusGraph {
  const count = latlng.length >> 1;
  const x = new Float64Array(count);
  const y = new Float64Array(count);
  const z = new Float64Array(count);
  const seen = new Set<string>();
  let n = 0;
  for (let k = 0; k < count; k++) {
    const lat = latlng[2 * k];
    const lng = latlng[2 * k + 1];
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90) continue;
    // ~1 cm grid; at a pole every longitude is the same place
    const qLat = Math.round(lat * 1e7);
    let qLng = Math.abs(qLat) >= 900_000_000 ? 0 : Math.round(wrapLng(lng) * 1e7);
    if (qLng === -1_800_000_000) qLng = 1_800_000_000;
    const key = qLat + ':' + qLng;
    if (seen.has(key)) continue;
    seen.add(key);
    const phi = lat * DEG2RAD;
    const lam = lng * DEG2RAD;
    const c = Math.cos(phi);
    x[n] = c * Math.cos(lam);
    y[n] = c * Math.sin(lam);
    z[n] = Math.sin(phi);
    n++;
  }

  const { edges, faces } = delaunay(n, x, y, z);
  const adjStart = new Uint32Array(n + 1);
  for (let k = 0; k < edges.length; k++) adjStart[edges[k] + 1]++;
  for (let i = 0; i < n; i++) adjStart[i + 1] += adjStart[i];
  const adj = new Uint32Array(edges.length);
  const cursor = adjStart.slice(0, n);
  for (let k = 0; k < edges.length; k += 2) {
    const a = edges[k];
    const b = edges[k + 1];
    adj[cursor[a]++] = b;
    adj[cursor[b]++] = a;
  }
  return { n, x: x.subarray(0, n), y: y.subarray(0, n), z: z.subarray(0, n), adjStart, adj, faces: Uint32Array.from(faces) };
}

/**
 * Spherical Delaunay edges as flat [a, b, a, b, …] pairs, and its triangles.
 * Projecting stereographically from a pivot point maps every other point to
 * the plane and keeps the empty-circle property, so the planar Delaunay IS the
 * spherical one; triangles at the pivot became the planar hull.
 */
function delaunay(n: number, x: Float64Array, y: Float64Array, z: Float64Array): { edges: number[]; faces: number[] } {
  const edges: number[] = [];
  const faces: number[] = [];
  if (n <= 4) {
    // Two, three or four points: every pair shares a Voronoi edge.
    for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) edges.push(a, b);
    if (n === 3) faces.push(0, 1, 2, 0, 2, 1); // the triangle, seen from both sides
    if (n === 4) {
      // The tetrahedron: each face oriented with the fourth point behind it
      for (let d = 0; d < 4; d++) {
        const [a, b, c] = [0, 1, 2, 3].filter((k) => k !== d);
        faces.push(...(outwardFrom(x, y, z, a, b, c, d) ? [a, b, c] : [a, c, b]));
      }
    }
    return { edges, faces };
  }

  // Pivot near the data's mean direction: its dense neighbourhood spreads out
  // towards infinity instead of everything collapsing into a speck, which is
  // what an outlier pivot would do to a clustered dataset.
  let mx = 0;
  let my = 0;
  let mz = 0;
  for (let i = 0; i < n; i++) {
    mx += x[i];
    my += y[i];
    mz += z[i];
  }
  let pivot = 0;
  if (Math.hypot(mx, my, mz) > 1e-9 * n) {
    let best = -Infinity;
    for (let i = 0; i < n; i++) {
      const d = x[i] * mx + y[i] * my + z[i] * mz;
      if (d > best) {
        best = d;
        pivot = i;
      }
    }
  }

  const px = x[pivot];
  const py = y[pivot];
  const pz = z[pivot];
  const f = new Float64Array(6);
  frame(px, py, pz, f);
  const coords = new Float64Array(2 * (n - 1));
  for (let i = 0, k = 0; i < n; i++) {
    if (i === pivot) continue;
    // 1 − x·p = |x − p|²/2, computed without cancellation for close points
    const dx = x[i] - px;
    const dy = y[i] - py;
    const dz = z[i] - pz;
    const d = (dx * dx + dy * dy + dz * dz) / 2;
    coords[k++] = (dx * f[0] + dy * f[1] + dz * f[2]) / d;
    coords[k++] = (dx * f[3] + dy * f[4] + dz * f[5]) / d;
  }

  const { triangles, halfedges, hull } = new Delaunay(coords);
  const site = (j: number) => (j < pivot ? j : j + 1);
  const next = (e: number) => (e % 3 === 2 ? e - 2 : e + 1);
  for (let e = 0; e < triangles.length; e++) {
    if (e > halfedges[e]) edges.push(site(triangles[e]), site(triangles[next(e)]));
  }
  for (let h = 0; h < hull.length; h++) edges.push(pivot, site(hull[h]));

  // Faces: the planar triangles, plus the pivot's fan — one per hull edge,
  // taking that edge the other way round so the whole surface is consistently
  // oriented. Which way round that is on the sphere, a vote decides: a
  // correctly oriented face has the pivot behind its plane.
  let votes = 0;
  for (let t = 0; t < triangles.length; t += 3) {
    const a = site(triangles[t]);
    const b = site(triangles[t + 1]);
    const c = site(triangles[t + 2]);
    faces.push(a, b, c);
    votes += outwardFrom(x, y, z, a, b, c, pivot) ? 1 : -1;
  }
  for (let e = 0; e < triangles.length; e++) {
    if (halfedges[e] === -1) faces.push(site(triangles[next(e)]), site(triangles[e]), pivot);
  }
  if (votes < 0) {
    for (let k = 0; k < faces.length; k += 3) {
      const t = faces[k + 1];
      faces[k + 1] = faces[k + 2];
      faces[k + 2] = t;
    }
  }
  return { edges, faces };
}

/** Whether face (a, b, c) taken in that order faces away from point d — i.e.
 *  is counter-clockwise seen from outside, if d is another site. */
function outwardFrom(x: Float64Array, y: Float64Array, z: Float64Array, a: number, b: number, c: number, d: number): boolean {
  const ux = x[b] - x[a],
    uy = y[b] - y[a],
    uz = z[b] - z[a];
  const vx = x[c] - x[a],
    vy = y[c] - y[a],
    vz = z[c] - z[a];
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  return nx * (x[d] - x[a]) + ny * (y[d] - y[a]) + nz * (z[d] - z[a]) < 0;
}

/** East/north tangent frame at p (any right-handed frame at a pole):
 *  f = [ex, ey, ez, nx, ny, nz] with e × n = p. */
function frame(px: number, py: number, pz: number, f: Float64Array): void {
  const h = Math.hypot(px, py);
  if (h > 1e-12) {
    f[0] = -py / h;
    f[1] = px / h;
    f[2] = 0;
    f[3] = (-pz * px) / h;
    f[4] = (-pz * py) / h;
    f[5] = h;
  } else {
    f[0] = 1;
    f[1] = 0;
    f[2] = 0;
    f[3] = 0;
    f[4] = pz > 0 ? 1 : -1;
    f[5] = 0;
  }
}

// ─── Arcs ───────────────────────────────────────────────────────────────────

/** Every site's surviving arcs, as angles round its own circle (CCW seen from
 *  outside, so the union is on the left). */
interface ArcSet {
  count: number;
  site: Int32Array;
  t0: Float64Array;
  t1: Float64Array;
  /** Neighbour whose side the arc enters from / exits to; −1 = whole circle. */
  from: Int32Array;
  to: Int32Array;
  /** Arcs of site i: [siteStart[i], siteStart[i + 1]). */
  siteStart: Uint32Array;
  /** Tangent frame per site (6 numbers each, see frame()). */
  frames: Float64Array;
  /** Σ (t1 − t0). */
  length: number;
}

function computeArcs(g: RadiusGraph, cosR: number, sinR: number): ArcSet {
  const { n, x, y, z, adjStart, adj } = g;
  const frames = new Float64Array(6 * n);
  const siteStart = new Uint32Array(n + 1);
  const site: number[] = [];
  const t0: number[] = [];
  const t1: number[] = [];
  const from: number[] = [];
  const to: number[] = [];
  let length = 0;

  // Scratch: excluded intervals of the current site, and their merged blocks
  let cap = 16;
  let iStart = new Float64Array(cap);
  let iLen = new Float64Array(cap);
  let iNbr = new Int32Array(cap);
  let order = new Int32Array(cap);
  let bS = new Float64Array(cap);
  let bE = new Float64Array(cap);
  let bFirst = new Int32Array(cap);
  let bLast = new Int32Array(cap);
  const f = new Float64Array(6);

  for (let i = 0; i < n; i++) {
    siteStart[i] = site.length;
    frame(x[i], y[i], z[i], f);
    frames.set(f, 6 * i);
    const [ex, ey, ez, nx, ny, nz] = f;

    const deg = adjStart[i + 1] - adjStart[i];
    if (deg > cap) {
      cap = deg * 2;
      iStart = new Float64Array(cap);
      iLen = new Float64Array(cap);
      iNbr = new Int32Array(cap);
      order = new Int32Array(cap);
      bS = new Float64Array(cap);
      bE = new Float64Array(cap);
      bFirst = new Int32Array(cap);
      bLast = new Int32Array(cap);
    }

    // On the circle x(θ) = cosR·p + sinR·(cosθ·e + sinθ·n), the bisector
    // test x·w ≥ 0 (w = p − q) reads A + B·cos(θ − φ) ≥ 0.
    let m = 0;
    let covered = false;
    for (let s = adjStart[i]; s < adjStart[i + 1]; s++) {
      const j = adj[s];
      const wx = x[i] - x[j];
      const wy = y[i] - y[j];
      const wz = z[i] - z[j];
      const A = (cosR * (wx * wx + wy * wy + wz * wz)) / 2; // cosR·(1 − p·q)
      const bc = sinR * (ex * wx + ey * wy + ez * wz);
      const bs = sinR * (nx * wx + ny * wy + nz * wz);
      const B = Math.hypot(bc, bs);
      if (A >= B) continue; // the whole circle is on i's side
      if (-A >= B) {
        covered = true; // …or all of it on j's
        break;
      }
      const alpha = Math.acos(-A / B);
      let start = Math.atan2(bs, bc) + alpha;
      start -= TWO_PI * Math.floor(start / TWO_PI);
      iStart[m] = start;
      iLen[m] = TWO_PI - 2 * alpha;
      iNbr[m] = j;
      m++;
    }
    if (covered) continue;

    if (m === 0) {
      // Nothing reaches it: a lone circle
      site.push(i);
      t0.push(0);
      t1.push(TWO_PI);
      from.push(-1);
      to.push(-1);
      length += TWO_PI;
      continue;
    }

    // Sort intervals by start (insertion sort — degrees are tiny)
    for (let k = 0; k < m; k++) {
      let p = k;
      while (p > 0 && iStart[order[p - 1]] > iStart[k]) {
        order[p] = order[p - 1];
        p--;
      }
      order[p] = k;
    }

    // Merge into blocks, remembering which neighbour opens and closes each
    let nb = 0;
    for (let k = 0; k < m; k++) {
      const o = order[k];
      const s = iStart[o];
      const e = s + iLen[o];
      if (nb === 0 || s > bE[nb - 1]) {
        bS[nb] = s;
        bE[nb] = e;
        bFirst[nb] = iNbr[o];
        bLast[nb] = iNbr[o];
        nb++;
      } else if (e > bE[nb - 1]) {
        bE[nb - 1] = e;
        bLast[nb - 1] = iNbr[o];
      }
    }
    // The last block may run past 2π over the first ones
    let lo = 0;
    while (nb - lo > 1 && bE[nb - 1] - TWO_PI >= bS[lo]) {
      if (bE[lo] + TWO_PI > bE[nb - 1]) {
        bE[nb - 1] = bE[lo] + TWO_PI;
        bLast[nb - 1] = bLast[lo];
      }
      lo++;
    }
    if (nb - lo === 1 && bE[lo] - bS[lo] >= TWO_PI) continue; // fully inside the union

    // The gaps between blocks are the arcs
    for (let b = lo; b < nb; b++) {
      const next = b + 1 < nb ? b + 1 : lo;
      const a0 = bE[b];
      const a1 = next === lo ? bS[lo] + TWO_PI : bS[next];
      site.push(i);
      t0.push(a0);
      t1.push(a1);
      from.push(bLast[b]);
      to.push(bFirst[next]);
      length += a1 - a0;
    }
  }
  siteStart[n] = site.length;

  return {
    count: site.length,
    site: Int32Array.from(site),
    t0: Float64Array.from(t0),
    t1: Float64Array.from(t1),
    from: Int32Array.from(from),
    to: Int32Array.from(to),
    siteStart,
    frames,
    length,
  };
}

/** Unit vector on site i's circle at angle t. */
function circlePoint(g: RadiusGraph, arcs: ArcSet, cosR: number, sinR: number, i: number, t: number, out: Float64Array): void {
  const f = arcs.frames;
  const o = 6 * i;
  const c = Math.cos(t) * sinR;
  const s = Math.sin(t) * sinR;
  out[0] = cosR * g.x[i] + c * f[o] + s * f[o + 3];
  out[1] = cosR * g.y[i] + c * f[o + 1] + s * f[o + 4];
  out[2] = cosR * g.z[i] + c * f[o + 2] + s * f[o + 5];
}

/**
 * Successor of every arc: the arc of `to` that enters from this arc's site.
 * Exact topology; a proximity pass mops up the rare ties at Voronoi vertices
 * where floating point let two neighbours disagree. −1 = no successor.
 */
function linkArcs(g: RadiusGraph, arcs: ArcSet, cosR: number, sinR: number, rho: number): Int32Array {
  const { count, site, from, to, siteStart } = arcs;
  const next = new Int32Array(count).fill(-1);
  const claimed = new Uint8Array(count);
  for (let a = 0; a < count; a++) {
    const k = to[a];
    if (k < 0) {
      next[a] = a; // a lone circle closes on itself
      claimed[a] = 1;
      continue;
    }
    const s = site[a];
    for (let b = siteStart[k]; b < siteStart[k + 1]; b++) {
      if (from[b] === s && !claimed[b]) {
        next[a] = b;
        claimed[b] = 1;
        break;
      }
    }
  }

  const ends: number[] = [];
  const starts: number[] = [];
  for (let a = 0; a < count; a++) {
    if (next[a] < 0) ends.push(a);
    if (!claimed[a]) starts.push(a);
  }
  if (ends.length === 0 || starts.length === 0) return next;

  // Hash the loose starts on a grid of the matching tolerance, then pair each
  // loose end with the nearest start in its 27-cell neighbourhood.
  const tol = Math.min(1e-6, rho * 1e-3);
  const p = new Float64Array(3);
  const cell = (v: number) => Math.floor(v / tol);
  const grid = new Map<string, number[]>();
  const startPts = new Float64Array(3 * starts.length);
  starts.forEach((b, k) => {
    circlePoint(g, arcs, cosR, sinR, site[b], arcs.t0[b], p);
    startPts.set(p, 3 * k);
    const key = cell(p[0]) + ',' + cell(p[1]) + ',' + cell(p[2]);
    const list = grid.get(key);
    if (list) list.push(k);
    else grid.set(key, [k]);
  });
  const used = new Uint8Array(starts.length);
  for (const a of ends) {
    circlePoint(g, arcs, cosR, sinR, site[a], arcs.t1[a], p);
    const cx = cell(p[0]);
    const cy = cell(p[1]);
    const cz = cell(p[2]);
    let best = -1;
    let bestD = tol * tol;
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++) {
          const list = grid.get(cx + dx + ',' + (cy + dy) + ',' + (cz + dz));
          if (!list) continue;
          for (const k of list) {
            if (used[k]) continue;
            const ddx = startPts[3 * k] - p[0];
            const ddy = startPts[3 * k + 1] - p[1];
            const ddz = startPts[3 * k + 2] - p[2];
            const d = ddx * ddx + ddy * ddy + ddz * ddz;
            if (d <= bestD) {
              bestD = d;
              best = k;
            }
          }
        }
    if (best >= 0) {
      used[best] = 1;
      next[a] = starts[best];
    }
  }
  return next;
}

// ─── Main entry ─────────────────────────────────────────────────────────────

export interface RadiusOptions {
  /** Rough total vertex count for the outline (default 500k). */
  budget?: number;
  /** Fill the complement instead: everywhere FARTHER than the radius from
   *  every point (the same rings, walked the other way round). */
  invert?: boolean;
}

/** The merged outline of circles of `radiusKm` around every point of `g`. */
export function radiusContours(g: RadiusGraph, radiusKm: number, opts: RadiusOptions = {}): RadiusGeometry {
  const out = new GeometryWriter();
  const rho = radiusKm / EARTH_RADIUS_KM;
  const invert = opts.invert ?? false;
  if (g.n === 0 || !(rho > 0)) {
    if (invert) out.polygon([WORLD.slice()], false); // nothing within reach anywhere
    return out.finish(radiusKm, g.n);
  }
  if (rho >= Math.PI * (1 - 1e-12)) {
    // Every place on Earth is within reach.
    if (!invert) out.polygon([WORLD.slice()], false);
    return out.finish(radiusKm, g.n);
  }

  const cosR = Math.cos(rho);
  const sinR = Math.sin(rho);
  const arcs = computeArcs(g, cosR, sinR);
  const next = linkArcs(g, arcs, cosR, sinR, rho);

  // Arc density: the budget shared by length, within per-circle bounds
  const circumferenceKm = TWO_PI * EARTH_RADIUS_KM * sinR;
  const maxSeg = Math.min(MAX_SEGMENTS, Math.max(BASE_SEGMENTS, Math.ceil(circumferenceKm / CHORD_KM)));
  const budget = opts.budget ?? DEFAULT_BUDGET;
  const perRad = Math.max(MIN_SEGMENTS / TWO_PI, Math.min(maxSeg / TWO_PI, budget / Math.max(arcs.length, 1e-12)));
  const emit = arcEmitter(g, arcs, cosR, sinR, perRad);

  // Walk the links into rings (open chains only if linking failed somewhere)
  const { count } = arcs;
  const visited = new Uint8Array(count);
  const hasPred = new Uint8Array(count);
  for (let a = 0; a < count; a++) if (next[a] >= 0) hasPred[next[a]] = 1;
  const closedRings: number[][] = [];
  const walk = (a0: number) => {
    const pts: number[] = [];
    let a = a0;
    let last = a0;
    while (a >= 0 && !visited[a]) {
      visited[a] = 1;
      emit(a, pts, false);
      last = a;
      a = next[a];
    }
    if (a === a0) closedRings.push(pts);
    else {
      emit(last, pts, true, true); // finish the open chain at its true end
      out.line(unwrap(pts, false));
    }
  };
  for (let a = 0; a < count; a++) if (!hasPred[a] && !visited[a]) walk(a);
  for (let a = 0; a < count; a++) if (!visited[a]) walk(a);

  if (invert) for (let r = 0; r < closedRings.length; r++) closedRings[r] = reverseRing(closedRings[r]);
  assemble(closedRings, out, () => antimeridianInside(g, cosR) !== invert);
  return out.finish(radiusKm, g.n);
}

/**
 * Emits an arc's vertices as [lng, lat] (lng in (−180, 180]) into `pts`,
 * without its end point (the next arc starts there) unless `withEnd`.
 * `endOnly` appends just the end point.
 */
function arcEmitter(g: RadiusGraph, arcs: ArcSet, cosR: number, sinR: number, perRad: number) {
  const v = new Float64Array(3);
  const ll = new Float64Array(2);
  let curSite = 0;
  const at = (t: number) => {
    circlePoint(g, arcs, cosR, sinR, curSite, t, v);
    let lng = Math.atan2(v[1], v[0]) * RAD2DEG;
    if (lng <= -180) lng += 360;
    ll[0] = lng;
    ll[1] = Math.asin(Math.max(-1, Math.min(1, v[2]))) * RAD2DEG;
  };
  // Subdivide a step whose longitude jump is too long (only near the poles)
  const refine = (ta: number, lngA: number, tb: number, lngB: number, pts: number[], depth: number) => {
    if (depth >= 12 || Math.abs(lngDelta(lngB - lngA)) <= MAX_STEP_LNG) return;
    const tm = (ta + tb) / 2;
    at(tm);
    const lngM = ll[0];
    const latM = ll[1];
    refine(ta, lngA, tm, lngM, pts, depth + 1);
    pts.push(lngM, latM);
    refine(tm, lngM, tb, lngB, pts, depth + 1);
  };

  return (a: number, pts: number[], withEnd: boolean, endOnly = false) => {
    curSite = arcs.site[a];
    const ta = arcs.t0[a];
    const tb = arcs.t1[a];
    if (endOnly) {
      at(tb);
      pts.push(ll[0], ll[1]);
      return;
    }
    const m = Math.max(1, Math.ceil((tb - ta) * perRad));
    const step = (tb - ta) / m;
    at(ta);
    let prevT = ta;
    let prevLng = ll[0];
    pts.push(ll[0], ll[1]);
    for (let k = 1; k <= m; k++) {
      const t = k === m ? tb : ta + k * step;
      at(t);
      const lng = ll[0];
      const lat = ll[1];
      refine(prevT, prevLng, t, lng, pts, 0);
      if (k < m || withEnd) pts.push(lng, lat);
      prevT = t;
      prevLng = lng;
    }
  };
}

/** A flat [lng, lat, …] ring walked the other way. */
function reverseRing(pts: number[]): number[] {
  const out = new Array<number>(pts.length);
  for (let i = 0, j = pts.length - 2; j >= 0; i += 2, j -= 2) {
    out[i] = pts[j];
    out[i + 1] = pts[j + 1];
  }
  return out;
}

/** Is the antimeridian (all of it, when no ring crosses it) inside the union? */
function antimeridianInside(g: RadiusGraph, cosR: number): boolean {
  // (lng 180, lat 0) is (−1, 0, 0)
  let best = -Infinity;
  for (let i = 0; i < g.n; i++) if (-g.x[i] > best) best = -g.x[i];
  return best >= cosR;
}

// ─── Map geometry: cut, rejoin, classify ────────────────────────────────────

/** The world rectangle, counter-clockwise. */
const WORLD = [-180, -90, 180, -90, 180, 90, -180, 90, -180, -90];
/** Corners of the world's edge in walk order: t = 0 SW, 1 SE, 2 NE, 3 NW. */
const CORNER_LNG = [-180, 180, 180, -180];
const CORNER_LAT = [-90, -90, 90, 90];

interface Polyline {
  pts: number[];
  /** Position along the world's edge (CCW, see edgeT) of its first/last point. */
  tStart: number;
  tEnd: number;
}

/**
 * Position on the world rectangle's boundary walked counter-clockwise:
 * [0,1) bottom → [1,2) east edge going north → [2,3) top → [3,4) west edge
 * going south. Polyline ends only ever sit on the east/west edges.
 */
function edgeT(lng: number, lat: number): number {
  return lng > 0 ? 1 + (lat + 90) / 180 : 3 + (90 - lat) / 180;
}

/** Normalize a longitude difference into [−180, 180). */
function lngDelta(d: number): number {
  return ((((d + 180) % 360) + 360) % 360) - 180;
}

function wrapLng(lng: number): number {
  const w = lngDelta(lng);
  return w === -180 ? 180 : w;
}

/**
 * Split an open ring (lng in (−180, 180]) at its antimeridian crossings into
 * polylines that start and end on the world's east/west edges. Null when the
 * ring never crosses.
 */
function cutRing(pts: number[]): Polyline[] | null {
  const n = pts.length >> 1;
  let first = -1;
  for (let i = 0; i < n; i++) {
    const j = i + 1 === n ? 0 : i + 1;
    if (Math.abs(pts[2 * j] - pts[2 * i]) > 180) {
      first = i;
      break;
    }
  }
  if (first < 0) return null;

  const out: Polyline[] = [];
  let cur: number[] = [];
  const crossing = (i: number) => {
    const j = i + 1 === n ? 0 : i + 1;
    const lngA = pts[2 * i];
    const latA = pts[2 * i + 1];
    const lngB = pts[2 * j];
    const latB = pts[2 * j + 1];
    const east = lngB - lngA < -180; // 179 → −179 is eastward
    const edge = east ? 180 : -180;
    const t = (edge - lngA) / (lngB + (east ? 360 : -360) - lngA);
    return { edge, lat: latA + t * (latB - latA) };
  };
  const close = () => {
    out.push({ pts: cur, tStart: edgeT(cur[0], cur[1]), tEnd: edgeT(cur[cur.length - 2], cur[cur.length - 1]) });
  };

  let i = first;
  for (let step = 0; step < n; step++) {
    const j = i + 1 === n ? 0 : i + 1;
    if (Math.abs(pts[2 * j] - pts[2 * i]) > 180) {
      const { edge, lat } = crossing(i);
      if (cur.length) {
        cur.push(edge, lat);
        close();
      }
      cur = [-edge, lat];
    }
    cur.push(pts[2 * j], pts[2 * j + 1]);
    i = j;
  }
  const { edge, lat } = crossing(first);
  cur.push(edge, lat);
  close();
  return out;
}

/**
 * Close cut polylines into rings by walking the world's edge counter-
 * clockwise from each exit to the next entry (with the union on the left,
 * exits and entries alternate along the edge — the clip-and-rejoin step of
 * any map projection pipeline).
 */
function rejoin(polys: Polyline[]): number[][] {
  const order = polys.map((_, k) => k).sort((a, b) => polys[a].tStart - polys[b].tStart);
  const starts = order.map((k) => polys[k].tStart);
  const succ = new Int32Array(polys.length);
  for (let k = 0; k < polys.length; k++) {
    const t = polys[k].tEnd;
    let lo = 0;
    let hi = starts.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (starts[mid] < t) lo = mid + 1;
      else hi = mid;
    }
    succ[k] = order[lo === starts.length ? 0 : lo];
  }

  const used = new Uint8Array(polys.length);
  const rings: number[][] = [];
  for (let s = 0; s < polys.length; s++) {
    if (used[s]) continue;
    const ring: number[] = [];
    let p = s;
    let ok = true;
    for (;;) {
      if (used[p]) {
        ok = false; // inconsistent edge order — leave this ring unfilled
        break;
      }
      used[p] = 1;
      const pl = polys[p].pts;
      for (let k = 0; k < pl.length; k++) ring.push(pl[k]);
      const q = succ[p];
      // corners passed on the walk from this exit to the next entry
      const from = polys[p].tEnd;
      let span = polys[q].tStart - from;
      if (span < 0) span += 4;
      for (let c = Math.floor(from) + 1; c < from + span; c++) ring.push(CORNER_LNG[c % 4], CORNER_LAT[c % 4]);
      p = q;
      if (p === s) break;
    }
    if (ok && ring.length >= 6) {
      ring.push(ring[0], ring[1]);
      rings.push(ring);
    }
  }
  return rings;
}

/** Shoelace area in degrees², CCW positive; relative to the first vertex so
 *  centimetre-sized rings keep their sign. */
function signedArea(pts: number[]): number {
  const x0 = pts[0];
  const y0 = pts[1];
  let a = 0;
  for (let i = 2; i + 3 < pts.length; i += 2) {
    a += (pts[i] - x0) * (pts[i + 3] - y0) - (pts[i + 2] - x0) * (pts[i + 1] - y0);
  }
  return a / 2;
}

/** Even-odd point-in-ring for a closed flat ring. */
export function pointInRing(px: number, py: number, pts: number[] | Float64Array, start = 0, end = pts.length): boolean {
  let inside = false;
  for (let i = start, j = end - 2; i < end; j = i, i += 2) {
    const xi = pts[i];
    const yi = pts[i + 1];
    const xj = pts[j];
    const yj = pts[j + 1];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Ring longitudes made continuous (may leave ±180), recentred on the world;
 *  `close` repeats the first vertex at the end. */
function unwrap(pts: number[], close: boolean): number[] {
  const out = pts.slice();
  for (let i = 2; i < out.length; i += 2) out[i] = out[i - 2] + lngDelta(pts[i] - pts[i - 2]);
  if (close) out.push(out[out.length - 2] + lngDelta(pts[0] - pts[pts.length - 2]), pts[1]);
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < out.length; i += 2) {
    if (out[i] < min) min = out[i];
    if (out[i] > max) max = out[i];
  }
  const shift = -360 * Math.round((min + max) / 2 / 360);
  if (shift !== 0) for (let i = 0; i < out.length; i += 2) out[i] += shift;
  return out;
}

interface Exterior {
  pts: number[];
  area: number;
  bbox: [number, number, number, number];
  holes: number[][];
  /** Every ring is real outline (no world-edge closure). */
  stroked: boolean;
}

const CELL_DEG = 5;
const COLS = 360 / CELL_DEG;
const ROWS = 180 / CELL_DEG;

/** Rings (union on the left) → map polygons, with outlines for the parts a
 *  polygon can't stroke itself. */
function assemble(rings: number[][], out: GeometryWriter, worldInside: () => boolean): void {
  const exteriors: Exterior[] = [];
  const holes: number[][] = [];
  const polylines: Polyline[] = [];

  for (const ring of rings) {
    const cut = cutRing(ring);
    if (!cut) {
      const closed = ring.slice();
      closed.push(ring[0], ring[1]);
      const area = signedArea(closed);
      if (area > 0) exteriors.push(exterior(closed, area, true));
      else holes.push(closed);
      continue;
    }
    for (const p of cut) polylines.push(p);
    out.line(unwrap(ring, true)); // the real outline, drawn across the antimeridian
  }

  if (polylines.length) {
    for (const r of rejoin(polylines)) exteriors.push(exterior(r, signedArea(r), false));
  } else if (worldInside()) {
    exteriors.push(exterior(WORLD.slice(), 360 * 180, false));
  }

  // Each hole belongs to the smallest exterior containing it
  const grid = new Map<number, number[]>();
  const big: number[] = [];
  exteriors.forEach((e, k) => {
    const [x0, y0, x1, y1] = e.bbox;
    const c0 = cellCol(x0);
    const c1 = cellCol(x1);
    const r0 = cellRow(y0);
    const r1 = cellRow(y1);
    if ((c1 - c0 + 1) * (r1 - r0 + 1) > 256) {
      big.push(k);
      return;
    }
    for (let r = r0; r <= r1; r++)
      for (let c = c0; c <= c1; c++) {
        const id = r * COLS + c;
        const list = grid.get(id);
        if (list) list.push(k);
        else grid.set(id, [k]);
      }
  });
  for (const h of holes) {
    const px = h[0];
    const py = h[1];
    let best = -1;
    let bestArea = Infinity;
    const test = (k: number) => {
      const e = exteriors[k];
      const [x0, y0, x1, y1] = e.bbox;
      if (px < x0 || px > x1 || py < y0 || py > y1 || e.area >= bestArea) return;
      if (pointInRing(px, py, e.pts)) {
        best = k;
        bestArea = e.area;
      }
    };
    for (const k of grid.get(cellRow(py) * COLS + cellCol(px)) ?? []) test(k);
    for (const k of big) test(k);
    if (best >= 0) exteriors[best].holes.push(h);
    else out.line(h); // numerically orphaned — keep its outline at least
  }

  for (const e of exteriors) {
    out.polygon([e.pts, ...e.holes], e.stroked);
    if (!e.stroked) for (const h of e.holes) out.line(h);
  }
}

function exterior(pts: number[], area: number, stroked: boolean): Exterior {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    if (pts[i] < x0) x0 = pts[i];
    if (pts[i] > x1) x1 = pts[i];
    if (pts[i + 1] < y0) y0 = pts[i + 1];
    if (pts[i + 1] > y1) y1 = pts[i + 1];
  }
  return { pts, area, bbox: [x0, y0, x1, y1], holes: [], stroked };
}

const cellCol = (lng: number) => Math.min(COLS - 1, Math.max(0, Math.floor((lng + 180) / CELL_DEG)));
const cellRow = (lat: number) => Math.min(ROWS - 1, Math.max(0, Math.floor((lat + 90) / CELL_DEG)));

/** Accumulates the flat output arrays. */
class GeometryWriter {
  private coords: number[] = [];
  private rings: number[] = [];
  private polygons: number[] = [];
  private stroked: number[] = [];
  private lines: number[] = [];

  private put(pts: number[]): [number, number] {
    const start = this.coords.length >> 1;
    for (let i = 0; i < pts.length; i++) this.coords.push(pts[i]);
    return [start, pts.length >> 1];
  }

  polygon(rings: number[][], stroked: boolean): void {
    this.polygons.push(this.rings.length >> 1, rings.length);
    for (const r of rings) this.rings.push(...this.put(r));
    this.stroked.push(stroked ? 1 : 0);
  }

  line(pts: number[]): void {
    if (pts.length >= 4) this.lines.push(...this.put(pts));
  }

  finish(radiusKm: number, sites: number): RadiusGeometry {
    return {
      radiusKm,
      coords: Float64Array.from(this.coords),
      rings: Uint32Array.from(this.rings),
      polygons: Uint32Array.from(this.polygons),
      stroked: Uint8Array.from(this.stroked),
      lines: Uint32Array.from(this.lines),
      sites,
    };
  }
}

/**
 * Only the polygons containing at least one of `pts` ([lng, lat]); outline
 * lines are dropped (they no longer belong to anything known).
 */
export function keepPolygonsContaining(g: RadiusGeometry, pts: [number, number][]): RadiusGeometry {
  const out = new GeometryWriter();
  const ring = (r: number) => Array.from(g.coords.subarray(2 * g.rings[2 * r], 2 * (g.rings[2 * r] + g.rings[2 * r + 1])));
  for (let p = 0; p < g.polygons.length >> 1; p++) {
    const first = g.polygons[2 * p];
    const rings: number[][] = [];
    for (let r = first; r < first + g.polygons[2 * p + 1]; r++) rings.push(ring(r));
    const inside = pts.some(([lng, lat]) => {
      const x = wrapLng(lng);
      return pointInRing(x, lat, rings[0]) && !rings.slice(1).some((h) => pointInRing(x, lat, h));
    });
    if (inside) out.polygon(rings, g.stroked[p] === 1);
  }
  return out.finish(g.radiusKm, g.sites);
}

/** Every transferable buffer of a geometry (for postMessage). */
export function geometryBuffers(g: RadiusGeometry): ArrayBuffer[] {
  return [g.coords.buffer, g.rings.buffer, g.polygons.buffer, g.stroked.buffer, g.lines.buffer] as ArrayBuffer[];
}
