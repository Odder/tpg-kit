// The client's two ways in: the Worker itself (D37's form), or a function that makes it on the
// first hand-off.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createStrategyClient, type StrategyClientCallbacks } from './client';
import { FakeWorker } from './golden.test-utils';
import type { PrecomputeOptions } from './precompute';

beforeAll(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

const callbacks = (): StrategyClientCallbacks => ({ onProgress: vi.fn(), onResult: vi.fn(), onError: vi.fn() });
const opts = (withGroups: boolean): Omit<PrecomputeOptions, 'requestId'> => ({
  currentTarget: { lat: 10, lng: 20 },
  targetMode: 'point',
  myGroupId: 'team-a',
  allGroups: withGroups
    ? [
        {
          id: 'team-a',
          name: 'team-a',
          color: '#ffffff',
          members: [{ id: 'player-a', name: 'player-a', enabled: true, data: { source: 'csv', name: 'player-a', points: [{ lat: 11, lng: 21 }] } }],
        },
      ]
    : [],
  seedPool: [{ lat: 12, lng: 22 }],
});

describe('createStrategyClient', () => {
  it('makes the Worker once, on the first hand-off, and never for an empty field', () => {
    const make = vi.fn(() => new FakeWorker());
    const client = createStrategyClient(make);
    client.runStrategy(opts(false), callbacks());
    expect(make).not.toHaveBeenCalled();
    client.runStrategy(opts(true), callbacks());
    client.runStrategy(opts(true), callbacks());
    expect(make).toHaveBeenCalledTimes(1);
    expect(make.mock.results[0].value.posted.map((m: { requestId: number }) => m.requestId)).toEqual([2, 3]);
  });

  it('takes the Worker itself, and wires it on the first hand-off', () => {
    const worker = new FakeWorker();
    const client = createStrategyClient(worker);
    expect(worker.onmessage).toBeNull();
    const cb = callbacks();
    const id = client.runStrategy(opts(true), cb);
    expect(worker.posted).toHaveLength(1);
    worker.onmessage?.({ data: { type: 'done', requestId: id, recommendations: [], iterationsRun: 0, converged: true, report: null } });
    expect(cb.onResult).toHaveBeenCalledWith([], 0, true, null);
    worker.onerror?.({ message: 'gone' });
    expect(cb.onError).toHaveBeenCalledWith('gone');
  });

  it('keeps each client to its own requests', () => {
    const a = createStrategyClient(() => new FakeWorker());
    const b = createStrategyClient(() => new FakeWorker());
    expect(a.runStrategy(opts(true), callbacks())).toBe(1);
    expect(b.runStrategy(opts(true), callbacks())).toBe(1);
    expect(a.runStrategy(opts(true), callbacks())).toBe(2);
  });
});
