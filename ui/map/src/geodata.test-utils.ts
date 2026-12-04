// The real geocoder over @tpg-kit/geodata's files, for the context menu's labels: the platform an app
// installs (D31), with a fetch over the data folder, and the country map loaded before the first case
// (so a case's lookups answer through microtasks only, under the fake timers).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type FetchResponse, setGeocoderPlatform } from '@tpg-kit/geocoder';
import { identifyLocation } from '@tpg-kit/import';

/** Where the tests serve the data folder: the geocoder platform's baseUrl. */
export const DATA_URL = 'https://example.invalid/data/';

/**
 * Installs the geocoder over `dir` (geodata's data/ folder, a path) and loads its country map. A
 * caller builds the path with fileURLToPath(import.meta.url): Vite rewrites `new URL('…',
 * import.meta.url)` into an asset URL in jsdom's (web) mode.
 */
export async function installGeocoder(dir: string): Promise<void> {
  const read = (path: string): Uint8Array | null => {
    try {
      return new Uint8Array(readFileSync(join(dir, path)));
    } catch {
      return null;
    }
  };
  setGeocoderPlatform({
    baseUrl: DATA_URL,
    fetch: async (url: string): Promise<FetchResponse> => {
      const body = url.startsWith(DATA_URL) ? read(url.slice(DATA_URL.length).split('?')[0]) : null;
      if (!body) return { ok: false, status: 404, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) };
      return { ok: true, status: 200, json: async () => JSON.parse(new TextDecoder().decode(body)), arrayBuffer: async () => body.slice().buffer };
    },
  });
  const probe = await identifyLocation(46, 2);
  if (!probe) throw new Error('the geocoder could not load geodata’s country map');
}
