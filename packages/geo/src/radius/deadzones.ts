/**
 * ============================================================================
 * DEADZONES — the places farthest from every point, ranked by how much they
 * stand out
 * ============================================================================
 *
 * f(x) = distance from x to the nearest point. A deadzone's centre is a local
 * maximum of f; on the sphere those sit exactly at Voronoi vertices (the
 * circumcentres of Delaunay triangles) that lie INSIDE their own triangle —
 * the centre of a locally largest empty circle, touching three points.
 *
 * Raw maxima are far too many (about one per point on real data), and close
 * ones are really one deadzone with a bumpy floor. Topological persistence
 * says which matter: lower a level t from the top; the region {f ≥ t} grows,
 * each maximum is born at its depth and dies at the saddle where its region
 * runs into a deeper one's. persistence = depth − saddle. A lone wide gap
 * survives a long way down; a twin inside the same gap dies almost at once.
 *
 * {f ≥ t} is connected exactly when its trace on the Voronoi graph is (each
 * cell's part of it reaches the cell boundary), so the sweep runs on that
 * graph: vertices at their depth, each Voronoi edge at its lowest value —
 * half the Delaunay edge when the edge crosses it (a Gabriel edge: that
 * midpoint is a saddle), else its lower end. One union-find pass, O(n log n).
 */

import type { RadiusGraph } from './engine';

const EARTH_RADIUS_KM = 6371.0088;
const RAD2DEG = 180 / Math.PI;

export interface Deadzone {
  /** Its Voronoi vertex (Delaunay face) — for regionSites. */
  face: number;
  lat: number;
  lng: number;
  /** Distance to its nearest points — the radius of its empty circle. */
  depthKm: number;
  /** Level where it runs into a deeper deadzone (0 for the deepest). */
  saddleKm: number;
  /** depth − saddle: how much it stands out from its surroundings. */
  persistenceKm: number;
  /** Index in the returned list of the deadzone it merges into; −1 for none. */
  parent: number;
  /** The points on its empty circle, [lat, lng]. */
  touching: [number, number][];
}

const angle = (ax: number, ay: number, az: number, bx: number, by: number, bz: number) =>
  Math.atan2(Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx), ax * bx + ay * by + az * bz);

/** f on the Voronoi graph: depth per vertex (face), lowest value per edge. */
export interface VoronoiField {
  F: number;
  vx: Float64Array;
  vy: Float64Array;
  vz: Float64Array;
  /** Angular depth per face; −1 for degenerate faces. */
  depth: Float64Array;
  /** Voronoi edges: the two faces and the lowest f along the edge. */
  eA: Int32Array;
  eB: Int32Array;
  eVal: Float64Array;
  /** Edges at face t: edgeOf[edgeStart[t] .. edgeStart[t + 1]). */
  edgeStart: Uint32Array;
  edgeOf: Uint32Array;
}

/** Build the field once per point set; deadzones and regions read it. */
export function buildVoronoiField(g: RadiusGraph): VoronoiField {
  const { x, y, z, faces, adjStart, adj } = g;
  const F = faces.length / 3;

  // Voronoi vertex per face: the outward normal (faces are counter-clockwise
  // seen from outside). depth = its angular distance to the face's points.
  const vx = new Float64Array(F);
  const vy = new Float64Array(F);
  const vz = new Float64Array(F);
  const depth = new Float64Array(F).fill(-1);
  for (let t = 0; t < F; t++) {
    const a = faces[3 * t];
    const b = faces[3 * t + 1];
    const c = faces[3 * t + 2];
    const ux = x[b] - x[a],
      uy = y[b] - y[a],
      uz = z[b] - z[a];
    const wx = x[c] - x[a],
      wy = y[c] - y[a],
      wz = z[c] - z[a];
    const nx = uy * wz - uz * wy;
    const ny = uz * wx - ux * wz;
    const nz = ux * wy - uy * wx;
    const len = Math.hypot(nx, ny, nz);
    if (!(len > 0)) continue; // degenerate sliver: never a peak
    vx[t] = nx / len;
    vy[t] = ny / len;
    vz[t] = nz / len;
    depth[t] = angle(vx[t], vy[t], vz[t], x[a], y[a], z[a]);
  }

  // Face on each directed Delaunay edge (CSR slot of a→b), to pair the two
  // faces of every edge = the two ends of its Voronoi edge.
  const slotOf = (a: number, b: number) => {
    for (let s = adjStart[a]; s < adjStart[a + 1]; s++) if (adj[s] === b) return s;
    return -1;
  };
  const dirFace = new Int32Array(adj.length).fill(-1);
  for (let t = 0; t < F; t++) {
    for (let k = 0; k < 3; k++) {
      const s = slotOf(faces[3 * t + k], faces[3 * t + ((k + 1) % 3)]);
      if (s >= 0) dirFace[s] = t;
    }
  }
  const third = (t: number, a: number, b: number) => {
    for (let k = 0; k < 3; k++) {
      const v = faces[3 * t + k];
      if (v !== a && v !== b) return v;
    }
    return a;
  };

  // Voronoi edges with the lowest value of f along them
  const eA: number[] = [];
  const eB: number[] = [];
  const eVal: number[] = [];
  for (let a = 0; a < g.n; a++) {
    for (let s = adjStart[a]; s < adjStart[a + 1]; s++) {
      const b = adj[s];
      if (b < a) continue;
      const f1 = dirFace[s];
      const r = slotOf(b, a);
      const f2 = r >= 0 ? dirFace[r] : -1;
      if (f1 < 0 || f2 < 0 || depth[f1] < 0 || depth[f2] < 0) continue;
      let val = Math.min(depth[f1], depth[f2]);
      // Gabriel: the edge's midpoint is nearer a and b than the two opposite
      // points — the Voronoi edge crosses it there, and that's its low point.
      const mx = x[a] + x[b],
        my = y[a] + y[b],
        mz = z[a] + z[b];
      const ml = Math.hypot(mx, my, mz);
      if (ml > 1e-12) {
        const ra = (mx * x[a] + my * y[a] + mz * z[a]) / ml;
        const c = third(f1, a, b);
        const d = third(f2, a, b);
        const rc = (mx * x[c] + my * y[c] + mz * z[c]) / ml;
        const rd = (mx * x[d] + my * y[d] + mz * z[d]) / ml;
        if (rc < ra && rd < ra) val = Math.min(val, angle(mx / ml, my / ml, mz / ml, x[a], y[a], z[a]));
      }
      eA.push(f1);
      eB.push(f2);
      eVal.push(val);
    }
  }

  const edgeStart = new Uint32Array(F + 1);
  for (let e = 0; e < eA.length; e++) {
    edgeStart[eA[e] + 1]++;
    edgeStart[eB[e] + 1]++;
  }
  for (let t = 0; t < F; t++) edgeStart[t + 1] += edgeStart[t];
  const edgeOf = new Uint32Array(2 * eA.length);
  const cursor = edgeStart.slice(0, F);
  for (let e = 0; e < eA.length; e++) {
    edgeOf[cursor[eA[e]]++] = e;
    edgeOf[cursor[eB[e]]++] = e;
  }
  return {
    F,
    vx,
    vy,
    vz,
    depth,
    eA: Int32Array.from(eA),
    eB: Int32Array.from(eB),
    eVal: Float64Array.from(eVal),
    edgeStart,
    edgeOf,
  };
}

/**
 * The points whose Voronoi cells a deadzone's region at `levelKm` reaches:
 * flood the Voronoi graph from its centre along everything at least that
 * deep. The region — {f ≥ level} around the centre — is bounded only by
 * these points' circles, so it can be outlined from them alone.
 */
export function regionSites(field: VoronoiField, g: RadiusGraph, face: number, levelKm: number): number[] {
  const level = levelKm / EARTH_RADIUS_KM;
  const { depth, eA, eB, eVal, edgeStart, edgeOf } = field;
  if (!(depth[face] >= level)) return [];
  const seen = new Set<number>([face]);
  const stack = [face];
  const sites = new Set<number>();
  while (stack.length) {
    const t = stack.pop()!;
    for (let k = 0; k < 3; k++) sites.add(g.faces[3 * t + k]);
    for (let s = edgeStart[t]; s < edgeStart[t + 1]; s++) {
      const e = edgeOf[s];
      if (eVal[e] < level) continue;
      const u = eA[e] === t ? eB[e] : eA[e];
      if (!seen.has(u)) {
        seen.add(u);
        stack.push(u);
      }
    }
  }
  return [...sites];
}

/** The `limit` most persistent deadzones of the graph's points, most persistent first. */
export function findDeadzones(g: RadiusGraph, limit = 1000, field = buildVoronoiField(g)): Deadzone[] {
  const { x, y, z, faces } = g;
  const { F, vx, vy, vz, depth, eA, eB, eVal } = field;
  if (F === 0) return [];

  // Sweep from the top: faces are born at their depth, edges join at theirs
  // (faces first on ties, so a non-maximum is born and absorbed at once).
  const faceOrder = descending(depth);
  const edgeOrder = descending(eVal);
  const parent = new Int32Array(F).fill(-1);
  const peak = new Int32Array(F);
  const saddle = new Float64Array(F);
  const mergedInto = new Int32Array(F).fill(-1);
  const find = (i: number) => {
    let r = i;
    while (parent[r] !== r) r = parent[r];
    while (parent[i] !== r) {
      const n = parent[i];
      parent[i] = r;
      i = n;
    }
    return r;
  };
  // (The packed sort is exact to ~1 cm; an edge that still beats one of its
  // faces to the sweep simply activates it — a centimetre early.)
  const activate = (t: number) => {
    if (parent[t] >= 0) return;
    parent[t] = t;
    peak[t] = t;
  };
  let fi = 0;
  let ei = 0;
  while (fi < faceOrder.length || ei < edgeOrder.length) {
    const takeFace = fi < faceOrder.length && (ei >= edgeOrder.length || depth[faceOrder[fi]] >= eVal[edgeOrder[ei]]);
    if (takeFace) {
      const t = faceOrder[fi++];
      if (depth[t] >= 0) activate(t);
      continue;
    }
    const e = edgeOrder[ei++];
    activate(eA[e]);
    activate(eB[e]);
    const r1 = find(eA[e]);
    const r2 = find(eB[e]);
    if (r1 === r2) continue;
    const p1 = peak[r1];
    const p2 = peak[r2];
    const [elderRoot, youngRoot, elder, young] = depth[p1] >= depth[p2] ? [r1, r2, p1, p2] : [r2, r1, p2, p1];
    saddle[young] = eVal[e];
    mergedInto[young] = elder;
    parent[youngRoot] = elderRoot;
    peak[elderRoot] = elder;
  }

  // Maxima: faces that stood out at all (the deepest never died: saddle 0)
  const candidates: number[] = [];
  const persistence = new Float64Array(F);
  for (let t = 0; t < F; t++) {
    if (depth[t] < 0) continue;
    persistence[t] = depth[t] - saddle[t];
    if (persistence[t] > 1e-9) candidates.push(t);
  }
  candidates.sort((p, q) => persistence[q] - persistence[p]);
  const chosen = candidates.slice(0, limit);
  const indexOf = new Map<number, number>();
  chosen.forEach((t, k) => indexOf.set(t, k));

  const latLng = (px: number, py: number, pz: number): [number, number] => [Math.asin(Math.max(-1, Math.min(1, pz))) * RAD2DEG, Math.atan2(py, px) * RAD2DEG];
  return chosen.map((t) => {
    const [lat, lng] = latLng(vx[t], vy[t], vz[t]);
    return {
      face: t,
      lat,
      lng,
      depthKm: depth[t] * EARTH_RADIUS_KM,
      saddleKm: saddle[t] * EARTH_RADIUS_KM,
      persistenceKm: persistence[t] * EARTH_RADIUS_KM,
      parent: mergedInto[t] >= 0 ? (indexOf.get(mergedInto[t]) ?? -1) : -1,
      touching: [0, 1, 2].map((k) => {
        const i = faces[3 * t + k];
        return latLng(x[i], y[i], z[i]);
      }),
    };
  });
}

/** Indices sorted by value, largest first. Packs value and index into one
 *  float so the native numeric sort does the work (values are angles). */
function descending(values: Float64Array): Uint32Array {
  const n = values.length;
  if (n >= 1 << 22) {
    return Uint32Array.from({ length: n }, (_, i) => i).sort((a, b) => values[b] - values[a]);
  }
  const keys = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const q = Math.max(0, Math.min(2 ** 31 - 1, Math.floor((values[i] / Math.PI) * 2 ** 31)));
    keys[i] = q * 4194304 + i;
  }
  keys.sort();
  const out = new Uint32Array(n);
  for (let i = 0; i < n; i++) out[i] = keys[n - 1 - i] % 4194304;
  return out;
}
