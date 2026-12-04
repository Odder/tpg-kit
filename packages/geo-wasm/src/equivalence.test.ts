// Each geo-wasm kernel against @tpg-kit/geo's plain-JS path, on the same seeded inputs, single-
// threaded: the kernels are installed with setGeoBackend({ wasm: wasmKernels }), and the JS answer
// is the same call with nothing installed. The tolerances are in equivalence.test-utils.ts, each
// with where it comes from.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  batchClosestDistances,
  findBestPair,
  findTopMidpoints,
  getDistance,
  getMidpoint,
  setGeoBackend,
  type CombinationResult,
  type Coordinate,
  type TargetMode,
} from '@tpg-kit/geo';
import { init, isWasmReady, wasmKernels } from './index';
import { DISTANCE_REL, MIDPOINT_KM, TIE_KM, chordSq, geoWasmBytes, randomPoint, randomPoints, rng, withinRankBand } from './equivalence.test-utils';

const js = <T>(f: () => T): T => {
  setGeoBackend(null);
  return f();
};
const wasm = <T>(f: () => T): T => {
  setGeoBackend({ wasm: wasmKernels });
  try {
    return f();
  } finally {
    setGeoBackend(null);
  }
};
const relClose = (a: number, b: number) => Math.abs(a - b) <= DISTANCE_REL * Math.max(Math.abs(a), Math.abs(b)) + 1e-9;

beforeAll(async () => {
  // geo's JS fallbacks announce themselves on every call.
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  expect(await init(geoWasmBytes())).toBe(true);
  expect(isWasmReady()).toBe(true);
});
afterEach(() => setGeoBackend(null));

describe('the WASM kernels answer through geo once installed', () => {
  it('getDistance is the WASM haversine, not turf', () => {
    const a = { lat: 48.85, lng: 2.35 };
    const b = { lat: 41.9, lng: 12.5 };
    const viaWasm = wasm(() => getDistance(a, b));
    expect(viaWasm).toBe(wasmKernels.distance(a, b));
    expect(viaWasm).not.toBe(js(() => getDistance(a, b)));
  });
});

describe('getDistance', () => {
  it('agrees with turf to the radius difference (6371.0 vs 6371.0088 km)', () => {
    const r = rng(1);
    for (let i = 0; i < 2000; i++) {
      const a = randomPoint(r);
      const b = randomPoint(r);
      const j = js(() => getDistance(a, b));
      const w = wasm(() => getDistance(a, b));
      expect(relClose(w, j)).toBe(true);
      expect(w).toBeLessThanOrEqual(j); // the smaller radius, every time
    }
  });
});

describe('getMidpoint', () => {
  it('is the same great-circle midpoint', () => {
    const r = rng(2);
    for (let i = 0; i < 2000; i++) {
      const a = randomPoint(r);
      const b = randomPoint(r);
      if (js(() => getDistance(a, b)) > 19_900) continue; // near-antipodal: the midpoint is undefined
      const j = js(() => getMidpoint(a, b));
      const w = wasm(() => getMidpoint(a, b));
      expect(js(() => getDistance(j, w))).toBeLessThanOrEqual(MIDPOINT_KM);
    }
  });
});

describe('findBestPair', () => {
  for (const minKm of [0, 800]) {
    it(`picks the best pair, or one the fast_inv_sqrt ranking can't tell from it (min ${minKm} km)`, () => {
      const r = rng(3 + minKm);
      for (let k = 0; k < 40; k++) {
        const A = randomPoints(r, 30);
        const B = randomPoints(r, 30);
        const t = randomPoint(r);
        const j = js(() => findBestPair(A, B, t, minKm));
        const w = wasm(() => findBestPair(A, B, t, minKm));
        expect(j).not.toBeNull();
        expect(w).not.toBeNull();
        if (!j || !w) continue;
        // The pair is one of the inputs, and honours the minimum distance.
        expect(A).toContain(w.pointA);
        expect(B).toContain(w.pointB);
        expect(js(() => getDistance(w.pointA, w.pointB))).toBeGreaterThanOrEqual(minKm - 0.01);
        // Its midpoint and distances are what geo computes for that pair.
        expect(js(() => getDistance(w.midpoint, getMidpoint(w.pointA, w.pointB)))).toBeLessThanOrEqual(MIDPOINT_KM);
        const trueKm = js(() => getDistance(w.midpoint, t));
        expect(relClose(w.distanceToTarget!, trueKm)).toBe(true);
        expect(
          relClose(
            w.distanceAB,
            js(() => getDistance(w.pointA, w.pointB)),
          ),
        ).toBe(true);
        // And it's the best pair, up to the ranking's band.
        expect(withinRankBand(chordSq(trueKm), chordSq(j.distanceToTarget!))).toBe(true);
      }
    });
  }
});

describe('findTopMidpoints', () => {
  const pairOf = (c: CombinationResult) => `${JSON.stringify(c.pointA)}|${JSON.stringify(c.pointB)}`;

  for (const [label, limit, minKm] of [
    ['the threshold path', 10, 0],
    ['the threshold path, with a minimum distance', 50, 500],
    ['the bulk path (limit >= pairs / 5)', 200, 0],
  ] as const) {
    it(`ranks the same pairs as geo: ${label}`, () => {
      const r = rng(10 + limit + minKm);
      for (let k = 0; k < 10; k++) {
        const A = randomPoints(r, 25);
        const B = randomPoints(r, 30);
        const t = randomPoint(r);
        const j = js(() => findTopMidpoints(A, B, t, limit, minKm));
        const w = wasm(() => findTopMidpoints(A, B, t, limit, minKm));
        expect(w).toHaveLength(j.length);
        for (let i = 0; i < j.length; i++) {
          expect(relClose(w[i].distanceToTarget!, j[i].distanceToTarget!)).toBe(true);
          expect(relClose(w[i].distanceAB, j[i].distanceAB)).toBe(true);
          expect(js(() => getDistance(w[i].midpoint, j[i].midpoint))).toBeLessThanOrEqual(MIDPOINT_KM);
          // The same pair at each rank, unless it's tied with a neighbour (the last rank's
          // neighbour below isn't returned, so it's left out).
          const gapBefore = i === 0 ? Infinity : j[i].distanceToTarget! - j[i - 1].distanceToTarget!;
          const gapAfter = i === j.length - 1 ? 0 : j[i + 1].distanceToTarget! - j[i].distanceToTarget!;
          if (gapBefore > TIE_KM && gapAfter > TIE_KM) expect(pairOf(w[i])).toBe(pairOf(j[i]));
        }
      }
    });
  }
});

describe('batchClosestDistances', () => {
  const targetsFor = (r: () => number, mode: TargetMode) => {
    const targets = Array.from({ length: 4 }, (_, i) => ({
      coord: randomPoint(r),
      lineEnd: mode === 'line' && i !== 3 ? randomPoint(r) : null, // one line target has no end: a point
    }));
    // A meridian segment: very vertical lines are the case e3237cb fixed in both paths.
    const c = targets[0].coord;
    if (mode === 'line') targets[0].lineEnd = { lat: c.lat > 40 ? c.lat - 40 : c.lat + 40, lng: c.lng };
    return targets;
  };

  for (const mode of ['point', 'line', 'circle'] as const) {
    it(`matches geo for ${mode} targets`, () => {
      const r = rng(100 + mode.length);
      for (let k = 0; k < 10; k++) {
        const points: Coordinate[] = randomPoints(r, 300);
        const targets = targetsFor(r, mode);
        const j = js(() => batchClosestDistances(points, targets, mode, 300));
        const w = wasm(() => batchClosestDistances(points, targets, mode, 300));
        expect(w).toHaveLength(points.length);
        for (let i = 0; i < points.length; i++) {
          expect(w[i].matchedIndex).toBe(j[i].matchedIndex);
          if (mode === 'circle') {
            // |d - r| keeps the radius difference in km, not relatively: at most 20,000 km x 1.4e-6.
            expect(Math.abs(w[i].distance - j[i].distance)).toBeLessThanOrEqual(0.05);
          } else {
            expect(relClose(w[i].distance, j[i].distance)).toBe(true);
          }
        }
      }
    });
  }
});
