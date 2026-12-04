/**
 * The page's handle on the star worker. One worker per page, created lazily;
 * every call is latest-wins — a newer analysis or fix makes older replies
 * irrelevant, and they're dropped.
 *
 * The worker is the app's (D37): `spawnWorker` makes one, whose entry routes
 * messages to createSkyHandler (./sky-worker).
 */

import type { AnalyzeRequest, AnalyzeResponse, FixRequest, FixResponse, WorkerMessage } from './sky-protocol';

type Stage = 'decoding' | 'detecting' | 'matching';

/** What the client uses of a Worker. A DOM Worker is one. */
export interface SkyWorker {
  postMessage(message: AnalyzeRequest | FixRequest): void;
  // biome-ignore lint/suspicious/noExplicitAny: a DOM Worker's handler takes a MessageEvent
  onmessage: ((e: any) => void) | null;
  // biome-ignore lint/suspicious/noExplicitAny: a DOM Worker's handler takes an ErrorEvent
  onerror: ((e: any) => void) | null;
  terminate(): void;
}

export class SkyClient {
  private readonly spawnWorker: () => SkyWorker;
  private worker: SkyWorker | null = null;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; onStage?: (s: Stage) => void }>();
  private latestAnalyze = 0;
  private latestFix = 0;

  /** The Worker is made at the first call, and again after one crashes. */
  constructor(spawnWorker: () => SkyWorker) {
    this.spawnWorker = spawnWorker;
  }

  private ensure(): SkyWorker {
    if (this.worker) return this.worker;
    const w = this.spawnWorker();
    w.onmessage = (e: { data: AnalyzeResponse | FixResponse | WorkerMessage }) => {
      const msg = e.data;
      const p = this.pending.get(msg.id);
      if (!p) return;
      if (msg.type === 'progress') {
        p.onStage?.(msg.stage);
        return;
      }
      this.pending.delete(msg.id);
      if (msg.type === 'error') p.reject(new Error(msg.message));
      else p.resolve(msg);
    };
    w.onerror = (e) => {
      for (const p of this.pending.values()) p.reject(new Error(e.message || 'Star worker crashed'));
      this.pending.clear();
      this.worker?.terminate();
      this.worker = null;
    };
    this.worker = w;
    return w;
  }

  /** Resolves null when a newer analysis superseded this one. */
  analyze(req: Omit<AnalyzeRequest, 'type' | 'id'>, onStage?: (s: Stage) => void): Promise<AnalyzeResponse | null> {
    const id = this.nextId++;
    this.latestAnalyze = id;
    const w = this.ensure();
    return new Promise<unknown>((resolve, reject) => {
      this.pending.set(id, { resolve, reject, onStage });
      w.postMessage({ ...req, type: 'analyze', id } satisfies AnalyzeRequest);
    }).then((r) => (id === this.latestAnalyze ? (r as AnalyzeResponse) : null));
  }

  /** Resolves null when a newer fix superseded this one. */
  fix(req: Omit<FixRequest, 'type' | 'id'>): Promise<FixResponse | null> {
    const id = this.nextId++;
    this.latestFix = id;
    const w = this.ensure();
    return new Promise<unknown>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      w.postMessage({ ...req, type: 'fix', id } satisfies FixRequest);
    }).then((r) => (id === this.latestFix ? (r as FixResponse) : null));
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    for (const p of this.pending.values()) p.reject(new Error('disposed'));
    this.pending.clear();
  }
}
