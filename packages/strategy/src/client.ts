/**
 * Main-thread client for the group-mode strategy worker.
 *
 * Owns a singleton worker instance, dispatches compute requests, filters out
 * stale responses by request id, and surfaces progress + result via callbacks.
 *
 * The compute pipeline:
 *   1. Caller invokes runStrategy() with the live store data
 *   2. We synchronously do the heavy WASM-backed precompute (distances)
 *   3. Post the precomputed payload to the worker
 *   4. Worker iterates fictitious play, posting per-iteration progress
 *   5. Worker posts the final ranked recommendations
 *   6. We invoke the appropriate callback on each step
 *
 * Cancellation: each call assigns a fresh request id. The worker will keep
 * running until it finishes, but we ignore any messages whose id doesn't
 * match the latest request — so the user always sees the freshest result.
 */

import { precomputeWorkerInput, type PrecomputeOptions } from './precompute';
import type { StrategyRecommendation, StrategyReportData, StrategyProgress, WorkerInput, WorkerOutput } from './types';

export type StrategyClientCallbacks = {
  onProgress: (progress: StrategyProgress) => void;
  onResult: (recommendations: StrategyRecommendation[], iterationsRun: number, converged: boolean, report: StrategyReportData | null) => void;
  onError: (error: string) => void;
};

/** What the client uses of a Worker. A DOM Worker is one. */
export interface WorkerLike {
  postMessage(message: WorkerInput): void;
  // biome-ignore lint/suspicious/noExplicitAny: a DOM Worker's handler takes a MessageEvent
  onmessage: ((e: any) => void) | null;
  // biome-ignore lint/suspicious/noExplicitAny: a DOM Worker's handler takes an ErrorEvent
  onerror: ((e: any) => void) | null;
}

export interface StrategyClient {
  runStrategy(opts: Omit<PrecomputeOptions, 'requestId'>, callbacks: StrategyClientCallbacks): number;
  cancelStrategy(): void;
}

/**
 * The client around a Worker the app made (D37), whose entry routes messages to
 * createStrategyHandler. Pass a function to make the Worker on the first hand-off
 * (`() => new StrategyWorker()`), or the Worker itself.
 */
export function createStrategyClient(source: WorkerLike | (() => WorkerLike)): StrategyClient {
  let worker: WorkerLike | null = null;
  let nextRequestId = 1;
  let activeRequestId = 0;
  let activeCallbacks: StrategyClientCallbacks | null = null;

  function ensureWorker(): WorkerLike {
    if (worker) return worker;
    worker = typeof source === 'function' ? source() : source;
    worker.onmessage = handleWorkerMessage;
    worker.onerror = (e: { message?: string }) => {
      if (activeCallbacks) {
        activeCallbacks.onError(e.message || 'Worker error');
      }
    };
    return worker;
  }

  function handleWorkerMessage(event: { data: WorkerOutput }) {
    const msg = event.data;
    // Drop stale responses
    if (msg.requestId !== activeRequestId) return;
    if (!activeCallbacks) return;

    if (msg.type === 'progress') {
      activeCallbacks.onProgress({
        status: msg.phase === 'refining' ? 'refining' : 'iterating',
        step: msg.step,
        totalSteps: msg.totalSteps,
        converged: msg.converged,
        iterationsRun: msg.phase === 'fp' ? msg.step : 0,
      });
    } else if (msg.type === 'done') {
      activeCallbacks.onResult(msg.recommendations, msg.iterationsRun, msg.converged, msg.report);
    } else if (msg.type === 'error') {
      activeCallbacks.onError(msg.error);
    }
  }

  /**
   * Kick off a strategy computation. Cancels any in-flight request by bumping
   * the request id. Returns the request id (mostly for tests / debug).
   *
   * Call sequence on success:
   *   1. onProgress({ status: 'precomputing', ... })
   *   2. onProgress({ status: 'iterating', iteration: 1, ... })  -- per iteration
   *   3. onResult(recommendations, iterationsRun, converged)
   */
  function runStrategy(opts: Omit<PrecomputeOptions, 'requestId'>, callbacks: StrategyClientCallbacks): number {
    const requestId = nextRequestId++;
    activeRequestId = requestId;
    activeCallbacks = callbacks;

    // Phase 1: precompute on main thread (signal status before the heavy work
    // so the UI can show "preparing data" if it takes a noticeable amount of time).
    callbacks.onProgress({
      status: 'precomputing',
      step: 0,
      totalSteps: 0,
      converged: false,
      iterationsRun: 0,
    });

    let payload: WorkerInput;
    try {
      payload = precomputeWorkerInput({ ...opts, requestId });
    } catch (e) {
      if (activeRequestId === requestId) {
        callbacks.onError(e instanceof Error ? e.message : String(e));
      }
      return requestId;
    }

    // Bail out cleanly if precompute didn't yield anything to chew on
    if (payload.teams.length === 0) {
      callbacks.onResult([], 0, true, null);
      return requestId;
    }

    // Phase 2: hand off to the worker
    callbacks.onProgress({
      status: 'iterating',
      step: 0,
      totalSteps: payload.maxIterations,
      converged: false,
      iterationsRun: 0,
    });

    const w = ensureWorker();
    w.postMessage(payload);
    return requestId;
  }

  /**
   * Cancel any in-flight request. The worker will keep running until it finishes,
   * but its result will be ignored.
   */
  function cancelStrategy() {
    activeRequestId = -1;
    activeCallbacks = null;
  }

  return { runStrategy, cancelStrategy };
}
