// Main-thread client for the bracket compute worker.
//
// One singleton worker, one in-flight job per kind: dispatching a new job of
// the same kind cancels the previous one and resolves its promise with null,
// so callers can just bail when they've been superseded.

import type { BracketWorkerRequest, BracketWorkerResponse } from './worker';
import type { DrawLuck } from './luck';
import type { TournamentData } from './types';

export interface PairwiseResult {
  win: Float64Array;
  draw: Float64Array;
  strength: Float64Array;
}

type Job = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  onProgress?: (done: number, total: number) => void;
};

/** What the client uses of a Worker. A DOM Worker is one. */
export interface WorkerLike {
  postMessage(message: BracketWorkerRequest): void;
  // biome-ignore lint/suspicious/noExplicitAny: a DOM Worker's handler takes a MessageEvent
  onmessage: ((e: any) => void) | null;
  // biome-ignore lint/suspicious/noExplicitAny: a DOM Worker's handler takes an ErrorEvent
  onerror: ((e: any) => void) | null;
}

export interface BracketClient {
  /** Every player against every other, over the whole seed pool. null = superseded. */
  pairwiseInWorker(rows: (Float64Array | null)[], seedCount: number): Promise<PairwiseResult | null>;
  /** The re-seeding lottery behind draw luck. null = superseded. */
  luckInWorker(data: TournamentData, winProb: Float64Array, redraws: number, onProgress?: (done: number, total: number) => void): Promise<DrawLuck[] | null>;
}

/**
 * The client around a Worker the app made (D37), whose entry routes messages to
 * createBracketHandler. Pass a function to make the Worker on the first job
 * (`() => new BracketWorker()`), or the Worker itself. Make one client for the page.
 */
export function createBracketClient(source: WorkerLike | (() => WorkerLike)): BracketClient {
  let worker: WorkerLike | null = null;
  let nextId = 1;
  const jobs = new Map<number, Job>();
  const latestByKind = new Map<string, number>();

  function ensureWorker(): WorkerLike {
    if (worker) return worker;
    worker = typeof source === 'function' ? source() : source;
    worker.onmessage = (event: { data: BracketWorkerResponse }) => {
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
      const error = new Error(e.message || 'Bracket worker crashed');
      for (const job of jobs.values()) job.reject(error);
      jobs.clear();
    };
    return worker;
  }

  function dispatch<T>(kind: 'pairwise' | 'luck', payload: Record<string, unknown>, onProgress?: (done: number, total: number) => void): Promise<T | null> {
    const w = ensureWorker();

    const prev = latestByKind.get(kind);
    if (prev !== undefined && jobs.has(prev)) {
      w.postMessage({ kind: 'cancel', targetId: prev } satisfies BracketWorkerRequest);
      jobs.get(prev)!.resolve(null);
      jobs.delete(prev);
    }

    const id = nextId++;
    latestByKind.set(kind, id);
    return new Promise<T | null>((resolve, reject) => {
      jobs.set(id, { resolve: resolve as (v: unknown) => void, reject, onProgress });
      w.postMessage({ id, kind, ...payload } as unknown as BracketWorkerRequest);
    });
  }

  /** Every player against every other, over the whole seed pool. null = superseded. */
  function pairwiseInWorker(rows: (Float64Array | null)[], seedCount: number): Promise<PairwiseResult | null> {
    return dispatch<PairwiseResult>('pairwise', { rows, seedCount });
  }

  /** The re-seeding lottery behind draw luck. null = superseded. */
  function luckInWorker(
    data: TournamentData,
    winProb: Float64Array,
    redraws: number,
    onProgress?: (done: number, total: number) => void,
  ): Promise<DrawLuck[] | null> {
    return dispatch<DrawLuck[]>('luck', { data, winProb, redraws }, onProgress);
  }

  return { pairwiseInWorker, luckInWorker };
}
