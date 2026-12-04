// Web Worker for the two jobs heavy enough to stutter the page.
//
// The bracket solve itself is ~1 ms and stays on the main thread — it's the
// pairwise round-robin (every player against every other, over every land
// seed) and the draw-luck lottery (thousands of re-seeded brackets) that need
// their own thread.

import { pairwiseStrength } from '@tpg-kit/worldcup';
import { buildBracket } from './bracket';
import { computeDrawLuck } from './luck';
import type { TournamentData } from './types';

export type BracketWorkerRequest =
  | { id: number; kind: 'pairwise'; rows: (Float64Array | null)[]; seedCount: number }
  | {
      id: number;
      kind: 'luck';
      data: TournamentData;
      winProb: Float64Array;
      redraws: number;
    }
  | { kind: 'cancel'; targetId: number };

export type BracketWorkerResponse =
  | { id: number; type: 'progress'; done: number; total: number }
  | { id: number; type: 'result'; payload: unknown }
  | { id: number; type: 'error'; error: string };

/** Where the handler's replies go: the entry's `self.postMessage`. */
export type BracketPost = (msg: BracketWorkerResponse) => void;

/**
 * The worker's message handler (D37): give it each message's data. One per Worker: a `cancel`
 * stops the luck job it names at its next chunk.
 */
export function createBracketHandler(post: BracketPost): (msg: BracketWorkerRequest) => Promise<void> {
  const cancelled = new Set<number>();

  return async (msg: BracketWorkerRequest) => {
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

    try {
      if (msg.kind === 'pairwise') {
        const result = pairwiseStrength(msg.rows, msg.seedCount);
        if (!signal.cancelled) post({ id, type: 'result', payload: result });
      } else if (msg.kind === 'luck') {
        const bracket = buildBracket(msg.data);
        const result = await computeDrawLuck(bracket, msg.winProb, {
          redraws: msg.redraws,
          onProgress: (done, total) => post({ id, type: 'progress', done, total }),
          signal,
        });
        if (!signal.cancelled) post({ id, type: 'result', payload: result });
      }
    } catch (e) {
      post({ id, type: 'error', error: e instanceof Error ? e.message : String(e) });
    } finally {
      cancelled.delete(id);
    }
  };
}
