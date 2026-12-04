import { describe, expect, it } from 'vitest';
import { hashCoord } from './sheet';
import { prepareTargets } from './invert';
import { MARK_SIZE, colourMarks, fieldMargin, fieldValues } from './field';
import { bestInRegion, nearestKm } from './search';

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A point inside field pixel (i, j) of tile z/x/y, u and v in (0, 1). */
function inPixel(z: number, x: number, y: number, i: number, j: number, size: number, u: number, v: number) {
  const world = size * 2 ** z;
  const lng = ((x * size + i + u) / world) * 360 - 180;
  const my = (y * size + j + v) / world;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - 2 * my))) * 180) / Math.PI;
  return { lat, lng };
}

describe('the field', () => {
  it('never promises less than a real point in the pixel delivers', () => {
    const rand = rng(1);
    const target = { lat: 51.5007, lng: -0.1246 };
    const T = prepareTargets([target]);
    for (const [z, x, y] of [
      [3, 4, 2],
      [8, 130, 85],
      [14, 8100, 5400],
      [19, 261800, 174300],
    ]) {
      const n = 6;
      const size = 2 ** n;
      const values = fieldValues(T, Infinity, n, z, x, y);
      for (let s = 0; s < 400; s++) {
        const i = Math.floor(rand() * size);
        const j = Math.floor(rand() * size);
        const pt = inPixel(z, x, y, i, j, size, rand(), rand());
        const km = nearestKm([target], hashCoord(pt.lat, pt.lng));
        expect(values[j * size + i]).toBeLessThanOrEqual(km * (1 + 1e-6) + 1e-9);
      }
    }
  });

  it('leaves pixels with nothing within the limit empty', () => {
    const T = prepareTargets([{ lat: -33.8568, lng: 151.2153 }]);
    const values = fieldValues(T, 10, 6, 16, 60000, 39000);
    for (const v of values) expect(v < 10 || v === Infinity).toBe(true);
  });

  it('computes a margin that is exactly the neighbouring tiles', () => {
    const T = prepareTargets([{ lat: 48.8584, lng: 2.2945 }]);
    const n = 6;
    const size = 2 ** n;
    const m = 5;
    const W = size + 2 * m;
    // the top-left tile (wraps west, nothing north), far out (branch and bound), street level (cell by cell, fudged)
    for (const [z, x, y, fudge] of [
      [2, 0, 0, 0],
      [9, 259, 176, 0],
      [17, 66404, 45100, 0.002],
    ]) {
      const world = 2 ** z;
      const wide = fieldValues(T, 500, n, z, x, y, fudge, m);
      let wrong = 0;
      for (const [dx, dy] of [
        [-1, -1],
        [0, -1],
        [1, -1],
        [-1, 0],
        [0, 0],
        [1, 0],
        [-1, 1],
        [0, 1],
        [1, 1],
      ]) {
        const ty = y + dy;
        const tile = ty >= 0 && ty < world ? fieldValues(T, 500, n, z, (x + dx + world) % world, ty, fudge) : null;
        for (let r = 0; r < W; r++) {
          for (let c = 0; c < W; c++) {
            const gr = r - m - dy * size;
            const gc = c - m - dx * size;
            if (gr < 0 || gr >= size || gc < 0 || gc >= size) continue;
            const want = tile ? tile[gr * size + gc] : Infinity;
            if (wide[r * W + c] !== want) wrong++;
          }
        }
      }
      expect(wrong).toBe(0);
    }
  });

  it('renders a tile in reasonable time', () => {
    const T = prepareTargets([{ lat: 48.8584, lng: 2.2945 }]);
    for (const [z, x, y] of [
      [2, 2, 1],
      [6, 33, 22],
      [10, 520, 350],
    ]) {
      const t0 = performance.now();
      fieldValues(T, 500, 7, z, x, y);
      // generous: CI machines are slow; the point is "seconds, not minutes"
      expect(performance.now() - t0).toBeLessThan(5000);
    }
  });
});

describe('best spot in a region', () => {
  it('lands inside the region and beats every point sampled there', () => {
    const rand = rng(2);
    for (let trial = 0; trial < 12; trial++) {
      const target = { lat: rand() * 140 - 70, lng: rand() * 360 - 180 };
      const T = prepareTargets([target]);
      const lat0 = rand() * 120 - 60;
      const lng0 = rand() * 340 - 170;
      const span = 10 ** (-3 + rand() * 3); // 0.001° to 1°
      const box = { latMin: lat0, latMax: lat0 + span, lngMin: lng0, lngMax: lng0 + span * 1.5 };
      const spot = bestInRegion(T, [target], [box])!;
      expect(spot).not.toBeNull();
      const lat = parseFloat(spot.text.lat);
      const lng = parseFloat(spot.text.lng);
      // inside, give or take the one cell the text sits in
      expect(lat).toBeGreaterThanOrEqual(box.latMin - 1e-5);
      expect(lat).toBeLessThanOrEqual(box.latMax + 1e-5);
      expect(lng).toBeGreaterThanOrEqual(box.lngMin - 1e-5);
      expect(lng).toBeLessThanOrEqual(box.lngMax + 1e-5);
      // the text really hashes there
      expect(nearestKm([target], hashCoord(lat, lng))).toBeCloseTo(spot.km, 9);
      for (let s = 0; s < 300; s++) {
        const pt = { lat: box.latMin + rand() * span, lng: box.lngMin + rand() * span * 1.5 };
        expect(spot.km).toBeLessThanOrEqual(nearestKm([target], hashCoord(pt.lat, pt.lng)) + 1e-9);
      }
    }
  });

  it('finds the 16 perfect spots when the region is the world', () => {
    const target = { lat: 35.6586, lng: 139.7454 };
    const T = prepareTargets([target]);
    const spot = bestInRegion(T, [target], [{ latMin: -90, latMax: 90, lngMin: -180, lngMax: 180 }])!;
    expect(spot.km).toBeLessThan(0.005);
  });
});

describe('the marks', () => {
  const n = 6;
  const size = 2 ** n;
  const m = fieldMargin(n);
  const W = size + 2 * m;
  const ppf = MARK_SIZE / size;
  const alpha = (img: Uint8ClampedArray, side: number, x: number, y: number) => img[(y * side + x) * 4 + 3];

  it('draws a spot on its own solid, at its true size, with a ring round it in empty space', () => {
    const v = new Float32Array(W * W).fill(Infinity);
    v[(m + 30) * W + m + 30] = 0.05;
    const { marks, side } = colourMarks(v, 0.1, size, m);
    expect(side).toBe(MARK_SIZE);
    const cx = 30.5 * ppf;
    let ring = 0;
    for (let y = 0; y < side; y++) {
      for (let x = 0; x < side; x++) {
        const a = alpha(marks, side, x, y);
        const inside = x >= 30 * ppf && x < 31 * ppf && y >= 30 * ppf && y < 31 * ppf;
        if (inside) {
          expect(a).toBe(255);
          continue;
        }
        if (!a) continue;
        // the ring: clear of the spot's corners, close round it
        const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cx);
        expect(d).toBeGreaterThan((ppf * Math.SQRT2) / 2 + 1);
        expect(d).toBeLessThan(ppf * 2.5);
        ring++;
      }
    }
    expect(ring).toBeGreaterThan(40);
  });

  it('leaves a crowd to the wash', () => {
    const rand = rng(3);
    const v = new Float32Array(W * W).map(() => (rand() < 0.5 ? 0.05 : Infinity));
    const { marks } = colourMarks(v, 0.1, size, m);
    // at most a trace where chance thins it out
    let strong = 0;
    for (let i = 3; i < marks.length; i += 4) if (marks[i] > 64) strong++;
    expect(strong).toBe(0);
  });

  it('draws a ring across a tile edge on both sides of it', () => {
    // two tiles side by side, cut from one field: a spot in the east one's first column
    const field = new Float32Array(W * (W + size)).fill(Infinity);
    const row = m + 20;
    field[row * (W + size) + m + size] = 0.05;
    const cut = (from: number) => {
      const v = new Float32Array(W * W);
      for (let r = 0; r < W; r++) for (let c = 0; c < W; c++) v[r * W + c] = field[r * (W + size) + from + c];
      return colourMarks(v, 0.1, size, m);
    };
    const west = cut(0);
    const east = cut(size);
    const y = Math.floor(20.5 * ppf);
    expect(alpha(east.marks, east.side, Math.floor(0.5 * ppf), y)).toBe(255);
    // the ring's west side falls in the west tile, as far from the spot as its east side in the east one
    expect(west.side).toBe(MARK_SIZE);
    let westRing = -1;
    for (let x = MARK_SIZE - 1; x >= 0 && westRing < 0; x--) if (alpha(west.marks, west.side, x, y) > 128) westRing = x;
    let eastRing = -1;
    for (let x = ppf; x < MARK_SIZE && eastRing < 0; x++) if (alpha(east.marks, east.side, x, y) > 128) eastRing = x;
    expect(westRing).toBeGreaterThan(MARK_SIZE - 2 * ppf);
    const centre = 0.5 * ppf;
    expect(Math.abs(centre - (westRing + 0.5 - MARK_SIZE) - (eastRing + 0.5 - centre))).toBeLessThanOrEqual(1);
  });
});
