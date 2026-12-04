/**
 * Reverse geocoding: which country is a point in? One lookup for the whole
 * app: location labels, country stats, the Explorer. (Land or water is
 * land.ts: the coastline is its own, much bigger map.)
 *
 * The map comes from Settings → Geocoding data:
 *  - 'openstreetmap': every country's territory, its land plus its
 *    territorial sea, from OpenStreetMap through Overture Maps
 *    (scripts/build-geocoding.py), borders within 10 m. Where claims overlap,
 *    or the area is disputed, the point is in an area claimed by all of them.
 *  - 'delusional': the lightweight map, borders drawn out to sea.
 *
 * Loaded once per session (switching source takes a reload), then every
 * lookup is synchronous and indexed (see geocoder-index.ts).
 */

import { createReadable, startTimer, type Readable } from '@tpg-kit/base';
import { getCountryName } from '@tpg-kit/geo';
import type { GeocoderIndex } from './geocoder-index';
import { loadMap } from './geocoder-load';
import { loadTerritories } from './territories';
import { dataUrl, installedSource, type GeocodingSource } from './platform';

export interface Place {
  /** The one country claiming it: ISO 3166-1 alpha-2, upper case; '' when several or none do. */
  code: string;
  /** Every country claiming it, the one holding it first; [] for land no one claims (Bir Tawil). */
  claims: string[];
  /** Display name: the country's, or for a disputed area its name and its claimants'. */
  name: string;
}

// OpenStreetMap: the shared country map (territories.ts — the host generator
// uses the same copy).
const loaders: Record<GeocodingSource, () => Promise<GeocoderIndex>> = {
  openstreetmap: loadTerritories,
  delusional: () => loadMap(`${dataUrl()}geocoding.geojson`),
};

let index: GeocoderIndex | null = null;
let places: Place[] = [];
let loading: Promise<boolean> | null = null;
const ready = createReadable(false);

/** True once the map is loaded and lookups answer. */
export const geocoderReady: Readable<boolean> = ready;

/** "Argentina / Chile", or "Golan Heights (Israel / Syria)". */
export function placeName(claims: readonly string[], mapName: string): string {
  const nameOf = (code: string) => {
    const ours = getCountryName(code);
    return ours && ours !== code ? ours : '';
  };
  if (claims.length === 1) return nameOf(claims[0]) || mapName || claims[0];
  if (claims.length === 0) return mapName || 'Unclaimed land';
  const all = claims.map((c) => nameOf(c) || c).join(' / ');
  return mapName ? `${mapName} (${all})` : all;
}

/** Load the map (once). Resolves false if it couldn't be fetched. */
export function loadGeocoder(): Promise<boolean> {
  if (index) return Promise.resolve(true);
  if (loading) return loading;
  const source = installedSource();
  let failedBeforeAwait = false;
  loading = (async () => {
    const timer = startTimer('LOCATION', 'loadGeocoder');
    try {
      index = await loaders[source]();
      places = index.features.map((f) => ({ code: f.code, claims: f.claims, name: placeName(f.claims, f.name) }));
      ready.set(true);
      timer.stop({ source, features: places.length });
      return true;
    } catch (error) {
      console.error('[Geocoder] Failed to load the country map:', error);
      timer.stop({ source, status: 'failed' });
      if (loading)
        loading = null; // let a later call retry
      else failedBeforeAwait = true; // the assignment below hasn't happened yet
      return false;
    }
  })();
  const attempt = loading;
  if (failedBeforeAwait) loading = null; // a lookup before the platform is installed retries too
  return attempt;
}

/** The place containing the point, or null for open sea (or before the map loads). */
export function geocode(lat: number, lng: number): Place | null {
  if (!index) return null;
  const i = index.lookup(lat, lng);
  return i < 0 ? null : places[i];
}

export function geocodeMany(coords: ReadonlyArray<{ lat: number; lng: number }>): Array<Place | null> {
  return coords.map((c) => geocode(c.lat, c.lng));
}
