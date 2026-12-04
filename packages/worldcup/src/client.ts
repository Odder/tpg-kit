// Main-thread client for the World Cup compute worker.
//
// One singleton worker, one in-flight job per kind: dispatching a new job of
// the same kind cancels the previous one (the worker stops at its next chunk)
// and resolves its promise with null so callers can simply bail.

import type { WorkerRequest, WorkerResponse } from './worker';
import type { SimInput, DrawLuckResult } from './simulate';
import type { SimResults, WCData } from './types';
import type { WCAnalytics } from './analytics';

type Job = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  onProgress?: (done: number, total: number) => void;
};

/** What the client uses of a Worker. A DOM Worker is one. */
export interface WorkerLike {
  postMessage(message: WorkerRequest): void;
  // biome-ignore lint/suspicious/noExplicitAny: a DOM Worker's handler takes a MessageEvent
  onmessage: ((e: any) => void) | null;
  // biome-ignore lint/suspicious/noExplicitAny: a DOM Worker's handler takes an ErrorEvent
  onerror: ((e: any) => void) | null;
}

export interface WorldCupClient {
  /** Run the tournament Monte Carlo off the main thread. null = superseded. */
  simulateInWorker(input: SimInput, iterations: number, onProgress?: (done: number, total: number) => void): Promise<SimResults | null>;
  /** Run the draw-luck lottery off the main thread. null = superseded. */
  lotteryInWorker(input: SimInput, totalTournaments: number, onProgress?: (done: number, total: number) => void): Promise<DrawLuckResult[] | null>;
  /** Compute pairwise strength/performance analytics off the main thread. */
  analyticsInWorker(data: WCData, rows: (Float64Array | null)[], seedCount: number): Promise<WCAnalytics | null>;
}

/**
 * The client around a Worker the app made (D37), whose entry routes messages to
 * createWorldCupHandler. Pass a function to make the Worker on the first job
 * (`() => new WCWorker()`), or the Worker itself. Make one client for the page.
 */
export function createWorldCupClient(source: WorkerLike | (() => WorkerLike)): WorldCupClient {
  let worker: WorkerLike | null = null;
  let nextId = 1;
  const jobs = new Map<number, Job>();
  const latestByKind = new Map<string, number>();

  function ensureWorker(): WorkerLike {
    if (worker) return worker;
    worker = typeof source === 'function' ? source() : source;
    worker.onmessage = (event: { data: WorkerResponse }) => {
      const msg = event.data;
      const job = jobs.get(msg.id);
      if (!job) return; // stale / cancelled
      if (msg.type === 'progress') {
        job.onProgress?.(msg.done, msg.total);
      } else if (msg.type === 'result') {
        jobs.delete(msg.id);
        job.resolve(msg.payload);
      } else {
        jobs.delete(msg.id);
        job.reject(new Error(msg.error));
      }
    };
    worker.onerror = (e: { message?: string }) => {
      const error = new Error(e.message || 'World Cup worker crashed');
      for (const job of jobs.values()) job.reject(error);
      jobs.clear();
    };
    return worker;
  }

  function dispatch<T>(
    kind: 'simulate' | 'lottery' | 'analytics',
    payload: Omit<Extract<WorkerRequest, { id: number }>, 'id' | 'kind'>,
    onProgress?: (done: number, total: number) => void,
  ): Promise<T | null> {
    const w = ensureWorker();

    // Supersede any in-flight job of the same kind.
    const prev = latestByKind.get(kind);
    if (prev !== undefined && jobs.has(prev)) {
      w.postMessage({ kind: 'cancel', targetId: prev } satisfies WorkerRequest);
      jobs.get(prev)!.resolve(null);
      jobs.delete(prev);
    }

    const id = nextId++;
    latestByKind.set(kind, id);
    return new Promise<T | null>((resolve, reject) => {
      jobs.set(id, { resolve: resolve as (v: unknown) => void, reject, onProgress });
      w.postMessage({ id, kind, ...payload } as WorkerRequest);
    });
  }

  /** Run the tournament Monte Carlo off the main thread. null = superseded. */
  function simulateInWorker(input: SimInput, iterations: number, onProgress?: (done: number, total: number) => void): Promise<SimResults | null> {
    return dispatch<SimResults>('simulate', { input, iterations }, onProgress);
  }

  /** Run the draw-luck lottery off the main thread. null = superseded. */
  function lotteryInWorker(input: SimInput, totalTournaments: number, onProgress?: (done: number, total: number) => void): Promise<DrawLuckResult[] | null> {
    return dispatch<DrawLuckResult[]>('lottery', { input, totalTournaments }, onProgress);
  }

  /** Compute pairwise strength/performance analytics off the main thread. */
  function analyticsInWorker(data: WCData, rows: (Float64Array | null)[], seedCount: number): Promise<WCAnalytics | null> {
    return dispatch<WCAnalytics>('analytics', { data, rows, seedCount });
  }

  return { simulateInWorker, lotteryInWorker, analyticsInWorker };
}
