// @tpg-kit/geo-wasm: the optional Rust accelerator (an adapter, D19). Nothing here loads the
// generated module until init() is called: the wrappers import it lazily, so importing this
// index costs nothing and works anywhere.
export {
  initWasm as init,
  initWasm,
  isThreadPoolReady,
  isWasmReady,
  MidpointDataView,
  wasmComputeAllMidpoints,
  wasmComputeAllMidpointsFast,
  wasmComputeStrategy,
  wasmComputeVoronoi,
  wasmDistance,
  wasmFindBestPair,
  wasmFindClosestDistances,
  wasmFindTopMidpoints,
  wasmGenerateMergedContours,
  wasmMidpoint,
  wasmParseCSVBytes,
  wasmReady,
  wasmThreadCount,
  type WasmVoronoiCell,
} from './wasm-geo';
export type { InitInput } from './wasm/geo_wasm';
export { delusionalFindTopMidpoints, delusionalMidpointReady, initDelusional, isDelusionalReady } from './delusional-geo';
export {
  delusionalBatchClosestDistances,
  initPointProximity,
  isPointProximityReady,
  pointProximityReady,
} from './delusional-point-proximity';
export { delusionalKernels, wasmKernels } from './kernels';
