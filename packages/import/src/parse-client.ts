/**
 * Runs imports in a Web Worker (created lazily), falling back to the main
 * thread when workers are unavailable.
 *
 * The Worker is the app's (D37): createParseClient takes a function that makes one, whose entry
 * routes messages to createParseHandler (./parse-worker). Without it, or when making one throws,
 * imports parse on the main thread.
 */
import { parseImport } from './import';
import { CELL_SEP } from './tokenize';
import { CHUNKY_ROWS, yieldToMain } from './yield';
import type { ImportReport, Roles } from './types';

export interface ParseRequest {
  id: number;
  source: Blob | string;
  filename: string;
}

export interface ParseResponse {
  id: number;
  error?: string;
  headers: string[];
  joined: string[];
  rows: number;
  roles: Roles;
  report: ImportReport;
  lat: Float64Array;
  lng: Float64Array;
  placed: number;
}

export interface ParsedFile {
  headers: string[];
  cols: string[][];
  roles: Roles;
  report: ImportReport;
  lat: Float64Array;
  lng: Float64Array;
  placed: number;
}

/** What the client uses of a Worker. A DOM Worker is one. */
export interface ParseWorkerLike {
  postMessage(message: ParseRequest): void;
  // biome-ignore lint/suspicious/noExplicitAny: a DOM Worker's handler takes a MessageEvent
  onmessage: ((e: any) => void) | null;
  // biome-ignore lint/suspicious/noExplicitAny: a DOM Worker's handler takes an ErrorEvent
  onerror: ((e: any) => void) | null;
}

export interface ParseClient {
  parseInBackground(source: Blob | string, filename?: string): Promise<ParsedFile>;
}

/**
 * One Worker per client, made at the first parse and kept.
 * Make one client for the page.
 */
export function createParseClient(spawnWorker?: () => ParseWorkerLike): ParseClient {
  let worker: ParseWorkerLike | null = null;
  let disabled = !spawnWorker;
  let nextId = 1;
  const pending = new Map<number, { resolve: (r: ParsedFile) => void; reject: (e: Error) => void }>();

  function ensureWorker(): ParseWorkerLike | null {
    if (disabled) return null;
    if (worker) return worker;
    try {
      const w = spawnWorker!();
      w.onmessage = async (e: { data: ParseResponse }) => {
        const r = e.data;
        const p = pending.get(r.id);
        if (!p) return;
        pending.delete(r.id);
        if (r.error) return p.reject(new Error(r.error));
        const cols: string[][] = [];
        for (const j of r.joined) {
          if (r.rows > CHUNKY_ROWS) await yieldToMain();
          cols.push(r.rows === 0 ? [] : j.split(CELL_SEP));
        }
        p.resolve({
          headers: r.headers,
          cols,
          roles: r.roles,
          report: r.report,
          lat: r.lat,
          lng: r.lng,
          placed: r.placed,
        });
      };
      w.onerror = (ev: { message?: string }) => console.warn('[datasets] parse worker error', ev.message);
      worker = w;
      return w;
    } catch (e) {
      console.warn('[datasets] parse worker unavailable, parsing on the main thread', e);
      disabled = true;
      return null;
    }
  }

  async function parseInBackground(source: Blob | string, filename = ''): Promise<ParsedFile> {
    const w = ensureWorker();
    if (!w) {
      const text = typeof source === 'string' ? source : await source.text();
      const p = parseImport(text, filename);
      return { headers: p.headers, cols: p.cols, roles: p.roles, report: p.report, ...p.positions };
    }
    const id = nextId++;
    return new Promise<ParsedFile>((resolve, reject) => {
      pending.set(id, { resolve, reject });
      w.postMessage({ id, source, filename } satisfies ParseRequest);
    });
  }

  return { parseInBackground };
}
