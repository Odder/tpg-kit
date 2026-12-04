// The client's own behaviour (D37): when it makes Workers, and how many.
import { describe, expect, it } from 'vitest';
import { createLineHeatClient } from './client';
import { FakeWorker, SETTINGS, canon } from './golden.test-utils';
import { gridFor } from './grid';

const box = { west: 0, south: 40, east: 1, north: 41 };
const quiet = { onGrid: () => {}, onSums: () => {}, onDone: () => {}, onError: () => {} };

/** Start a run and answer its pilot: how many Workers it ends up with. */
function workersFor(cores: (() => number | undefined) | undefined, rounds = 100): number {
  FakeWorker.reset();
  const client = createLineHeatClient(() => new FakeWorker(), cores ? { hardwareConcurrency: cores } : undefined);
  client.runLineHeat(SETTINGS.world, rounds, quiet);
  FakeWorker.made[0].onmessage?.({ data: { type: 'pilot', id: 1, box, sample: [] } });
  return FakeWorker.made.length;
}

describe('createLineHeatClient', () => {
  it('uses one Worker fewer than the cores, at least 1 and at most 6', () => {
    const table = [1, 2, 3, 4, 5, 7, 8, 64].map((n) => [n, workersFor(() => n)]);
    expect(table).toEqual([
      [1, 1],
      [2, 1],
      [3, 2],
      [4, 3],
      [5, 4],
      [7, 6],
      [8, 6],
      [64, 6],
    ]);
  });

  it('assumes 4 cores when it is not told, or told 0', () => {
    expect(workersFor(undefined)).toBe(3);
    expect(workersFor(() => undefined)).toBe(3);
    expect(workersFor(() => 0)).toBe(3);
  });

  it('makes the pilot at once and the rest when the grid is cut, asking for the cores each run', () => {
    FakeWorker.reset();
    let asked = 0;
    const client = createLineHeatClient(() => new FakeWorker(), { hardwareConcurrency: () => (++asked, 4) });
    client.runLineHeat(SETTINGS.world, 9, quiet);
    expect([asked, FakeWorker.made.length]).toEqual([1, 1]);
    FakeWorker.made[0].onmessage?.({ data: { type: 'pilot', id: 1, box, sample: [] } });
    expect(FakeWorker.made.length).toBe(3);
    const runs = FakeWorker.log.filter((l) => l.startsWith('post') && l.includes('s:"run"'));
    expect(runs).toHaveLength(3);
    expect(runs.every((l) => l.includes(`"grid":${canon(gridFor(box))}`))).toBe(true);
    client.runLineHeat(SETTINGS.world, 9, quiet);
    expect([asked, FakeWorker.made.length]).toEqual([2, 4]);
  });

  it('numbers runs per client, from 1', () => {
    FakeWorker.reset();
    const a = createLineHeatClient(() => new FakeWorker());
    const b = createLineHeatClient(() => new FakeWorker());
    a.runLineHeat(SETTINGS.world, 1, quiet);
    a.runLineHeat(SETTINGS.world, 1, quiet);
    b.runLineHeat(SETTINGS.world, 1, quiet);
    const ids = FakeWorker.log.filter((l) => l.startsWith('post')).map((l) => /"id":n:([0-9a-f]+)/.exec(l)?.[1]);
    const one = new DataView(new ArrayBuffer(8));
    const bitsOf = (n: number) => {
      one.setFloat64(0, n);
      return Array.from(new Uint8Array(one.buffer), (x) => x.toString(16).padStart(2, '0')).join('');
    };
    expect(ids).toEqual([bitsOf(1), bitsOf(2), bitsOf(1)]);
  });
});
