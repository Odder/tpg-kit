// createGeocoderHandler's own behaviour: it fetches with the fetch it's given, and the client
// (createGeocoderClient) talks to it. worker.golden.test.ts pins the replies.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeocoderClient, type WorkerLike } from './client';
import { fetchMapData } from './geocoder-fetch';
import { geocoderFromData } from './geocoder-index';
import { DATA_URL, diskFetch, seededPoints } from './geodata.test-utils';
import type { GeocoderWorkerReply, GeocoderWorkerRequest } from './worker-protocol';
import { createGeocoderHandler } from './worker';

const COUNTRIES = `${DATA_URL}geocoding/countries-4de37e4f05a5.bin`;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('createGeocoderHandler', () => {
  it('fetches with the fetch it was given, never the global one', async () => {
    vi.stubGlobal('fetch', () => {
      throw new Error('the handler must not reach for the global');
    });
    const fetch = diskFetch();
    const posted: { data: GeocoderWorkerReply; transfer?: ArrayBuffer[] }[] = [];
    await createGeocoderHandler((data, transfer) => void posted.push({ data, transfer }), fetch)({ id: 4, url: COUNTRIES });
    expect(fetch.urls).toEqual([COUNTRIES]);
    expect(posted).toHaveLength(1);
    const { data, transfer } = posted[0];
    expect(data.ok).toBe(true);
    if (!data.ok) return;
    expect(data.id).toBe(4);
    expect(transfer).toHaveLength(13);
    expect(transfer).toContain(data.data.X.buffer);
  });

  it('serves createGeocoderClient: the same answers as the calling thread', async () => {
    const handle = createGeocoderHandler((data, transfer) => {
      const copy = structuredClone(data, { transfer: transfer ?? [] });
      setTimeout(() => worker.onmessage?.({ data: copy }), 0);
    }, diskFetch());
    const worker: WorkerLike = {
      onmessage: null,
      onerror: null,
      postMessage: (req: GeocoderWorkerRequest) => void handle(structuredClone(req)),
      terminate: () => {},
    };
    const client = createGeocoderClient(worker);
    const [viaWorker, missing] = await Promise.allSettled([client.load(COUNTRIES), client.load(`${DATA_URL}missing.bin`)]);
    const here = geocoderFromData(await fetchMapData(COUNTRIES, undefined, diskFetch()));
    expect(viaWorker.status).toBe('fulfilled');
    if (viaWorker.status !== 'fulfilled') return;
    for (const p of seededPoints(11, 2000)) expect(viaWorker.value.lookup(p.lat, p.lng)).toBe(here.lookup(p.lat, p.lng));
    expect(missing).toEqual({ status: 'rejected', reason: new Error('HTTP 404') });
  });
});
