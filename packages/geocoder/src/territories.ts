/**
 * The country map (every country's territory, from OpenStreetMap — see
 * scripts/build-geocoding.py), loaded once per thread and shared: the geocoder
 * answers labels from it, the host generator samples targets inside it.
 * Worker-safe (no settings, no signals).
 */

import type { GeocoderIndex } from './geocoder-index';
import { loadMap } from './geocoder-load';
import { TERRITORIES_VERSION } from './geocoding-version';
import { dataUrl } from './platform';

export const territoriesUrl = () => `${dataUrl()}geocoding/territories.bin?v=${TERRITORIES_VERSION}`;

let loading: Promise<GeocoderIndex> | null = null;

export function loadTerritories(): Promise<GeocoderIndex> {
  loading ??= loadMap(territoriesUrl()).catch((err) => {
    loading = null; // let a later call retry
    throw err;
  });
  return loading;
}
