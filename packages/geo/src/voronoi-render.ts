/**
 * ============================================================================
 * SPHERICAL VORONOI → MAPLIBRE GEOJSON
 * ============================================================================
 *
 * Converts raw spherical Voronoi cells (ordered circumcenter rings from the
 * WASM convex-hull dualization) into GeoJSON that renders correctly on a
 * mercator map with world copies. One analytic model, no heuristics:
 *
 * 1. GREAT-CIRCLE EDGES — every cell edge is densified along its great circle
 *    by recursive 3D midpoint bisection until each rendered segment is short
 *    enough that the straight mercator line is indistinguishable from the arc,
 *    AND spans < 90° of longitude so unwrapping is never ambiguous. Dense
 *    datasets (short edges) get no extra points; sparse ones get exactly as
 *    many as accuracy requires.
 *
 * 2. POLE OWNERSHIP IS EXACT — the Voronoi cell containing the north pole is,
 *    by definition, the cell of the generator nearest to it, i.e. the
 *    generator with maximum latitude (distance to pole = 90° − lat). Same for
 *    the south pole with minimum latitude. No winding/area guessing.
 *
 * 3. ANTIMERIDIAN — ring longitudes are unwrapped continuously (offset
 *    method); MapLibre renders coordinates beyond ±180 onto world copies.
 *    Rings are recentred so their span sits in the canonical world.
 *
 * 4. THE "BELGIUM OR NOT BELGIUM" PROBLEM — a spherical ring bounds two
 *    regions; which one is the cell follows from pole ownership + winding:
 *      - owns no pole, winding 0  → plain polygon (the small side)
 *      - owns one pole, winding ±1 → ring closed through that pole
 *      - owns both poles, winding 0 → complement region: world rectangle
 *        with the ring as a hole
 *
 * 5. FILL vs OUTLINE — the fill may contain artificial closure segments
 *    (pole strip, world rectangle); the outline geometry contains only the
 *    real cell boundary, so no synthetic lines are ever stroked.
 */

import type { Coordinate } from './types';
import type { WasmVoronoiCell } from './voronoi-cell';

export type LngLat = [number, number];
type Vec3 = [number, number, number];

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

/**
 * Maximum angular length of a rendered segment. The sagitta of a great-circle
 * arc rendered as a straight line grows with the square of its length; 0.75°
 * keeps the worst-case deviation around 100–150 m — invisible at any zoom
 * where a cell boundary is on screen.
 */
const MAX_SEGMENT_RAD = 0.75 * DEG2RAD;

/** Bisection depth cap; 2^20 points per edge is far beyond any real input. */
const MAX_DEPTH = 20;

/** Squared-chord epsilon for collapsing coincident circumcenters (~6 mm). */
const DEDUP_EPS_SQ = 1e-18;

function toVec3(lng: number, lat: number): Vec3 {
  const latR = lat * DEG2RAD;
  const lngR = lng * DEG2RAD;
  const cosLat = Math.cos(latR);
  return [cosLat * Math.cos(lngR), cosLat * Math.sin(lngR), Math.sin(latR)];
}

function toLngLat(v: Vec3): LngLat {
  return [Math.atan2(v[1], v[0]) * RAD2DEG, Math.asin(Math.max(-1, Math.min(1, v[2]))) * RAD2DEG];
}

function chordSq(a: Vec3, b: Vec3): number {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = a[2] - b[2];
  return dx * dx + dy * dy + dz * dz;
}

/** Normalize a longitude delta into (-180, 180]. */
function normalizeDelta(d: number): number {
  return (((d % 360) + 540) % 360) - 180;
}

/**
 * Append the densified great-circle arc from `a` (exclusive) to `b`
 * (inclusive) to `out`. Splits until each segment is shorter than
 * MAX_SEGMENT_RAD and spans < 90° of longitude.
 */
function appendArc(a: Vec3, aLL: LngLat, b: Vec3, bLL: LngLat, out: LngLat[], depth: number): void {
  const cSq = chordSq(a, b);
  // chord c relates to angle θ by c = 2·sin(θ/2)
  const angle = 2 * Math.asin(Math.min(1, Math.sqrt(cSq) / 2));
  let dLng = Math.abs(bLL[0] - aLL[0]);
  if (dLng > 180) dLng = 360 - dLng;

  if (depth >= MAX_DEPTH || (angle <= MAX_SEGMENT_RAD && dLng < 90)) {
    out.push(bLL);
    return;
  }

  // Great-circle midpoint = normalized vector sum (exact for non-antipodal endpoints)
  const mx = a[0] + b[0];
  const my = a[1] + b[1];
  const mz = a[2] + b[2];
  const len = Math.sqrt(mx * mx + my * my + mz * mz);
  if (len < 1e-9) {
    // Near-antipodal endpoints — cannot happen for hull-derived Voronoi edges;
    // degrade to the straight segment rather than guessing a hemisphere.
    out.push(bLL);
    return;
  }
  const m: Vec3 = [mx / len, my / len, mz / len];
  const mLL = toLngLat(m);
  appendArc(a, aLL, m, mLL, out, depth + 1);
  appendArc(m, mLL, b, bLL, out, depth + 1);
}

/**
 * Densify a cell ring (ordered [lng, lat] vertices, not closed) along great
 * circles. Collapses coincident consecutive vertices first. Returns an open
 * ring, or null if fewer than 3 distinct vertices remain.
 */
export function densifyRing(vertices: LngLat[]): LngLat[] | null {
  const v3: Vec3[] = [];
  const ll: LngLat[] = [];
  for (const p of vertices) {
    if (!Number.isFinite(p[0]) || !Number.isFinite(p[1]) || p[1] < -90 || p[1] > 90) return null;
    const c = toVec3(p[0], p[1]);
    if (v3.length > 0 && chordSq(c, v3[v3.length - 1]) < DEDUP_EPS_SQ) continue;
    v3.push(c);
    ll.push(p);
  }
  while (v3.length > 1 && chordSq(v3[0], v3[v3.length - 1]) < DEDUP_EPS_SQ) {
    v3.pop();
    ll.pop();
  }
  if (v3.length < 3) return null;

  const out: LngLat[] = [ll[0]];
  for (let i = 0; i < v3.length; i++) {
    const j = (i + 1) % v3.length;
    appendArc(v3[i], ll[i], v3[j], ll[j], out, 0);
  }
  out.pop(); // the last arc ends back at the first vertex — keep the ring open
  return out;
}

interface UnwrapResult {
  /** Open ring with continuous (unwrapped) longitudes. */
  ring: LngLat[];
  /** Longitude at which the traversal arrives back at the first vertex. */
  closingLng: number;
  /** Net turns around the polar axis: 0 for ordinary cells, ±1 for pole cells. */
  winding: number;
}

/**
 * Unwrap ring longitudes so every step takes the short way (|Δlng| ≤ 180).
 * Valid because densification guarantees each segment spans < 90° of
 * longitude, so the short way is always the true great-circle direction.
 */
export function unwrapRing(ring: LngLat[]): UnwrapResult {
  const out: LngLat[] = [[normalizeDelta(ring[0][0]), ring[0][1]]];
  for (let i = 1; i < ring.length; i++) {
    const prev = out[i - 1][0];
    out.push([prev + normalizeDelta(ring[i][0] - prev), ring[i][1]]);
  }
  const last = out[out.length - 1][0];
  const closingLng = last + normalizeDelta(out[0][0] - last);
  const winding = Math.round((closingLng - out[0][0]) / 360);
  return { ring: out, closingLng, winding };
}

export interface CellGeometry {
  fill: GeoJSON.Polygon;
  outline: GeoJSON.LineString;
}

/**
 * Build renderable fill + outline geometry for one Voronoi cell.
 *
 * @param rawRing ordered circumcenter ring ([lng, lat], not closed)
 * @param containsNorth whether this cell's generator is the nearest to the north pole
 * @param containsSouth whether this cell's generator is the nearest to the south pole
 */
export function buildCellGeometry(rawRing: LngLat[], containsNorth: boolean, containsSouth: boolean): CellGeometry | null {
  const densified = densifyRing(rawRing);
  if (!densified) return null;

  const { ring, closingLng, winding } = unwrapRing(densified);
  const first = ring[0];

  // Recentre so the ring's longitude span sits in the canonical world
  const rawCenter = centerLng(ring);
  const shift = -360 * Math.round(rawCenter / 360);

  // The real boundary, traversal-closed (ends ±360 off for pole cells)
  const boundary: LngLat[] = ring.map((p) => [p[0] + shift, p[1]] as LngLat);
  boundary.push([closingLng + shift, first[1]]);
  const firstLng = first[0] + shift;

  let fillRings: LngLat[][];

  if (containsNorth !== containsSouth && winding !== 0) {
    // Cell contains exactly one pole — close the ring through it
    const poleLat = containsNorth ? 90 : -90;
    fillRings = [[...boundary, [closingLng + shift, poleLat], [firstLng, poleLat], [firstLng, first[1]]]];
  } else if (containsNorth && containsSouth && winding === 0) {
    // Complement cell: everything except the region inside the ring.
    // World rectangle centred on the ring, with the ring as a hole.
    const c = rawCenter + shift;
    fillRings = [
      [
        [c - 180, -90],
        [c + 180, -90],
        [c + 180, 90],
        [c - 180, 90],
        [c - 180, -90],
      ],
      boundary,
    ];
  } else {
    // Ordinary cell (or numerically inconsistent flags — degrade gracefully)
    fillRings = [[...boundary.slice(0, -1), [firstLng, first[1]]]];
  }

  return {
    fill: { type: 'Polygon', coordinates: fillRings },
    outline: { type: 'LineString', coordinates: boundary },
  };
}

function centerLng(ring: LngLat[]): number {
  let min = Infinity;
  let max = -Infinity;
  for (const p of ring) {
    if (p[0] < min) min = p[0];
    if (p[0] > max) max = p[0];
  }
  return (min + max) / 2;
}

export interface VoronoiGeoJSONOptions {
  cells: WasmVoronoiCell[];
  /** Generator points in original input order (cell.point_index refers here). */
  generators: Coordinate[];
  /**
   * Properties for a cell's features (kind is added automatically).
   * Return null to skip the cell.
   */
  cellProperties: (cell: WasmVoronoiCell) => Record<string, unknown> | null;
}

/**
 * Convert a full spherical Voronoi diagram to a FeatureCollection containing,
 * per cell, one `kind: 'fill'` Polygon and one `kind: 'outline'` LineString.
 * Style fills with `['==', ['get', 'kind'], 'fill']` and strokes with
 * `['==', ['get', 'kind'], 'outline']` so artificial closure edges (pole
 * strips, world rectangles) are never stroked.
 */
export function voronoiCellsToGeoJSON(options: VoronoiGeoJSONOptions): GeoJSON.FeatureCollection {
  const { cells, generators, cellProperties } = options;

  // Pole owners — nearest generator to each pole, restricted to generators
  // that survived dedup (i.e. actually own a cell).
  const present = new Set<number>();
  for (const cell of cells) present.add(cell.point_index);

  let northIdx = -1;
  let southIdx = -1;
  let maxLat = -Infinity;
  let minLat = Infinity;
  for (let i = 0; i < generators.length; i++) {
    if (!present.has(i)) continue;
    const lat = generators[i].lat;
    if (lat > maxLat) {
      maxLat = lat;
      northIdx = i;
    }
    if (lat < minLat) {
      minLat = lat;
      southIdx = i;
    }
  }

  const features: GeoJSON.Feature[] = [];
  for (const cell of cells) {
    const props = cellProperties(cell);
    if (!props) continue;

    const geometry = buildCellGeometry(cell.coords, cell.point_index === northIdx, cell.point_index === southIdx);
    if (!geometry) continue;

    features.push({
      type: 'Feature',
      geometry: geometry.fill,
      properties: { ...props, kind: 'fill' },
    });
    features.push({
      type: 'Feature',
      geometry: geometry.outline,
      properties: { ...props, kind: 'outline' },
    });
  }

  return { type: 'FeatureCollection', features };
}
