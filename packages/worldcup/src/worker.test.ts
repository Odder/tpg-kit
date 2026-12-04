// The handler's own behaviour (D37): one state per handler, its replies through the post
// callback, and no reach for `self`.
import { describe, expect, it } from 'vitest';
import { computeAnalytics } from './analytics';
import { goldenCups, seeded } from './golden.test-utils';
import { createWorldCupHandler, type WorkerResponse } from './worker';

const cup = goldenCups()[0];

describe('createWorldCupHandler', () => {
  it('keeps one state per handler: a cancel to one leaves the other running', async () => {
    const a: WorkerResponse[] = [];
    const b: WorkerResponse[] = [];
    const ha = createWorldCupHandler((msg) => a.push(msg));
    const hb = createWorldCupHandler((msg) => b.push(msg));
    await seeded(4, async () => {
      const job = { id: 1, kind: 'simulate' as const, input: cup.input, iterations: 500 };
      const both = [ha(job), hb(job)];
      await ha({ kind: 'cancel', targetId: 1 });
      await Promise.all(both);
    });
    expect(a.some((m) => m.type === 'result')).toBe(false);
    expect(b.filter((m) => m.type === 'result')).toHaveLength(1);
    expect(b.filter((m) => m.type === 'progress').map((m) => (m.type === 'progress' ? m.done : 0))).toEqual([250, 500]);
  });

  it('posts the analytics as computeAnalytics makes them, and never touches self', async () => {
    expect('self' in globalThis).toBe(false);
    const posted: WorkerResponse[] = [];
    await createWorldCupHandler((msg) => posted.push(msg))({ id: 2, kind: 'analytics', data: cup.data, rows: cup.rows, seedCount: cup.seeds });
    const rowByName = new Map(cup.data.players.map((p, i) => [p.name, cup.rows[i]]));
    expect(posted).toEqual([{ id: 2, type: 'result', payload: computeAnalytics(cup.data, rowByName, cup.seeds) }]);
  });

  it('replies to a broken job with its error, by id', async () => {
    const posted: WorkerResponse[] = [];
    await createWorldCupHandler((msg) => posted.push(msg))({
      id: 5,
      kind: 'lottery',
      input: { ...cup.input, groups: new Map([['Group A', ['nobody']]]) },
      totalTournaments: 10,
    });
    expect(posted.map((m) => [m.id, m.type])).toContainEqual([5, 'error']);
  });
});
