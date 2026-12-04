// How the installed backend (D19, D31) dispatches, every predicate pinned here with stub kernels:
// a kernel is used only while it is ready, the compute-backend choice decides between GPU,
// Delusional and the rest, and each fallback is pinned too.
import * as turf from '@turf/turf';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setGeoBackend, type ComputeBackend, type DelusionalKernels, type GpuKernels, type WasmKernels } from './backend';
import {
  batchClosestDistances,
  findBestPair,
  findNearestReflection,
  findTopMidpoints,
  findTopMidpointsAsync,
  getDistance,
  getDistanceToCircle,
  getDistanceToTarget,
  getMidpoint,
} from './calculations';
import type { CombinationResult, Coordinate } from './types';

const a: Coordinate = { lat: 10, lng: 20 };
const b: Coordinate = { lat: -5, lng: 40 };
const target: Coordinate = { lat: 2, lng: 30 };

const turfDistance = (p: Coordinate, q: Coordinate) => turf.distance(turf.point([p.lng, p.lat]), turf.point([q.lng, q.lat]), { units: 'kilometers' });

// A recognisable result per kernel, so a test can tell which path answered.
const WASM_PAIR: CombinationResult = { pointA: a, pointB: b, midpoint: { lat: 1, lng: 1 }, distanceAB: 1, distanceToTarget: 1 };
const WASM_TOP: CombinationResult[] = [{ ...WASM_PAIR, distanceToTarget: 2 }];
const GPU_TOP: CombinationResult[] = [{ ...WASM_PAIR, distanceToTarget: 3 }];
const DELUSIONAL_TOP: CombinationResult[] = [{ ...WASM_PAIR, distanceToTarget: 4 }];

function closest(value: number) {
  return (points: Coordinate[]) => ({
    distances: new Float64Array(points.length).fill(value),
    matchedIndices: new Float64Array(points.length).fill(1),
  });
}

function stubs() {
  const ready = { wasm: true, gpu: true, delusionalMidpoint: true, delusionalProximity: true };
  let choice: ComputeBackend = 'wasm';
  const wasm = {
    isReady: () => ready.wasm,
    distance: vi.fn<WasmKernels['distance']>(() => 1234),
    midpoint: vi.fn<WasmKernels['midpoint']>(() => ({ lat: 7, lng: 8 })),
    findBestPair: vi.fn<WasmKernels['findBestPair']>(() => WASM_PAIR),
    findTopMidpoints: vi.fn<WasmKernels['findTopMidpoints']>(() => WASM_TOP),
    findClosestDistances: vi.fn<WasmKernels['findClosestDistances']>(closest(11)),
  };
  const gpu = {
    isReady: () => ready.gpu,
    findTopMidpoints: vi.fn<GpuKernels['findTopMidpoints']>(async () => GPU_TOP),
  };
  const delusional = {
    isMidpointReady: () => ready.delusionalMidpoint,
    findTopMidpoints: vi.fn<DelusionalKernels['findTopMidpoints']>(() => DELUSIONAL_TOP),
    isPointProximityReady: () => ready.delusionalProximity,
    batchClosestDistances: vi.fn<DelusionalKernels['batchClosestDistances']>(closest(22)),
  };
  setGeoBackend({ computeBackend: () => choice, wasm, gpu, delusional });
  return { ready, wasm, gpu, delusional, choose: (c: ComputeBackend) => (choice = c) };
}

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  setGeoBackend(null);
  warn.mockRestore();
});

describe('nothing installed', () => {
  it('takes the JS paths', async () => {
    expect(getDistance(a, b)).toBe(turfDistance(a, b));
    const mid = turf.midpoint(turf.point([a.lng, a.lat]), turf.point([b.lng, b.lat])).geometry.coordinates;
    expect(getMidpoint(a, b)).toEqual({ lat: mid[1], lng: mid[0] });
    const js = findTopMidpoints([a], [b], target, 1);
    expect(js).toHaveLength(1);
    expect(js[0].distanceToTarget).toBe(turfDistance(getMidpoint(a, b), target));
    expect(await findTopMidpointsAsync([a], [b], target, 1)).toEqual(js);
    expect(findBestPair([a], [b], target)).toEqual(js[0]);
    expect(batchClosestDistances([a], [{ coord: target }], 'point')).toEqual([{ distance: turfDistance(a, target), matchedIndex: 0 }]);
  });

  it('setGeoBackend(null) goes back to plain JS', () => {
    stubs();
    expect(getDistance(a, b)).toBe(1234);
    setGeoBackend(null);
    expect(getDistance(a, b)).toBe(turfDistance(a, b));
  });

  it('a kernel left out of the backend counts as not ready', () => {
    setGeoBackend({ computeBackend: () => 'gpu' });
    expect(getDistance(a, b)).toBe(turfDistance(a, b));
    expect(batchClosestDistances([a], [{ coord: target }], 'point')).toEqual([{ distance: turfDistance(a, target), matchedIndex: 0 }]);
  });
});

describe('WASM: used exactly while it is ready', () => {
  it('getDistance and getMidpoint', () => {
    const s = stubs();
    expect(getDistance(a, b)).toBe(1234);
    expect(s.wasm.distance).toHaveBeenCalledWith(a, b);
    expect(getMidpoint(a, b)).toEqual({ lat: 7, lng: 8 });
    expect(s.wasm.midpoint).toHaveBeenCalledWith(a, b);
    s.ready.wasm = false;
    expect(getDistance(a, b)).toBe(turfDistance(a, b));
    expect(getMidpoint(a, b)).not.toEqual({ lat: 7, lng: 8 });
  });

  it('findBestPair passes minDistanceKm (default 0); JS fallback when not ready', () => {
    const s = stubs();
    expect(findBestPair([a], [b], target)).toBe(WASM_PAIR);
    expect(s.wasm.findBestPair).toHaveBeenLastCalledWith([a], [b], target, 0);
    findBestPair([a], [b], target, 5);
    expect(s.wasm.findBestPair).toHaveBeenLastCalledWith([a], [b], target, 5);
    s.ready.wasm = false;
    expect(findBestPair([a], [b], target)).not.toBe(WASM_PAIR);
    expect(warn).toHaveBeenCalledTimes(1); // the "using JS fallback" warning
  });

  it('findTopMidpoints passes limit and minDistanceKm; JS fallback when not ready', () => {
    const s = stubs();
    expect(findTopMidpoints([a], [b], target, 3)).toBe(WASM_TOP);
    expect(s.wasm.findTopMidpoints).toHaveBeenLastCalledWith([a], [b], target, 3, 0);
    findTopMidpoints([a], [b], target, 3, 9);
    expect(s.wasm.findTopMidpoints).toHaveBeenLastCalledWith([a], [b], target, 3, 9);
    s.ready.wasm = false;
    expect(findTopMidpoints([a], [b], target, 3)).not.toBe(WASM_TOP);
  });

  it('reaches the functions built on getDistance and getMidpoint', () => {
    stubs();
    expect(getDistanceToTarget(a, target, 'point').distance).toBe(1234);
    expect(getDistanceToCircle(a, target, 100).distance).toBe(1134);
    const reflection = { lat: 0, lng: 0, source: b, distance: 1, type: 'good' as const };
    expect(findNearestReflection(a, [reflection], target)?.scoreDistance).toBe(1234);
  });
});

describe('findTopMidpointsAsync follows the compute-backend choice', () => {
  it("defaults to 'wasm' when the app supplies no choice: neither GPU nor Delusional", async () => {
    const s = stubs();
    setGeoBackend({ wasm: s.wasm, gpu: s.gpu, delusional: s.delusional });
    expect(await findTopMidpointsAsync([a], [b], target, 1)).toBe(WASM_TOP);
    expect(s.gpu.findTopMidpoints).not.toHaveBeenCalled();
    expect(s.delusional.findTopMidpoints).not.toHaveBeenCalled();
  });

  it("'gpu' and ready: the GPU kernel, with every argument", async () => {
    const s = stubs();
    s.choose('gpu');
    expect(await findTopMidpointsAsync([a], [b], target, 4, 2)).toBe(GPU_TOP);
    expect(s.gpu.findTopMidpoints).toHaveBeenCalledWith([a], [b], target, 4, 2);
  });

  it("'gpu' but not ready: the synchronous path (WASM here)", async () => {
    const s = stubs();
    s.choose('gpu');
    s.ready.gpu = false;
    expect(await findTopMidpointsAsync([a], [b], target, 1)).toBe(WASM_TOP);
    expect(s.gpu.findTopMidpoints).not.toHaveBeenCalled();
  });

  it("'gpu' and it throws: a warning, then the synchronous path", async () => {
    const s = stubs();
    s.choose('gpu');
    s.gpu.findTopMidpoints.mockRejectedValueOnce(new Error('device lost'));
    expect(await findTopMidpointsAsync([a], [b], target, 1)).toBe(WASM_TOP);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(s.delusional.findTopMidpoints).not.toHaveBeenCalled();
  });

  it("'delusional' and ready: the Delusional kernel; not ready: the synchronous path", async () => {
    const s = stubs();
    s.choose('delusional');
    expect(await findTopMidpointsAsync([a], [b], target, 4, 2)).toBe(DELUSIONAL_TOP);
    expect(s.delusional.findTopMidpoints).toHaveBeenCalledWith([a], [b], target, 4, 2);
    expect(s.gpu.findTopMidpoints).not.toHaveBeenCalled();
    s.ready.delusionalMidpoint = false;
    expect(await findTopMidpointsAsync([a], [b], target, 1)).toBe(WASM_TOP);
  });

  it("'wasm' never uses GPU or Delusional, even when they are ready", async () => {
    const s = stubs();
    expect(await findTopMidpointsAsync([a], [b], target, 1)).toBe(WASM_TOP);
    expect(s.gpu.findTopMidpoints).not.toHaveBeenCalled();
    expect(s.delusional.findTopMidpoints).not.toHaveBeenCalled();
  });
});

describe('batchClosestDistances: Delusional, then WASM, then JS', () => {
  const targets = [{ coord: target }, { coord: b }];
  const js = () => [
    {
      distance: Math.min(turfDistance(a, target), turfDistance(a, b)),
      matchedIndex: turfDistance(a, target) <= turfDistance(a, b) ? 0 : 1,
    },
  ];

  it('empty input answers [] without asking any kernel', () => {
    const s = stubs();
    s.choose('delusional');
    expect(batchClosestDistances([], targets, 'point')).toEqual([]);
    expect(batchClosestDistances([a], [], 'point')).toEqual([]);
    expect(s.delusional.batchClosestDistances).not.toHaveBeenCalled();
    expect(s.wasm.findClosestDistances).not.toHaveBeenCalled();
  });

  it("'delusional' with point proximity ready: Delusional, circleRadius || 0", () => {
    const s = stubs();
    s.choose('delusional');
    expect(batchClosestDistances([a], targets, 'line')).toEqual([{ distance: 22, matchedIndex: 1 }]);
    expect(s.delusional.batchClosestDistances).toHaveBeenLastCalledWith([a], targets, 'line', 0);
    batchClosestDistances([a], targets, 'circle', 50);
    expect(s.delusional.batchClosestDistances).toHaveBeenLastCalledWith([a], targets, 'circle', 50);
    expect(s.wasm.findClosestDistances).not.toHaveBeenCalled();
  });

  it('point proximity is its own readiness, separate from the Delusional midpoints', () => {
    const s = stubs();
    s.choose('delusional');
    s.ready.delusionalProximity = false;
    expect(batchClosestDistances([a], targets, 'point')).toEqual([{ distance: 11, matchedIndex: 1 }]);
    expect(s.delusional.batchClosestDistances).not.toHaveBeenCalled();
  });

  it('a null from Delusional falls through to WASM', () => {
    const s = stubs();
    s.choose('delusional');
    s.delusional.batchClosestDistances.mockReturnValueOnce(null);
    expect(batchClosestDistances([a], targets, 'point')).toEqual([{ distance: 11, matchedIndex: 1 }]);
    expect(s.wasm.findClosestDistances).toHaveBeenLastCalledWith([a], targets, 'point', 0);
  });

  it('not chosen, Delusional is never asked; WASM answers while ready', () => {
    const s = stubs();
    expect(batchClosestDistances([a], targets, 'circle', 50)).toEqual([{ distance: 11, matchedIndex: 1 }]);
    expect(s.wasm.findClosestDistances).toHaveBeenLastCalledWith([a], targets, 'circle', 50);
    expect(s.delusional.batchClosestDistances).not.toHaveBeenCalled();
  });

  it('a null from WASM: the per-point fallback, with its warning (its distances still go through getDistance, so WASM)', () => {
    const s = stubs();
    s.wasm.findClosestDistances.mockReturnValueOnce(null);
    expect(batchClosestDistances([a], targets, 'point')).toEqual([{ distance: 1234, matchedIndex: 0 }]);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('WASM not ready: the JS fallback', () => {
    const s = stubs();
    s.ready.wasm = false;
    expect(batchClosestDistances([a], targets, 'point')).toEqual(js());
    expect(s.wasm.findClosestDistances).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
