import { createReadable, type Readable } from '@tpg-kit/base';
import type { Coordinate } from '@tpg-kit/geo';
import { startTimer } from '@tpg-kit/base';
import type { InitInput } from '@delusional/point-proximity';

let wasmModule: typeof import('@delusional/point-proximity') | null = null;
let initPromise: Promise<void> | null = null;

const pointProximityReadySignal = createReadable(false);

/**
 * Initialize the Delusional Point Proximity WASM module (lazy loading).
 * Also initializes its rayon thread pool, when the app asks for `threads` (D35).
 *
 * `source` is the .wasm as a URL, a Response or bytes (the app passes its bundler's URL for
 * delusional_geo_point_proximity_bg.wasm); without one the package's loader fetches it next to
 * itself.
 */
export async function initPointProximity(source?: InitInput, options: { threads?: number } = {}): Promise<boolean> {
  if (wasmModule) return true;

  if (!initPromise) {
    initPromise = (async () => {
      const timer = startTimer('DELUSIONAL', 'point-proximity:init');
      try {
        const wasm = await import('@delusional/point-proximity');
        await wasm.default({ module_or_path: source });
        wasmModule = wasm;

        // The app passes `threads` (it used to be navigator.hardwareConcurrency || 4); none, no pool.
        const numThreads = options.threads ?? 0;
        if (numThreads > 0) {
          try {
            await wasm.initThreadPool(numThreads);
            timer.stop({ status: 'success', threads: numThreads });
            console.log(`[DELUSIONAL:PP] Thread pool initialized: ${numThreads} threads`);
          } catch {
            timer.stop({ status: 'success_no_threads' });
            console.warn('[DELUSIONAL:PP] Thread pool not available, running single-threaded.');
          }
        } else {
          timer.stop({ status: 'success_no_threads' });
        }

        pointProximityReadySignal.set(true);
      } catch (error) {
        initPromise = null; // Allow retry on failure
        timer.stop({ status: 'failed' });
        console.error('[DELUSIONAL:PP] Failed to initialize:', error);
        throw error;
      }
    })();
  }

  await initPromise;
  return wasmModule !== null;
}

/** Reactive: whether the Delusional Point Proximity WASM module is ready. */
export const pointProximityReady: Readable<boolean> = pointProximityReadySignal;

/** Whether the Delusional Point Proximity WASM module is ready (the non-reactive read). */
export const isPointProximityReady = (): boolean => pointProximityReadySignal.get();

/**
 * Flatten coordinates to [lat, lng, lat, lng, ...] Float64Array.
 */
function coordsToFlat(coords: Coordinate[]): Float64Array {
  const flat = new Float64Array(coords.length * 2);
  for (let i = 0; i < coords.length; i++) {
    flat[i * 2] = coords[i].lat;
    flat[i * 2 + 1] = coords[i].lng;
  }
  return flat;
}

/**
 * Batch closest-distance computation using Delusional Point Proximity WASM.
 *
 * For each point, computes distance to all targets (point or line mode)
 * and returns the minimum distance + matched target index.
 *
 * Circle mode is handled by computing point-mode distances and adjusting
 * by the circle radius (same as the JS fallback approach).
 */
export function delusionalBatchClosestDistances(
  points: Coordinate[],
  targets: { coord: Coordinate; lineEnd?: Coordinate | null }[],
  mode: 'point' | 'line' | 'circle',
  circleRadius: number,
): { distances: Float64Array; matchedIndices: Float64Array } | null {
  if (!wasmModule) return null;

  const timer = startTimer('DELUSIONAL', 'batchClosestDistances');
  const flatPoints = coordsToFlat(points);

  const distances = new Float64Array(points.length);
  const matchedIndices = new Float64Array(points.length);
  distances.fill(Infinity);

  for (let t = 0; t < targets.length; t++) {
    const target = targets[t];
    let targetDists: Float64Array;

    if (mode === 'line' && target.lineEnd) {
      targetDists = wasmModule.compute_all_distances_to_line(flatPoints, target.coord.lat, target.coord.lng, target.lineEnd.lat, target.lineEnd.lng);
    } else {
      targetDists = wasmModule.compute_all_distances(flatPoints, target.coord.lat, target.coord.lng);
      if (mode === 'circle' && circleRadius > 0) {
        for (let i = 0; i < targetDists.length; i++) {
          targetDists[i] = Math.abs(targetDists[i] - circleRadius);
        }
      }
    }

    // Keep minimum distance per point
    for (let i = 0; i < points.length; i++) {
      if (targetDists[i] < distances[i]) {
        distances[i] = targetDists[i];
        matchedIndices[i] = t;
      }
    }
  }

  timer.stop({ points: points.length, targets: targets.length, mode, backend: 'delusional' });
  return { distances, matchedIndices };
}
