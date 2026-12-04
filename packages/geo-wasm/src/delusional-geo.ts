import { createReadable, type Readable } from '@tpg-kit/base';
import type { Coordinate, Point, CombinationResult } from '@tpg-kit/geo';
import { startTimer } from '@tpg-kit/base';
import type { InitInput } from '@delusional/midpoint-proximity';

let wasmModule: typeof import('@delusional/midpoint-proximity') | null = null;
let initPromise: Promise<void> | null = null;

const delusionalReady = createReadable(false);

/**
 * Initialize the Delusional WASM module (lazy loading).
 * Also initializes the rayon thread pool for parallel computation, when the app asks for
 * `threads` (D35).
 *
 * `source` is the .wasm as a URL, a Response or bytes (the app passes its bundler's URL for
 * delusional_geo_midpoint_proximity_bg.wasm); without one the package's loader fetches it next
 * to itself.
 */
export async function initDelusional(source?: InitInput, options: { threads?: number } = {}): Promise<boolean> {
  if (wasmModule) return true;

  if (!initPromise) {
    initPromise = (async () => {
      const timer = startTimer('DELUSIONAL', 'init');
      try {
        console.log('[DELUSIONAL] Loading module...');
        const wasm = await import('@delusional/midpoint-proximity');
        console.log('[DELUSIONAL] Module loaded, initializing WASM from:', describeSource(source));
        await wasm.default({ module_or_path: source });
        wasmModule = wasm;

        // The app passes `threads` (it used to be navigator.hardwareConcurrency || 4); none, no pool.
        const numThreads = options.threads ?? 0;
        if (numThreads > 0) {
          try {
            await wasm.initThreadPool(numThreads);
            timer.stop({ status: 'success', threads: numThreads });
            console.log(`[DELUSIONAL] Thread pool initialized: ${numThreads} threads`);
          } catch (threadError) {
            timer.stop({ status: 'success_no_threads' });
            console.warn('[DELUSIONAL] Thread pool not available, running single-threaded.', threadError);
          }
        } else {
          timer.stop({ status: 'success_no_threads' });
        }

        delusionalReady.set(true);
      } catch (error) {
        initPromise = null; // Allow retry on failure
        timer.stop({ status: 'failed' });
        console.error('[DELUSIONAL] Failed to initialize:', error);
        throw error;
      }
    })();
  }

  await initPromise;
  return wasmModule !== null;
}

/**
 * Reactive: whether the Delusional WASM module is ready.
 */
export const delusionalMidpointReady: Readable<boolean> = delusionalReady;

/** Whether the Delusional WASM module is ready (the non-reactive read). */
export const isDelusionalReady = (): boolean => delusionalReady.get();

/** What the init log names: a URL as it is, anything else by kind. */
function describeSource(source: InitInput | undefined): string {
  if (source === undefined) return 'the package default';
  return typeof source === 'string' || source instanceof URL ? String(source) : 'the given bytes or response';
}

/**
 * Convert points array to flat Float64Array for WASM.
 */
function pointsToFlat(points: (Coordinate | Point)[]): Float64Array {
  const flat = new Float64Array(points.length * 2);
  for (let i = 0; i < points.length; i++) {
    flat[i * 2] = points[i].lat;
    flat[i * 2 + 1] = points[i].lng;
  }
  return flat;
}

/**
 * Find top N midpoints using sub-quadratic indexed search.
 * Same output format as wasmFindTopMidpoints.
 */
export function delusionalFindTopMidpoints(
  pointsA: (Coordinate | Point)[],
  pointsB: (Coordinate | Point)[],
  target: Coordinate,
  limit: number,
  minDistanceKm: number = 0,
): CombinationResult[] {
  if (!wasmModule) {
    throw new Error('Delusional WASM not initialized');
  }

  const timer = startTimer('DELUSIONAL', 'findTopMidpoints');

  // Ensure |A| <= |B|: the index is built on B while A is iterated,
  // so keeping A as the smaller list minimizes the outer loop.
  const swapped = pointsA.length > pointsB.length;
  const srcA = swapped ? pointsB : pointsA;
  const srcB = swapped ? pointsA : pointsB;

  const flatA = pointsToFlat(srcA);
  const flatB = pointsToFlat(srcB);

  const wasmTimer = startTimer('DELUSIONAL', 'findTopMidpoints:exec');
  const result = wasmModule.find_top_midpoints(flatA, flatB, target.lat, target.lng, limit, minDistanceKm);
  wasmTimer.stop({ pointsA: srcA.length, pointsB: srcB.length, limit, swapped });

  const results: CombinationResult[] = [];
  for (let i = 0; i < result.length; i += 6) {
    const idxA = result[i + 3];
    const idxB = result[i + 4];
    results.push({
      pointA: swapped ? srcB[idxB] : srcA[idxA],
      pointB: swapped ? srcA[idxA] : srcB[idxB],
      midpoint: { lat: result[i], lng: result[i + 1] },
      distanceToTarget: result[i + 2],
      distanceAB: result[i + 5],
    });
  }

  timer.stop({ pointsA: pointsA.length, pointsB: pointsB.length, limit, returned: results.length, swapped });

  return results;
}
