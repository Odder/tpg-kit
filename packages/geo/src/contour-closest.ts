import * as turf from '@turf/turf';
import { formatDistance, type DistanceFormatOptions } from './distance-format';
import { normalizeLng } from './coord-utils';
import type { Coordinate, TargetMode } from './types';

interface ClosestTarget {
  coord: Coordinate;
  lineEnd?: Coordinate | null;
}

/**
 * Generate GeoJSON contour geometry for the closest pages.
 * Overlapping shapes from multiple targets are merged via union.
 * For point targets: circles at distanceKm around each target.
 * For line targets: sausage buffers around each line segment.
 * For circle targets: annular rings (outer + optional inner).
 */
export function generateClosestContours(
  targets: ClosestTarget[],
  mode: TargetMode,
  distanceKm: number,
  circleRadius?: number,
  color?: string,
  format?: DistanceFormatOptions,
): GeoJSON.FeatureCollection {
  if (targets.length === 0 || distanceKm <= 0) {
    return { type: 'FeatureCollection', features: [] };
  }

  const c = color ?? '#22c55e';
  const label = formatDistance(distanceKm, format);

  // Build polygon(s) for each target, then merge
  const outerPolygons: GeoJSON.Feature<GeoJSON.Polygon>[] = [];
  const innerPolygons: GeoJSON.Feature<GeoJSON.Polygon>[] = [];

  for (const target of targets) {
    if (mode === 'point') {
      outerPolygons.push(makeCirclePolygon(target.coord, distanceKm));
    } else if (mode === 'line') {
      if (target.lineEnd) {
        outerPolygons.push(makeSausagePolygon(target.coord, target.lineEnd, distanceKm));
      } else {
        outerPolygons.push(makeCirclePolygon(target.coord, distanceKm));
      }
    } else if (mode === 'circle') {
      const cr = circleRadius ?? 0;
      outerPolygons.push(makeCirclePolygon(target.coord, cr + distanceKm));
      if (cr > distanceKm) {
        innerPolygons.push(makeCirclePolygon(target.coord, cr - distanceKm));
      }
    }
  }

  const features: GeoJSON.Feature[] = [];

  // Merge outer polygons
  const mergedOuter = mergePolygons(outerPolygons);
  if (mergedOuter) {
    features.push(...geometryToFeatures(mergedOuter.geometry, c, label));
  }

  // Merge inner polygons (circle mode only)
  const mergedInner = mergePolygons(innerPolygons);
  if (mergedInner) {
    features.push(...geometryToFeatures(mergedInner.geometry, c, label));
  }

  return { type: 'FeatureCollection', features };
}

/** Union an array of polygons into one (Multi)Polygon. */
function mergePolygons(polygons: GeoJSON.Feature<GeoJSON.Polygon>[]): GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon> | null {
  if (polygons.length === 0) return null;
  if (polygons.length === 1) return polygons[0];

  const fc = turf.featureCollection(polygons);
  try {
    return turf.union(fc) as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon> | null;
  } catch {
    // Fallback: return all separate polygons as first one
    return polygons[0];
  }
}

/** Convert a (Multi)Polygon geometry to Polygon + LineString features for ContourLayer. */
function geometryToFeatures(geom: GeoJSON.Polygon | GeoJSON.MultiPolygon, color: string, label: string): GeoJSON.Feature[] {
  const features: GeoJSON.Feature[] = [];
  const rings: GeoJSON.Position[][] = [];

  if (geom.type === 'Polygon') {
    rings.push(...geom.coordinates);
    features.push({
      type: 'Feature',
      geometry: geom,
      properties: { color, label },
    });
  } else {
    // MultiPolygon
    for (const poly of geom.coordinates) {
      rings.push(...poly);
      features.push({
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: poly },
        properties: { color, label },
      });
    }
  }

  // Extract each ring as a LineString for outline + label rendering
  for (const ring of rings) {
    features.push({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: ring },
      properties: { color, label },
    });
  }

  return features;
}

/**
 * Turn raw geodesic ring points (each lng from turf in -180..180) into a closed,
 * render-safe ring.
 *
 * turf.destination always returns canonical longitudes, so a ring crossing the
 * antimeridian comes back with a jump from ~+180 to ~-180. MapLibre renders that
 * jump as a band straight across the map. We fix it by "unwrapping" the longitudes
 * so consecutive points never jump more than 180° — the ring runs continuously past
 * ±180 (e.g. 179 → 181), which MapLibre wraps correctly.
 *
 * Unwrapping also exposes pole enclosure: a ring that encircles a pole winds a full
 * 360° in longitude. When that happens we extend the ring up to the pole so the cap
 * fills instead of leaving a thin band near the pole.
 */
function finalizeRing(raw: [number, number][], centerLat: number): [number, number][] {
  if (raw.length === 0) return raw;

  // Unwrap longitudes so consecutive points never jump more than 180°.
  const unwrapped: [number, number][] = [];
  let offset = 0;
  let prevRawLng = raw[0][0];
  for (let i = 0; i < raw.length; i++) {
    const [lng, lat] = raw[i];
    if (i > 0) {
      const delta = lng - prevRawLng;
      if (delta > 180) offset -= 360;
      else if (delta < -180) offset += 360;
    }
    prevRawLng = lng;
    unwrapped.push([lng + offset, lat]);
  }

  const winding = unwrapped[unwrapped.length - 1][0] - unwrapped[0][0];
  if (Math.abs(winding) <= 180) {
    // Ordinary ring (incl. antimeridian crossings): the continuous longitudes
    // render correctly. Just close it.
    unwrapped.push([unwrapped[0][0], unwrapped[0][1]]);
    return unwrapped;
  }

  // Ring encircles a pole — it winds a full 360° in longitude, so there is no
  // honest closed loop in the plane. Re-normalize the points into [-180, 180]
  // ordered west→east, then cap them off along the ±180 world boundary at the
  // pole. Pinning the top edge to ±180 makes MapLibre render a clean polar cap
  // instead of a band across the map.
  const poleLat = centerLat >= 0 ? 90 : -90;
  const normalized = unwrapped.map(([lng, lat]) => [normalizeLng(lng), lat] as [number, number]).sort((a, b) => a[0] - b[0]);

  return [[-180, normalized[0][1]], ...normalized, [180, normalized[normalized.length - 1][1]], [180, poleLat], [-180, poleLat], [-180, normalized[0][1]]];
}

/** Generate a closed Polygon circle using turf.destination. */
function makeCirclePolygon(center: Coordinate, radiusKm: number, segments: number = 64): GeoJSON.Feature<GeoJSON.Polygon> {
  const raw: [number, number][] = [];
  const origin = turf.point([center.lng, center.lat]);

  for (let i = 0; i < segments; i++) {
    const bearing = (i / segments) * 360 - 180;
    const dest = turf.destination(origin, radiusKm, bearing, { units: 'kilometers' });
    raw.push(dest.geometry.coordinates as [number, number]);
  }

  const ring = finalizeRing(raw, center.lat);
  return turf.polygon([ring]) as GeoJSON.Feature<GeoJSON.Polygon>;
}

/** Generate a sausage (stadium) Polygon around a line segment. */
function makeSausagePolygon(start: Coordinate, end: Coordinate, distanceKm: number): GeoJSON.Feature<GeoJSON.Polygon> {
  const ptA = turf.point([start.lng, start.lat]);
  const ptB = turf.point([end.lng, end.lat]);

  // Densify the great-circle arc between start and end
  const arcPoints = 60;
  const totalDist = turf.distance(ptA, ptB, { units: 'kilometers' });
  const bearingAB = turf.bearing(ptA, ptB);

  const spine: [number, number][] = [ptA.geometry.coordinates as [number, number]];
  for (let i = 1; i < arcPoints; i++) {
    const d = (i / arcPoints) * totalDist;
    const p = turf.destination(ptA, d, bearingAB, { units: 'kilometers' });
    spine.push(p.geometry.coordinates as [number, number]);
  }
  spine.push(ptB.geometry.coordinates as [number, number]);

  // Build offset ring: right side forward, cap at B (outward), left side backward, cap at A (outward)
  const coords: [number, number][] = [];
  const capSegments = 16;

  // Right side (perpendicular bearing + 90)
  for (let i = 0; i < spine.length; i++) {
    const localBearing =
      i < spine.length - 1
        ? turf.bearing(turf.point(spine[i]), turf.point(spine[i + 1]))
        : turf.bearing(turf.point(spine[spine.length - 2]), turf.point(spine[spine.length - 1]));
    const offsetPt = turf.destination(turf.point(spine[i]), distanceKm, localBearing + 90, { units: 'kilometers' });
    coords.push(offsetPt.geometry.coordinates as [number, number]);
  }

  // Semicircular cap at end B — sweep outward (away from A, through endBearing)
  const endBearing = turf.bearing(turf.point(spine[spine.length - 2]), turf.point(spine[spine.length - 1]));
  for (let i = 1; i <= capSegments; i++) {
    const angle = endBearing + 90 - (i / capSegments) * 180;
    const p = turf.destination(ptB, distanceKm, angle, { units: 'kilometers' });
    coords.push(p.geometry.coordinates as [number, number]);
  }

  // Left side (perpendicular bearing - 90), traversed backward
  for (let i = spine.length - 1; i >= 0; i--) {
    const localBearing =
      i < spine.length - 1
        ? turf.bearing(turf.point(spine[i]), turf.point(spine[i + 1]))
        : turf.bearing(turf.point(spine[spine.length - 2]), turf.point(spine[spine.length - 1]));
    const offsetPt = turf.destination(turf.point(spine[i]), distanceKm, localBearing - 90, { units: 'kilometers' });
    coords.push(offsetPt.geometry.coordinates as [number, number]);
  }

  // Semicircular cap at start A — sweep outward (away from B, through startBearing + 180)
  const startBearing = turf.bearing(ptA, turf.point(spine[1]));
  for (let i = 1; i <= capSegments; i++) {
    const angle = startBearing - 90 - (i / capSegments) * 180;
    const p = turf.destination(ptA, distanceKm, angle, { units: 'kilometers' });
    coords.push(p.geometry.coordinates as [number, number]);
  }

  // Unwrap longitudes so the ring stays continuous across the antimeridian.
  const ring = finalizeRing(coords, start.lat);
  return turf.polygon([ring]) as GeoJSON.Feature<GeoJSON.Polygon>;
}
