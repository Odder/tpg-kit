// The handler's own behaviour (D37): one state per handler, its replies through the post
// callback, and no reach for `self`.
import { pairwiseStrength } from '@tpg-kit/worldcup';
import { describe, expect, it } from 'vitest';
import * as B from './index';
import { goldenTournaments, seeded, winProbFor } from './golden.test-utils';
import { createBracketHandler, type BracketWorkerResponse } from './worker';

const t = goldenTournaments()[25].data;
const { rows, winProb } = winProbFor(B, pairwiseStrength, t, 1);

describe('createBracketHandler', () => {
  it('keeps one state per handler: a cancel to one leaves the other running', async () => {
    const a: BracketWorkerResponse[] = [];
    const b: BracketWorkerResponse[] = [];
    const ha = createBracketHandler((msg) => a.push(msg));
    const hb = createBracketHandler((msg) => b.push(msg));
    await seeded(2, async () => {
      const job = { id: 1, kind: 'luck' as const, data: t, winProb, redraws: 200 };
      const both = [ha(job), hb(job)];
      await ha({ kind: 'cancel', targetId: 1 });
      await Promise.all(both);
    });
    expect(a.some((m) => m.type === 'result')).toBe(false);
    expect(b.filter((m) => m.type === 'result')).toHaveLength(1);
    expect(b.filter((m) => m.type === 'progress').map((m) => (m.type === 'progress' ? m.done : 0))).toEqual([50, 100, 150, 200]);
  });

  it('posts the pairwise result as pairwiseStrength computes it, and never touches self', async () => {
    expect('self' in globalThis).toBe(false);
    const posted: BracketWorkerResponse[] = [];
    await createBracketHandler((msg) => posted.push(msg))({ id: 3, kind: 'pairwise', rows, seedCount: 150 });
    expect(posted).toEqual([{ id: 3, type: 'result', payload: pairwiseStrength(rows, 150) }]);
  });

  it('replies to a broken job with its error, by id', async () => {
    const posted: BracketWorkerResponse[] = [];
    await createBracketHandler((msg) => posted.push(msg))({ id: 9, kind: 'luck', data: { ...t, matches: [] }, winProb, redraws: 1 });
    expect(posted).toEqual([{ id: 9, type: 'error', error: "Expected one final, found 0 — this doesn't look like a single-elimination bracket." }]);
  });
});
