/**
 * The reverse-geocoding index: which feature of a map contains a point. Pure
 * (no fetching, no settings), so tests run it on the real files.
 *
 * Sized for OpenStreetMap detail (a million vertices in the country map,
 * hundreds of thousands in a coastline tile), where walking every edge per
 * lookup is far too slow. Two levels:
 *  - a grid of cells (1 degree; the whole world, or just a tile's block)
 *    lists the polygons whose bounding box covers each cell;
 *  - each polygon's edges are bucketed into horizontal bands, so the even-odd
 *    ray cast only walks the edges that span the point's latitude. Holes are
 *    just more rings: inside = an odd number of crossings over all of them.
 * Edges are straight in lon/lat, the model the maps are drawn in.
 *
 * Built in two steps so the heavy one can run in a worker: indexPolygons
 * makes plain typed arrays (transferable), geocoderFromData answers lookups.
 */

import type { GeoPolygons } from './geocoder-format';

export type { GeoPolygons };

export interface GeoFeature {
  /** The one country claiming it (ISO 3166-1 alpha-2, upper case); '' when several or none do. */
  code: string;
  /** Every country claiming it, the one holding it first; [] for land no one claims (Bir Tawil). */
  claims: string[];
  /** The map's own name for it ('' when the map only carries codes, or for a plain overlap of claims). */
  name: string;
}

export interface GeocoderIndex {
  readonly features: readonly GeoFeature[];
  /** Index into `features` of the feature containing the point, or -1. */
  lookup(lat: number, lng: number): number;
  /** The polygon containing the point (index into data.polyFeature), or -1. */
  lookupPolygon(lat: number, lng: number): number;
  /** The arrays it answers from (polygon boxes, features per polygon, …). */
  readonly data: GeocoderData;
}

/** The cells of the polygon grid: x0, y0 (degrees, south-west corner), nx, ny (1-degree cells). */
export interface GeoGrid {
  x0: number;
  y0: number;
  nx: number;
  ny: number;
}

export const WORLD_GRID: GeoGrid = { x0: -180, y0: -90, nx: 360, ny: 180 };

/** The index as plain data: structured-cloneable, typed arrays transferable. */
export interface GeocoderData {
  features: GeoFeature[];
  grid: GeoGrid;
  /** Vertices, ring after ring, every ring closed: edge a runs a -> a+1. In units of 1 / scale degrees. */
  X: Int32Array | Float64Array;
  Y: Int32Array | Float64Array;
  /** Units per degree (grid integers from the compact format; 1 for degrees, from GeoJSON). */
  scale: number;
  /** Ring r's vertices are ringStart[r] .. ringStart[r + 1] - 1; polygon p's rings polyRings[p] .. polyRings[p + 1] - 1. */
  ringStart: Int32Array;
  polyRings: Int32Array;
  polyFeature: Int32Array;
  /** Per polygon: minX, minY, maxX, maxY, in the vertices' units. */
  bbox: Float64Array;
  bandCount: Int32Array;
  bandHeight: Float64Array;
  /** Offset of each polygon's first band (length polygons + 1). */
  bandBase: Int32Array;
  /** CSR: edges (their first vertex) of band b are bandEdges[bandStart[b]..bandStart[b+1]). */
  bandStart: Int32Array;
  bandEdges: Int32Array;
  /** CSR over the grid's cells: polygons whose box covers the cell. */
  cellStart: Int32Array;
  cellPolys: Int32Array;
}

/** Edges per band to aim for; bands are capped so tiny polygons get one. */
const EDGES_PER_BAND = 16;
const MAX_BANDS = 1 << 14;

export function featureOf(claims: string[], name: string): GeoFeature {
  return { code: claims.length === 1 ? claims[0] : '', claims, name };
}

function featureOfProps(props: Record<string, unknown> | null): GeoFeature {
  const p = props ?? {};
  // The Delusional map uses {c}; Natural Earth uses {iso_a2, name}.
  const raw = String(p.c ?? p.iso_a2 ?? p.ISO_A2 ?? '').toUpperCase();
  return featureOf(/^[A-Z]{2}$/.test(raw) ? [raw] : [], String(p.n ?? p.name ?? p.NAME ?? ''));
}

type Ring = number[][];

function polygonsOf(geometry: GeoJSON.Geometry | null): Ring[][] {
  if (!geometry) return [];
  if (geometry.type === 'Polygon') return [geometry.coordinates];
  if (geometry.type === 'MultiPolygon') return geometry.coordinates;
  return [];
}

/** A GeoJSON map as flat polygons (rings of fewer than 3 vertices dropped, every ring closed). */
export function polygonsFromGeoJSON(fc: GeoJSON.FeatureCollection): GeoPolygons & { features: GeoFeature[] } {
  const features: GeoFeature[] = [];
  const polys: { feature: number; rings: Ring[] }[] = [];
  let vertexCount = 0,
    ringCount = 0;
  for (const f of fc.features) {
    const fi = features.length;
    features.push(featureOfProps(f.properties));
    for (const rings of polygonsOf(f.geometry)) {
      const kept = rings.filter((r) => r.length >= 3);
      if (kept.length === 0) continue;
      polys.push({ feature: fi, rings: kept });
      ringCount += kept.length;
      for (const r of kept) vertexCount += r.length + 1; // room to close it
    }
  }
  const X = new Float64Array(vertexCount);
  const Y = new Float64Array(vertexCount);
  const ringStart = new Int32Array(ringCount + 1);
  const polyRings = new Int32Array(polys.length + 1);
  const polyFeature = new Int32Array(polys.length);
  let v = 0,
    r = 0;
  polys.forEach(({ feature, rings }, p) => {
    polyFeature[p] = feature;
    for (const ring of rings) {
      for (const [x, y] of ring) {
        X[v] = x;
        Y[v] = y;
        v++;
      }
      const [fx, fy] = ring[0];
      const [lx, ly] = ring[ring.length - 1];
      if (fx !== lx || fy !== ly) {
        X[v] = fx;
        Y[v] = fy;
        v++;
      }
      ringStart[++r] = v;
    }
    polyRings[p + 1] = r;
  });
  return { features, X: X.slice(0, v), Y: Y.slice(0, v), scale: 1, ringStart, polyRings, polyFeature };
}

/** Flat polygons back to GeoJSON: one MultiPolygon per feature, properties {claims, name}. */
export function polygonsToGeoJSON(g: GeoPolygons): GeoJSON.FeatureCollection {
  const coords: number[][][][][] = g.features.map(() => []);
  for (let p = 0; p + 1 < g.polyRings.length; p++) {
    const rings: number[][][] = [];
    for (let r = g.polyRings[p]; r < g.polyRings[p + 1]; r++) {
      const ring: number[][] = [];
      for (let v = g.ringStart[r]; v < g.ringStart[r + 1]; v++) ring.push([g.X[v] / g.scale, g.Y[v] / g.scale]);
      rings.push(ring);
    }
    coords[g.polyFeature[p]].push(rings);
  }
  return {
    type: 'FeatureCollection',
    features: g.features.map((f, i) => ({
      type: 'Feature',
      properties: { claims: f.claims, name: f.name },
      geometry: { type: 'MultiPolygon', coordinates: coords[i] },
    })),
  };
}

function cellOf(grid: GeoGrid, lng: number, lat: number): number {
  const cx = Math.min(grid.nx - 1, Math.max(0, Math.floor(lng - grid.x0)));
  const cy = Math.min(grid.ny - 1, Math.max(0, Math.floor(lat - grid.y0)));
  return cy * grid.nx + cx;
}

function bandOf(d: Pick<GeocoderData, 'bbox' | 'bandHeight' | 'bandCount'>, p: number, y: number): number {
  const b = Math.floor((y - d.bbox[p * 4 + 1]) / d.bandHeight[p]);
  return b < 0 ? 0 : b >= d.bandCount[p] ? d.bandCount[p] - 1 : b;
}

/** Index flat polygons (the arrays are kept, not copied). */
export function indexPolygons(g: GeoPolygons, grid: GeoGrid = WORLD_GRID): GeocoderData {
  const { X, Y, scale, ringStart, polyRings, polyFeature } = g;
  const features = g.features.map((f) => ('code' in f ? (f as GeoFeature) : featureOf(f.claims, f.name)));
  const P = polyFeature.length;
  const bbox = new Float64Array(P * 4);
  const bandCount = new Int32Array(P);
  const bandHeight = new Float64Array(P);
  const bandBase = new Int32Array(P + 1);

  for (let p = 0; p < P; p++) {
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    const v0 = ringStart[polyRings[p]],
      v1 = ringStart[polyRings[p + 1]];
    for (let v = v0; v < v1; v++) {
      const x = X[v],
        y = Y[v];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    bbox[p * 4] = minX;
    bbox[p * 4 + 1] = minY;
    bbox[p * 4 + 2] = maxX;
    bbox[p * 4 + 3] = maxY;
    const edges = v1 - v0 - (polyRings[p + 1] - polyRings[p]);
    const nb = maxY > minY ? Math.min(MAX_BANDS, Math.max(1, Math.ceil(edges / EDGES_PER_BAND))) : 1;
    bandCount[p] = nb;
    bandHeight[p] = maxY > minY ? (maxY - minY) / nb : 1;
    bandBase[p + 1] = bandBase[p] + nb;
  }
  const geo = { bbox, bandHeight, bandCount };

  // Bands as CSR: count, then fill. Horizontal edges never cross a ray.
  const totalBands = bandBase[P];
  const bandStart = new Int32Array(totalBands + 1);
  const forEachEdge = (p: number, fn: (a: number, b0: number, b1: number) => void) => {
    for (let r = polyRings[p]; r < polyRings[p + 1]; r++) {
      for (let a = ringStart[r], end = ringStart[r + 1] - 1; a < end; a++) {
        const y0 = Y[a],
          y1 = Y[a + 1];
        if (y0 === y1) continue;
        fn(a, bandOf(geo, p, Math.min(y0, y1)), bandOf(geo, p, Math.max(y0, y1)));
      }
    }
  };
  for (let p = 0; p < P; p++) {
    const base = bandBase[p];
    forEachEdge(p, (_a, b0, b1) => {
      for (let b = b0; b <= b1; b++) bandStart[base + b + 1]++;
    });
  }
  for (let i = 0; i < totalBands; i++) bandStart[i + 1] += bandStart[i];
  const bandEdges = new Int32Array(bandStart[totalBands]);
  const bandFill = bandStart.slice(0, totalBands);
  for (let p = 0; p < P; p++) {
    const base = bandBase[p];
    forEachEdge(p, (a, b0, b1) => {
      for (let b = b0; b <= b1; b++) bandEdges[bandFill[base + b]++] = a;
    });
  }

  // The grid of polygon bounding boxes.
  const cells = grid.nx * grid.ny;
  const cellStart = new Int32Array(cells + 1);
  const forEachCell = (p: number, fn: (c: number) => void) => {
    const c0 = cellOf(grid, bbox[p * 4] / scale, bbox[p * 4 + 1] / scale);
    const c1 = cellOf(grid, bbox[p * 4 + 2] / scale, bbox[p * 4 + 3] / scale);
    const x0 = c0 % grid.nx,
      y0 = (c0 - x0) / grid.nx,
      x1 = c1 % grid.nx,
      y1 = (c1 - x1) / grid.nx;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) fn(y * grid.nx + x);
  };
  for (let p = 0; p < P; p++)
    forEachCell(p, (c) => {
      cellStart[c + 1]++;
    });
  for (let i = 0; i < cells; i++) cellStart[i + 1] += cellStart[i];
  const cellPolys = new Int32Array(cellStart[cells]);
  const cellFill = cellStart.slice(0, cells);
  for (let p = 0; p < P; p++)
    forEachCell(p, (c) => {
      cellPolys[cellFill[c]++] = p;
    });

  return {
    features,
    grid,
    X,
    Y,
    scale,
    ringStart,
    polyRings,
    polyFeature,
    bbox,
    bandCount,
    bandHeight,
    bandBase,
    bandStart,
    bandEdges,
    cellStart,
    cellPolys,
  };
}

export function buildGeocoderData(fc: GeoJSON.FeatureCollection): GeocoderData {
  return indexPolygons(polygonsFromGeoJSON(fc));
}

/** The buffers to transfer (not copy) when posting the data between threads. */
export function geocoderTransferables(d: GeocoderData): ArrayBuffer[] {
  return [
    d.X,
    d.Y,
    d.ringStart,
    d.polyRings,
    d.polyFeature,
    d.bbox,
    d.bandCount,
    d.bandHeight,
    d.bandBase,
    d.bandStart,
    d.bandEdges,
    d.cellStart,
    d.cellPolys,
  ].map((a) => a.buffer as ArrayBuffer);
}

export function geocoderFromData(d: GeocoderData): GeocoderIndex {
  const { X, Y, scale, polyFeature, bbox, bandBase, bandStart, bandEdges, cellStart, cellPolys, grid } = d;

  /** Is (x, y), in the vertices' units, inside polygon p? */
  function inside(p: number, y: number, x: number): boolean {
    const b = bandBase[p] + bandOf(d, p, y);
    let odd = false;
    for (let i = bandStart[b], end = bandStart[b + 1]; i < end; i++) {
      const a = bandEdges[i];
      const yi = Y[a],
        yj = Y[a + 1];
      if (yi > y !== yj > y) {
        const cross = X[a] + ((y - yi) * (X[a + 1] - X[a])) / (yj - yi);
        if (x < cross) odd = !odd;
      }
    }
    return odd;
  }

  function polygonAt(lat: number, lng: number): number {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return -1;
    if (lng > 180 || lng < -180) lng = ((((lng + 180) % 360) + 360) % 360) - 180;
    if (lng < grid.x0 || lng > grid.x0 + grid.nx || lat < grid.y0 || lat > grid.y0 + grid.ny) return -1;
    const c = cellOf(grid, lng, lat);
    const x = lng * scale,
      y = lat * scale; // into the vertices' units
    for (let i = cellStart[c], end = cellStart[c + 1]; i < end; i++) {
      const p = cellPolys[i];
      const o = p * 4;
      if (x < bbox[o] || x > bbox[o + 2] || y < bbox[o + 1] || y > bbox[o + 3]) continue;
      if (inside(p, y, x)) return p;
    }
    return -1;
  }

  return {
    features: d.features,
    data: d,
    lookup(lat: number, lng: number): number {
      const p = polygonAt(lat, lng);
      return p < 0 ? -1 : polyFeature[p];
    },
    lookupPolygon: polygonAt,
  };
}

export function buildGeocoderIndex(fc: GeoJSON.FeatureCollection): GeocoderIndex {
  return geocoderFromData(buildGeocoderData(fc));
}
