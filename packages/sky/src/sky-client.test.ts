// SkyClient's own behaviour around the Worker it's handed (D37): made at the first call, kept, made
// again after a crash; latest-wins replies. @tpg-kit/browser's sky.golden.test.ts checks it against
// the recorded outputs.
import { describe, expect, it } from 'vitest';
import { SkyClient, type SkyWorker } from './sky-client';

class FakeWorker implements SkyWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: { message?: string }) => void) | null = null;
  posted: Array<{ type: string; id: number }> = [];
  terminated = false;
  postMessage(message: { type: string; id: number }): void {
    this.posted.push(message);
  }
  terminate(): void {
    this.terminated = true;
  }
  reply(data: unknown): void {
    this.onmessage?.({ data });
  }
}

function setup() {
  const workers: FakeWorker[] = [];
  const client = new SkyClient(() => {
    const w = new FakeWorker();
    workers.push(w);
    return w;
  });
  return { client, workers };
}

const analysis = { blob: new Blob(['photo']), dateISO: '2026-01-15T22:00:00Z' };
const analyzed = (id: number) => ({ type: 'analyzed', id, width: 4, height: 3, detections: [], plate: null, labels: [], constellations: [] });

describe('SkyClient', () => {
  it('makes its Worker at the first call and keeps it', async () => {
    const { client, workers } = setup();
    expect(workers).toHaveLength(0);
    const a = client.analyze(analysis);
    const f = client.fix({ analysisId: 1, dateISO: '2026-01-15T22:00:00Z', timeSigmaS: 1 });
    expect(workers).toHaveLength(1);
    expect(workers[0].posted.map((m) => [m.type, m.id])).toEqual([
      ['analyze', 1],
      ['fix', 2],
    ]);
    workers[0].reply(analyzed(1));
    workers[0].reply({ type: 'fixed', id: 2, result: null });
    await expect(a).resolves.toEqual(analyzed(1));
    await expect(f).resolves.toEqual({ type: 'fixed', id: 2, result: null });
  });

  it('reports progress, and resolves a superseded analysis with null', async () => {
    const { client, workers } = setup();
    const stages: string[] = [];
    const first = client.analyze(analysis, (s) => stages.push(s));
    const second = client.analyze(analysis);
    workers[0].reply({ type: 'progress', id: 1, stage: 'detecting' });
    workers[0].reply(analyzed(1));
    workers[0].reply(analyzed(2));
    await expect(first).resolves.toBeNull();
    await expect(second).resolves.toEqual(analyzed(2));
    expect(stages).toEqual(['detecting']);
  });

  it("rejects with the worker's error, and after a crash makes a new Worker", async () => {
    const { client, workers } = setup();
    const a = client.analyze(analysis);
    workers[0].reply({ type: 'error', id: 1, message: 'Not enough stars' });
    await expect(a).rejects.toThrow('Not enough stars');
    const b = client.analyze(analysis);
    const c = client.fix({ analysisId: 2, dateISO: '2026-01-15T22:00:00Z', timeSigmaS: 1 });
    workers[0].onerror?.({});
    await expect(b).rejects.toThrow('Star worker crashed');
    await expect(c).rejects.toThrow('Star worker crashed');
    expect(workers[0].terminated).toBe(true);
    const d = client.analyze(analysis);
    expect(workers).toHaveLength(2);
    workers[1].onerror?.({ message: 'out of memory' });
    await expect(d).rejects.toThrow('out of memory');
  });

  it('dispose ends the Worker and rejects what is waiting', async () => {
    const { client, workers } = setup();
    const a = client.analyze(analysis);
    client.dispose();
    await expect(a).rejects.toThrow('disposed');
    expect(workers[0].terminated).toBe(true);
  });

  it("throws from the call when its Worker can't be made", () => {
    const client = new SkyClient(() => {
      throw new Error('Worker blocked by the page');
    });
    expect(() => client.analyze(analysis)).toThrow('Worker blocked by the page');
  });
});
