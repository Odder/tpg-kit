// The tracker import's pool of parse Workers (D37, D39). The app makes
// the Workers (each one's entry routes messages to createTrackerParseHandler, ./parse-worker);
// the pool sizes itself from the device's cores and deals maps out round robin. With no Workers it
// parses on the calling thread. @tpg-kit/browser's tracker importer is its caller.

import { ImportAbortedError } from './errors';
import { parseKml, type KmlRow } from './kml';
import type { ParseReq } from './parse-worker';

/** What the pool uses of a Worker. A DOM Worker is one. */
export interface TrackerParseWorker {
  postMessage(message: ParseReq): void;
  // biome-ignore lint/suspicious/noExplicitAny: a DOM Worker's handler takes a MessageEvent
  onmessage: ((e: any) => void) | null;
  // biome-ignore lint/suspicious/noExplicitAny: a DOM Worker's handler takes an ErrorEvent
  onerror: ((e: any) => void) | null;
  terminate(): void;
}

export interface TrackerParseClientOptions {
  /**
   * How many cores the device has, read each time the pool starts (the app passes
   * `() => navigator.hardwareConcurrency`). The pool is that many Workers, at least 2 and at
   * most 8; with no answer, 4.
   */
  hardwareConcurrency?: () => number | undefined;
}

export interface TrackerParseClient {
  /** Starts the pool; does nothing while it runs, or after making a Worker failed (until dispose). */
  initParserPool(): void;
  /** One map's rows, from the next Worker in turn, or on this thread when the pool has none. */
  parseKmlAsync(kml: string): Promise<KmlRow[]>;
  /** Rejects the parses still waiting with ImportAbortedError, ends the Workers and starts over. */
  disposeParserPool(): void;
}

/**
 * One pool per client, so make one client per importer.
 * `spawnWorker` makes one Worker; without it, every map parses on this thread.
 */
export function createTrackerParseClient(spawnWorker?: () => TrackerParseWorker, options: TrackerParseClientOptions = {}): TrackerParseClient {
  const hardwareConcurrency = options.hardwareConcurrency ?? (() => undefined);

  // === Parser worker pool ============================================
  // Parsing KML is single-threaded and synchronous — when fetches land in bursts,
  // the main thread can become the bottleneck. A small pool of Web Workers parses
  // in parallel, freeing the event loop to keep dispatching new fetches.

  let parserWorkers: TrackerParseWorker[] = [];
  let parserPoolDisabled = false;
  const pendingParse = new Map<number, { resolve: (rows: KmlRow[]) => void; reject: (err: Error) => void }>();
  let parseNextId = 0;
  let parseRR = 0;

  function initParserPool(): void {
    if (!spawnWorker || parserWorkers.length || parserPoolDisabled) return;
    try {
      const size = Math.max(2, Math.min(hardwareConcurrency() ?? 4, 8));
      for (let i = 0; i < size; i++) {
        const w = spawnWorker();
        w.onmessage = (e: { data: { id: number; rows?: KmlRow[]; error?: string } }) => {
          const { id, rows, error } = e.data;
          const p = pendingParse.get(id);
          if (!p) return;
          pendingParse.delete(id);
          if (error) p.reject(new Error(error));
          else p.resolve(rows ?? []);
        };
        w.onerror = (ev) => console.error('[tracker import] parser worker error', ev.message);
        parserWorkers.push(w);
      }
    } catch (err) {
      console.warn('[tracker import] parser workers unavailable, parsing on main thread', err);
      for (const w of parserWorkers) w.terminate();
      parserWorkers = [];
      parserPoolDisabled = true;
    }
  }

  function parseKmlAsync(kml: string): Promise<KmlRow[]> {
    if (parserPoolDisabled || parserWorkers.length === 0) {
      try {
        return Promise.resolve(parseKml(kml));
      } catch (e) {
        return Promise.reject(e);
      }
    }
    const id = parseNextId++;
    const w = parserWorkers[parseRR++ % parserWorkers.length];
    return new Promise<KmlRow[]>((resolve, reject) => {
      pendingParse.set(id, { resolve, reject });
      w.postMessage({ id, kml });
    });
  }

  function disposeParserPool(): void {
    for (const [, p] of pendingParse) p.reject(new ImportAbortedError());
    pendingParse.clear();
    for (const w of parserWorkers) w.terminate();
    parserWorkers = [];
    parserPoolDisabled = false;
    parseNextId = 0;
    parseRR = 0;
  }

  return { initParserPool, parseKmlAsync, disposeParserPool };
}
