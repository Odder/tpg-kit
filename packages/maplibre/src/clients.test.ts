// The three clients' own parts (D43): one client per protocol and host, dispose(), the Workers
// and the pool size passed in. The goldens pin everything else.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSubmissionTileClient } from './explorer/client';
import { createHashClient } from './hash/client';
import type { ProtocolHost, ProtocolLoad, WorkerLike } from './protocol';
import { createRadiusClient } from './radius/client';

/** A host that records what's registered. */
function recordingHost() {
  const calls: string[] = [];
  const loads = new Map<string, ProtocolLoad>();
  const host: ProtocolHost = {
    addProtocol: (name, load) => {
      calls.push(`add ${name}`);
      loads.set(name, load);
    },
    removeProtocol: (name) => {
      calls.push(`remove ${name}`);
      loads.delete(name);
    },
  };
  return { host, calls, loads };
}

/** Workers that take messages and never answer, so calls stay waiting. */
function silentWorkers() {
  const made: { posted: unknown[]; terminated: boolean }[] = [];
  const spawn = (): WorkerLike => {
    const w = { posted: [] as unknown[], terminated: false };
    made.push(w);
    return {
      onmessage: null,
      onerror: null,
      postMessage: (m) => void w.posted.push(m),
      terminate: () => void (w.terminated = true),
    };
  };
  return { made, spawn };
}

const points = [
  { lat: 10, lng: 20 },
  { lat: -30, lng: 45 },
];
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  vi.stubGlobal('Worker', () => {
    throw new Error('a client must not make its own Worker');
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('one client per protocol and host', () => {
  it('throws for a second client of a protocol on the same host, until the first is disposed', () => {
    const { host } = recordingHost();
    const { spawn } = silentWorkers();
    const radius = createRadiusClient(host, spawn);
    expect(() => createRadiusClient(host, spawn)).toThrow('tpgradius:// is already claimed');
    const tiles = createSubmissionTileClient(host, spawn);
    expect(() => createSubmissionTileClient(host, spawn)).toThrow('tpgexplorer:// is already claimed');
    const hash = createHashClient(host, spawn);
    expect(() => createHashClient(host, spawn)).toThrow('tpghash:// is already claimed');
    expect(() => createRadiusClient(recordingHost().host, spawn)).not.toThrow();
    radius.dispose();
    tiles.dispose();
    hash.dispose();
    expect(() => createRadiusClient(host, spawn).dispose()).not.toThrow();
    expect(() => createSubmissionTileClient(host, spawn).dispose()).not.toThrow();
    expect(() => createHashClient(host, spawn).dispose()).not.toThrow();
  });
});

describe('dispose()', () => {
  it('radius: unregisters, ends the Worker, fails what waits, and later calls fail', async () => {
    const { host, calls } = recordingHost();
    const { made, spawn } = silentWorkers();
    const client = createRadiusClient(host, spawn);
    const waiting = client.computeRadiusOutline(points, 400);
    await settle();
    expect(calls).toEqual(['add tpgradius']);
    expect(made).toHaveLength(1);
    client.dispose();
    await expect(waiting).rejects.toThrow('radius client disposed');
    expect(calls).toEqual(['add tpgradius', 'remove tpgradius']);
    expect(made[0].terminated).toBe(true);
    await expect(client.computeDistanceField(points)).rejects.toThrow('radius client disposed');
    expect(calls).toEqual(['add tpgradius', 'remove tpgradius']);
    client.dispose();
    expect(calls).toHaveLength(2);
  });

  it('before any use there is nothing to unregister, and nothing is registered after', async () => {
    const { host, calls } = recordingHost();
    const { made, spawn } = silentWorkers();
    const radius = createRadiusClient(host, spawn);
    const tiles = createSubmissionTileClient(host, spawn);
    const hash = createHashClient(host, spawn);
    radius.dispose();
    tiles.dispose();
    hash.dispose();
    await expect(radius.computeRadiusOutline(points, 400)).rejects.toThrow('radius client disposed');
    expect(tiles.submissionTileUrl(1)).toBe('tpgexplorer://1/{z}/{x}/{y}');
    expect(hash.hashFieldUrls({ targets: points, withinKm: 50, fudgeKm: 0, detail: 6 }).wash).toBe('tpghash://f1/{z}/{x}/{y}');
    expect(calls).toEqual([]);
    expect(made).toEqual([]);
  });

  it('explorer: unregisters, and a URL asked for later registers nothing', async () => {
    const { host, calls } = recordingHost();
    const { made, spawn } = silentWorkers();
    const client = createSubmissionTileClient(host, spawn);
    expect(client.submissionTileUrl(3)).toBe('tpgexplorer://3/{z}/{x}/{y}');
    const waiting = client.setSubmissionPoints(Float64Array.of(1, 2), Float64Array.of(3, 4));
    await settle();
    client.dispose();
    await expect(waiting).rejects.toThrow('explorer tile client disposed');
    expect(made[0].terminated).toBe(true);
    expect(client.submissionTileUrl(4)).toBe('tpgexplorer://4/{z}/{x}/{y}');
    await expect(client.setSubmissionPaint(4, { colour: new Uint8Array(2), order: new Uint8Array(2), palette: [] })).rejects.toThrow(
      'explorer tile client disposed',
    );
    expect(calls).toEqual(['add tpgexplorer', 'remove tpgexplorer']);
  });

  it('hash: ends every Worker, fails the busy and the queued, and later calls fail', async () => {
    vi.stubGlobal('navigator', { hardwareConcurrency: 16 });
    const { host, calls } = recordingHost();
    const { made, spawn } = silentWorkers();
    const client = createHashClient(host, spawn, { poolSize: 2 });
    const urls = client.hashFieldUrls({ targets: points, withinKm: 50, fudgeKm: 0, detail: 6 });
    expect(urls).toEqual({ wash: 'tpghash://f1/{z}/{x}/{y}', marks: 'tpghash://f1/{z}/{x}/{y}/marks' });
    const jobs = [client.countCells(points, 0.1), client.countCells(points, 0.2), client.countCells(points, 0.3)];
    expect(made).toHaveLength(2); // poolSize, not the 4 the cores would give
    expect(made.map((w) => w.posted.length)).toEqual([1, 1]);
    client.dispose();
    for (const job of jobs) await expect(job).rejects.toThrow('hash client disposed');
    expect(made.every((w) => w.terminated)).toBe(true);
    await expect(client.findBestSpot(points, [])).rejects.toThrow('hash client disposed');
    expect(calls).toEqual(['add tpghash', 'remove tpghash']);
  });
});

describe('the hash pool', () => {
  it('takes its size from the cores when the client is made: one fewer, from 1 to 4', () => {
    const sizes: number[] = [];
    for (const cores of [1, 2, 3, 4, 5, 16]) {
      vi.stubGlobal('navigator', { hardwareConcurrency: cores });
      const { made, spawn } = silentWorkers();
      const client = createHashClient(recordingHost().host, spawn);
      vi.stubGlobal('navigator', { hardwareConcurrency: 64 }); // read when made, not later
      void client.countCells(points, 0.1).catch(() => {});
      sizes.push(made.length);
      client.dispose();
    }
    expect(sizes).toEqual([1, 1, 2, 3, 4, 4]);
  });
});

describe('the protocol is registered at first use, not at creation', () => {
  it('radius: nothing after creation; computeDeadzones registers nothing; an outline does', async () => {
    const { host, calls } = recordingHost();
    const { spawn } = silentWorkers();
    const c = createRadiusClient(host, spawn);
    await settle();
    expect(calls).toEqual([]);
    void c.computeDeadzones(points, 3).catch(() => {});
    await settle();
    expect(calls).toEqual([]);
    void c.computeRadiusOutline(points, 100).catch(() => {});
    await settle();
    expect(calls).toEqual(['add tpgradius']);
    c.dispose();
  });

  it('explorer: nothing after creation; a tile URL registers it', async () => {
    const { host, calls } = recordingHost();
    const { spawn } = silentWorkers();
    const c = createSubmissionTileClient(host, spawn);
    await settle();
    expect(calls).toEqual([]);
    c.submissionTileUrl(1);
    expect(calls).toEqual(['add tpgexplorer']);
    c.dispose();
  });
});

describe('dispose() fails a call waiting on the main-thread fallback', () => {
  const noWorker = (): WorkerLike => {
    throw new Error('no Workers here');
  };

  it('radius', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { host } = recordingHost();
    const c = createRadiusClient(host, noWorker);
    const waiting = c.computeRadiusOutline(points, 100);
    c.dispose();
    await expect(waiting).rejects.toThrow('radius client disposed');
  });

  it('explorer', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { host } = recordingHost();
    const c = createSubmissionTileClient(host, noWorker);
    const waiting = c.setSubmissionPoints(new Float64Array([10]), new Float64Array([20]));
    c.dispose();
    await expect(waiting).rejects.toThrow('explorer tile client disposed');
  });
});

describe('the hash pool size', () => {
  it('refuses anything but a whole number of at least 1, before claiming the protocol', () => {
    const { host } = recordingHost();
    const { spawn } = silentWorkers();
    for (const poolSize of [0, -1, 2.5, Number.NaN]) {
      expect(() => createHashClient(host, spawn, { poolSize })).toThrow(RangeError);
    }
    const c = createHashClient(host, spawn, { poolSize: 2 });
    c.dispose();
  });
});
