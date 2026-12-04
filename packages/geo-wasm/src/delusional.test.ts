// The Delusional kernels (two npm packages with their own WASM) against geo's plain-JS path, the
// same way equivalence.test.ts checks geo-wasm's: installed with setGeoBackend({ delusional,
// computeBackend: () => 'delusional' }), single-threaded, from bytes.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { batchClosestDistances, findTopMidpointsAsync, getDistance, setGeoBackend, type CombinationResult, type TargetMode } from '@tpg-kit/geo';
import {
  delusionalKernels,
  delusionalMidpointReady,
  initDelusional,
  initPointProximity,
  isDelusionalReady,
  isPointProximityReady,
  pointProximityReady,
} from './index';
import { DISTANCE_REL, MIDPOINT_KM, TIE_KM, delusionalBytes, randomPoint, randomPoints, rng } from './equivalence.test-utils';

const js = <T>(f: () => T): T => {
  setGeoBackend(null);
  return f();
};
const delusional = <T>(f: () => T): T => {
  setGeoBackend({ delusional: delusionalKernels, computeBackend: () => 'delusional' });
  try {
    return f();
  } finally {
    setGeoBackend(null);
  }
};
/** The same tolerance as geo-wasm's: their distances, too, differ from turf's only by the radius. */
const close = (a: number, b: number) => Math.abs(a - b) <= DISTANCE_REL * Math.max(Math.abs(a), Math.abs(b)) + 1e-9;
/**
 * Circle targets score |d - r|, and the radius difference stays in d: a distance d differs by at
 * most DISTANCE_REL x d, and d is at most |d - r| + r.
 */
const circleClose = (a: number, b: number, r: number) => Math.abs(a - b) <= DISTANCE_REL * (Math.max(a, b) + r) + 1e-9;

beforeAll(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  expect(isDelusionalReady()).toBe(false);
  expect(isPointProximityReady()).toBe(false);
  const seen: string[] = [];
  delusionalMidpointReady.subscribe((v) => seen.push(`midpoint ${v}`));
  pointProximityReady.subscribe((v) => seen.push(`point ${v}`));
  expect(await initDelusional(delusionalBytes('midpoint-proximity'))).toBe(true);
  expect(await initPointProximity(delusionalBytes('point-proximity'))).toBe(true);
  expect(seen).toEqual(['midpoint true', 'point true']);
});
afterEach(() => setGeoBackend(null));

describe('Delusional midpoint proximity', () => {
  const pairOf = (c: CombinationResult) => `${JSON.stringify(c.pointA)}|${JSON.stringify(c.pointB)}`;

  for (const [limit, minKm, sizes] of [
    [10, 0, [25, 30]],
    [40, 500, [30, 20]], // more A than B: the wrapper swaps them for the index and back
  ] as const) {
    it(`ranks the same pairs as geo (limit ${limit}, min ${minKm} km, ${sizes[0]} x ${sizes[1]})`, async () => {
      const r = rng(200 + limit);
      for (let k = 0; k < 10; k++) {
        const A = randomPoints(r, sizes[0]);
        const B = randomPoints(r, sizes[1]);
        const t = randomPoint(r);
        const j = await js(() => findTopMidpointsAsync(A, B, t, limit, minKm));
        const d = await delusional(() => findTopMidpointsAsync(A, B, t, limit, minKm));
        expect(d).toHaveLength(j.length);
        for (let i = 0; i < j.length; i++) {
          expect(close(d[i].distanceToTarget!, j[i].distanceToTarget!)).toBe(true);
          expect(close(d[i].distanceAB, j[i].distanceAB)).toBe(true);
          expect(js(() => getDistance(d[i].midpoint, j[i].midpoint))).toBeLessThanOrEqual(MIDPOINT_KM);
          const gapBefore = i === 0 ? Infinity : j[i].distanceToTarget! - j[i - 1].distanceToTarget!;
          const gapAfter = i === j.length - 1 ? 0 : j[i + 1].distanceToTarget! - j[i].distanceToTarget!;
          if (gapBefore > TIE_KM && gapAfter > TIE_KM) expect(pairOf(d[i])).toBe(pairOf(j[i]));
        }
      }
    });
  }
});

describe('Delusional point proximity', () => {
  for (const mode of ['point', 'line', 'circle'] as const satisfies readonly TargetMode[]) {
    it(`matches geo's batchClosestDistances for ${mode} targets`, () => {
      const r = rng(300 + mode.length);
      for (let k = 0; k < 10; k++) {
        const points = randomPoints(r, 300);
        const targets = Array.from({ length: 4 }, (_, i) => ({
          coord: randomPoint(r),
          lineEnd: mode === 'line' && i !== 3 ? randomPoint(r) : null,
        }));
        const radius = 300;
        const same = (a: number, b: number) => (mode === 'circle' ? circleClose(a, b, radius) : close(a, b));
        const j = js(() => batchClosestDistances(points, targets, mode, radius));
        const d = delusional(() => batchClosestDistances(points, targets, mode, radius));
        for (let i = 0; i < points.length; i++) {
          expect(same(d[i].distance, j[i].distance)).toBe(true);
          if (d[i].matchedIndex !== j[i].matchedIndex) {
            // Only a near-tie may pick another target, and then it's as close as geo's.
            const other = js(() => batchClosestDistances([points[i]], [targets[d[i].matchedIndex]], mode, radius))[0];
            expect(same(other.distance, j[i].distance)).toBe(true);
          }
        }
      }
    });
  }
});
