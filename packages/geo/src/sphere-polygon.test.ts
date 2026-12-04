import { describe, it, expect } from 'vitest';
import { detectPole, toSpherePolygon, type LngLat } from './sphere-polygon';

/**
 * A spherical cap as a lng/lat ring, wound with its interior on the left (the
 * convention the map layers build). `radiusDeg` of 90 gives an exact half-sphere
 * — the case where "which side is inside?" has no answer from latitudes alone.
 */
function cap(centre: LngLat, radiusDeg: number, n = 24, reverse = false): LngLat[] {
  const D = Math.PI / 180;
  const [clng, clat] = centre;
  const c: [number, number, number] = [Math.cos(clat * D) * Math.cos(clng * D), Math.cos(clat * D) * Math.sin(clng * D), Math.sin(clat * D)];
  const ref: [number, number, number] = Math.abs(c[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const cx = (a: number[], b: number[]): [number, number, number] => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (v: number[]): [number, number, number] => {
    const m = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / m, v[1] / m, v[2] / m];
  };
  const u = unit(cx(c, ref));
  const v = cx(c, u);
  const r = radiusDeg * D;
  const out: LngLat[] = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * (reverse ? n - i : i)) / n;
    const p = unit([
      c[0] * Math.cos(r) + (u[0] * Math.cos(a) + v[0] * Math.sin(a)) * Math.sin(r),
      c[1] * Math.cos(r) + (u[1] * Math.cos(a) + v[1] * Math.sin(a)) * Math.sin(r),
      c[2] * Math.cos(r) + (u[2] * Math.cos(a) + v[2] * Math.sin(a)) * Math.sin(r),
    ]);
    out.push([(Math.atan2(p[1], p[0]) * 180) / Math.PI, (Math.atan2(p[2], Math.hypot(p[0], p[1])) * 180) / Math.PI]);
  }
  return out;
}

describe('detectPole', () => {
  it('picks the pole the ring actually winds around, not the nearer latitudes', () => {
    // A half-sphere centred just north of the equator contains the North Pole,
    // but its boundary is a great circle averaging to ~0° latitude.
    expect(detectPole(cap([20, 5], 90))).toBe(90);
    // The other half of the same split contains the South Pole.
    expect(detectPole(cap([200, -5], 90))).toBe(-90);
  });

  it('follows the winding when it reverses', () => {
    expect(detectPole(cap([0, 90], 80))).toBe(90);
    expect(detectPole(cap([0, 90], 80, 24, true))).toBe(-90);
  });

  it('agrees with latitude for an ordinary polar cap', () => {
    expect(detectPole(cap([0, 90], 20))).toBe(90);
    expect(detectPole(cap([0, -90], 20))).toBe(-90);
  });
});

describe('toSpherePolygon', () => {
  it('routes a half-sphere through the pole it contains', () => {
    const north = toSpherePolygon(cap([20, 5], 90), { npoints: 8 });
    expect(north.metadata.containsPole).toBe(true);
    expect(north.metadata.polePoint?.[1]).toBe(90);

    const south = toSpherePolygon(cap([200, -5], 90), { npoints: 8 });
    expect(south.metadata.containsPole).toBe(true);
    expect(south.metadata.polePoint?.[1]).toBe(-90);
  });

  it('leaves a small polygon alone', () => {
    const small = toSpherePolygon(cap([16, 48], 3), { npoints: 8 });
    expect(small.metadata.containsPole).toBe(false);
    expect(small.features.some((f) => f.properties?.layer === 'fill')).toBe(true);
  });
});
