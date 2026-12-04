import { describe, it, expect } from 'vitest';
import { generateClosestContours } from './contour-closest';

/** Collect every polygon/linestring ring's coordinates from the feature collection. */
function allRings(fc: GeoJSON.FeatureCollection): GeoJSON.Position[][] {
  const rings: GeoJSON.Position[][] = [];
  for (const f of fc.features) {
    if (f.geometry.type === 'Polygon') rings.push(...f.geometry.coordinates);
    else if (f.geometry.type === 'LineString') rings.push(f.geometry.coordinates);
  }
  return rings;
}

/** Max longitude jump between consecutive points in a ring. */
function maxLngJump(ring: GeoJSON.Position[]): number {
  let max = 0;
  for (let i = 1; i < ring.length; i++) {
    max = Math.max(max, Math.abs(ring[i][0] - ring[i - 1][0]));
  }
  return max;
}

describe('generateClosestContours antimeridian / pole handling', () => {
  it('produces no >180° longitude jumps for a circle crossing the antimeridian', () => {
    // Point at lng 179, radius large enough to cross +180.
    const fc = generateClosestContours(
      [{ coord: { lat: 0, lng: 179 } }],
      'point',
      300, // ~2.7° of longitude at the equator — crosses 180
    );
    const rings = allRings(fc);
    expect(rings.length).toBeGreaterThan(0);
    for (const ring of rings) {
      // Continuous (unwrapped) ring: never a band straight across the map.
      expect(maxLngJump(ring)).toBeLessThan(180);
    }
  });

  it('produces no >180° longitude jumps for a sausage crossing the antimeridian', () => {
    const fc = generateClosestContours([{ coord: { lat: 0, lng: 178 }, lineEnd: { lat: 0, lng: -178 } }], 'line', 100);
    const rings = allRings(fc);
    expect(rings.length).toBeGreaterThan(0);
    for (const ring of rings) {
      expect(maxLngJump(ring)).toBeLessThan(180);
    }
  });

  it('caps the ring at the pole when a circle encircles it', () => {
    // Point very close to the north pole with a radius that encloses it.
    const fc = generateClosestContours(
      [{ coord: { lat: 89.5, lng: 0 } }],
      'point',
      200, // > distance to the pole, so the pole is enclosed
    );
    const rings = allRings(fc);
    expect(rings.length).toBeGreaterThan(0);
    // The pole cap should reach lat 90 to fill the cap...
    const reachesPole = rings.some((r) => r.some((p) => Math.abs(p[1] - 90) < 1e-6));
    expect(reachesPole).toBe(true);
    for (const ring of rings) {
      // ...and stay within the canonical longitude range, pinned to ±180 so the
      // top edge sits on the world boundary (renders as a cap, not a band).
      for (const [lng] of ring) {
        expect(lng).toBeGreaterThanOrEqual(-180);
        expect(lng).toBeLessThanOrEqual(180);
      }
    }
  });

  it('leaves a normal mid-latitude circle untouched (closed, small jumps)', () => {
    const fc = generateClosestContours([{ coord: { lat: 40, lng: -74 } }], 'point', 50);
    const rings = allRings(fc);
    expect(rings.length).toBeGreaterThan(0);
    for (const ring of rings) {
      expect(maxLngJump(ring)).toBeLessThan(5);
      // Ring is closed.
      expect(ring[0]).toEqual(ring[ring.length - 1]);
    }
  });
});
