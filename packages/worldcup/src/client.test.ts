// The client's own behaviour (D37): its two ways in, the Worker made on the first job, and one
// state per client.
import { describe, expect, it, vi } from 'vitest';
import { createWorldCupClient } from './client';
import { FakeWorker, goldenCups } from './golden.test-utils';

const cup = goldenCups()[0];

describe('createWorldCupClient', () => {
  it('makes the Worker once, on the first job, and keeps one job per kind', async () => {
    FakeWorker.reset();
    const make = vi.fn(() => new FakeWorker());
    const client = createWorldCupClient(make);
    expect(make).not.toHaveBeenCalled();
    const sim = client.simulateInWorker(cup.input, 10);
    const analytics = client.analyticsInWorker(cup.data, cup.rows, cup.seeds);
    const sim2 = client.simulateInWorker(cup.input, 20);
    expect(make).toHaveBeenCalledTimes(1);
    expect(await sim).toBeNull(); // superseded by the second simulation; the analytics aren't
    FakeWorker.made[0].onmessage?.({ data: { id: 2, type: 'result', payload: 'analytics' } });
    FakeWorker.made[0].onmessage?.({ data: { id: 3, type: 'result', payload: 'sim' } });
    expect([await analytics, await sim2]).toEqual(['analytics', 'sim']);
  });

  it('takes the Worker itself, and wires it on the first job', async () => {
    FakeWorker.reset();
    const worker = new FakeWorker();
    const client = createWorldCupClient(worker);
    expect(worker.onmessage).toBeNull();
    const progress: number[] = [];
    const job = client.lotteryInWorker(cup.input, 100, (done) => progress.push(done));
    worker.onmessage?.({ data: { id: 1, type: 'progress', done: 7, total: 9 } });
    worker.onerror?.({});
    await expect(job).rejects.toThrow('World Cup worker crashed');
    expect(progress).toEqual([7]);
  });

  it('keeps each client to its own jobs and ids', () => {
    FakeWorker.reset();
    const a = createWorldCupClient(() => new FakeWorker());
    const b = createWorldCupClient(() => new FakeWorker());
    void a.analyticsInWorker(cup.data, [], 0);
    void b.analyticsInWorker(cup.data, [], 0);
    expect(FakeWorker.log.filter((l) => l.startsWith('post')).map((l) => l.slice(0, 30))).toEqual([
      'post #0 {"id":n:3ff00000000000',
      'post #1 {"id":n:3ff00000000000',
    ]);
  });
});
