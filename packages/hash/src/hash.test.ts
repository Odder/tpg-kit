import { describe, expect, it } from 'vitest';
import { decimalsNeeded, decodeOutput, digits24, hashCoord, hashReference, hashWords, inputWords, sheetOutput } from './sheet';
import { EARTH_RADIUS_KM, HASH_RANK, KERNEL, bestInBox, cellCoordinates, cellPlace, centralAngle, nearestOutputs, preimages, prepareTargets } from './invert';

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const uniform = (rand: () => number) => ({
  lat: (Math.asin(2 * rand() - 1) * 180) / Math.PI,
  lng: rand() * 360 - 180,
});

describe('the sheet', () => {
  it('hashes its own example exactly', () => {
    // A2 = "41.021975, -83.922158" → A10 = "18.5347450867457,80.9323740005493"
    const h = hashCoord(41.021975, -83.922158);
    expect(sheetOutput(h)).toBe('18.5347450867457,80.9323740005493');
    expect(hashReference(41.021975, -83.922158)).toEqual(h);
    // D10 and E10, before asin and ×180
    expect(Math.sin((h.lat * Math.PI) / 180)).toBeCloseTo(0.3178796768, 10);
    expect(h.lng / 180).toBeCloseTo(0.4496243, 10);
  });

  it('agrees with the cell-for-cell reference everywhere', () => {
    const rand = rng(7);
    for (let i = 0; i < 20000; i++) {
      const { lat, lng } = uniform(rand);
      expect(hashCoord(lat, lng)).toEqual(hashReference(lat, lng));
    }
  });

  it('agrees on cell edges, where the strict ">" matters', () => {
    // |lng|/180 = ½ exactly: digits 0111…1, not 1000…0
    expect(digits24(0.5)).toBe(2 ** 23 - 1);
    expect(digits24(1)).toBe(2 ** 24 - 1);
    expect(digits24(0)).toBe(0);
    for (const [lat, lng] of [
      [0, 0],
      [-0, -0],
      [90, 180],
      [-90, -180],
      [30, 90],
      [0, 45],
      [45, 22.5],
      [1e-9, 1e-9],
      [-12.5, 180 / 2 ** 20],
    ]) {
      expect(hashCoord(lat, lng)).toEqual(hashReference(lat, lng));
    }
  });

  it('ignores the longitude sign (AF4 is always 1)', () => {
    const rand = rng(11);
    for (let i = 0; i < 1000; i++) {
      const { lat, lng } = uniform(rand);
      expect(hashCoord(lat, -lng)).toEqual(hashCoord(lat, lng));
    }
  });

  it('is linear over the input bits', () => {
    const rand = rng(3);
    const zero = hashWords(0, 0);
    for (let i = 0; i < 1000; i++) {
      const a1 = Math.floor(rand() * 2 ** 25);
      const b1 = Math.floor(rand() * 2 ** 24);
      const a2 = Math.floor(rand() * 2 ** 25);
      const b2 = Math.floor(rand() * 2 ** 24);
      const h1 = hashWords(a1, b1);
      const h2 = hashWords(a2, b2);
      const h12 = hashWords(a1 ^ a2, b1 ^ b2);
      expect(h12.p).toBe(h1.p ^ h2.p ^ zero.p);
      expect(h12.q).toBe(h1.q ^ h2.q ^ zero.q);
    }
  });

  it('turns a few centimetres into thousands of kilometres', () => {
    // lat digit 24 feeds output lat digit 1
    const near = hashCoord(41.021975, -83.922158);
    const nudged = hashCoord(41.021975 + 5e-6, -83.922158);
    expect(centralAngle(near.lat, near.lng, nudged.lat, nudged.lng) * EARTH_RADIUS_KM).toBeGreaterThan(100);
  });

  it('knows how many decimals a coordinate needs', () => {
    expect(decimalsNeeded(41.021975, -83.922158)).toBeLessThanOrEqual(6);
    const d = decimalsNeeded(12.3456789, 45.6789012);
    const f = 10 ** d;
    const r = (x: number) => Math.round(x * f) / f;
    expect(hashCoord(r(12.3456789), r(45.6789012))).toEqual(hashCoord(12.3456789, 45.6789012));
  });
});

describe('reverse hashing', () => {
  it('has full rank: every output is reached by exactly 8 cells', () => {
    expect(HASH_RANK).toBe(46);
    expect(KERNEL.length).toBe(3);
    const rand = rng(5);
    for (let i = 0; i < 200; i++) {
      const p = Math.floor(rand() * 2 ** 23);
      const q = Math.floor(rand() * 2 ** 23);
      const cells = preimages(p, q);
      expect(cells).toHaveLength(8);
      expect(new Set(cells.map((c) => `${c.a},${c.b}`)).size).toBe(8);
      for (const c of cells) expect(hashWords(c.a, c.b)).toEqual({ p, q });
    }
  });

  it('gives coordinates that hash where they should, as text', () => {
    const rand = rng(9);
    for (let i = 0; i < 300; i++) {
      const p = Math.floor(rand() * 2 ** 23);
      const q = Math.floor(rand() * 2 ** 23);
      const want = decodeOutput(p, q);
      for (const c of preimages(p, q)) {
        for (const side of [1, -1] as const) {
          const text = cellCoordinates(c.a, c.b, side);
          expect(hashCoord(parseFloat(text.lat), parseFloat(text.lng))).toEqual(want);
          // the middle of the cell survives rounding to 6 places
          const place = cellPlace(c.a, c.b, side);
          expect(hashCoord(+place.lat.toFixed(6), +place.lng.toFixed(6))).toEqual(want);
        }
      }
    }
  });

  it('writes a spot at exactly 6, 7 or 8 decimals, each landing in its cell', () => {
    const rand = rng(10);
    for (let i = 0; i < 2000; i++) {
      const a = Math.floor(rand() * 2 ** 25);
      const b = Math.floor(rand() * 2 ** 24);
      const want = hashWords(a, b);
      for (const d of [6, 7, 8]) {
        const text = cellCoordinates(a, b, rand() < 0.5 ? 1 : -1, [d]);
        expect(text.lat.split('.')[1]).toHaveLength(d);
        const w = inputWords(parseFloat(text.lat), parseFloat(text.lng));
        expect(hashWords(w.a, w.b)).toEqual(want);
      }
    }
  });

  it('finds the best possible hashes for a target', () => {
    const target = { lat: 48.8584, lng: 2.2945 };
    const [best] = nearestOutputs(target, 1);
    // the output lattice is ~1.5 m × 4.8 m at the equator: a few metres at worst
    expect(best.km).toBeLessThan(0.005);
    for (const c of preimages(best.p, best.q)) {
      const text = cellCoordinates(c.a, c.b, 1);
      const h = hashCoord(parseFloat(text.lat), parseFloat(text.lng));
      expect(centralAngle(target.lat, target.lng, h.lat, h.lng) * EARTH_RADIUS_KM).toBeCloseTo(best.km, 9);
    }
  });

  it('bestInBox is exact: equals the minimum over every cell in the box', () => {
    const rand = rng(21);
    for (let trial = 0; trial < 40; trial++) {
      const target = uniform(rand);
      const T = prepareTargets([target]);
      const { a, b } = inputWords(uniform(rand).lat, uniform(rand).lng);
      // 6 free bits: 3 lat + 3 lng → 64 cells, or 8 + 0, or 0 + 8
      const splits: [number, number][] = [
        [21, 21],
        [16, 24],
        [24, 16],
        [19, 22],
      ];
      const [p, q] = splits[trial % splits.length];
      const res = bestInBox(T, a, b, p, q);
      const aBase = a - (a % 2 ** (24 - p));
      const bBase = b - (b % 2 ** (24 - q));
      let brute = Infinity;
      for (let da = 0; da < 2 ** (24 - p); da++) {
        for (let db = 0; db < 2 ** (24 - q); db++) {
          const { p: P, q: Q } = hashWords(aBase + da, bBase + db);
          const h = decodeOutput(P, Q);
          brute = Math.min(brute, centralAngle(target.lat, target.lng, h.lat, h.lng));
        }
      }
      expect(res.angle).toBeCloseTo(brute, 12);
      // and the cell it names is inside the box and really gets there
      expect(res.a - (res.a % 2 ** (24 - p))).toBe(aBase);
      expect(res.b - (res.b % 2 ** (24 - q))).toBe(bBase);
      const { p: P, q: Q } = hashWords(res.a, res.b);
      const h = decodeOutput(P, Q);
      expect(centralAngle(target.lat, target.lng, h.lat, h.lng)).toBeCloseTo(res.angle, 12);
    }
  });

  it('a fully fixed box is just the hash', () => {
    const rand = rng(33);
    for (let i = 0; i < 200; i++) {
      const target = uniform(rand);
      const pt = uniform(rand);
      const { a, b } = inputWords(pt.lat, pt.lng);
      const res = bestInBox(prepareTargets([target]), a, b, 24, 24);
      const h = hashCoord(pt.lat, pt.lng);
      expect(res.angle).toBeCloseTo(centralAngle(target.lat, target.lng, h.lat, h.lng), 12);
    }
  });

  it('a whole hemisphere reaches the best output there is', () => {
    const rand = rng(41);
    for (let i = 0; i < 10; i++) {
      const target = uniform(rand);
      const [best] = nearestOutputs(target, 1);
      // north and south together cover everything; each alone may not
      const T = prepareTargets([target]);
      const north = bestInBox(T, 2 ** 24, 0, 0, 0);
      const south = bestInBox(T, 0, 0, 0, 0);
      expect(Math.min(north.angle, south.angle) * EARTH_RADIUS_KM).toBeCloseTo(best.km, 9);
    }
  });
});
