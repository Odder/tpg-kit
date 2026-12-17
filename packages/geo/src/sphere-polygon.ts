/**
 * ============================================================================
 * SPHERE POLYGON UTILITY
 * ============================================================================
 *
 * A pure JavaScript library for rendering polygons correctly on spherical/globe
 * map projections. Converts simple polygon vertices into proper GeoJSON that
 * handles the complexities of spherical geometry.
 *
 * No external dependencies required.
 *
 * ----------------------------------------------------------------------------
 * PROBLEMS THIS SOLVES
 * ----------------------------------------------------------------------------
 *
 * 1. GREAT CIRCLE LINES
 *    On a sphere, the shortest path between two points is a great circle arc,
 *    not a straight line. This library interpolates edges along great circles
 *    so polygons render correctly on globe projections.
 *
 * 2. ANTIMERIDIAN CROSSING (±180° LONGITUDE)
 *    When a polygon crosses the antimeridian (International Date Line), naive
 *    rendering causes lines to wrap the wrong way around the Earth. This library
 *    detects crossings and handles them with two strategies:
 *
 *    - OFFSET METHOD (even number of crossings): Adjusts coordinates beyond
 *      the -180/180 range to maintain continuity.
 *
 *    - POLE ROUTING (odd number of crossings): Routes the fill through the
 *      nearest pole to create valid geometry.
 *
 * 3. POLE-CONTAINING POLYGONS
 *    A polygon that contains the North or South Pole has an odd number of
 *    antimeridian crossings. Standard GeoJSON cannot represent this correctly.
 *    This library detects such polygons and generates proper fill geometry
 *    by routing through the pole.
 *
 * 4. FILL VS OUTLINE SEPARATION
 *    The fill geometry (which may include pole routing) differs from the
 *    visible outline (which should only show actual edges). This library
 *    generates both separately.
 *
 * ----------------------------------------------------------------------------
 * API
 * ----------------------------------------------------------------------------
 *
 * MAIN FUNCTION:
 *
 *   toSpherePolygon(vertices, options)
 *
 *   Parameters:
 *     vertices - Array of [longitude, latitude] coordinates (not closed)
 *                Example: [[0, 50], [60, 50], [60, 70], [0, 70]]
 *
 *     options  - Optional configuration object:
 *                { npoints: 32 }  // Number of interpolation points per edge
 *
 *   Returns: GeoJSON FeatureCollection with:
 *     - Feature with layer='fill': Polygon for fill rendering
 *     - Feature with layer='outline': MultiLineString for stroke rendering
 *     - metadata: { method, crossings, containsPole, polePoint, originalVertices }
 *
 * HELPER FUNCTIONS (also exported):
 *
 *   normalizeLng(lng)
 *     Normalize longitude to -180 to 180 range
 *
 *   countAntimeridianCrossings(coords)
 *     Count how many times a closed polygon crosses the antimeridian
 *
 *   detectPole(coords)
 *     Returns 90 or -90 depending on which pole the polygon likely contains
 *
 *   interpolateGreatCircleSegment(start, end, npoints)
 *     Returns array of [lng, lat] points along the great circle
 *
 *   toCartesian(lng, lat)
 *     Convert lat/lng to 3D unit vector [x, y, z]
 *
 *   toLatLng(x, y, z)
 *     Convert 3D unit vector to [lng, lat]
 *
 *   slerp(a, b, t)
 *     Spherical linear interpolation between two 3D unit vectors
 *
 * ----------------------------------------------------------------------------
 * USAGE EXAMPLES
 * ----------------------------------------------------------------------------
 *
 * Basic usage:
 *
 *   import { toSpherePolygon } from './sphere-polygon.js';
 *
 *   const vertices = [
 *     [170, 50],   // Eastern Russia
 *     [-170, 50],  // Alaska
 *     [-170, 40],
 *     [170, 40]
 *   ];
 *
 *   const result = toSpherePolygon(vertices);
 *
 *   // result.features[0] = Polygon for fill
 *   // result.features[1] = MultiLineString for outline
 *   // result.metadata.method = 'offset' or 'pole'
 *
 * With MapLibre GL JS:
 *
 *   import { toSpherePolygon } from './sphere-polygon.js';
 *
 *   const result = toSpherePolygon(vertices);
 *
 *   map.addSource('polygon-fill', {
 *     type: 'geojson',
 *     data: result.features.find(f => f.properties.layer === 'fill')
 *   });
 *
 *   map.addSource('polygon-outline', {
 *     type: 'geojson',
 *     data: result.features.find(f => f.properties.layer === 'outline')
 *   });
 *
 *   map.addLayer({
 *     id: 'fill',
 *     type: 'fill',
 *     source: 'polygon-fill',
 *     paint: { 'fill-color': '#088', 'fill-opacity': 0.4 }
 *   });
 *
 *   map.addLayer({
 *     id: 'outline',
 *     type: 'line',
 *     source: 'polygon-outline',
 *     paint: { 'line-color': '#088', 'line-width': 2 }
 *   });
 *
 * Pole-containing polygon (e.g., Arctic region):
 *
 *   import { toSpherePolygon } from './sphere-polygon.js';
 *
 *   const arcticVertices = [
 *     [0, 70],
 *     [120, 70],
 *     [-120, 70]
 *   ];
 *
 *   const result = toSpherePolygon(arcticVertices);
 *   // result.metadata.containsPole = true
 *   // result.metadata.method = 'pole'
 *   // result.metadata.polePoint = [0, 90]
 *
 * ============================================================================
 */

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

// Type definitions
export type LngLat = [number, number];
export type Vec3 = [number, number, number];

export interface SpherePolygonOptions {
  npoints?: number;
}

export interface SpherePolygonMetadata {
  method: 'none' | 'offset' | 'pole';
  crossings: number;
  containsPole: boolean;
  polePoint: LngLat | null;
  originalVertices: number;
  error?: string;
}

export interface SpherePolygonResult {
  type: 'FeatureCollection';
  features: GeoJSON.Feature[];
  metadata: SpherePolygonMetadata;
}

interface AntimeridianCrossing {
  lat: number;
  fromSide: number;
}

interface SplitResult {
  parts: LngLat[][];
  crossings: AntimeridianCrossing[];
}

interface AdjustResult {
  coords: LngLat[];
  method: 'none' | 'offset' | 'pole';
  polePoint: LngLat | null;
}

/**
 * Normalize longitude to -180 to 180 range
 */
export function normalizeLng(lng: number): number {
  if (!Number.isFinite(lng)) return 0;
  // Use modular arithmetic instead of while loops to avoid
  // infinite loops with extreme values
  return (((lng % 360) + 540) % 360) - 180;
}

/**
 * Convert lat/lng to 3D cartesian unit vector
 */
export function toCartesian(lng: number, lat: number): Vec3 {
  const latRad = lat * DEG2RAD;
  const lngRad = lng * DEG2RAD;
  return [Math.cos(latRad) * Math.cos(lngRad), Math.cos(latRad) * Math.sin(lngRad), Math.sin(latRad)];
}

/**
 * Convert 3D cartesian unit vector to lat/lng
 */
export function toLatLng(x: number, y: number, z: number): LngLat {
  const lat = Math.asin(Math.max(-1, Math.min(1, z))) * RAD2DEG;
  const lng = Math.atan2(y, x) * RAD2DEG;
  return [lng, lat];
}

/**
 * Dot product of two vectors
 */
function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/**
 * Spherical linear interpolation (slerp) between two unit vectors
 */
export function slerp(a: Vec3, b: Vec3, t: number, _depth = 0): Vec3 {
  // Guard against NaN/Infinity inputs or excessive recursion
  if (_depth > 2) {
    return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), a[2] + t * (b[2] - a[2])] as Vec3;
  }

  let dotProduct = dot(a, b);

  // Clamp to avoid numerical issues with acos
  dotProduct = Math.max(-1, Math.min(1, dotProduct));

  const angle = Math.acos(dotProduct);

  // If angle is NaN (degenerate input), fall back to linear interpolation
  if (!Number.isFinite(angle)) {
    return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), a[2] + t * (b[2] - a[2])] as Vec3;
  }

  // If points are very close, use linear interpolation
  if (angle < 0.0001) {
    return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), a[2] + t * (b[2] - a[2])] as Vec3;
  }

  // If points are near-antipodal (angle ≈ π), the great circle is
  // undefined — sinAngle ≈ 0 causes division to blow up.
  // Pick an arbitrary perpendicular direction and interpolate via that.
  if (angle > Math.PI - 0.0001) {
    // Find a vector perpendicular to a
    const perp: Vec3 = Math.abs(a[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    // Cross product a × perp → orthogonal direction
    const cx = a[1] * perp[2] - a[2] * perp[1];
    const cy = a[2] * perp[0] - a[0] * perp[2];
    const cz = a[0] * perp[1] - a[1] * perp[0];
    const len = Math.sqrt(cx * cx + cy * cy + cz * cz);
    if (len < 1e-10) {
      // Degenerate cross product — fall back to linear interpolation
      return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), a[2] + t * (b[2] - a[2])] as Vec3;
    }
    const n: Vec3 = [cx / len, cy / len, cz / len];
    // Interpolate: a → n at t=0.5, n → b at t=0.5
    if (t <= 0.5) {
      return slerp(a, n, t * 2, _depth + 1);
    }
    return slerp(n, b, (t - 0.5) * 2, _depth + 1);
  }

  const sinAngle = Math.sin(angle);

  // Guard against sinAngle ≈ 0 (shouldn't happen given checks above, but be safe)
  if (Math.abs(sinAngle) < 1e-10) {
    return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), a[2] + t * (b[2] - a[2])] as Vec3;
  }

  const ratioA = Math.sin((1 - t) * angle) / sinAngle;
  const ratioB = Math.sin(t * angle) / sinAngle;

  return [ratioA * a[0] + ratioB * b[0], ratioA * a[1] + ratioB * b[1], ratioA * a[2] + ratioB * b[2]] as Vec3;
}

/**
 * Interpolate great circle between two points
 * Returns array of [lng, lat] coordinates
 */
export function interpolateGreatCircleSegment(start: LngLat, end: LngLat, npoints = 32): LngLat[] {
  const [lng1, lat1] = start;
  const [lng2, lat2] = end;

  // Convert to cartesian
  const cartA = toCartesian(lng1, lat1);
  const cartB = toCartesian(lng2, lat2);

  const points: LngLat[] = [];
  for (let i = 0; i <= npoints; i++) {
    const t = i / npoints;
    const cart = slerp(cartA, cartB, t);
    const [lng, lat] = toLatLng(cart[0], cart[1], cart[2]);
    points.push([lng, lat] as LngLat);
  }

  return points;
}

/**
 * Check if a segment crosses the antimeridian
 */
function crossesAntimeridian(lng1: number, lng2: number): boolean {
  return Math.abs(lng2 - lng1) > 180;
}

/**
 * Split great circle segment at antimeridian crossings
 * Returns { parts: Array<Array<[lng,lat]>>, crossings: Array<{lat, fromSide}> }
 */
export function splitAtAntimeridian(points: LngLat[]): SplitResult {
  const parts: LngLat[][] = [];
  const crossings: AntimeridianCrossing[] = [];
  let currentPart: LngLat[] = [];

  for (let i = 0; i < points.length; i++) {
    const [lng, lat] = points[i];

    if (i > 0) {
      const [prevLng, prevLat] = points[i - 1];

      if (crossesAntimeridian(prevLng, lng)) {
        // Find crossing latitude by linear interpolation
        const fromSide = prevLng > 0 ? 180 : -180;
        const toSide = -fromSide;

        // Adjust for wraparound
        let adjustedLng = lng;
        if (prevLng > 0 && lng < 0) adjustedLng += 360;
        else if (prevLng < 0 && lng > 0) adjustedLng -= 360;

        const t = (fromSide - prevLng) / (adjustedLng - prevLng);
        const crossingLat = prevLat + t * (lat - prevLat);

        // End current part at crossing
        currentPart.push([fromSide, crossingLat]);
        parts.push(currentPart);

        crossings.push({ lat: crossingLat, fromSide });

        // Start new part from other side
        currentPart = [[toSide, crossingLat]];
      }
    }

    currentPart.push([lng, lat]);
  }

  if (currentPart.length > 0) {
    parts.push(currentPart);
  }

  return { parts, crossings };
}

/**
 * Count antimeridian crossings to detect pole-containing polygons
 * Odd crossings = contains a pole
 */
export function countAntimeridianCrossings(coords: LngLat[]): number {
  let crossings = 0;
  for (let i = 0; i < coords.length - 1; i++) {
    const [lng1] = coords[i];
    const [lng2] = coords[i + 1];
    if (Math.abs(lng2 - lng1) > 180) {
      crossings++;
    }
  }
  return crossings;
}

/**
 * Total longitude turned by walking the ring, each edge unwrapped to its
 * shortest path. ±360° means the ring encircles the globe (and so a pole);
 * the sign says which way round it goes.
 */
function windingLng(coords: LngLat[]): number {
  let total = 0;
  const n = coords.length;
  for (let i = 0; i < n; i++) {
    let dLng = coords[(i + 1) % n][0] - coords[i][0];
    if (dLng > 180) dLng -= 360;
    else if (dLng < -180) dLng += 360;
    total += dLng;
  }
  return total; // a closed ring's repeated last→first edge adds nothing
}

/**
 * Determine which pole the polygon contains, from the direction it winds.
 *
 * A ring wound with its interior on the left — what every caller here builds —
 * gains 360° of longitude going round the North Pole and loses 360° going round
 * the South. Averaging the boundary's latitudes, the obvious guess, is a coin
 * flip for any ring that straddles the equator, and a half-sphere always does:
 * its boundary is a great circle, so it averages to nothing whichever pole is
 * inside, and the fill lands on the wrong half about half the time.
 */
export function detectPole(coords: LngLat[]): number {
  return windingLng(coords) > 0 ? 90 : -90;
}

interface InterpolateOptions {
  useOffset?: boolean;
  polePoint?: LngLat | null;
  npoints?: number;
}

/**
 * Interpolate all segments with great circles
 * Handles antimeridian with offset method (for even crossings)
 * or pole routing (for odd crossings)
 */
export function interpolateGreatCircle(coords: LngLat[], options: InterpolateOptions = {}): LngLat[] {
  const { useOffset = true, polePoint = null, npoints = 32 } = options;
  if (coords.length < 2) return coords;

  const result: LngLat[] = [];

  for (let i = 0; i < coords.length - 1; i++) {
    const [lng1, lat1] = coords[i];
    const [lng2, lat2] = coords[i + 1];

    // Normalize for interpolation
    const startLng = normalizeLng(lng1);
    const endLng = normalizeLng(lng2);

    // Track offset from original coordinates
    const startOffset = useOffset ? lng1 - startLng : 0;

    // Get interpolated great circle points
    const gcPoints = interpolateGreatCircleSegment([startLng, lat1], [endLng, lat2], npoints);

    // Check if this segment crosses the antimeridian
    const { parts, crossings } = splitAtAntimeridian(gcPoints);

    if (parts.length > 1) {
      // Segment crosses antimeridian
      if (useOffset) {
        // Merge parts with offset to keep continuous
        for (let p = 0; p < parts.length; p++) {
          const part = parts[p];
          for (const coord of part) {
            let lng = coord[0] + startOffset;
            if (p > 0 && result.length > 0) {
              const prevLng = result[result.length - 1][0];
              const diff = lng - prevLng;
              if (diff > 180) lng -= 360;
              else if (diff < -180) lng += 360;
            }
            result.push([lng, coord[1]]);
          }
        }
      } else if (polePoint) {
        // Insert pole routing at crossing
        const poleLat = polePoint[1];
        const crossing = crossings[0];
        const side1 = crossing.fromSide;
        const side2 = -side1;

        // Add first part
        for (const coord of parts[0]) {
          result.push(coord);
        }

        // Add pole routing
        result.push([side1, poleLat]);
        result.push([side2, poleLat]);

        // Add second part
        for (const coord of parts[1]) {
          result.push(coord);
        }
      } else {
        // Fallback: concatenate parts
        for (const part of parts) {
          for (const coord of part) {
            result.push(coord);
          }
        }
      }
    } else {
      // No crossing - add points with offset
      for (let j = 0; j < gcPoints.length - 1; j++) {
        const [lng, lat] = gcPoints[j];
        result.push([lng + startOffset, lat]);
      }
    }
  }

  // Add final point
  const lastCoord = coords[coords.length - 1];
  result.push([...lastCoord]);

  return result;
}

/**
 * Generate outline segments (visible edges without pole routing)
 */
export function generateOutlineSegments(coords: LngLat[], npoints = 32): LngLat[][] {
  const segments: LngLat[][] = [];

  for (let i = 0; i < coords.length - 1; i++) {
    const [lng1, lat1] = coords[i];
    const [lng2, lat2] = coords[i + 1];

    const startLng = normalizeLng(lng1);
    const endLng = normalizeLng(lng2);

    const gcPoints = interpolateGreatCircleSegment([startLng, lat1], [endLng, lat2], npoints);

    const { parts } = splitAtAntimeridian(gcPoints);

    // Add each part as a separate segment
    for (const part of parts) {
      if (part.length >= 2) {
        segments.push(part);
      }
    }
  }

  return segments;
}

/**
 * Determine if a closed polygon contains a pole by computing the total
 * longitude winding. Unwrap each edge to its shortest path and sum the
 * changes. If the total is ~±360°, the polygon winds around the globe.
 *
 * This is more robust than counting unsigned antimeridian crossings,
 * which gives false positives for small polygons near the antimeridian.
 */
function polygonContainsPole(coords: LngLat[]): boolean {
  if (coords.length < 4) return false; // need at least a triangle (3 vertices + close)
  return Math.abs(windingLng(coords)) > 180;
}

/**
 * Adjust coordinates for antimeridian handling
 * Uses offset method for normal polygons, pole routing for globe-wrapping polygons
 */
export function adjustForAntimeridian(coords: LngLat[]): AdjustResult {
  if (coords.length < 2) {
    return { coords, method: 'none', polePoint: null };
  }

  if (polygonContainsPole(coords)) {
    const poleLat = detectPole(coords);
    return {
      coords: coords,
      method: 'pole',
      polePoint: [0, poleLat] as LngLat,
    };
  } else {
    // Offset method — unwrap coordinates to be continuous
    const result: LngLat[] = [[...coords[0]] as LngLat];
    let offset = 0;

    for (let i = 1; i < coords.length; i++) {
      const [prevLng] = result[i - 1];
      const [lng, lat] = coords[i];
      const diff = lng + offset - prevLng;

      if (diff > 180) {
        offset -= 360;
      } else if (diff < -180) {
        offset += 360;
      }

      result.push([lng + offset, lat] as LngLat);
    }

    return { coords: result, method: 'offset', polePoint: null };
  }
}

/**
 * Main function: Convert polygon vertices to sphere-ready GeoJSON
 * @param vertices - Array of [lng, lat] coordinates (not closed)
 * @param options - { npoints: number }
 * @returns GeoJSON FeatureCollection with fill and outline
 */
// Accumulator for toSpherePolygon internal timing (reset per batch via resetSpherePolygonStats)
export const spherePolygonStats = {
  calls: 0,
  adjustAntimeridianMs: 0,
  interpolateFillMs: 0,
  generateOutlineMs: 0,
  countCrossingsMs: 0,
  objectCreationMs: 0,
  totalFillCoords: 0,
  totalOutlineCoords: 0,
};

export function resetSpherePolygonStats() {
  spherePolygonStats.calls = 0;
  spherePolygonStats.adjustAntimeridianMs = 0;
  spherePolygonStats.interpolateFillMs = 0;
  spherePolygonStats.generateOutlineMs = 0;
  spherePolygonStats.countCrossingsMs = 0;
  spherePolygonStats.objectCreationMs = 0;
  spherePolygonStats.totalFillCoords = 0;
  spherePolygonStats.totalOutlineCoords = 0;
}

export function printSpherePolygonStats() {
  const s = spherePolygonStats;
  if (s.calls === 0) return;
  const totalMs = s.adjustAntimeridianMs + s.interpolateFillMs + s.generateOutlineMs + s.countCrossingsMs + s.objectCreationMs;
  console.group(`%c[SPHERE-POLYGON PERF] ${s.calls} calls, ${totalMs.toFixed(1)}ms total`, 'color: #ff79c6; font-weight: bold');
  console.log(`  adjustForAntimeridian:   ${s.adjustAntimeridianMs.toFixed(1)}ms  (${((s.adjustAntimeridianMs / totalMs) * 100).toFixed(0)}%)`);
  console.log(
    `  interpolateGreatCircle:  ${s.interpolateFillMs.toFixed(1)}ms  (${((s.interpolateFillMs / totalMs) * 100).toFixed(0)}%)  ← fill coords: ${s.totalFillCoords.toLocaleString('en-US')}`,
  );
  console.log(
    `  generateOutlineSegments: ${s.generateOutlineMs.toFixed(1)}ms  (${((s.generateOutlineMs / totalMs) * 100).toFixed(0)}%)  ← outline coords: ${s.totalOutlineCoords.toLocaleString('en-US')}`,
  );
  console.log(`  countAntimeridianCross:  ${s.countCrossingsMs.toFixed(1)}ms  (${((s.countCrossingsMs / totalMs) * 100).toFixed(0)}%)`);
  console.log(`  object creation:         ${s.objectCreationMs.toFixed(1)}ms  (${((s.objectCreationMs / totalMs) * 100).toFixed(0)}%)`);
  console.log(`  avg per call:            ${(totalMs / s.calls).toFixed(3)}ms`);
  console.groupEnd();
}

export function toSpherePolygon(vertices: LngLat[], options: SpherePolygonOptions = {}): SpherePolygonResult {
  const { npoints = 32 } = options;

  if (!vertices || vertices.length < 3) {
    return {
      type: 'FeatureCollection',
      features: [],
      metadata: {
        method: 'none',
        crossings: 0,
        containsPole: false,
        polePoint: null,
        originalVertices: vertices?.length ?? 0,
        error: 'Need at least 3 vertices',
      },
    };
  }

  spherePolygonStats.calls++;

  // Close the polygon
  const coords = [...vertices, vertices[0]];

  // Determine handling method
  let t = performance.now();
  const adjusted = adjustForAntimeridian(coords);
  spherePolygonStats.adjustAntimeridianMs += performance.now() - t;

  // Generate fill polygon (with pole routing if needed)
  t = performance.now();
  const fillCoords = interpolateGreatCircle(adjusted.coords, {
    useOffset: adjusted.method === 'offset',
    polePoint: adjusted.polePoint,
    npoints,
  });
  spherePolygonStats.interpolateFillMs += performance.now() - t;
  spherePolygonStats.totalFillCoords += fillCoords.length;

  // Generate outline (visible edges only)
  t = performance.now();
  const outlineSegments = generateOutlineSegments(coords, npoints);
  spherePolygonStats.generateOutlineMs += performance.now() - t;
  for (const seg of outlineSegments) spherePolygonStats.totalOutlineCoords += seg.length;

  t = performance.now();
  const crossings = countAntimeridianCrossings(coords);
  spherePolygonStats.countCrossingsMs += performance.now() - t;

  t = performance.now();
  const result: SpherePolygonResult = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { layer: 'fill' },
        geometry: {
          type: 'Polygon',
          coordinates: [fillCoords],
        },
      },
      {
        type: 'Feature',
        properties: { layer: 'outline' },
        geometry: {
          type: 'MultiLineString',
          coordinates: outlineSegments,
        },
      },
    ],
    metadata: {
      method: adjusted.method,
      crossings,
      containsPole: adjusted.method === 'pole',
      polePoint: adjusted.polePoint,
      originalVertices: vertices.length,
    },
  };
  spherePolygonStats.objectCreationMs += performance.now() - t;

  return result;
}

// Default export with all functions
export default {
  toSpherePolygon,
  normalizeLng,
  countAntimeridianCrossings,
  detectPole,
  interpolateGreatCircle,
  interpolateGreatCircleSegment,
  generateOutlineSegments,
  adjustForAntimeridian,
  toCartesian,
  toLatLng,
  slerp,
  splitAtAntimeridian,
};
