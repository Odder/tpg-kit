import * as turf from '@turf/turf';
import type { Coordinate, Point, CombinationResult, ReflectionResult, TargetMode } from './types';
import { isWasmReady, wasmDistance, wasmMidpoint, wasmFindBestPair, wasmFindTopMidpoints, wasmFindClosestDistances } from './backend';
import { isDelusionalReady, delusionalFindTopMidpoints } from './backend';
import { isPointProximityReady, delusionalBatchClosestDistances } from './backend';
import { isGpuReady } from './backend';
import { gpuFindTopMidpoints } from './backend';
import { computeBackend } from './backend';
import { startTimer, logBatch } from '@tpg-kit/base';
import { normalizeLng } from './coord-utils';

/**
 * Maximum distance to consider for reflections (half Earth's circumference in km)
 */
export const MAX_DISTANCE_KM = 20000;

/**
 * Threshold for "good" reflections (quarter Earth's circumference in km)
 * Beyond this, the midpoint approaches the antipodal point
 */
export const ANTIPODAL_THRESHOLD_KM = 10000;

/**
 * Calculate reflection point where target is the midpoint between source and reflection
 */
export function calculateReflection(source: Coordinate, target: Coordinate): (Coordinate & { distance: number }) | null {
  const sourcePoint = turf.point([source.lng, source.lat]);
  const targetPoint = turf.point([target.lng, target.lat]);

  // Calculate distance from source to target
  const distanceKm = turf.distance(sourcePoint, targetPoint, { units: 'kilometers' });

  // Check if distance exceeds maximum threshold
  if (distanceKm > MAX_DISTANCE_KM) {
    return null;
  }

  // Calculate bearing from source to target
  const bearing = turf.bearing(sourcePoint, targetPoint);

  // Calculate reflection point: go TWICE the distance from source along the same great circle
  // This makes target the true geodesic midpoint between source and reflection
  const reflectionPoint = turf.destination(sourcePoint, distanceKm * 2, bearing, {
    units: 'kilometers',
  });

  return {
    lat: reflectionPoint.geometry.coordinates[1],
    // turf.destination can return a longitude outside -180..180 when the
    // great-circle path crosses the antimeridian — wrap it back into range.
    lng: normalizeLng(reflectionPoint.geometry.coordinates[0]),
    distance: distanceKm,
  };
}

/**
 * Calculate all reflections for a list of source points
 */
export function calculateAllReflections(sources: Point[], target: Coordinate): ReflectionResult[] {
  const timer = startTimer('GEO', 'calculateAllReflections');
  const reflections: ReflectionResult[] = [];

  sources.forEach((source) => {
    const reflection = calculateReflection(source, target);

    if (reflection) {
      const type: ReflectionResult['type'] =
        reflection.distance > MAX_DISTANCE_KM ? 'too-far' : reflection.distance > ANTIPODAL_THRESHOLD_KM ? 'antipodal' : 'good';

      reflections.push({
        lat: reflection.lat,
        lng: reflection.lng,
        source: { lat: source.lat, lng: source.lng },
        distance: reflection.distance,
        type,
      });
    }
  });

  logBatch('calculateAllReflections', sources.length, timer.elapsed(), { valid: reflections.length });
  timer.stop({ sources: sources.length, reflections: reflections.length });

  return reflections;
}

/**
 * Calculate distance between two points in kilometers
 * Uses WASM when available for better performance
 */
export function getDistance(point1: Coordinate, point2: Coordinate): number {
  if (isWasmReady()) {
    return wasmDistance(point1, point2);
  }
  const p1 = turf.point([point1.lng, point1.lat]);
  const p2 = turf.point([point2.lng, point2.lat]);
  return turf.distance(p1, p2, { units: 'kilometers' });
}

/**
 * Calculate geodesic midpoint between two points
 * Uses WASM when available for better performance
 */
export function getMidpoint(point1: Coordinate, point2: Coordinate): Coordinate {
  if (isWasmReady()) {
    return wasmMidpoint(point1, point2);
  }
  const p1 = turf.point([point1.lng, point1.lat]);
  const p2 = turf.point([point2.lng, point2.lat]);
  const mid = turf.midpoint(p1, p2);
  return {
    lat: mid.geometry.coordinates[1],
    lng: mid.geometry.coordinates[0],
  };
}

/**
 * Find best midpoint pair between two point lists for a target
 * Uses WASM when available for much better performance on large lists
 */
export function findBestPair(
  pointsA: (Coordinate | Point)[],
  pointsB: (Coordinate | Point)[],
  target: Coordinate,
  minDistanceKm: number = 0,
): CombinationResult | null {
  const combinations = pointsA.length * pointsB.length;

  if (isWasmReady()) {
    return wasmFindBestPair(pointsA, pointsB, target, minDistanceKm);
  }

  // JS fallback - log this since it's much slower
  const timer = startTimer('GEO', 'findBestPair:JS_FALLBACK');
  console.warn(`[PERF:GEO] findBestPair using JS fallback for ${combinations.toLocaleString('en-US')} combinations`);

  let best: CombinationResult | null = null;
  let bestDistance = Infinity;

  for (const pointA of pointsA) {
    for (const pointB of pointsB) {
      if (minDistanceKm > 0 && getDistance(pointA, pointB) < minDistanceKm) continue;

      const midpoint = getMidpoint(pointA, pointB);
      const distanceToTarget = getDistance(midpoint, target);

      if (distanceToTarget < bestDistance) {
        bestDistance = distanceToTarget;
        best = {
          pointA,
          pointB,
          midpoint,
          distanceToTarget,
          distanceAB: getDistance(pointA, pointB),
        };
      }
    }
  }

  timer.stop({ pointsA: pointsA.length, pointsB: pointsB.length, combinations, usedFallback: true });

  return best;
}

/**
 * Find top N midpoints sorted by distance to target
 * Uses WASM when available for much better performance
 */
export function findTopMidpoints(
  pointsA: (Coordinate | Point)[],
  pointsB: (Coordinate | Point)[],
  target: Coordinate,
  limit: number,
  minDistanceKm: number = 0,
): CombinationResult[] {
  const combinations = pointsA.length * pointsB.length;

  if (isWasmReady()) {
    return wasmFindTopMidpoints(pointsA, pointsB, target, limit, minDistanceKm);
  }

  // JS fallback - compute all and sort
  const timer = startTimer('GEO', 'findTopMidpoints:JS_FALLBACK');
  console.warn(`[PERF:GEO] findTopMidpoints using JS fallback for ${combinations.toLocaleString('en-US')} combinations`);

  const computeTimer = startTimer('GEO', 'findTopMidpoints:compute');
  const results: CombinationResult[] = [];

  for (const pointA of pointsA) {
    for (const pointB of pointsB) {
      if (minDistanceKm > 0 && getDistance(pointA, pointB) < minDistanceKm) continue;

      const midpoint = getMidpoint(pointA, pointB);
      const distanceToTarget = getDistance(midpoint, target);
      results.push({
        pointA,
        pointB,
        midpoint,
        distanceToTarget,
        distanceAB: getDistance(pointA, pointB),
      });
    }
  }
  computeTimer.stop({ results: results.length });

  const sortTimer = startTimer('GEO', 'findTopMidpoints:sort');
  results.sort((a, b) => (a.distanceToTarget ?? Infinity) - (b.distanceToTarget ?? Infinity));
  sortTimer.stop({ results: results.length });

  timer.stop({ pointsA: pointsA.length, pointsB: pointsB.length, combinations, limit, usedFallback: true });

  return results.slice(0, limit);
}

/**
 * Find top N midpoints (async) — uses GPU when selected, falls back to WASM/JS
 */
export async function findTopMidpointsAsync(
  pointsA: (Coordinate | Point)[],
  pointsB: (Coordinate | Point)[],
  target: Coordinate,
  limit: number,
  minDistanceKm: number = 0,
): Promise<CombinationResult[]> {
  if (computeBackend() === 'gpu' && isGpuReady()) {
    try {
      return await gpuFindTopMidpoints(pointsA, pointsB, target, limit, minDistanceKm);
    } catch (e) {
      console.warn('[GPU] findTopMidpoints failed, falling back:', e);
    }
  }
  if (computeBackend() === 'delusional' && isDelusionalReady()) {
    return delusionalFindTopMidpoints(pointsA, pointsB, target, limit, minDistanceKm);
  }
  return findTopMidpoints(pointsA, pointsB, target, limit, minDistanceKm);
}

// ========== Target Mode Distance Calculations ==========

export interface DistanceToTargetResult {
  distance: number;
  nearestPoint: Coordinate;
}

/**
 * Earth's mean radius in km (same as turf.js default)
 */
const EARTH_RADIUS_KM = 6371.0088;

/**
 * Convert degrees to radians
 */
function toRad(deg: number): number {
  return deg * (Math.PI / 180);
}

// ── 3D unit-vector helpers for the segment-distance math ──
type Vec3 = [number, number, number];

function coordToVec(c: Coordinate): Vec3 {
  const lat = toRad(c.lat);
  const lng = toRad(c.lng);
  return [Math.cos(lat) * Math.cos(lng), Math.cos(lat) * Math.sin(lng), Math.sin(lat)];
}

function vecToCoord(v: Vec3): Coordinate {
  const RAD = 180 / Math.PI;
  return {
    lat: Math.atan2(v[2], Math.hypot(v[0], v[1])) * RAD,
    lng: normalizeLng(Math.atan2(v[1], v[0]) * RAD),
  };
}

const vCross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const vDot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vNorm = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);

/** Angle between two unit vectors, in radians — atan2-based, stable at 0 and π. */
function vAngle(a: Vec3, b: Vec3): number {
  return Math.atan2(vNorm(vCross(a, b)), vDot(a, b));
}

/**
 * Calculate distance from a point to a great circle line segment.
 *
 * Pure 3D vector math: project the point onto the segment's great-circle plane
 * to get the nearest on-circle point, then clamp to the arc. O(1), and — unlike
 * the classic bearing-based cross-track formula — free of its two failure
 * modes: bearings/destinations degenerate at the poles (a pole-to-pole target
 * rendered its nearest points on entirely wrong meridians), and acos rounding
 * goes NaN for near-antipodal endpoints.
 */
export function getDistanceToLineSegment(point: Coordinate, start: Coordinate, end: Coordinate): DistanceToTargetResult {
  const A = coordToVec(start);
  const B = coordToVec(end);
  const P = coordToVec(point);

  const dAB = vAngle(A, B);
  // Degenerate case: start == end (point target).
  if (dAB < 1e-12) {
    return { distance: vAngle(A, P) * EARTH_RADIUS_KM, nearestPoint: { lat: start.lat, lng: start.lng } };
  }

  // Normal of the segment's great-circle plane. Exactly-antipodal endpoints
  // leave the circle undefined (the generator never emits them; hand-typed
  // ones are pathological) — pick a deterministic plane so we still answer.
  let n = vCross(A, B);
  let nLen = vNorm(n);
  if (nLen < 1e-12) {
    const k: Vec3 = Math.abs(A[2]) < 0.99 ? [0, 0, 1] : [1, 0, 0];
    n = vCross(A, k);
    nLen = vNorm(n);
  }
  const nHat: Vec3 = [n[0] / nLen, n[1] / nLen, n[2] / nLen];

  // Project P onto the plane → the nearest point on the FULL circle.
  const h = vDot(P, nHat);
  const Q: Vec3 = [P[0] - h * nHat[0], P[1] - h * nHat[1], P[2] - h * nHat[2]];
  const qLen = vNorm(Q);
  if (qLen < 1e-12) {
    // P is the circle's pole: every circle point is exactly 90° away.
    return { distance: (Math.PI / 2) * EARTH_RADIUS_KM, nearestPoint: { lat: start.lat, lng: start.lng } };
  }
  const qHat: Vec3 = [Q[0] / qLen, Q[1] / qLen, Q[2] / qLen];

  // On the arc iff the on-circle angles A→Q→B add up to A→B.
  if (vAngle(A, qHat) + vAngle(qHat, B) <= dAB + 1e-9) {
    return { distance: vAngle(P, qHat) * EARTH_RADIUS_KM, nearestPoint: vecToCoord(qHat) };
  }

  // Projection falls outside the segment — use the nearer endpoint.
  const distToStart = vAngle(P, A) * EARTH_RADIUS_KM;
  const distToEnd = vAngle(P, B) * EARTH_RADIUS_KM;
  return distToStart <= distToEnd
    ? { distance: distToStart, nearestPoint: { lat: start.lat, lng: start.lng } }
    : { distance: distToEnd, nearestPoint: { lat: end.lat, lng: end.lng } };
}

/**
 * Calculate distance from a point to a circle boundary.
 * Distance is |dist(point, center) - radius|.
 * Nearest point is on the circle boundary along the radial direction.
 */
export function getDistanceToCircle(point: Coordinate, center: Coordinate, radiusKm: number): DistanceToTargetResult {
  const distToCenter = getDistance(point, center);
  const distance = Math.abs(distToCenter - radiusKm);

  // Find nearest point on circle boundary: travel from center toward point, at radius distance
  const bearing = getBearing(center, point);
  const nearestPoint = getDestination(center, radiusKm, bearing);

  return { distance, nearestPoint };
}

/**
 * Calculate distance from a point to the current target configuration.
 * Dispatches to the appropriate calculation based on target mode.
 */
export function getDistanceToTarget(
  point: Coordinate,
  target: Coordinate,
  mode: TargetMode,
  lineEnd?: Coordinate | null,
  circleRadius?: number,
): DistanceToTargetResult {
  if (mode === 'line' && lineEnd) {
    return getDistanceToLineSegment(point, target, lineEnd);
  }
  if (mode === 'circle' && circleRadius != null && circleRadius > 0) {
    return getDistanceToCircle(point, target, circleRadius);
  }
  // Default: point mode
  return {
    distance: getDistance(point, target),
    nearestPoint: target,
  };
}

/**
 * Calculate distance from a point to multiple targets, returning the minimum.
 * For each target, dispatches to getDistanceToTarget based on mode.
 * Returns the minimum distance, nearest point, and which target index matched.
 */
export function getDistanceToTargets(
  point: Coordinate,
  targets: { coord: Coordinate; lineEnd?: Coordinate | null }[],
  mode: TargetMode,
  circleRadius?: number,
): { distance: number; nearestPoint: Coordinate; matchedIndex: number } {
  let bestDistance = Infinity;
  let bestNearestPoint: Coordinate = targets[0]?.coord ?? { lat: 0, lng: 0 };
  let bestIndex = 0;

  for (let i = 0; i < targets.length; i++) {
    const t = targets[i];
    const { distance, nearestPoint } = getDistanceToTarget(point, t.coord, mode, t.lineEnd, circleRadius);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestNearestPoint = nearestPoint;
      bestIndex = i;
    }
  }

  return { distance: bestDistance, nearestPoint: bestNearestPoint, matchedIndex: bestIndex };
}

/**
 * Calculate distance from a point to ALL targets, returning one result per target.
 * Useful for showing every (point, target) combination in results.
 */
export function getDistancesToAllTargets(
  point: Coordinate,
  targets: { coord: Coordinate; lineEnd?: Coordinate | null }[],
  mode: TargetMode,
  circleRadius?: number,
): { distance: number; nearestPoint: Coordinate; targetIndex: number }[] {
  return targets.map((t, i) => {
    const { distance, nearestPoint } = getDistanceToTarget(point, t.coord, mode, t.lineEnd, circleRadius);
    return { distance, nearestPoint, targetIndex: i };
  });
}

/**
 * Batch closest-distance computation for all points against all targets.
 * Uses WASM when available for massive speedup (single call for all N×M combinations).
 * Falls back to per-point JS loop when WASM is not ready.
 */
export function batchClosestDistances(
  points: Coordinate[],
  targets: { coord: Coordinate; lineEnd?: Coordinate | null }[],
  mode: TargetMode,
  circleRadius?: number,
): { distance: number; matchedIndex: number }[] {
  if (points.length === 0 || targets.length === 0) return [];

  const timer = startTimer('GEO', 'batchClosestDistances');

  // Try Delusional path
  if (computeBackend() === 'delusional' && isPointProximityReady()) {
    const result = delusionalBatchClosestDistances(points, targets, mode, circleRadius || 0);
    if (result) {
      const output: { distance: number; matchedIndex: number }[] = new Array(points.length);
      for (let i = 0; i < points.length; i++) {
        output[i] = {
          distance: result.distances[i],
          matchedIndex: result.matchedIndices[i],
        };
      }
      timer.stop({ points: points.length, targets: targets.length, mode, backend: 'delusional' });
      return output;
    }
  }

  // Try WASM path
  if (isWasmReady()) {
    const result = wasmFindClosestDistances(points, targets, mode, circleRadius || 0);
    if (result) {
      const output: { distance: number; matchedIndex: number }[] = new Array(points.length);
      for (let i = 0; i < points.length; i++) {
        output[i] = {
          distance: result.distances[i],
          matchedIndex: result.matchedIndices[i],
        };
      }
      timer.stop({ points: points.length, targets: targets.length, mode, backend: 'wasm' });
      return output;
    }
  }

  // JS fallback
  console.warn(`[PERF:GEO] batchClosestDistances using JS fallback for ${points.length} × ${targets.length}`);
  const output: { distance: number; matchedIndex: number }[] = new Array(points.length);
  for (let i = 0; i < points.length; i++) {
    const { distance, matchedIndex } = getDistanceToTargets(points[i], targets, mode, circleRadius);
    output[i] = { distance, matchedIndex };
  }
  timer.stop({ points: points.length, targets: targets.length, mode, backend: 'js_fallback' });
  return output;
}

/**
 * Calculate bearing from point1 to point2
 */
export function getBearing(point1: Coordinate, point2: Coordinate): number {
  const p1 = turf.point([point1.lng, point1.lat]);
  const p2 = turf.point([point2.lng, point2.lat]);
  return turf.bearing(p1, p2);
}

/**
 * Calculate destination point given start, distance, and bearing
 */
export function getDestination(start: Coordinate, distanceKm: number, bearing: number): Coordinate {
  const startPoint = turf.point([start.lng, start.lat]);
  const dest = turf.destination(startPoint, distanceKm, bearing, { units: 'kilometers' });
  return {
    lat: dest.geometry.coordinates[1],
    lng: dest.geometry.coordinates[0],
  };
}

/**
 * Find the best reflection based on midpoint distance to target
 */
export function findNearestReflection(
  clickPoint: Coordinate,
  reflections: ReflectionResult[],
  target: Coordinate,
): {
  reflection: ReflectionResult;
  index: number;
  scoreDistance: number;
} | null {
  if (!reflections || reflections.length === 0) {
    return null;
  }

  const timer = startTimer('GEO', 'findNearestReflection');

  let best: {
    reflection: ReflectionResult;
    index: number;
    scoreDistance: number;
  } | null = null;
  let bestScore = Infinity;

  reflections.forEach((reflection, index) => {
    // Calculate midpoint between click and source
    const midpoint = getMidpoint(clickPoint, reflection.source);

    // Calculate score: distance from midpoint to target
    const scoreDistance = getDistance(midpoint, target);

    if (scoreDistance < bestScore) {
      bestScore = scoreDistance;
      best = {
        reflection,
        index,
        scoreDistance,
      };
    }
  });

  timer.stop({ reflections: reflections.length, found: best !== null });

  return best;
}

// formatDistance is now exported from @/stores/settings for configurable units/precision
