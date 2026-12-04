// Main-thread handle on the connections engine. Lives in a Web Worker (lazily
// created), falling back to the main thread where workers aren't available.

import { Engine, type BuiltGraph } from './engine';
import type { Meeting } from './graph';
import type { ConnectorProgress, DistanceStats } from './analysis';

export type ConnectorUpdate = ConnectorProgress & { phase: 'betweenness' | 'ranking' };

export type Request =
  | { id: number; op: 'load'; latlng: Float64Array; ownerStart: Int32Array }
  | { id: number; op: 'build'; thresholdM: number }
  | { id: number; op: 'meetings'; pairs: [number, number][]; limit: number }
  | { id: number; op: 'stats'; island: number }
  | { id: number; op: 'connectors'; island: number; top: number }
  | { id: number; op: 'cancel'; target: number };

export type Response = { id: number; result: unknown } | { id: number; error: string } | { id: number; progress: ConnectorUpdate };

interface Pending {
  resolve: (r: unknown) => void;
  reject: (e: Error) => void;
  onProgress?: (p: ConnectorUpdate) => void;
}

/** What the client uses of a Worker. A DOM Worker is one. */
export interface WorkerLike {
  postMessage(message: Request): void;
  // biome-ignore lint/suspicious/noExplicitAny: a DOM Worker's handler takes a MessageEvent
  onmessage: ((e: any) => void) | null;
  // biome-ignore lint/suspicious/noExplicitAny: a DOM Worker's handler takes an ErrorEvent
  onerror: ((e: any) => void) | null;
}

export interface ConnectionsClient {
  loadPeople(latlng: Float64Array, ownerStart: Int32Array): Promise<null>;
  buildGraphAsync(thresholdM: number): Promise<BuiltGraph>;
  meetingsAsync(pairs: [number, number][], limit?: number): Promise<Meeting[][]>;
  distanceStatsAsync(island: number): Promise<DistanceStats>;
  /** Stream the island's key connectors; call the returned function to stop. */
  streamConnectors(island: number, top: number, onProgress: (p: ConnectorUpdate) => void): { done: Promise<void>; cancel: () => void };
}

/**
 * The client around a Worker the app made (D37), whose entry routes messages to
 * createConnectionsHandler. Pass a function to make the Worker on the first call (`new
 * Worker(…)`): if it throws, the engine runs on this thread instead. Or pass the Worker itself.
 * Make one client for the page.
 */
export function createConnectionsClient(source: WorkerLike | (() => WorkerLike)): ConnectionsClient {
  let worker: WorkerLike | null = null;
  let local: Engine | null = null;
  let nextId = 1;
  const pending = new Map<number, Pending>();

  function ensureWorker(): WorkerLike | null {
    if (worker) return worker;
    if (local) return null;
    try {
      const w = typeof source === 'function' ? source() : source;
      w.onmessage = (e: { data: Response }) => {
        const msg = e.data;
        const p = pending.get(msg.id);
        if (!p) return;
        if ('progress' in msg) {
          p.onProgress?.(msg.progress);
          return;
        }
        pending.delete(msg.id);
        if ('error' in msg) p.reject(new Error(msg.error));
        else p.resolve(msg.result);
      };
      w.onerror = (ev) => console.warn('[connections] worker error', ev.message);
      worker = w;
      return w;
    } catch (err) {
      console.warn('[connections] worker unavailable, computing on the main thread', err);
      local = new Engine();
      return null;
    }
  }

  // Requests are stripped of `id` here; one is assigned per call.
  type Body<R> = R extends unknown ? Omit<R, 'id'> : never;

  function call<T>(body: Body<Request>, onProgress?: (p: ConnectorUpdate) => void): { id: number; promise: Promise<T> } {
    const id = nextId++;
    const w = ensureWorker();
    if (!w) return { id, promise: runLocal(id, body, onProgress) as Promise<T> };
    const promise = new Promise<T>((resolve, reject) => {
      pending.set(id, { resolve: resolve as (r: unknown) => void, reject, onProgress });
      w.postMessage({ ...body, id });
    });
    return { id, promise };
  }

  const localCancelled = new Set<number>();

  async function runLocal(id: number, body: Body<Request>, onProgress?: (p: ConnectorUpdate) => void): Promise<unknown> {
    const e = local!;
    switch (body.op) {
      case 'load':
        e.load(body.latlng, body.ownerStart);
        return null;
      case 'build':
        return e.build(body.thresholdM);
      case 'meetings':
        return e.meetings(body.pairs, body.limit);
      case 'stats':
        return e.distanceStats(body.island);
      case 'connectors':
        await e.connectors(
          body.island,
          body.top,
          (p) => onProgress?.(p),
          () => !localCancelled.has(id),
        );
        return null;
      case 'cancel':
        localCancelled.add(body.target);
        return null;
    }
  }

  const loadPeople = (latlng: Float64Array, ownerStart: Int32Array) => call<null>({ op: 'load', latlng, ownerStart }).promise;

  const buildGraphAsync = (thresholdM: number) => call<BuiltGraph>({ op: 'build', thresholdM }).promise;

  const meetingsAsync = (pairs: [number, number][], limit = 20) => call<Meeting[][]>({ op: 'meetings', pairs, limit }).promise;

  const distanceStatsAsync = (island: number) => call<DistanceStats>({ op: 'stats', island }).promise;

  /** Stream the island's key connectors; call the returned function to stop. */
  function streamConnectors(island: number, top: number, onProgress: (p: ConnectorUpdate) => void): { done: Promise<void>; cancel: () => void } {
    const { id, promise } = call<null>({ op: 'connectors', island, top }, onProgress);
    return {
      done: promise.then(() => undefined),
      cancel: () => {
        if (worker) {
          // Drop late progress at once; the worker stops at its next checkpoint.
          const p = pending.get(id);
          if (p) p.onProgress = undefined;
          worker.postMessage({ id: nextId++, op: 'cancel', target: id });
        } else {
          localCancelled.add(id);
        }
      },
    };
  }

  return { loadPeople, buildGraphAsync, meetingsAsync, distanceStatsAsync, streamConnectors };
}

export type { BuiltGraph, Meeting, DistanceStats, ConnectorProgress };
