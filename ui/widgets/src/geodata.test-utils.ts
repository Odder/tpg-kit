// @tpg-kit/geodata's real files for the tests, served to the geocoder (as packages/import's
// geodata.test-utils.ts does). Widgets doesn't depend on geodata: the folder is the one the
// geocoder's own tests read (its devDependency), found the way Node finds it from there.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import type { FetchLike, FetchResponse } from '@tpg-kit/geocoder';

const fromGeocoder = createRequire(createRequire(import.meta.url).resolve('@tpg-kit/geocoder'));
const DATA = new URL('../', pathToFileURL(fromGeocoder.resolve('@tpg-kit/geodata/data/geocoding/territories.bin')));

/** Where the tests serve the data folder: the geocoder platform's baseUrl. */
export const DATA_URL = 'https://example.invalid/data/';

/** fetch over the data folder (a query string is the cache-buster), keeping every URL asked for. */
export function geodataFetch(): FetchLike & { urls: string[] } {
  const urls: string[] = [];
  const fn = async (url: string): Promise<FetchResponse> => {
    urls.push(url);
    let body: Uint8Array | null = null;
    if (url.startsWith(DATA_URL)) {
      try {
        body = new Uint8Array(readFileSync(new URL(url.slice(DATA_URL.length).split('?')[0], DATA)));
      } catch {}
    }
    if (!body) return { ok: false, status: 404, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) };
    const bytes = body;
    return {
      ok: true,
      status: 200,
      json: async () => JSON.parse(new TextDecoder().decode(bytes)),
      arrayBuffer: async () => bytes.slice().buffer,
    };
  };
  return Object.assign(fn, { urls });
}
