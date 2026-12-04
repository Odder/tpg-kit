// createGeocoderClient and loadMap's use of it: the plumbing around the Worker
// the app makes. The fake worker does what the worker does (fetch, decode and
// index, then send the arrays back transferred), so the answers can be compared
// with the calling thread's.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchMapData } from './geocoder-fetch';
import { geocoderTransferables, type GeocoderIndex } from './geocoder-index';
import { DATA_URL, diskFetch, landReference, seededPoints, territoriesReference } from './geodata.test-utils';
import { tileGrid } from './land';
import type { WorkerLike } from './client';
import type { FetchLike } from './platform';
import type { GeocoderWorkerReply, GeocoderWorkerRequest } from './worker-protocol';

interface FakeWorker extends WorkerLike {
  posted: GeocoderWorkerRequest[];
  terminated: boolean;
  /** Answer a held request now. */
  answer(req: GeocoderWorkerRequest): Promise<void>;
}

/** A worker that serves its requests from `fetch`, at once or, when `hold`, when told to. */
function fakeWorker(fetch: FetchLike, hold = false): FakeWorker {
  const w: FakeWorker = {
    onmessage: null,
    onerror: null,
    posted: [],
    terminated: false,
    postMessage(req) {
      w.posted.push(req);
      if (!hold) void w.answer(req);
    },
    terminate() {
      w.terminated = true;
    },
    async answer({ id, url, grid }) {
      let reply: GeocoderWorkerReply;
      try {
        const data = await fetchMapData(url, grid, fetch);
        reply = structuredClone({ id, ok: true, data } as GeocoderWorkerReply, { transfer: geocoderTransferables(data) });
      } catch (err) {
        reply = { id, ok: false, error: err instanceof Error ? err.message : String(err) };
      }
      w.onmessage?.({ data: reply });
    },
  };
  return w;
}

async function fresh(client?: () => import('./client').GeocoderClient) {
  vi.resetModules();
  const platform = await import('./platform');
  const fetch = diskFetch();
  platform.setGeocoderPlatform({ baseUrl: DATA_URL, fetch, client });
  return { fetch, load: await import('./geocoder-load'), clientModule: await import('./client') };
}

const sameAnswers = (a: GeocoderIndex, b: GeocoderIndex) => {
  for (const p of seededPoints(9, 2000)) expect(a.lookup(p.lat, p.lng)).toBe(b.lookup(p.lat, p.lng));
  expect(a.features).toEqual(b.features);
};

const TERRITORIES = `${DATA_URL}geocoding/territories.bin`;

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('a map loaded through the worker client', () => {
  it('answers what the calling thread answers, and the calling thread fetches nothing', async () => {
    const workerFetch = diskFetch();
    let worker: FakeWorker | undefined;
    const { fetch, load, clientModule } = await fresh(() => clientModule.createGeocoderClient((worker = fakeWorker(workerFetch))));
    sameAnswers(await load.loadMap(TERRITORIES), territoriesReference());
    expect(worker?.posted).toEqual([{ id: 1, url: TERRITORIES, grid: undefined }]);
    expect(workerFetch.urls).toEqual([TERRITORIES]);
    expect(fetch.urls).toEqual([]);
  });

  it('gives each request its own answer, whatever order the replies come in', async () => {
    const worker = fakeWorker(diskFetch(), true);
    const { load, clientModule } = await fresh(() => clientModule.createGeocoderClient(worker));
    const tile = landReference().index.tiles[0];
    const grid = tileGrid(tile);
    const a = load.loadMap(TERRITORIES);
    const b = load.loadMap(`${DATA_URL}geocoding/land/${tile.file}`, grid);
    await vi.waitFor(() => expect(worker.posted).toHaveLength(2));
    await worker.answer(worker.posted[1]);
    await worker.answer(worker.posted[0]);
    const [ta, tb] = await Promise.all([a, b]);
    expect(ta.data.grid).toEqual({ x0: -180, y0: -90, nx: 360, ny: 180 });
    expect(tb.data.grid).toEqual(grid);
    sameAnswers(ta, territoriesReference());
  });

  it('rejects when the map fails in the worker, without trying again on the calling thread', async () => {
    const workerFetch = diskFetch(DATA_URL, () => 404);
    const { fetch, load, clientModule } = await fresh(() => clientModule.createGeocoderClient(fakeWorker(workerFetch)));
    await expect(load.loadMap(TERRITORIES)).rejects.toThrow('HTTP 404');
    expect(fetch.urls).toEqual([]);
  });
});

describe('a worker that breaks', () => {
  it('fails what was waiting over to the calling thread, and is never used again', async () => {
    const worker = fakeWorker(diskFetch(), true);
    const { fetch, load, clientModule } = await fresh(() => clientModule.createGeocoderClient(worker));
    const pending = load.loadMap(TERRITORIES);
    await vi.waitFor(() => expect(worker.posted).toHaveLength(1));
    worker.onerror?.({ message: 'failed to load' });
    expect(worker.terminated).toBe(true);
    sameAnswers(await pending, territoriesReference());
    expect(fetch.urls).toEqual([TERRITORIES]);
    await load.loadMap(TERRITORIES);
    expect(worker.posted).toHaveLength(1);
    expect(fetch.urls).toEqual([TERRITORIES, TERRITORIES]);
    expect(console.warn).toHaveBeenCalledWith('[Geocoder] Worker failed, indexing on the main thread:', 'failed to load');
  });

  it('rejects the client’s own waiting loads with "worker failed"', async () => {
    const { clientModule } = await fresh();
    const worker = fakeWorker(diskFetch(), true);
    const client = clientModule.createGeocoderClient(worker);
    const pending = client.load(TERRITORIES);
    expect(client.alive).toBe(true);
    worker.onerror?.({ message: 'failed to load' });
    expect(client.alive).toBe(false);
    await expect(pending).rejects.toThrow('worker failed');
  });
});

describe('without a worker', () => {
  it('a client that can’t be made leaves every load on the calling thread', async () => {
    const make = vi.fn(() => {
      throw new Error('no workers here');
    });
    const { fetch, load } = await fresh(make);
    sameAnswers(await load.loadMap(TERRITORIES), territoriesReference());
    await load.loadMap(TERRITORIES);
    expect(make).toHaveBeenCalledTimes(1);
    expect(fetch.urls).toEqual([TERRITORIES, TERRITORIES]);
    expect(console.warn).toHaveBeenCalledTimes(1);
  });

  it('no client installed (a Worker that draws targets, or Node): the calling thread', async () => {
    const { fetch, load } = await fresh();
    sameAnswers(await load.loadMap(TERRITORIES), territoriesReference());
    expect(fetch.urls).toEqual([TERRITORIES]);
  });
});
