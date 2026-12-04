// The real data, read off disk for the tests: @tpg-kit/geodata's files, a fetch
// that serves them, and the land and country answers worked out straight from
// the files (the references the equivalence tests compare against).
import { readFileSync } from 'node:fs';
import { decodeGeoMap } from './geocoder-format';
import { geocoderFromData, indexPolygons, type GeocoderIndex } from './geocoder-index';
import { cellState, landCell, parseLandIndex, tileGrid } from './land';
import type { FetchLike, FetchResponse } from './platform';

export const DATA = new URL('../node_modules/@tpg-kit/geodata/data/', import.meta.url);
export const readData = (path: string): Buffer => readFileSync(new URL(path, DATA));

/** A made-up site whose data folder is served below a sub-path, as a BASE_URL would put it. */
export const SITE = 'https://example.invalid/';
export const BASE_URL = '/tools/';
export const DATA_URL = `${SITE}tools/data/`;

export interface DiskFetch extends FetchLike {
  /** Every URL asked for, in order. */
  readonly urls: string[];
}

/**
 * fetch over the data folder: a URL under `base` is that file. `fail` gives a
 * URL an HTTP error status instead (or undefined for the file).
 */
export function diskFetch(base = DATA_URL, fail?: (url: string) => number | undefined): DiskFetch {
  const urls: string[] = [];
  const fn = async (url: string): Promise<FetchResponse> => {
    urls.push(url);
    const status = fail?.(url);
    if (status !== undefined) return failed(status);
    if (!url.startsWith(base)) return failed(404);
    let body: Buffer;
    try {
      body = readData(decodeURIComponent(new URL(url).pathname.slice(new URL(base).pathname.length)));
    } catch {
      return failed(404);
    }
    return {
      ok: true,
      status: 200,
      json: async () => JSON.parse(body.toString('utf8')),
      arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer,
    };
  };
  return Object.assign(fn, { urls });
}

function failed(status: number): FetchResponse {
  return {
    ok: false,
    status,
    json: async () => {
      throw new Error('no body');
    },
    arrayBuffer: async () => {
      throw new Error('no body');
    },
  };
}

/** The same random points every run (mulberry32). */
export function seededPoints(seed: number, n: number): { lat: number; lng: number }[] {
  const rng = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return Array.from({ length: n }, () => ({ lat: Math.asin(rng() * 2 - 1) * (180 / Math.PI), lng: rng() * 360 - 180 }));
}

/** Land, worked out straight from the files: the precise coastline, and the coarse one. */
export function landReference() {
  const index = parseLandIndex(JSON.parse(readData('geocoding/land/index.json').toString('utf8')));
  const coarse = geocoderFromData(indexPolygons(decodeGeoMap(new Uint8Array(readData(`geocoding/land/${index.coarse}`)))));
  const tiles = new Map<number, GeocoderIndex>();
  const tileAt = (lat: number, lng: number) => index.tileOf[landCell(lat, lng)];
  const precise = (lat: number, lng: number): boolean => {
    const state = cellState(index, landCell(lat, lng));
    if (state !== 2) return state === 1;
    const t = tileAt(lat, lng);
    if (!tiles.has(t)) {
      const tile = index.tiles[t];
      tiles.set(t, geocoderFromData(indexPolygons(decodeGeoMap(new Uint8Array(readData(`geocoding/land/${tile.file}`))), tileGrid(tile))));
    }
    return (tiles.get(t) as GeocoderIndex).lookup(lat, lng) >= 0;
  };
  const coarseAt = (lat: number, lng: number): boolean => {
    const state = cellState(index, landCell(lat, lng));
    return state === 2 ? coarse.lookup(lat, lng) >= 0 : state === 1;
  };
  const coastal = (lat: number, lng: number) => cellState(index, landCell(lat, lng)) === 2;
  return { index, precise, coarseAt, coastal, tileAt };
}

/** The country map, decoded and indexed straight from the file. */
export const territoriesReference = (): GeocoderIndex => geocoderFromData(indexPolygons(decodeGeoMap(new Uint8Array(readData('geocoding/territories.bin')))));
