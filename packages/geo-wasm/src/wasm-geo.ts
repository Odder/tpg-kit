import { createReadable, type Readable } from '@tpg-kit/base';
import type { Coordinate, Point, CombinationResult, WasmVoronoiCell } from '@tpg-kit/geo';
import { startTimer, logBatch } from '@tpg-kit/base';
import type { InitInput } from './wasm/geo_wasm';

// Dynamic import for WASM module
let wasmModule: typeof import('./wasm/geo_wasm') | null = null;
let initPromise: Promise<void> | null = null;
let threadPoolReady = false;

const wasmReadySignal = createReadable(false);

/**
 * Reactive WASM availability — flips to true once initWasm() completes.
 * Follow it where a value should recompute when the module loads (fromReadable(wasmReady) in
 * Solid); isWasmReady() is the non-reactive equivalent.
 */
export const wasmReady: Readable<boolean> = wasmReadySignal;

/**
 * Initialize the WASM module (lazy loading)
 * Also initializes the rayon thread pool for parallel computation, when the app asks for
 * `threads` and SharedArrayBuffer is available (D35).
 *
 * `source` is the .wasm as a URL, a Response or bytes; without one the generated loader fetches
 * geo_wasm_bg.wasm next to itself.
 */
export async function initWasm(source?: InitInput, options: { threads?: number } = {}): Promise<boolean> {
  if (wasmModule) return true;

  if (!initPromise) {
    initPromise = (async () => {
      const timer = startTimer('WASM', 'initWasm');
      try {
        const wasm = await import('./wasm/geo_wasm');
        await wasm.default({ module_or_path: source });
        wasmModule = wasm;
        // Ready before the pool below is up: a kernel called meanwhile pins rayon to one thread (a known race).
        wasmReadySignal.set(true);

        // Try to initialize rayon thread pool (requires SharedArrayBuffer / COOP+COEP headers)
        // The app passes `threads` (it used to be navigator.hardwareConcurrency || 4); none, no pool.
        const numThreads = options.threads ?? 0;
        if (numThreads > 0) {
          try {
            await wasm.initThreadPool(numThreads);
            threadPoolReady = true;
            const activeThreads = wasm.get_thread_count();
            timer.stop({ status: 'success', threads: activeThreads });
            console.log(`[WASM] Thread pool initialized: ${activeThreads} threads (hardware concurrency: ${numThreads})`);
          } catch (threadError) {
            threadPoolReady = false;
            timer.stop({ status: 'success_no_threads' });
            console.warn('[WASM] Thread pool not available, running single-threaded. Enable COOP/COEP headers for multithreading.', threadError);
          }
        } else {
          timer.stop({ status: 'success_no_threads' });
        }
      } catch (error) {
        timer.stop({ status: 'failed' });
        console.error('[WASM] Failed to initialize:', error);
        throw error;
      }
    })();
  }

  await initPromise;
  return wasmModule !== null;
}

/**
 * Check if the rayon thread pool is active (multithreading enabled)
 */
export function isThreadPoolReady(): boolean {
  return threadPoolReady;
}

/**
 * Check if WASM is available
 */
export function isWasmReady(): boolean {
  return wasmModule !== null;
}

/**
 * Convert points array to flat Float64Array for WASM
 */
function pointsToFlat(points: (Coordinate | Point)[], operationName?: string): Float64Array {
  const timer = startTimer('WASM', 'pointsToFlat');
  const flat = new Float64Array(points.length * 2);
  for (let i = 0; i < points.length; i++) {
    flat[i * 2] = points[i].lat;
    flat[i * 2 + 1] = points[i].lng;
  }
  timer.stop({ points: points.length, bytes: flat.byteLength, for: operationName });
  return flat;
}

/**
 * Calculate haversine distance using WASM
 */
export function wasmDistance(a: Coordinate, b: Coordinate): number {
  if (!wasmModule) {
    throw new Error('WASM not initialized');
  }
  return wasmModule.haversine_distance(a.lat, a.lng, b.lat, b.lng);
}

/**
 * Calculate geodesic midpoint using WASM
 */
export function wasmMidpoint(a: Coordinate, b: Coordinate): Coordinate {
  if (!wasmModule) {
    throw new Error('WASM not initialized');
  }
  const result = wasmModule.geodesic_midpoint(a.lat, a.lng, b.lat, b.lng);
  return { lat: result[0], lng: result[1] };
}

/**
 * Find the best midpoint pair for a target location using WASM
 * Much faster than JS for large point lists
 */
export function wasmFindBestPair(
  pointsA: (Coordinate | Point)[],
  pointsB: (Coordinate | Point)[],
  target: Coordinate,
  minDistanceKm: number = 0,
): CombinationResult | null {
  if (!wasmModule) {
    throw new Error('WASM not initialized');
  }

  const timer = startTimer('WASM', 'findBestPair');
  const combinations = pointsA.length * pointsB.length;

  const flatA = pointsToFlat(pointsA, 'findBestPair:A');
  const flatB = pointsToFlat(pointsB, 'findBestPair:B');

  const wasmTimer = startTimer('WASM', 'findBestPair:exec');
  const result = wasmModule.find_best_pair(flatA, flatB, target.lat, target.lng, minDistanceKm);
  wasmTimer.stop({ combinations });

  if (result.length === 0) {
    timer.stop({ pointsA: pointsA.length, pointsB: pointsB.length, combinations, found: false });
    return null;
  }

  const [midLat, midLng, distToTarget, idxA, idxB, distAB] = result;

  timer.stop({ pointsA: pointsA.length, pointsB: pointsB.length, combinations, found: true });

  return {
    pointA: pointsA[idxA],
    pointB: pointsB[idxB],
    midpoint: { lat: midLat, lng: midLng },
    distanceToTarget: distToTarget,
    distanceAB: distAB,
  };
}

/**
 * Find top N midpoints sorted by distance to target using WASM
 */
export function wasmFindTopMidpoints(
  pointsA: (Coordinate | Point)[],
  pointsB: (Coordinate | Point)[],
  target: Coordinate,
  limit: number,
  minDistanceKm: number = 0,
): CombinationResult[] {
  if (!wasmModule) {
    throw new Error('WASM not initialized');
  }

  const timer = startTimer('WASM', 'findTopMidpoints');
  const combinations = pointsA.length * pointsB.length;

  const flatA = pointsToFlat(pointsA, 'findTopMidpoints:A');
  const flatB = pointsToFlat(pointsB, 'findTopMidpoints:B');

  const wasmTimer = startTimer('WASM', 'findTopMidpoints:exec');
  const result = wasmModule.find_top_midpoints(flatA, flatB, target.lat, target.lng, limit, minDistanceKm);
  wasmTimer.stop({ combinations, limit });

  const parseTimer = startTimer('WASM', 'findTopMidpoints:parse');
  const results: CombinationResult[] = [];
  // Each result is 6 floats: [mid_lat, mid_lng, dist_to_target, idx_a, idx_b, dist_ab]
  for (let i = 0; i < result.length; i += 6) {
    results.push({
      pointA: pointsA[result[i + 3]],
      pointB: pointsB[result[i + 4]],
      midpoint: { lat: result[i], lng: result[i + 1] },
      distanceToTarget: result[i + 2],
      distanceAB: result[i + 5],
    });
  }
  parseTimer.stop({ resultsCount: results.length });

  timer.stop({ pointsA: pointsA.length, pointsB: pointsB.length, combinations, limit, returned: results.length });

  return results;
}

/**
 * Compute all midpoints between two point lists using WASM
 * Returns array of results without target distance (for use with Voronoi, etc.)
 */
export function wasmComputeAllMidpoints(pointsA: (Coordinate | Point)[], pointsB: (Coordinate | Point)[]): CombinationResult[] {
  if (!wasmModule) {
    throw new Error('WASM not initialized');
  }

  const timer = startTimer('WASM', 'computeAllMidpoints');
  const combinations = pointsA.length * pointsB.length;

  const flatA = pointsToFlat(pointsA, 'computeAllMidpoints:A');
  const flatB = pointsToFlat(pointsB, 'computeAllMidpoints:B');

  const wasmTimer = startTimer('WASM', 'computeAllMidpoints:exec');
  const result = wasmModule.compute_all_midpoints(flatA, flatB);
  wasmTimer.stop({ combinations });

  const parseTimer = startTimer('WASM', 'computeAllMidpoints:parse');
  const results: CombinationResult[] = [];
  // Each result is 5 floats: [mid_lat, mid_lng, idx_a, idx_b, dist_ab]
  for (let i = 0; i < result.length; i += 5) {
    results.push({
      pointA: pointsA[result[i + 2]],
      pointB: pointsB[result[i + 3]],
      midpoint: { lat: result[i], lng: result[i + 1] },
      distanceAB: result[i + 4],
    });
  }
  parseTimer.stop({ resultsCount: results.length });

  logBatch('computeAllMidpoints:objectCreation', results.length, parseTimer.elapsed());
  timer.stop({ pointsA: pointsA.length, pointsB: pointsB.length, combinations, returned: results.length });

  return results;
}

/**
 * Lazy view over raw WASM midpoint data - avoids creating millions of JS objects
 * Data is kept as Float64Array and only converted to objects on-demand
 */
export class MidpointDataView {
  private data: Float64Array;
  private pointsA: (Coordinate | Point)[];
  private pointsB: (Coordinate | Point)[];
  readonly length: number;

  constructor(data: Float64Array, pointsA: (Coordinate | Point)[], pointsB: (Coordinate | Point)[]) {
    this.data = data;
    this.pointsA = pointsA;
    this.pointsB = pointsB;
    this.length = data.length / 5;
  }

  /** Get midpoint coordinates at index (fast - no object creation) */
  getMidpoint(index: number): Coordinate {
    const offset = index * 5;
    return { lat: this.data[offset], lng: this.data[offset + 1] };
  }

  /** Get distanceAB at index */
  getDistanceAB(index: number): number {
    return this.data[index * 5 + 4];
  }

  /** Get full result at index (creates object - use sparingly) */
  getResult(index: number): CombinationResult {
    const offset = index * 5;
    return {
      pointA: this.pointsA[this.data[offset + 2]],
      pointB: this.pointsB[this.data[offset + 3]],
      midpoint: { lat: this.data[offset], lng: this.data[offset + 1] },
      distanceAB: this.data[offset + 4],
    };
  }

  /** Get all midpoint coordinates as array (for rendering) */
  getAllMidpoints(): Coordinate[] {
    const result: Coordinate[] = new Array(this.length);
    for (let i = 0; i < this.length; i++) {
      const offset = i * 5;
      result[i] = { lat: this.data[offset], lng: this.data[offset + 1] };
    }
    return result;
  }

  /** Map function for compatibility with existing code */
  map<T>(fn: (result: CombinationResult, index: number) => T): T[] {
    const results: T[] = new Array(this.length);
    for (let i = 0; i < this.length; i++) {
      results[i] = fn(this.getResult(i), i);
    }
    return results;
  }

  /** Slice to get a subset as array of CombinationResults */
  slice(start: number, end?: number): CombinationResult[] {
    const actualEnd = end ?? this.length;
    const results: CombinationResult[] = [];
    for (let i = start; i < actualEnd && i < this.length; i++) {
      results.push(this.getResult(i));
    }
    return results;
  }
}

/**
 * Compute all midpoints using WASM - returns lazy view (FAST)
 * Use this for large datasets where you don't need all results as objects
 */
export function wasmComputeAllMidpointsFast(pointsA: (Coordinate | Point)[], pointsB: (Coordinate | Point)[]): MidpointDataView {
  if (!wasmModule) {
    throw new Error('WASM not initialized');
  }

  const timer = startTimer('WASM', 'computeAllMidpointsFast');
  const combinations = pointsA.length * pointsB.length;

  const flatA = pointsToFlat(pointsA, 'computeAllMidpointsFast:A');
  const flatB = pointsToFlat(pointsB, 'computeAllMidpointsFast:B');

  const wasmTimer = startTimer('WASM', 'computeAllMidpointsFast:exec');
  const result = wasmModule.compute_all_midpoints(flatA, flatB);
  wasmTimer.stop({ combinations, bytes: result.byteLength });

  timer.stop({ pointsA: pointsA.length, pointsB: pointsB.length, combinations, bytes: result.byteLength });

  return new MidpointDataView(result, pointsA, pointsB);
}

// ============================================================================
// Contour Generation + Polygon Union
// ============================================================================

interface WasmContourFeature {
  coords: [number, number][];
  holes: [number, number][][];
  threshold: number;
  color: string;
  label: string;
  closed: boolean;
}

/**
 * Generate merged contour lines for multiple sources using WASM.
 * Performs contour generation (ECEF doubling-map) and polygon union
 * (geo::BooleanOps) entirely in Rust, with rayon parallelization.
 */
export function wasmGenerateMergedContours(
  sources: (Coordinate | Point)[],
  target: Coordinate,
  thresholds: number[],
  numPoints: number,
): GeoJSON.FeatureCollection | null {
  if (!wasmModule) return null;

  const timer = startTimer('WASM', 'generateMergedContours');

  const flatSources = pointsToFlat(sources, 'generateMergedContours:sources');
  const flatThresholds = new Float64Array(thresholds);

  const wasmTimer = startTimer('WASM', 'generateMergedContours:exec');
  const result = wasmModule.generate_merged_contours(flatSources, target.lat, target.lng, flatThresholds, numPoints);
  wasmTimer.stop({ sources: sources.length, thresholds: thresholds.length, numPoints });

  if (!result || !Array.isArray(result)) {
    timer.stop({ status: 'no_results' });
    return null;
  }

  const features: GeoJSON.Feature[] = [];
  for (const feat of result as WasmContourFeature[]) {
    const props = {
      threshold: feat.threshold,
      color: feat.color,
      label: feat.label,
    };

    // Emit a LineString for the outline/labels
    features.push({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: feat.coords },
      properties: props,
    });

    // Emit a Polygon for the fill (with holes if any)
    if (feat.closed && feat.coords.length >= 4) {
      const rings: [number, number][][] = [feat.coords];
      if (feat.holes) {
        for (const hole of feat.holes) {
          if (hole.length >= 4) rings.push(hole);
        }
      }
      features.push({
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: rings },
        properties: props,
      });
    }
  }

  timer.stop({ sources: sources.length, thresholds: thresholds.length, features: features.length });

  return { type: 'FeatureCollection', features };
}

// ============================================================================
// Spherical Voronoi
// ============================================================================

// The cell's shape lives in @tpg-kit/geo, next to voronoi-render, its reader.
export type { WasmVoronoiCell };

/**
 * Compute spherical Voronoi diagram using WASM.
 * Returns flat Float64Array from WASM, parsed into WasmVoronoiCell[] on JS side.
 */
export function wasmComputeVoronoi(points: Array<{ lat: number; lng: number; setId: number }>): WasmVoronoiCell[] | null {
  if (!wasmModule) return null;

  const timer = startTimer('WASM', 'computeVoronoi');

  // Pack into flat array [lat, lng, setId, ...]
  const flat = new Float64Array(points.length * 3);
  for (let i = 0; i < points.length; i++) {
    flat[i * 3] = points[i].lat;
    flat[i * 3 + 1] = points[i].lng;
    flat[i * 3 + 2] = points[i].setId;
  }

  const wasmTimer = startTimer('WASM', 'computeVoronoi:exec');
  const rawResult = wasmModule.compute_voronoi(flat);
  wasmTimer.stop({ points: points.length });

  if (!rawResult || rawResult.length === 0) {
    timer.stop({ status: 'no_results' });
    return null;
  }

  // Parse flat Float64Array into WasmVoronoiCell[]
  // Format: [num_cells, point_index, set_id, color_index, num_coords, lng0, lat0, ..., num_neighbors, n0, ...]
  const parseTimer = startTimer('WASM', 'computeVoronoi:parse');
  const data: Float64Array = rawResult;
  const numCells = data[0] | 0;
  const cells: WasmVoronoiCell[] = new Array(numCells);
  let offset = 1;

  for (let i = 0; i < numCells; i++) {
    const point_index = data[offset++] | 0;
    const set_id = data[offset++] | 0;
    const color_index = data[offset++] | 0;

    const numCoords = data[offset++] | 0;
    const coords: [number, number][] = new Array(numCoords);
    for (let c = 0; c < numCoords; c++) {
      coords[c] = [data[offset++], data[offset++]];
    }

    const numNeighbors = data[offset++] | 0;
    const neighbors: number[] = new Array(numNeighbors);
    for (let j = 0; j < numNeighbors; j++) {
      neighbors[j] = data[offset++] | 0;
    }

    cells[i] = { set_id, point_index, color_index, coords, neighbors };
  }
  parseTimer.stop({ cells: numCells });

  timer.stop({ points: points.length, cells: numCells });
  return cells;
}

// ============================================================================
// CSV Parsing
// ============================================================================

/**
 * Parse a CSV file using WASM byte-level parser.
 * Passes the raw file bytes to Rust — no TextDecoder, no string split, no GC pauses.
 * Returns Point[] with lat/lng and default radius.
 */
export async function wasmParseCSVBytes(file: File, defaultRadius = 10): Promise<Point[]> {
  if (!wasmModule) {
    throw new Error('WASM not initialized');
  }

  const timer = startTimer('WASM', 'parseCSVBytes');

  const bufferTimer = startTimer('WASM', 'parseCSVBytes:readBuffer');
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  bufferTimer.stop({ bytes: bytes.byteLength });

  const wasmTimer = startTimer('WASM', 'parseCSVBytes:exec');
  const result = wasmModule.parse_csv_bytes(bytes);
  wasmTimer.stop({ resultLength: result.length });

  const parseTimer = startTimer('WASM', 'parseCSVBytes:toPoints');
  const points: Point[] = new Array(result.length / 2);
  for (let i = 0; i < result.length; i += 2) {
    points[i / 2] = { lat: result[i], lng: result[i + 1], radius: defaultRadius };
  }
  parseTimer.stop({ points: points.length });

  timer.stop({ fileSize: file.size, points: points.length });

  return points;
}

// ============================================================================
// Closest Distance (batch)
// ============================================================================

/**
 * Batch closest-distance computation using WASM.
 * Processes all points against all targets in one call, with support for point/line/circle modes.
 * Returns null if WASM is not available.
 */
export function wasmFindClosestDistances(
  points: Coordinate[],
  targets: { coord: Coordinate; lineEnd?: Coordinate | null }[],
  mode: 'point' | 'line' | 'circle',
  circleRadius: number,
): { distances: Float64Array; matchedIndices: Float64Array } | null {
  if (!wasmModule) return null;

  const timer = startTimer('WASM', 'findClosestDistances');

  // Flatten points
  const flatPoints = pointsToFlat(points, 'findClosestDistances:points');

  // Flatten targets
  const flatTargets = new Float64Array(targets.length * 2);
  const flatLineEnds = new Float64Array(targets.length * 2);
  for (let i = 0; i < targets.length; i++) {
    flatTargets[i * 2] = targets[i].coord.lat;
    flatTargets[i * 2 + 1] = targets[i].coord.lng;
    const le = targets[i].lineEnd;
    if (le) {
      flatLineEnds[i * 2] = le.lat;
      flatLineEnds[i * 2 + 1] = le.lng;
    } else {
      flatLineEnds[i * 2] = NaN;
      flatLineEnds[i * 2 + 1] = NaN;
    }
  }

  const modeNum = mode === 'line' ? 1 : mode === 'circle' ? 2 : 0;

  const wasmTimer = startTimer('WASM', 'findClosestDistances:exec');
  const result = wasmModule.find_closest_distances(flatPoints, flatTargets, flatLineEnds, modeNum, circleRadius || 0);
  wasmTimer.stop({ points: points.length, targets: targets.length, mode });

  // Parse flat output: [dist0, idx0, dist1, idx1, ...]
  const distances = new Float64Array(points.length);
  const matchedIndices = new Float64Array(points.length);
  for (let i = 0; i < points.length; i++) {
    distances[i] = result[i * 2];
    matchedIndices[i] = result[i * 2 + 1];
  }

  timer.stop({ points: points.length, targets: targets.length, mode });

  return { distances, matchedIndices };
}

// ============================================================================
// Group-mode strategy (wasm/src/strategy.rs)
// ============================================================================

type GeneratedModule = typeof import('./wasm/geo_wasm');

/**
 * The strategy kernel, passed straight through: same arguments and result as the generated
 * compute_strategy. It blocks the calling thread while it runs, so call it from a Worker.
 */
export function wasmComputeStrategy(...args: Parameters<GeneratedModule['compute_strategy']>): ReturnType<GeneratedModule['compute_strategy']> {
  if (!wasmModule) {
    throw new Error('WASM not initialized');
  }
  return wasmModule.compute_strategy(...args);
}

/** The number of threads in the rayon pool (1 without one). */
export function wasmThreadCount(): ReturnType<GeneratedModule['get_thread_count']> {
  if (!wasmModule) {
    throw new Error('WASM not initialized');
  }
  return wasmModule.get_thread_count();
}
