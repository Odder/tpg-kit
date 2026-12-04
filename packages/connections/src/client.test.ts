// The client's own behaviour (D37): the Worker is the app's, made on the first call (or handed in
// as it is), and when it can't be made the engine runs on this thread.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createConnectionsClient, type Request, type WorkerLike } from './client';
import { createConnectionsHandler } from './worker';

const step = (50 / 6371000) * (180 / Math.PI);
const latlng = Float64Array.from([0, 1, 2, 3, 4].flatMap((i) => [i * step, 0]));
const ownerStart = Int32Array.from([0, 1, 2, 3, 4, 5]);

/** A Worker whose other side is a handler, each message on its own macrotask. */
function worker(): WorkerLike & { posted: Request[] } {
  const w: WorkerLike & { posted: Request[] } = {
    posted: [],
    onmessage: null,
    onerror: null,
    postMessage(msg: Request) {
      w.posted.push(msg);
      setTimeout(() => void handle(structuredClone(msg)), 0);
    },
  };
  const handle = createConnectionsHandler((reply) => setTimeout(() => w.onmessage?.({ data: structuredClone(reply) }), 0));
  return w;
}

afterEach(() => vi.restoreAllMocks());

describe('createConnectionsClient', () => {
  it('makes its Worker on the first call, once', async () => {
    const made: ReturnType<typeof worker>[] = [];
    const client = createConnectionsClient(() => {
      const w = worker();
      made.push(w);
      return w;
    });
    expect(made).toHaveLength(0);
    await client.loadPeople(latlng, ownerStart);
    const g = await client.buildGraphAsync(60);
    expect(g.edges).toBe(4);
    expect(made).toHaveLength(1);
    expect(made[0].posted.map((m) => [m.id, m.op])).toEqual([
      [1, 'load'],
      [2, 'build'],
    ]);
  });

  it('takes the Worker itself, and wires it on the first call', async () => {
    const w = worker();
    const client = createConnectionsClient(w);
    expect(w.onmessage).toBeNull();
    await client.loadPeople(latlng, ownerStart);
    expect(w.onmessage).not.toBeNull();
    await expect(client.meetingsAsync([[0, 1]])).rejects.toThrow('Graph not built'); // the worker's error, back
  });

  it("runs the engine on this thread when the Worker can't be made, and says so once", async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const factory = vi.fn(() => {
      throw new Error('no workers here');
    });
    const client = createConnectionsClient(factory);
    await client.loadPeople(latlng, ownerStart);
    expect((await client.buildGraphAsync(60)).sizes).toEqual([5]);
    expect((await client.distanceStatsAsync(0)).diameter).toBe(4);
    expect(factory).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toBe('[connections] worker unavailable, computing on the main thread');
  });

  it('cancels a stream: the Worker is told, and late progress is dropped', async () => {
    const w = worker();
    const client = createConnectionsClient(() => w);
    await client.loadPeople(latlng, ownerStart);
    await client.buildGraphAsync(60);
    const seen: string[] = [];
    const job = client.streamConnectors(0, 3, (p) => {
      seen.push(p.phase);
      job.cancel();
    });
    await job.done;
    expect(seen).toEqual(['betweenness']);
    const cancel = w.posted.at(-1)!;
    expect(cancel).toEqual({ id: 4, op: 'cancel', target: 3 });
  });
});
