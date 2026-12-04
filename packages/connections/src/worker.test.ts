// The handler's own behaviour (D37): one engine per handler, replies through the post it was
// given, and a cancel that gets in while a stream runs.
import { describe, expect, it } from 'vitest';
import type { Response } from './client';
import { createConnectionsHandler } from './worker';

/** A chain of five people, 50 m apart: one island, the middle one its key connector. */
const step = (50 / 6371000) * (180 / Math.PI);
const latlng = Float64Array.from([0, 1, 2, 3, 4].flatMap((i) => [i * step, 0]));
const ownerStart = Int32Array.from([0, 1, 2, 3, 4, 5]);

describe('createConnectionsHandler', () => {
  it('keeps one engine per handler', async () => {
    const a: Response[] = [];
    const b: Response[] = [];
    const ha = createConnectionsHandler((m) => a.push(m));
    const hb = createConnectionsHandler((m) => b.push(m));
    await ha({ id: 1, op: 'load', latlng, ownerStart });
    await ha({ id: 2, op: 'build', thresholdM: 60 });
    await hb({ id: 2, op: 'build', thresholdM: 60 });
    expect(a.map((m) => m.id)).toEqual([1, 2]);
    expect((a[1] as { result: { edges: number } }).result.edges).toBe(4);
    expect(b).toEqual([{ id: 2, error: 'No players loaded' }]);
  });

  it('streams connectors and stops at a cancel that comes in meanwhile', async () => {
    const sent: Response[] = [];
    const handle = createConnectionsHandler((m) => sent.push(m));
    await handle({ id: 1, op: 'load', latlng, ownerStart });
    await handle({ id: 2, op: 'build', thresholdM: 60 });
    await handle({ id: 3, op: 'connectors', island: 0, top: 3 });
    const done = sent.filter((m) => m.id === 3);
    expect(done.at(-1)).toEqual({ id: 3, result: null });
    const last = done.filter((m) => 'progress' in m).at(-1) as { progress: { done: boolean; ranked: { person: number }[] } };
    expect(last.progress.done).toBe(true);
    expect(last.progress.ranked[0].person).toBe(2);

    sent.length = 0;
    const stream = handle({ id: 4, op: 'connectors', island: 0, top: 3 });
    void handle({ id: 5, op: 'cancel', target: 4 }); // not awaited: as the entry hands it over
    await stream;
    expect(sent.filter((m) => 'progress' in m)).toHaveLength(1); // the betweenness phase, then stopped
    expect(sent.at(-1)).toEqual({ id: 4, result: null });
    expect(sent.some((m) => m.id === 5)).toBe(false); // a cancel has no reply
  });
});
