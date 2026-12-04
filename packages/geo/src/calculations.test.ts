import { describe, it, expect } from 'vitest';
import * as turf from '@turf/turf';
import { getDistanceToLineSegment } from './calculations';
import type { Coordinate } from './types';

const R = 6371.0088; // matches calculations.ts / turf

/** Great-circle km between two coords on the same sphere the function uses. */
function gc(a: Coordinate, b: Coordinate): number {
  return turf.distance(turf.point([a.lng, a.lat]), turf.point([b.lng, b.lat]), { units: 'kilometers' });
}

/**
 * Brute-force reference: densify the arc via spherical linear interpolation in
 * 3D (no bearings, no turf.greatCircle — nothing that shares failure modes
 * with the code under test) and take the minimum distance over all samples.
 */
function bruteForceDistance(point: Coordinate, start: Coordinate, end: Coordinate, steps = 20000): number {
  const toVec = (c: Coordinate): [number, number, number] => {
    const lat = (c.lat * Math.PI) / 180;
    const lng = (c.lng * Math.PI) / 180;
    return [Math.cos(lat) * Math.cos(lng), Math.cos(lat) * Math.sin(lng), Math.sin(lat)];
  };
  const a = toVec(start);
  const b = toVec(end);
  const omega = Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));
  const sinO = Math.sin(omega);
  let best = Infinity;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const wa = sinO > 1e-12 ? Math.sin((1 - t) * omega) / sinO : 1 - t;
    const wb = sinO > 1e-12 ? Math.sin(t * omega) / sinO : t;
    const v: [number, number, number] = [wa * a[0] + wb * b[0], wa * a[1] + wb * b[1], wa * a[2] + wb * b[2]];
    const len = Math.hypot(v[0], v[1], v[2]);
    const s: Coordinate = {
      lat: (Math.atan2(v[2] / len, Math.hypot(v[0] / len, v[1] / len)) * 180) / Math.PI,
      lng: (Math.atan2(v[1] / len, v[0] / len) * 180) / Math.PI,
    };
    best = Math.min(best, gc(point, s));
  }
  return best;
}

/** Assert the function agrees with brute force AND its nearestPoint is honest. */
function check(point: Coordinate, start: Coordinate, end: Coordinate, tolKm = 3) {
  const { distance, nearestPoint } = getDistanceToLineSegment(point, start, end);
  const reference = bruteForceDistance(point, start, end);
  expect(Number.isFinite(distance)).toBe(true);
  expect(Math.abs(distance - reference)).toBeLessThanOrEqual(tolKm);
  // The claimed nearest point must actually sit at the claimed distance…
  expect(Math.abs(gc(point, nearestPoint) - distance)).toBeLessThanOrEqual(tolKm);
  // …and lie on (or at least at) the segment, not on some other meridian.
  expect(bruteForceDistance(nearestPoint, start, end)).toBeLessThanOrEqual(tolKm);
}

describe('getDistanceToLineSegment', () => {
  it('ordinary segments match a brute-force reference', () => {
    check({ lat: 48.9, lng: 2.4 }, { lat: 51.5, lng: -0.1 }, { lat: 40.4, lng: -3.7 }); // Paris vs London–Madrid
    check({ lat: -33.9, lng: 151.2 }, { lat: 35.7, lng: 139.7 }, { lat: 1.35, lng: 103.8 }); // Sydney vs Tokyo–Singapore
    check({ lat: 0, lng: -140 }, { lat: 10, lng: 100 }, { lat: -20, lng: 170 }); // beyond the far endpoint
  });

  it('pole-to-near-pole targets (the reported bug: -90,0 → 89.9,x)', () => {
    const start = { lat: -90, lng: 0 };
    for (const endLng of [0, 50, -120]) {
      const end = { lat: 89.9, lng: endLng };
      check({ lat: 0, lng: endLng + 70 }, start, end); // off to the side
      check({ lat: 45, lng: endLng }, start, end); // right on the meridian
      check({ lat: -30, lng: endLng + 179 }, start, end); // near the far side
    }
  });

  it('segments starting or ending at a pole', () => {
    check({ lat: 20, lng: 30 }, { lat: 90, lng: 0 }, { lat: 10, lng: 45 });
    check({ lat: -70, lng: -100 }, { lat: 12, lng: -60 }, { lat: -90, lng: 0 });
  });

  it('near-antipodal endpoints stay finite and correct', () => {
    check({ lat: 30, lng: 60 }, { lat: 5, lng: 10 }, { lat: -5.1, lng: -169.8 });
    check({ lat: -45, lng: 100 }, { lat: 89.9, lng: 12 }, { lat: -89.9, lng: 12 });
  });

  it('a point at the great circle pole (everything equidistant) returns 90°', () => {
    // Segment on the equator; its circle pole is the north pole.
    const { distance } = getDistanceToLineSegment({ lat: 90, lng: 0 }, { lat: 0, lng: 10 }, { lat: 0, lng: 60 });
    expect(Math.abs(distance - (Math.PI / 2) * R)).toBeLessThanOrEqual(1);
  });

  it('degenerate zero-length segment behaves as a point target', () => {
    const { distance, nearestPoint } = getDistanceToLineSegment({ lat: 10, lng: 10 }, { lat: 20, lng: 20 }, { lat: 20, lng: 20 });
    expect(Math.abs(distance - gc({ lat: 10, lng: 10 }, { lat: 20, lng: 20 }))).toBeLessThanOrEqual(0.1);
    expect(nearestPoint).toEqual({ lat: 20, lng: 20 });
  });
});
