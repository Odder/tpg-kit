import type { Coordinate } from './types';
import { normalizeLng } from './coord-utils';

/**
 * Great-circle arc tessellation for map rendering.
 *
 * Turns two coordinates into a list of polyline segments that hug the geodesic
 * and render correctly on a Web-Mercator map. Two failure modes are handled here
 * that a naive "interpolate N points" loop gets wrong:
 *
 * 1. **Antimeridian crossings.** When the path crosses ±180° the polyline is
 *    split so MapLibre doesn't draw a straight line all the way back across the
 *    map.
 * 2. **Near-pole longitude sweep.** A great circle that passes close to a pole
 *    sweeps longitude extremely fast near its closest approach. With a fixed
 *    sample count, two adjacent vertices can land 45–180° apart in longitude;
 *    since that gap is under the 180° antimeridian threshold it isn't split, and
 *    the straight chord between them streaks across the whole map ("the line goes
 *    the long way around"). We subdivide adaptively wherever the longitude step
 *    between samples is too large, which adds vertices exactly where the geodesic
 *    bends fastest regardless of the arc's length.
 */

const EARTH_RADIUS_KM = 6371.0088;

/**
 * Max allowed deviation (sagitta) between a rendered straight chord and the true
 * great-circle arc. Each chord of angular length α deviates by R·(1 − cos(α/2))
 * ≈ chordKm² / (8R); keeping this under 0.5 m guarantees the line hugs the
 * geodesic to sub-meter accuracy even when fully zoomed in.
 */
const MAX_CHORD_DEVIATION_KM = 0.0005;
const MAX_CHORD_LEN_KM = Math.sqrt(8 * EARTH_RADIUS_KM * MAX_CHORD_DEVIATION_KM);

/** Hard cap on samples per arc (perf safety / runaway-subdivision backstop). */
const MAX_POINTS = 8000;

/**
 * Max longitude gap (deg) allowed between adjacent rendered vertices. Intervals
 * wider than this are recursively bisected so the rendered chord can't streak
 * across the map near a pole. 2° keeps the line visually glued to the geodesic.
 */
const MAX_LNG_STEP_DEG = 2;

/** Recursion backstop for the longitude-gap subdivision. */
const MAX_SUBDIVIDE_DEPTH = 24;

export { normalizeLng };

export interface ArcSegmentOptions {
  /** Minimum number of interpolation samples along the arc (before subdivision). */
  minPoints?: number;
  /**
   * When true, add samples so the chord-to-geodesic deviation stays sub-meter
   * (scaled by arc length). Use for line targets that may be zoomed in tightly;
   * leave off for dense arc batches where a fixed sample count is a deliberate
   * performance choice. The near-pole subdivision runs either way.
   */
  adaptive?: boolean;
}

/**
 * Generate great-circle polyline segments between two coordinates.
 *
 * Returns an array of segments (each a list of `[lng, lat]` vertices). A single
 * arc produces multiple segments only when it crosses the antimeridian.
 */
export function greatCircleSegments(start: Coordinate, end: Coordinate, options: ArcSegmentOptions = {}): [number, number][][] {
  const minPoints = options.minPoints ?? 100;

  const lat1 = (start.lat * Math.PI) / 180;
  const lng1 = (start.lng * Math.PI) / 180;
  const lat2 = (end.lat * Math.PI) / 180;
  const lng2 = (end.lng * Math.PI) / 180;

  // Angular distance via haversine.
  const dLat = lat2 - lat1;
  const dLng = lng2 - lng1;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  const angularDistance = 2 * Math.asin(Math.min(1, Math.sqrt(a)));

  // Endpoints essentially coincide — nothing to interpolate. Still normalize and
  // split so a degenerate pair straddling the antimeridian doesn't draw across.
  if (angularDistance < 1e-9) {
    return splitAtAntimeridian([
      [normalizeLng(start.lng), start.lat],
      [normalizeLng(end.lng), end.lat],
    ]);
  }

  const sinAng = Math.sin(angularDistance);

  // Spherical linear interpolation (slerp) at fraction f → [lng, lat] in degrees,
  // longitude normalized to (-180, 180] by atan2.
  const sample = (f: number): [number, number] => {
    const A = Math.sin((1 - f) * angularDistance) / sinAng;
    const B = Math.sin(f * angularDistance) / sinAng;
    const x = A * Math.cos(lat1) * Math.cos(lng1) + B * Math.cos(lat2) * Math.cos(lng2);
    const y = A * Math.cos(lat1) * Math.sin(lng1) + B * Math.cos(lat2) * Math.sin(lng2);
    const z = A * Math.sin(lat1) + B * Math.sin(lat2);
    const lat = (Math.atan2(z, Math.sqrt(x * x + y * y)) * 180) / Math.PI;
    const lng = (Math.atan2(y, x) * 180) / Math.PI;
    return [lng, lat];
  };

  // Base sample count: minPoints, bumped for long arcs when adaptive.
  let baseCount = minPoints;
  if (options.adaptive) {
    const distanceKm = angularDistance * EARTH_RADIUS_KM;
    baseCount = Math.max(minPoints, Math.ceil(distanceKm / MAX_CHORD_LEN_KM));
  }
  baseCount = Math.min(MAX_POINTS, Math.max(1, baseCount));

  // Bring a freshly-sampled longitude into continuity with the previous vertex by
  // adding/removing whole turns. Working in this "unwrapped" space lets us measure
  // honest longitude steps and bisect near the poles without ±180 confusion.
  const unwrap = (prevLng: number, rawLng: number): number => {
    let l = rawLng;
    while (l - prevLng > 180) l -= 360;
    while (l - prevLng < -180) l += 360;
    return l;
  };

  const out: [number, number][] = [];

  // Recursively bisect an interval until adjacent samples are within MAX_LNG_STEP_DEG
  // of longitude (or we hit the depth / point caps). Pushes the right endpoint.
  const refine = (f0: number, c0: [number, number], f1: number, c1: [number, number], depth: number): void => {
    if (depth >= MAX_SUBDIVIDE_DEPTH || out.length >= MAX_POINTS || Math.abs(c1[0] - c0[0]) <= MAX_LNG_STEP_DEG) {
      out.push(c1);
      return;
    }
    const fm = (f0 + f1) / 2;
    const raw = sample(fm);
    const cm: [number, number] = [unwrap(c0[0], raw[0]), raw[1]];
    refine(f0, c0, fm, cm, depth + 1);
    refine(fm, cm, f1, c1, depth + 1);
  };

  const first = sample(0);
  out.push([first[0], first[1]]);
  let prev: [number, number] = [first[0], first[1]];
  for (let i = 1; i <= baseCount; i++) {
    const f = i / baseCount;
    const raw = sample(f);
    const cont: [number, number] = [unwrap(prev[0], raw[0]), raw[1]];
    refine((i - 1) / baseCount, prev, f, cont, 0);
    prev = cont;
  }

  // Normalize back into (-180, 180] and split at the antimeridian. Because the
  // continuous longitude steps are now small, the only >180° normalized jumps are
  // genuine antimeridian crossings.
  return splitAtAntimeridian(out.map(([lng, lat]): [number, number] => [normalizeLng(lng), lat]));
}

/**
 * Splits a normalized polyline at antimeridian (±180°) crossings, inserting a
 * vertex on each side of the seam so the two halves render flush against it.
 */
function splitAtAntimeridian(points: [number, number][]): [number, number][][] {
  if (points.length < 2) {
    return [points];
  }

  const segments: [number, number][][] = [];
  let currentSegment: [number, number][] = [points[0]];

  for (let i = 1; i < points.length; i++) {
    const prevLng = points[i - 1][0];
    const currLng = points[i][0];
    const prevLat = points[i - 1][1];
    const currLat = points[i][1];

    const lngDiff = currLng - prevLng;
    if (Math.abs(lngDiff) > 180) {
      // Crossed the seam. Interpolate the latitude at ±180 using normalized longitudes.
      const crossingLng = lngDiff > 0 ? -180 : 180;
      const prevLngNorm = prevLng + (prevLng < 0 ? 360 : 0);
      const currLngNorm = currLng + (currLng < 0 ? 360 : 0);
      const targetLng = crossingLng + (crossingLng < 0 ? 360 : 0);
      const t = (targetLng - prevLngNorm) / (currLngNorm - prevLngNorm);
      const crossingLat = prevLat + t * (currLat - prevLat);

      // lngDiff > 0 means going from negative to positive longitude, so exit at -180.
      currentSegment.push([lngDiff > 0 ? -180 : 180, crossingLat]);
      segments.push(currentSegment);
      currentSegment = [[lngDiff > 0 ? 180 : -180, crossingLat]];
    }

    currentSegment.push(points[i]);
  }

  if (currentSegment.length > 0) {
    segments.push(currentSegment);
  }

  return segments;
}
