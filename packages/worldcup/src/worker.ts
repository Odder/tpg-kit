// Web Worker for the World Cup number crunching. The tournament simulation,
// the draw-luck lottery and the pairwise analytics all run here so the main
// thread stays smooth while tens of thousands of tournaments are simulated.
//
// Cancellation: the engines yield to the event loop between chunks, so a
// `cancel` message lands mid-run and the matching job stops at its next chunk.

import { runTournamentSimulation, computeDrawLuckMonteCarlo, type SimInput } from './simulate';
import { computeAnalytics } from './analytics';
import type { WCData } from './types';

export type WorkerRequest =
  | { id: number; kind: 'simulate'; input: SimInput; iterations: number }
  | { id: number; kind: 'lottery'; input: SimInput; totalTournaments: number }
  | {
      id: number;
      kind: 'analytics';
      data: WCData;
      /** Distance rows aligned to `data.players`. */
      rows: (Float64Array | null)[];
      seedCount: number;
    }
  | { kind: 'cancel'; targetId: number };

export type WorkerResponse =
  | { id: number; type: 'progress'; done: number; total: number }
  | { id: number; type: 'result'; payload: unknown }
  | { id: number; type: 'error'; error: string };

/** Where the handler's replies go: the entry's `self.postMessage`. */
export type WorldCupPost = (msg: WorkerResponse) => void;

/**
 * The worker's message handler (D37): give it each message's data. One per Worker: the handler
 * holds the Worker's state. A `cancel` stops the job it names at its next chunk.
 */
export function createWorldCupHandler(post: WorldCupPost): (msg: WorkerRequest) => Promise<void> {
  const cancelled = new Set<number>();

  return async (msg: WorkerRequest) => {
    if (msg.kind === 'cancel') {
      cancelled.add(msg.targetId);
      return;
    }

    const { id } = msg;
    const signal = {
      get cancelled() {
        return cancelled.has(id);
      },
    };
    const onProgress = (done: number, total: number) => post({ id, type: 'progress', done, total });

    try {
      if (msg.kind === 'simulate') {
        const result = await runTournamentSimulation(msg.input, {
          iterations: msg.iterations,
          onProgress,
          signal,
        });
        if (!signal.cancelled) post({ id, type: 'result', payload: result });
      } else if (msg.kind === 'lottery') {
        const result = await computeDrawLuckMonteCarlo(msg.input, {
          totalTournaments: msg.totalTournaments,
          onProgress,
          signal,
        });
        if (!signal.cancelled) post({ id, type: 'result', payload: result });
      } else if (msg.kind === 'analytics') {
        const rowByName = new Map(msg.data.players.map((p, i) => [p.name, msg.rows[i]]));
        const result = computeAnalytics(msg.data, rowByName, msg.seedCount);
        if (!signal.cancelled) post({ id, type: 'result', payload: result });
      }
    } catch (e) {
      post({ id, type: 'error', error: e instanceof Error ? e.message : String(e) });
    } finally {
      cancelled.delete(id);
    }
  };
}
