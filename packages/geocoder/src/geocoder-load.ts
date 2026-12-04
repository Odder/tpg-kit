// Loads a geocoding map as a lookup index: in the shared geocoder worker, or
// on the main thread (a few hundred ms for the country map) when workers
// aren't available.

import { fetchMapData } from './geocoder-fetch';
import { geocoderFromData, type GeoGrid, type GeocoderIndex } from './geocoder-index';
import type { GeocoderClient } from './client';
import { dataUrl, fetch, platform } from './platform';

let worker: GeocoderClient | null | undefined; // undefined: not tried yet; null: unavailable

function getWorker(): GeocoderClient | null {
  if (worker !== undefined) return worker?.alive ? worker : (worker = null);
  // No worker client installed (the generator's workers, Node): decode right
  // here rather than nest a worker.
  const create = platform().client;
  if (!create) return (worker = null);
  try {
    worker = create();
  } catch (err) {
    console.warn('[Geocoder] No worker, indexing on the main thread:', err);
    return (worker = null);
  }
  return worker;
}

export async function loadMap(url: string, grid?: GeoGrid): Promise<GeocoderIndex> {
  const absolute = new URL(url, dataUrl()).href;
  const w = getWorker();
  if (w) {
    try {
      return await w.load(absolute, grid);
    } catch (err) {
      if (w.alive) throw err; // the map failed, not the worker
    }
  }
  return geocoderFromData(await fetchMapData(absolute, grid, fetch));
}
