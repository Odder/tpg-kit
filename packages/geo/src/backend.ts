// The optional accelerators (D19, D31). This module holds INJECTED CAPABILITIES in a module-level
// slot: kernels the app installs with setGeoBackend() (WASM and Delusional from
// @tpg-kit/geo-wasm, WebGPU from @tpg-kit/geo-gpu). It never reads config itself: the compute
// backend choice is a function the app supplies too (`computeBackend`, default 'wasm').
//
// calculations.ts imports the functions at the bottom under the names it used to import from
// wasm-geo, delusional-*, gpu-* and stores/settings, and asks for a kernel only while that
// kernel's isReady() says so. With nothing installed every calculation takes its plain-JS path,
// which is also what Node and the tests always got.
import type { Coordinate } from '@tpg-kit/base';
import type { CombinationResult, Point, TargetMode } from './types';

/** Which accelerator the user picked (Settings → compute backend). */
export type ComputeBackend = 'wasm' | 'gpu' | 'delusional';

type PointList = (Coordinate | Point)[];
type ClosestTargets = { coord: Coordinate; lineEnd?: Coordinate | null }[];

/** One distance and one matched target index per point (the batch kernels' output). */
export interface ClosestDistances {
  distances: Float64Array;
  matchedIndices: Float64Array;
}

/** The WASM kernels (wasm-geo's isWasmReady, wasmDistance, wasmMidpoint, wasmFind*). */
export interface WasmKernels {
  isReady(): boolean;
  distance(a: Coordinate, b: Coordinate): number;
  midpoint(a: Coordinate, b: Coordinate): Coordinate;
  findBestPair(pointsA: PointList, pointsB: PointList, target: Coordinate, minDistanceKm: number): CombinationResult | null;
  findTopMidpoints(pointsA: PointList, pointsB: PointList, target: Coordinate, limit: number, minDistanceKm: number): CombinationResult[];
  findClosestDistances(points: Coordinate[], targets: ClosestTargets, mode: TargetMode, circleRadius: number): ClosestDistances | null;
}

/** The WebGPU kernels (gpu-geo's isGpuReady, gpu-midpoints' gpuFindTopMidpoints). */
export interface GpuKernels {
  isReady(): boolean;
  findTopMidpoints(pointsA: PointList, pointsB: PointList, target: Coordinate, limit: number, minDistanceKm: number): Promise<CombinationResult[]>;
}

/** The Delusional kernels (delusional-geo and delusional-point-proximity). */
export interface DelusionalKernels {
  isMidpointReady(): boolean;
  findTopMidpoints(pointsA: PointList, pointsB: PointList, target: Coordinate, limit: number, minDistanceKm: number): CombinationResult[];
  isPointProximityReady(): boolean;
  batchClosestDistances(points: Coordinate[], targets: ClosestTargets, mode: TargetMode, circleRadius: number): ClosestDistances | null;
}

/** What the app installs. Every part is optional; a missing kernel is never ready. */
export interface GeoBackend {
  /** The user's pick, asked on every call. Default 'wasm', the settings default. */
  computeBackend?: () => ComputeBackend;
  wasm?: WasmKernels;
  gpu?: GpuKernels;
  delusional?: DelusionalKernels;
}

let installed: GeoBackend = {};

/** Install the accelerators. null goes back to plain JS. */
export function setGeoBackend(backend: GeoBackend | null): void {
  installed = backend ?? {};
}

function missing(name: string): never {
  throw new Error(`[Geo] ${name}: no kernel installed`);
}

// ── The names calculations.ts imports ─────────────────────────────────────────

export const computeBackend = (): ComputeBackend => installed.computeBackend?.() ?? 'wasm';

export const isWasmReady = (): boolean => installed.wasm?.isReady() ?? false;
export const wasmDistance: WasmKernels['distance'] = (a, b) => (installed.wasm ?? missing('wasmDistance')).distance(a, b);
export const wasmMidpoint: WasmKernels['midpoint'] = (a, b) => (installed.wasm ?? missing('wasmMidpoint')).midpoint(a, b);
export const wasmFindBestPair: WasmKernels['findBestPair'] = (pointsA, pointsB, target, minDistanceKm) =>
  (installed.wasm ?? missing('wasmFindBestPair')).findBestPair(pointsA, pointsB, target, minDistanceKm);
export const wasmFindTopMidpoints: WasmKernels['findTopMidpoints'] = (pointsA, pointsB, target, limit, minDistanceKm) =>
  (installed.wasm ?? missing('wasmFindTopMidpoints')).findTopMidpoints(pointsA, pointsB, target, limit, minDistanceKm);
export const wasmFindClosestDistances: WasmKernels['findClosestDistances'] = (points, targets, mode, circleRadius) =>
  installed.wasm ? installed.wasm.findClosestDistances(points, targets, mode, circleRadius) : null;

export const isGpuReady = (): boolean => installed.gpu?.isReady() ?? false;
export const gpuFindTopMidpoints: GpuKernels['findTopMidpoints'] = (pointsA, pointsB, target, limit, minDistanceKm) =>
  (installed.gpu ?? missing('gpuFindTopMidpoints')).findTopMidpoints(pointsA, pointsB, target, limit, minDistanceKm);

export const isDelusionalReady = (): boolean => installed.delusional?.isMidpointReady() ?? false;
export const delusionalFindTopMidpoints: DelusionalKernels['findTopMidpoints'] = (pointsA, pointsB, target, limit, minDistanceKm) =>
  (installed.delusional ?? missing('delusionalFindTopMidpoints')).findTopMidpoints(pointsA, pointsB, target, limit, minDistanceKm);
export const isPointProximityReady = (): boolean => installed.delusional?.isPointProximityReady() ?? false;
export const delusionalBatchClosestDistances: DelusionalKernels['batchClosestDistances'] = (points, targets, mode, circleRadius) =>
  installed.delusional ? installed.delusional.batchClosestDistances(points, targets, mode, circleRadius) : null;
