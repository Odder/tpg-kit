import { describe, expect, it } from 'vitest';
import { hashCoord, inputWords } from './sheet';
import { EARTH_RADIUS_KM, centralAngle, prepareTargets } from './invert';
import { nearestKm } from './search';
import { bestWithin, cellsWithin } from './fudge';
import { fieldValues } from './field';
import { PhotoIndex, nearestWinningSpots } from './near';

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const R = EARTH_RADIUS_KM;
const DEG = Math.PI / 180;
const FUDGE = 0.002;
const kmBetween = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => centralAngle(a.lat, a.lng, b.lat, b.lng) * R;

/** A point uniformly inside the disc of `km` around (lat, lng) (planar: metres-scale). */
function inDisc(rand: () => number, lat: number, lng: number, km: number) {
  const r = km * Math.sqrt(rand());
  const t = 2 * Math.PI * rand();
  return { lat: lat + (r * Math.cos(t)) / R / DEG, lng: lng + (r * Math.sin(t)) / R / DEG / Math.cos(lat * DEG) };
}

/** The cell a coordinate is in, with its side of the prime meridian. */
const cellKey = (lat: number, lng: number) => {
  const w = inputWords(lat, lng);
  return `${w.a}:${w.b}:${lng > 0 ? 1 : -1}`;
};

describe('the fudge', () => {
  it('reaches every cell within the allowance, and nothing beyond it', () => {
    const rand = rng(21);
    for (let trial = 0; trial < 30; trial++) {
      const spot = { lat: rand() * 160 - 80, lng: rand() * 360 - 180 };
      const reach = cellsWithin(spot.lat, spot.lng, FUDGE);
      // ~0.45 m² a cell: a 2 m disc touches a few dozen
      expect(reach.length).toBeGreaterThan(20);
      expect(reach.length).toBeLessThan(60);
      for (const c of reach) expect(c.km).toBeLessThanOrEqual(FUDGE);
      const keys = new Set(reach.map((c) => `${c.a}:${c.b}:${c.side}`));
      for (let s = 0; s < 500; s++) {
        const pt = inDisc(rand, spot.lat, spot.lng, FUDGE * 0.999);
        expect(keys.has(cellKey(pt.lat, pt.lng))).toBe(true);
      }
    }
  });

  it('writes the best as text that lands in its cell, within the allowance, and nothing within it does better', () => {
    const rand = rng(22);
    for (let trial = 0; trial < 20; trial++) {
      const target = { lat: rand() * 140 - 70, lng: rand() * 360 - 180 };
      const spot = { lat: rand() * 140 - 70, lng: rand() * 360 - 180 };
      const best = bestWithin([target], spot.lat, spot.lng, FUDGE, [6, 7, 8])!;
      expect(best).not.toBeNull();
      expect(best.text.lat.split('.')[1].length).toBe(best.decimals);
      expect(best.text.lng.split('.')[1].length).toBe(best.decimals);
      const written = { lat: parseFloat(best.text.lat), lng: parseFloat(best.text.lng) };
      expect(kmBetween(spot, written)).toBeLessThanOrEqual(FUDGE);
      expect(kmBetween(spot, written)).toBeCloseTo(best.movedKm, 12);
      expect(nearestKm([target], hashCoord(written.lat, written.lng))).toBeCloseTo(best.km, 9);
      for (let s = 0; s < 1500; s++) {
        const pt = inDisc(rand, spot.lat, spot.lng, FUDGE);
        const lat = parseFloat(pt.lat.toFixed(8));
        const lng = parseFloat(pt.lng.toFixed(8));
        if (kmBetween(spot, { lat, lng }) > FUDGE) continue;
        expect(nearestKm([target], hashCoord(lat, lng))).toBeGreaterThanOrEqual(best.km - 1e-12);
      }
    }
  });

  it('works across the equator and the antimeridian', () => {
    const target = { lat: 10, lng: 20 };
    for (const spot of [
      { lat: 0.0000001, lng: 179.9999999 },
      { lat: -0.0000001, lng: -179.9999999 },
      { lat: 0, lng: 0 },
    ]) {
      const best = bestWithin([target], spot.lat, spot.lng, FUDGE, [6, 7, 8])!;
      expect(best).not.toBeNull();
      const written = { lat: parseFloat(best.text.lat), lng: parseFloat(best.text.lng) };
      expect(Math.abs(written.lng)).toBeLessThanOrEqual(180);
      expect(kmBetween(spot, written)).toBeLessThanOrEqual(FUDGE);
      expect(nearestKm([target], hashCoord(written.lat, written.lng))).toBeCloseTo(best.km, 9);
    }
  });
});

describe('the field, zoomed in', () => {
  /** Tile z/x/y holding (lat, lng), and a point inside one of its pixels. */
  const tileOf = (lat: number, lng: number, z: number) => {
    const r = lat * DEG;
    return [Math.floor(((lng + 180) / 360) * 2 ** z), Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z)];
  };
  const inPixel = (z: number, x: number, y: number, i: number, j: number, size: number, u: number, v: number) => {
    const world = size * 2 ** z;
    const my = (y * size + j + v) / world;
    return { lng: ((x * size + i + u) / world) * 360 - 180, lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * my))) / DEG };
  };

  it('a pixel is the best a photo taken in it can be submitted as, fudge included', () => {
    const rand = rng(23);
    for (const [z, n] of [
      [16, 6],
      [18, 7],
      [20, 7],
    ] as const) {
      const target = { lat: rand() * 120 - 60, lng: rand() * 360 - 180 };
      const T = prepareTargets([target]);
      const at = { lat: rand() * 120 - 60, lng: rand() * 360 - 180 };
      const [x, y] = tileOf(at.lat, at.lng, z);
      const size = 2 ** n;
      const values = fieldValues(T, Infinity, n, z, x, y, FUDGE);
      const bestAt = (pt: { lat: number; lng: number }, km: number) => Math.min(...cellsWithin(pt.lat, pt.lng, km).map((c) => nearestKm([target], c.hashed)));
      for (let s = 0; s < 120; s++) {
        const i = Math.floor(rand() * size);
        const j = Math.floor(rand() * size);
        const v = values[j * size + i];
        // never promises more than the pixel holds: every photo in it does at least this well…
        const pt = inPixel(z, x, y, i, j, size, rand(), rand());
        expect(v).toBeLessThanOrEqual(bestAt(pt, FUDGE) * (1 + 1e-6) + 1e-9);
        // …and it's no better than what the fudge reaches from somewhere in the pixel
        const mid = inPixel(z, x, y, i, j, size, 0.5, 0.5);
        const corner = inPixel(z, x, y, i, j, size, 0, 0);
        expect(v).toBeGreaterThanOrEqual(bestAt(mid, FUDGE + kmBetween(mid, corner) * 1.01) * (1 - 1e-6) - 1e-9);
      }
    }
  });
});

describe('max-points spots with a fudge', () => {
  it('measures to the patch: the same cells, each nearer by the fudge', () => {
    const rand = rng(24);
    for (let trial = 0; trial < 3; trial++) {
      const target = { lat: rand() * 120 - 60, lng: rand() * 360 - 180 };
      const photo = { lat: rand() * 120 - 60, lng: rand() * 360 - 180 };
      const T = prepareTargets([target]);
      const index = new PhotoIndex(Float64Array.of(photo.lat, photo.lng));
      const plain = nearestWinningSpots(T, [target], 30, index, 3).spots;
      const fudged = nearestWinningSpots(T, [target], 30, index, 3, FUDGE).spots;
      expect(fudged.map((s) => `${s.a}:${s.b}:${s.side}`)).toEqual(plain.map((s) => `${s.a}:${s.b}:${s.side}`));
      fudged.forEach((s, i) => expect(s.fromKm).toBeCloseTo(Math.max(0, plain[i].fromKm - FUDGE), 9));
    }
  });
});
