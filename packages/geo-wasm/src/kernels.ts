// The kernels @tpg-kit/geo's capability slot takes (D31). Install them once with
// setGeoBackend({ wasm: wasmKernels, delusional: delusionalKernels, … }): geo asks for a kernel
// only while its isReady() says so, so they can go in before init() has resolved, and geo's
// calculations take over from plain JS the moment the module is ready.
import type { DelusionalKernels, WasmKernels } from '@tpg-kit/geo';
import { delusionalFindTopMidpoints, isDelusionalReady } from './delusional-geo';
import { delusionalBatchClosestDistances, isPointProximityReady } from './delusional-point-proximity';
import { isWasmReady, wasmDistance, wasmFindBestPair, wasmFindClosestDistances, wasmFindTopMidpoints, wasmMidpoint } from './wasm-geo';

/** The geo-wasm kernels, for setGeoBackend({ wasm }). */
export const wasmKernels: WasmKernels = {
  isReady: isWasmReady,
  distance: wasmDistance,
  midpoint: wasmMidpoint,
  findBestPair: wasmFindBestPair,
  findTopMidpoints: wasmFindTopMidpoints,
  findClosestDistances: wasmFindClosestDistances,
};

/** The Delusional kernels, for setGeoBackend({ delusional }). */
export const delusionalKernels: DelusionalKernels = {
  isMidpointReady: isDelusionalReady,
  findTopMidpoints: delusionalFindTopMidpoints,
  isPointProximityReady,
  batchClosestDistances: delusionalBatchClosestDistances,
};
