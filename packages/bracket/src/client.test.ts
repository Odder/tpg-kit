// The client's own behaviour (D37): its two ways in, the Worker made on the first job, and one
// state per client.
import { describe, expect, it, vi } from 'vitest';
import { createBracketClient } from './client';
import { FakeWorker } from './golden.test-utils';

describe('createBracketClient', () => {
  it('makes the Worker once, on the first job', async () => {
    FakeWorker.reset();
    const make = vi.fn(() => new FakeWorker());
    const client = createBracketClient(make);
    expect(make).not.toHaveBeenCalled();
    const first = client.pairwiseInWorker([], 0);
    const second = client.pairwiseInWorker([], 0);
    expect(make).toHaveBeenCalledTimes(1);
    expect(await first).toBeNull(); // superseded by the second
    FakeWorker.made[0].onmessage?.({ data: { id: 2, type: 'result', payload: 'ok' } });
    expect(await second).toBe('ok');
  });

  it('takes the Worker itself, and wires it on the first job', async () => {
    FakeWorker.reset();
    const worker = new FakeWorker();
    const client = createBracketClient(worker);
    expect(worker.onmessage).toBeNull();
    const job = client.pairwiseInWorker([], 0);
    expect(worker.onmessage).not.toBeNull();
    expect(FakeWorker.log).toEqual(['spawn #0', expect.stringMatching(/^post #0 /)]);
    worker.onerror?.({ message: 'gone' });
    await expect(job).rejects.toThrow('gone');
  });

  it('keeps each client to its own jobs and ids', () => {
    FakeWorker.reset();
    const a = createBracketClient(() => new FakeWorker());
    const b = createBracketClient(() => new FakeWorker());
    void a.pairwiseInWorker([], 0);
    void b.pairwiseInWorker([], 0);
    void a.pairwiseInWorker([], 0);
    // a's second job cancels its first; b's is untouched, and both started at id 1
    expect(FakeWorker.log.filter((l) => l.startsWith('post'))).toEqual([
      expect.stringMatching(/^post #0 \{"id":n:3ff0/),
      expect.stringMatching(/^post #1 \{"id":n:3ff0/),
      expect.stringMatching(/^post #0 \{"kind":s:"cancel","targetId":n:3ff0/),
      expect.stringMatching(/^post #0 \{"id":n:4000/),
    ]);
  });
});
