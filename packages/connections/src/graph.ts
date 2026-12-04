// The "who has met whom" graph. Two players have met when any of their guess
// locations lie within `thresholdM` metres of each other.
//
// Geometry, not lat/lng boxes: every point is lifted onto the unit sphere and
// hashed into a 3D grid whose cell edge is the chord length of the threshold.
// Any two points within the threshold then sit in the same or an adjacent cell,
// and the test itself is a squared-chord comparison — no trig in the hot loop,
// no trouble at the poles or across the antimeridian.
//
// Pure functions over typed arrays, no app imports — this runs in a worker.

export const EARTH_RADIUS_M = 6371000;

/** Every player's points, flattened. Points are grouped by owner. */
export interface PointCloud {
  people: number;
  /** Person p owns points ownerStart[p] .. ownerStart[p + 1] - 1. */
  ownerStart: Int32Array;
  owner: Int32Array;
  lat: Float64Array;
  lng: Float64Array;
  /** Unit-sphere coordinates, three per point. */
  xyz: Float64Array;
}

/** Adjacency in CSR form: person v's neighbours are adj[offsets[v] .. offsets[v + 1]). */
export interface Graph {
  n: number;
  offsets: Int32Array;
  adj: Int32Array;
  edges: number;
}

/**
 * Build the cloud from per-person point lists. `latlng` is flat
 * [lat, lng, lat, lng, …] with person p's points in pairs
 * ownerStart[p] .. ownerStart[p + 1] - 1.
 */
export function makeCloud(latlng: Float64Array, ownerStart: Int32Array): PointCloud {
  const people = ownerStart.length - 1;
  const count = ownerStart[people];
  const owner = new Int32Array(count);
  const lat = new Float64Array(count);
  const lng = new Float64Array(count);
  const xyz = new Float64Array(count * 3);
  const rad = Math.PI / 180;
  for (let p = 0; p < people; p++) {
    for (let i = ownerStart[p]; i < ownerStart[p + 1]; i++) {
      owner[i] = p;
      const la = latlng[2 * i],
        lo = latlng[2 * i + 1];
      lat[i] = la;
      lng[i] = lo;
      const cl = Math.cos(la * rad);
      xyz[3 * i] = cl * Math.cos(lo * rad);
      xyz[3 * i + 1] = cl * Math.sin(lo * rad);
      xyz[3 * i + 2] = Math.sin(la * rad);
    }
  }
  return { people, ownerStart, owner, lat, lng, xyz };
}

/** Chord length on the unit sphere for a surface distance in metres. */
export const chordFor = (meters: number) => 2 * Math.sin(Math.min(meters / EARTH_RADIUS_M, Math.PI) / 2);
/** Surface distance in metres for a squared unit-sphere chord. */
export const metersForChord2 = (c2: number) => 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(c2) / 2));

// ─── Spatial grid ───────────────────────────────────────────────────────────

export interface Grid {
  chord: number;
  chord2: number;
  /** Open-addressed table from cell coordinates to cell id (-1 = empty). */
  mask: number;
  slotCell: Int32Array;
  cellX: Int32Array;
  cellY: Int32Array;
  cellZ: Int32Array;
  /** Points of cell c are cellPts[cellStart[c] .. cellStart[c + 1]). */
  cellStart: Int32Array;
  cellPts: Int32Array;
  /** Cell of each point. */
  pointCell: Int32Array;
  cells: number;
}

const hash3 = (x: number, y: number, z: number) => Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791);

export function findCell(g: Grid, x: number, y: number, z: number): number {
  let s = hash3(x, y, z) & g.mask;
  for (;;) {
    const c = g.slotCell[s];
    if (c < 0) return -1;
    if (g.cellX[c] === x && g.cellY[c] === y && g.cellZ[c] === z) return c;
    s = (s + 1) & g.mask;
  }
}

export function buildGrid(cloud: PointCloud, thresholdM: number): Grid {
  const n = cloud.owner.length;
  const chord = chordFor(thresholdM);
  const inv = 1 / chord;
  let cap = 16;
  while (cap < n * 2) cap <<= 1;
  const mask = cap - 1;
  const slotCell = new Int32Array(cap).fill(-1);
  const cellX = new Int32Array(n),
    cellY = new Int32Array(n),
    cellZ = new Int32Array(n);
  const pointCell = new Int32Array(n);
  const counts = new Int32Array(n + 1);
  let cells = 0;
  const { xyz } = cloud;

  for (let i = 0; i < n; i++) {
    const x = Math.floor(xyz[3 * i] * inv),
      y = Math.floor(xyz[3 * i + 1] * inv),
      z = Math.floor(xyz[3 * i + 2] * inv);
    let s = hash3(x, y, z) & mask;
    let c: number;
    for (;;) {
      c = slotCell[s];
      if (c < 0) {
        c = cells++;
        slotCell[s] = c;
        cellX[c] = x;
        cellY[c] = y;
        cellZ[c] = z;
        break;
      }
      if (cellX[c] === x && cellY[c] === y && cellZ[c] === z) break;
      s = (s + 1) & mask;
    }
    pointCell[i] = c;
    counts[c + 1]++;
  }

  const cellStart = new Int32Array(cells + 1);
  for (let c = 0; c < cells; c++) cellStart[c + 1] = cellStart[c] + counts[c + 1];
  const fill = cellStart.slice(0, cells);
  const cellPts = new Int32Array(n);
  for (let i = 0; i < n; i++) cellPts[fill[pointCell[i]]++] = i;

  return {
    chord,
    chord2: chord * chord,
    mask,
    slotCell,
    cellX: cellX.subarray(0, cells),
    cellY: cellY.subarray(0, cells),
    cellZ: cellZ.subarray(0, cells),
    cellStart,
    cellPts,
    pointCell,
    cells,
  };
}

// The 13 neighbour offsets that come "after" (0,0,0); with the cell itself they
// visit every unordered pair of adjacent cells exactly once.
const HALF_OFFSETS: [number, number, number][] = [];
for (let dx = -1; dx <= 1; dx++)
  for (let dy = -1; dy <= 1; dy++)
    for (let dz = -1; dz <= 1; dz++) if (dx > 0 || (dx === 0 && (dy > 0 || (dy === 0 && dz > 0)))) HALF_OFFSETS.push([dx, dy, dz]);

// ─── Edge set ───────────────────────────────────────────────────────────────

/** Open-addressed set of unordered person pairs, also kept as an edge list. */
class PairSet {
  private keys: Float64Array;
  private mask: number;
  size = 0;
  a: Int32Array;
  b: Int32Array;

  constructor(private readonly people: number) {
    this.keys = new Float64Array(1 << 12).fill(-1);
    this.mask = (1 << 12) - 1;
    this.a = new Int32Array(1 << 11);
    this.b = new Int32Array(1 << 11);
  }

  /** Add (u, v) with u < v. */
  add(u: number, v: number): void {
    const key = u * this.people + v;
    let s = (Math.imul(u, 0x9e3779b1) ^ Math.imul(v, 0x85ebca6b)) & this.mask;
    for (;;) {
      const k = this.keys[s];
      if (k === key) return;
      if (k < 0) break;
      s = (s + 1) & this.mask;
    }
    this.keys[s] = key;
    if (this.size === this.a.length) {
      const na = new Int32Array(this.size * 2),
        nb = new Int32Array(this.size * 2);
      na.set(this.a);
      nb.set(this.b);
      this.a = na;
      this.b = nb;
    }
    this.a[this.size] = u;
    this.b[this.size] = v;
    this.size++;
    if (this.size * 2 > this.mask) this.grow();
  }

  private grow(): void {
    const cap = (this.mask + 1) * 2;
    this.keys = new Float64Array(cap).fill(-1);
    this.mask = cap - 1;
    for (let e = 0; e < this.size; e++) {
      const u = this.a[e],
        v = this.b[e];
      let s = (Math.imul(u, 0x9e3779b1) ^ Math.imul(v, 0x85ebca6b)) & this.mask;
      while (this.keys[s] >= 0) s = (s + 1) & this.mask;
      this.keys[s] = u * this.people + v;
    }
  }
}

// ─── Graph ──────────────────────────────────────────────────────────────────

/** Link every pair of people with points within the grid's threshold. */
export function buildGraph(cloud: PointCloud, grid: Grid): Graph {
  const { owner, xyz } = cloud;
  const { cellStart, cellPts, chord2 } = grid;
  const pairs = new PairSet(cloud.people);

  const link = (i: number, j: number) => {
    const u = owner[i],
      v = owner[j];
    if (u === v) return;
    const dx = xyz[3 * i] - xyz[3 * j],
      dy = xyz[3 * i + 1] - xyz[3 * j + 1],
      dz = xyz[3 * i + 2] - xyz[3 * j + 2];
    if (dx * dx + dy * dy + dz * dz > chord2) return;
    if (u < v) pairs.add(u, v);
    else pairs.add(v, u);
  };

  for (let c = 0; c < grid.cells; c++) {
    const s0 = cellStart[c],
      s1 = cellStart[c + 1];
    for (let a = s0; a < s1; a++) for (let b = a + 1; b < s1; b++) link(cellPts[a], cellPts[b]);

    const x = grid.cellX[c],
      y = grid.cellY[c],
      z = grid.cellZ[c];
    for (const [dx, dy, dz] of HALF_OFFSETS) {
      const d = findCell(grid, x + dx, y + dy, z + dz);
      if (d < 0) continue;
      const t0 = cellStart[d],
        t1 = cellStart[d + 1];
      for (let a = s0; a < s1; a++) for (let b = t0; b < t1; b++) link(cellPts[a], cellPts[b]);
    }
  }

  return toCsr(cloud.people, pairs.a, pairs.b, pairs.size);
}

/** CSR adjacency from an undirected edge list (each edge listed once). */
export function toCsr(n: number, ea: Int32Array, eb: Int32Array, m: number): Graph {
  const offsets = new Int32Array(n + 1);
  for (let e = 0; e < m; e++) {
    offsets[ea[e] + 1]++;
    offsets[eb[e] + 1]++;
  }
  for (let v = 0; v < n; v++) offsets[v + 1] += offsets[v];
  const fill = offsets.slice(0, n);
  const adj = new Int32Array(2 * m);
  for (let e = 0; e < m; e++) {
    adj[fill[ea[e]]++] = eb[e];
    adj[fill[eb[e]]++] = ea[e];
  }
  return { n, offsets, adj, edges: m };
}

// ─── Where two people met ───────────────────────────────────────────────────

export interface Meeting {
  /** Point index of person u's guess and person v's guess. */
  i: number;
  j: number;
  meters: number;
}

/** Every pair of u's and v's points within the threshold, closest first. */
export function meetings(cloud: PointCloud, grid: Grid, u: number, v: number, limit = 50): Meeting[] {
  // Walk the person with fewer points; probe the grid for the other.
  const swap = cloud.ownerStart[u + 1] - cloud.ownerStart[u] > cloud.ownerStart[v + 1] - cloud.ownerStart[v];
  const [p, q] = swap ? [v, u] : [u, v];
  const { xyz, owner } = cloud;
  const out: Meeting[] = [];
  for (let i = cloud.ownerStart[p]; i < cloud.ownerStart[p + 1]; i++) {
    const c = grid.pointCell[i];
    const x = grid.cellX[c],
      y = grid.cellY[c],
      z = grid.cellZ[c];
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++) {
          const d = findCell(grid, x + dx, y + dy, z + dz);
          if (d < 0) continue;
          for (let k = grid.cellStart[d]; k < grid.cellStart[d + 1]; k++) {
            const j = grid.cellPts[k];
            if (owner[j] !== q) continue;
            const ex = xyz[3 * i] - xyz[3 * j],
              ey = xyz[3 * i + 1] - xyz[3 * j + 1],
              ez = xyz[3 * i + 2] - xyz[3 * j + 2];
            const c2 = ex * ex + ey * ey + ez * ez;
            if (c2 <= grid.chord2) out.push(swap ? { i: j, j: i, meters: metersForChord2(c2) } : { i, j, meters: metersForChord2(c2) });
          }
        }
  }
  out.sort((a, b) => a.meters - b.meters);
  return out.slice(0, limit);
}
