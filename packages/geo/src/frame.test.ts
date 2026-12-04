import { describe, it, expect } from 'vitest';
import { coreOfField, fieldFrame, frameOf, lngBand } from './frame';
import { getDestination, getDistance } from './calculations';
import type { Coordinate } from './types';

const PARIS = { lat: 48.86, lng: 2.35 };
const NEW_YORK = { lat: 40.71, lng: -74.0 };
const SYDNEY = { lat: -33.87, lng: 151.21 };

/** Is a point inside a fit-bounds box (west > east meaning it crosses the antimeridian)? */
function inBox(c: Coordinate, [sw, ne]: [Coordinate, Coordinate]): boolean {
  const lngIn = sw.lng <= ne.lng ? c.lng >= sw.lng && c.lng <= ne.lng : c.lng >= sw.lng || c.lng <= ne.lng;
  return lngIn && c.lat >= sw.lat && c.lat <= ne.lat;
}

/** A European field: `n` submissions scattered 30–1,500 km from Paris. */
function europeanField(n: number) {
  return Array.from({ length: n }, (_, i) => {
    const km = 30 + (1470 * i) / Math.max(1, n - 1);
    const coord = getDestination(PARIS, km, (i * 137) % 360);
    return { coord, distanceKm: km };
  });
}
const far = (c: Coordinate) => ({ coord: c, distanceKm: getDistance(PARIS, c) });

describe('the longitude band', () => {
  it('takes the short way round the antimeridian', () => {
    expect(lngBand([170, -170, 175])).toEqual({ west: 170, span: 20 });
    expect(lngBand([-10, 30, 5]).span).toBe(40);
  });

  it('frames a Pacific cluster across the antimeridian, not round the world', () => {
    const f = frameOf([
      { lat: -17, lng: 178 },
      { lat: -14, lng: -172 },
      { lat: -21, lng: -175 },
    ])!;
    expect(f.flyTo).toBeNull();
    const [sw, ne] = f.bounds!;
    expect(sw.lng).toBeGreaterThan(ne.lng); // west > east: crosses the antimeridian
    expect(inBox({ lat: -17, lng: 179.9 }, f.bounds!)).toBe(true);
    expect(inBox({ lat: -17, lng: 0 }, f.bounds!)).toBe(false);
  });

  it('gives points that need more than half the globe the whole world', () => {
    const f = frameOf([PARIS, NEW_YORK, SYDNEY], { worldLng: PARIS.lng })!;
    expect(f.bounds).toBeNull();
    expect(f.flyTo!.center.lng).toBeCloseTo(PARIS.lng);
  });
});

describe('the core of a field', () => {
  it('leaves out the two who answered on the other side of the world', () => {
    const field = [...europeanField(48), far(NEW_YORK), far(SYDNEY)];
    const keep = coreOfField(field.map((f) => f.distanceKm));
    expect(keep.slice(0, 48).every(Boolean)).toBe(true);
    expect(keep.slice(48)).toEqual([false, false]);
  });

  it('keeps anyone within 250 km, however tight the rest', () => {
    const d = [1, 2, 3, 4, 5, 6, 7, 8, 200, 400];
    expect(coreOfField(d)).toEqual([true, true, true, true, true, true, true, true, true, false]);
  });

  it('never leaves out more than a quarter of the field', () => {
    const d = [10, 12, 14, 16, 18, 20, 22, 24, 9000, 9500, 10000, 10500];
    const out = coreOfField(d).filter((k) => !k).length;
    expect(out).toBeLessThanOrEqual(3);
  });

  it('keeps everyone in a field too small to judge', () => {
    expect(coreOfField([10, 20, 15000])).toEqual([true, true, true]);
  });

  it('keeps a genuinely world-wide field whole', () => {
    const d = [800, 2500, 4000, 6000, 7500, 9000, 11000, 12500, 14000, 16000];
    expect(coreOfField(d).every(Boolean)).toBe(true);
  });
});

describe('framing a round', () => {
  it('a Europe round with two far-off answers opens on Europe, target included', () => {
    const f = fieldFrame([PARIS], [...europeanField(48), far(NEW_YORK), far(SYDNEY)])!;
    expect(f.flyTo).toBeNull();
    expect(inBox(PARIS, f.bounds!)).toBe(true);
    expect(inBox(NEW_YORK, f.bounds!)).toBe(false);
    expect(inBox(SYDNEY, f.bounds!)).toBe(false);
    const [sw, ne] = f.bounds!;
    expect(sw.lng).toBeGreaterThan(-40);
    expect(ne.lng).toBeLessThan(60);
  });

  it('a world-wide field gets the world, centred on the target', () => {
    const field = [0, 40, 80, 120, 160, 200, 240, 280, 320].map((b, i) => {
      const km = 3000 + i * 1200;
      return { coord: getDestination(PARIS, km, b), distanceKm: km };
    });
    const f = fieldFrame([PARIS], field)!;
    expect(f.bounds).toBeNull();
    expect(f.flyTo!.center.lng).toBeCloseTo(PARIS.lng);
  });

  it('always includes the target, even when the whole field is far from it', () => {
    const target = { lat: -40, lng: -30 }; // mid-Atlantic
    const field = europeanField(12);
    const f = fieldFrame(
      [target],
      field.map((x) => ({ coord: x.coord, distanceKm: getDistance(target, x.coord) })),
    )!;
    expect(f.bounds ? inBox(target, f.bounds) : true).toBe(true);
  });
});
