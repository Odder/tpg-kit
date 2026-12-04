// The geocoder worker's client: the message plumbing around a Worker the APP created
// (architecture.md, "The app owns threads"). The app installs it lazily, so the
// thread starts with the first map that loads:
//
//   setGeocoderPlatform({ …, client: () => createGeocoderClient(new GeocoderWorker()) })
//
// The Worker runs worker.ts's createGeocoderHandler, from the app's Worker entry.

import { geocoderFromData, type GeoGrid, type GeocoderIndex } from './geocoder-index';
import type { GeocoderWorkerReply, GeocoderWorkerRequest } from './worker-protocol';

/** What the client uses of a Worker. A DOM Worker is one. */
export interface WorkerLike {
  postMessage(message: GeocoderWorkerRequest): void;
  terminate(): void;
  // biome-ignore lint/suspicious/noExplicitAny: a DOM Worker's handler takes a MessageEvent
  onmessage: ((e: any) => void) | null;
  // biome-ignore lint/suspicious/noExplicitAny: a DOM Worker's handler takes an ErrorEvent
  onerror: ((e: any) => void) | null;
}

export interface GeocoderClient {
  /** Fetch, decode and index a map in the worker (an absolute URL). */
  load(url: string, grid?: GeoGrid): Promise<GeocoderIndex>;
  /** False once the worker itself broke: then maps load on the calling thread. */
  readonly alive: boolean;
}

export function createGeocoderClient(worker: WorkerLike): GeocoderClient {
  let alive = true;
  let nextId = 1;
  const pending = new Map<number, { resolve: (i: GeocoderIndex) => void; reject: (e: Error) => void }>();
  worker.onmessage = (e: { data: GeocoderWorkerReply }) => {
    const job = pending.get(e.data.id);
    if (!job) return;
    pending.delete(e.data.id);
    if (e.data.ok) job.resolve(geocoderFromData(e.data.data));
    else job.reject(new Error(e.data.error));
  };
  worker.onerror = (e: { message: string }) => {
    // The worker itself broke (it failed to load): fail what's waiting, then
    // carry on without it.
    console.warn('[Geocoder] Worker failed, indexing on the main thread:', e.message);
    worker.terminate();
    alive = false;
    for (const job of pending.values()) job.reject(new Error('worker failed'));
    pending.clear();
  };
  return {
    get alive() {
      return alive;
    },
    load: (url, grid) =>
      new Promise<GeocoderIndex>((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject });
        worker.postMessage({ id, url, grid } satisfies GeocoderWorkerRequest);
      }),
  };
}
