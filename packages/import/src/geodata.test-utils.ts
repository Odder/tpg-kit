// @tpg-kit/geodata's real files for the tests, a fetch that serves them to the geocoder, and seeded
// points. (The geocoder's own tests have the same helpers in packages/geocoder/src/geodata.test-utils.ts.)
import { readFileSync } from 'node:fs';
import type { FetchLike, FetchResponse } from '@tpg-kit/geocoder';

const DATA = new URL('../node_modules/@tpg-kit/geodata/data/', import.meta.url);

/** A file of geodata's data/ folder, or null when there's none. */
export function readGeodata(path: string): Uint8Array | null {
  try {
    return new Uint8Array(readFileSync(new URL(path, DATA)));
  } catch {
    return null;
  }
}

/** Where the tests serve the data folder: the geocoder platform's baseUrl. */
export const DATA_URL = 'https://example.invalid/data/';

/** fetch over the data folder (a query string is the cache-buster), keeping every URL asked for. */
export function geodataFetch(): FetchLike & { urls: string[] } {
  const urls: string[] = [];
  const fn = async (url: string): Promise<FetchResponse> => {
    urls.push(url);
    const body = url.startsWith(DATA_URL) ? readGeodata(url.slice(DATA_URL.length).split('?')[0]) : null;
    if (!body) return { ok: false, status: 404, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) };
    return {
      ok: true,
      status: 200,
      json: async () => JSON.parse(new TextDecoder().decode(body)),
      arrayBuffer: async () => body.slice().buffer,
    };
  };
  return Object.assign(fn, { urls });
}

/** The same random points every run (mulberry32), uniform on the sphere. */
export function seededPoints(seed: number, n: number): { lat: number; lng: number }[] {
  let s = seed;
  const rng = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return Array.from({ length: n }, () => ({ lat: Math.asin(rng() * 2 - 1) * (180 / Math.PI), lng: rng() * 360 - 180 }));
}
