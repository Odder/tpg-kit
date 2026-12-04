// The handler's own behaviour (D37): its state, and what it hands its post callback.
import { describe, expect, it } from 'vitest';
import { GRIDS, SETTINGS, deliver, seeded } from './golden.test-utils';
import { createLineHeatHandler, type LineHeatResponse } from './worker';

type Posted = { msg: LineHeatResponse; transfer: ArrayBufferLike[] };

describe('createLineHeatHandler', () => {
  it('keeps one state per handler: a cancel to one leaves another running', async () => {
    const a: Posted[] = [],
      b: Posted[] = [];
    const ha = createLineHeatHandler((msg, transfer) => a.push({ msg: deliver(msg, transfer), transfer }));
    const hb = createLineHeatHandler((msg, transfer) => b.push({ msg: deliver(msg, transfer), transfer }));
    await seeded(3, 40, async () => {
      const run = { type: 'run' as const, id: 1, settings: SETTINGS.world, grid: GRIDS.coarse, rounds: 12 };
      const both = [ha(run), hb(run)];
      await ha({ type: 'cancel' });
      await Promise.all(both);
    });
    expect(a.filter((p) => p.msg.type === 'sums' && p.msg.done)).toHaveLength(0);
    const done = b.filter((p) => p.msg.type === 'sums' && p.msg.done);
    expect(done).toHaveLength(1);
    expect(b.reduce((n, p) => n + (p.msg.type === 'sums' ? p.msg.sums.rounds : 0), 0)).toBe(12);
  });

  it("hands over a sums reply's four arrays and starts afresh", async () => {
    const posted: Posted[] = [];
    const handle = createLineHeatHandler((msg, transfer) => {
      if (msg.type === 'sums') {
        const s = msg.sums;
        expect(transfer).toEqual([s.length.buffer, s.ends.buffer, s.gap.buffer, s.within.buffer]);
        expect(transfer.every((t, i) => t === [s.length, s.ends, s.gap, s.within][i].buffer)).toBe(true);
      }
      posted.push({ msg: deliver(msg, transfer), transfer }); // detaches them, as postMessage does
    });
    await seeded(4, 40, () => handle({ type: 'run', id: 7, settings: SETTINGS.world, grid: GRIDS.coarse, rounds: 9 }));
    const sums = posted.map((p) => p.msg).filter((m) => m.type === 'sums');
    expect(sums.length).toBeGreaterThan(1);
    expect(sums.map((m) => m.sums.rounds).reduce((x, y) => x + y)).toBe(9);
    for (const p of posted) expect(p.transfer.every((t) => t.byteLength === 0)).toBe(true);
  });

  it('posts pilot and error replies with nothing to hand over', async () => {
    const posted: Posted[] = [];
    const handle = createLineHeatHandler((msg, transfer) => posted.push({ msg, transfer }));
    await seeded(5, 40, async () => {
      await handle({ type: 'pilot', id: 1, settings: SETTINGS.world, rounds: 3 });
      await handle({ type: 'pilot', id: 2, settings: SETTINGS.noGeoJson, rounds: 3 });
    });
    expect(posted.map((p) => [p.msg.type, p.msg.id, p.transfer])).toEqual([
      ['pilot', 1, []],
      ['error', 2, []],
    ]);
  });
});
