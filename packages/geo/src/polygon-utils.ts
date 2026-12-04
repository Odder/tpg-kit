import { booleanPointInPolygon, point as turfPoint } from '@turf/turf';
import { getPointKey } from './points';
import type { Point } from './types';

/**
 * Extract polygon features from a FeatureCollection.
 * Keeps Polygon/MultiPolygon, converts closed LineStrings to Polygons, discards rest.
 */
export function extractPolygons(fc: GeoJSON.FeatureCollection): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];

  for (const feature of fc.features) {
    const geom = feature.geometry;
    if (!geom) continue;

    if (geom.type === 'Polygon' || geom.type === 'MultiPolygon') {
      features.push(feature);
    } else if (geom.type === 'LineString') {
      const coords = geom.coordinates;
      if (coords.length >= 4 && isClosed(coords)) {
        features.push({
          ...feature,
          geometry: { type: 'Polygon', coordinates: [coords] },
        });
      }
    }
  }

  return { type: 'FeatureCollection', features };
}

function isClosed(coords: number[][]): boolean {
  const first = coords[0];
  const last = coords[coords.length - 1];
  return first[0] === last[0] && first[1] === last[1];
}

// ============================================================================
// Spatial grid index for fast point-in-polygon queries
// ============================================================================

interface BBox {
  minLng: number;
  minLat: number;
  maxLng: number;
  maxLat: number;
}

interface IndexedPolygon {
  feature: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>;
  bbox: BBox;
}

/** Grid cell size in degrees — 5° gives ~2600 cells covering the globe */
const CELL_SIZE = 5;

function cellKey(lng: number, lat: number): number {
  const col = Math.floor((lng + 180) / CELL_SIZE);
  const row = Math.floor((lat + 90) / CELL_SIZE);
  return row * 72 + col; // 360/5 = 72 columns
}

function computeBBox(geom: GeoJSON.Polygon | GeoJSON.MultiPolygon): BBox {
  let minLng = Infinity,
    minLat = Infinity,
    maxLng = -Infinity,
    maxLat = -Infinity;
  const rings = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
  for (const poly of rings) {
    for (const ring of poly) {
      for (const [lng, lat] of ring) {
        if (lng < minLng) minLng = lng;
        if (lng > maxLng) maxLng = lng;
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
      }
    }
  }
  return { minLng, minLat, maxLng, maxLat };
}

/**
 * Spatial index for polygon containment queries.
 * Builds a grid index at construction time (~ms for thousands of polygons),
 * then each point query only tests polygons whose bounding box overlaps.
 */
export class PolygonIndex {
  private grid = new Map<number, IndexedPolygon[]>();
  private all: IndexedPolygon[];

  constructor(fc: GeoJSON.FeatureCollection) {
    this.all = [];
    for (const f of fc.features) {
      const geom = f.geometry;
      if (!geom || (geom.type !== 'Polygon' && geom.type !== 'MultiPolygon')) continue;
      const ip: IndexedPolygon = {
        feature: f as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>,
        bbox: computeBBox(geom),
      };
      this.all.push(ip);

      // Insert into all grid cells that the bbox overlaps
      const colMin = Math.floor((ip.bbox.minLng + 180) / CELL_SIZE);
      const colMax = Math.floor((ip.bbox.maxLng + 180) / CELL_SIZE);
      const rowMin = Math.floor((ip.bbox.minLat + 90) / CELL_SIZE);
      const rowMax = Math.floor((ip.bbox.maxLat + 90) / CELL_SIZE);
      for (let r = rowMin; r <= rowMax; r++) {
        for (let c = colMin; c <= colMax; c++) {
          const key = r * 72 + c;
          let cell = this.grid.get(key);
          if (!cell) {
            cell = [];
            this.grid.set(key, cell);
          }
          cell.push(ip);
        }
      }
    }
  }

  /** Check if a point is inside any polygon */
  contains(lng: number, lat: number): boolean {
    return this.find(lng, lat) !== null;
  }

  /**
   * The first polygon feature containing the point, or null. Same query as
   * `contains`, but hands back *which* polygon — callers that need the
   * feature's properties (e.g. a country's continent) would otherwise have to
   * re-run the search themselves.
   */
  find(lng: number, lat: number): GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon> | null {
    const key = cellKey(lng, lat);
    const candidates = this.grid.get(key);
    if (!candidates) return null;

    const pt = turfPoint([lng, lat]);
    for (const ip of candidates) {
      // Quick bbox check
      if (lng < ip.bbox.minLng || lng > ip.bbox.maxLng || lat < ip.bbox.minLat || lat > ip.bbox.maxLat) continue;
      if (booleanPointInPolygon(pt, ip.feature as any)) return ip.feature;
    }
    return null;
  }

  get polygonCount(): number {
    return this.all.length;
  }
}

/**
 * Build a spatial index from a polygon FeatureCollection.
 * Fast (~ms) even for thousands of polygons.
 */
export function buildPolygonIndex(fc: GeoJSON.FeatureCollection): PolygonIndex {
  return new PolygonIndex(fc);
}

// ============================================================================
// Point classification using the spatial index
// ============================================================================

/**
 * Classify which points are inside the polygon index.
 * Returns a Set of point keys for points that are inside.
 */
export function classifyPoints(points: Point[], index: PolygonIndex): Set<string> {
  const insideKeys = new Set<string>();
  for (const p of points) {
    if (index.contains(p.lng, p.lat)) {
      insideKeys.add(getPointKey(p));
    }
  }
  return insideKeys;
}

/**
 * Filter points using a precomputed inside-set.
 */
export function filterPointsByInsideSet(points: Point[], insideSet: Set<string>, mode: 'inside' | 'outside'): Point[] {
  if (insideSet.size === 0) {
    return mode === 'outside' ? points : [];
  }
  return points.filter((p) => {
    const isInside = insideSet.has(getPointKey(p));
    return mode === 'inside' ? isInside : !isInside;
  });
}
