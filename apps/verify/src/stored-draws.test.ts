// The file's read of a stored draw: GET <Worker>/fairdraw/:code, no credentials, through
// @tpg-kit/client, on the Worker the build names; none without one.
import { buildContract } from '@tpg-kit/fairdraw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { contractReader, getContract, NO_WORKER } from './stored-draws';

const DRAW = buildContract({
  drawTimeUtc: '2026-06-01T10:00:00Z',
  seed: 'synthetic stored draw',
  generation: { area: 'world', countryCodes: [], customGeoJson: '', customGeoJsonName: '', targetMode: 'point', targetCount: 1, minSeparationKm: 0 },
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('on a Worker', () => {
  it('asks GET <Worker>/fairdraw/<code> without credentials, and gives the stored contract', async () => {
    const calls: [string, RequestInit | undefined][] = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      calls.push([url, init]);
      return new Response(JSON.stringify({ contract: DRAW, spec_hash: 'x' }), { status: 200 });
    });
    expect(await contractReader('https://worker.test/')('a b')).toEqual(DRAW);
    expect(calls).toEqual([['https://worker.test/fairdraw/a%20b', { credentials: 'omit' }]]);
  });

  it('gives null for a code the Worker has none for, and throws on any other failure', async () => {
    vi.stubGlobal('fetch', async (url: string) => new Response('', { status: url.endsWith('/Gone') ? 404 : 503 }));
    expect(await contractReader('https://worker.test')('Gone')).toBeNull();
    await expect(contractReader('https://worker.test')('Down')).rejects.toThrow('503');
  });
});

describe('built for no Worker', () => {
  it('reads nothing and says why: a build of this app on its own (__VERIFY_WORKER__ null)', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await expect(contractReader(null)('Draw1')).rejects.toThrow(NO_WORKER);
    await expect(contractReader('')('Draw1')).rejects.toThrow(NO_WORKER);
    await expect(getContract('Draw1')).rejects.toThrow(NO_WORKER);
    expect(fetch).not.toHaveBeenCalled();
  });
});
