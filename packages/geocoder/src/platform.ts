// What the app installs (D31): where the data is served, how it's fetched, which
// map the geocoder reads, and the worker that decodes off the main thread. A
// capability slot: the package never reads config, constructs a Worker or uses a
// platform global itself. Install it in every thread that loads maps (the main
// thread, and each Worker that draws targets) before the first load. With none
// installed, a load fails as it does when the data can't be fetched.

import type { GeocoderClient } from './client';

/** Settings → Geocoding data. */
export type GeocodingSource = 'delusional' | 'openstreetmap';

/** What the geocoder reads of a fetch Response. */
export interface FetchResponse {
  ok: boolean;
  status: number;
  arrayBuffer(): Promise<ArrayBuffer>;
  // biome-ignore lint/suspicious/noExplicitAny: what a DOM Response's json() returns
  json(): Promise<any>;
}

/** fetch, as far as the geocoder uses it: one absolute URL, no options. DOM fetch is one. */
export type FetchLike = (url: string) => Promise<FetchResponse>;

export interface GeocoderPlatform {
  /**
   * Where @tpg-kit/geodata's data/ folder is served: an absolute URL ending in
   * "/". The site's is new URL(`${import.meta.env.BASE_URL}data/`, location.href).href.
   */
  baseUrl: string;
  fetch: FetchLike;
  /** Which map loadGeocoder() reads, asked as each load starts. Default 'openstreetmap'. */
  source?: () => GeocodingSource;
  /**
   * A client on a Worker the app created (createGeocoderClient), made when the
   * first map loads. None: maps are decoded on the calling thread.
   */
  client?: () => GeocoderClient;
}

let installed: GeocoderPlatform | null = null;

/** Install the platform (null: none). Throws if baseUrl isn't absolute: a worker resolves relative URLs against itself. */
export function setGeocoderPlatform(p: GeocoderPlatform | null): void {
  if (p) new URL(p.baseUrl);
  installed = p;
}

/** The installed platform. Throws when there's none. */
export function platform(): GeocoderPlatform {
  if (!installed) throw new Error('[Geocoder] No platform installed (setGeocoderPlatform).');
  return installed;
}

/** Where the data folder is served. */
export const dataUrl = (): string => platform().baseUrl;

/** fetch, under the name the package calls. */
export const fetch: FetchLike = (url) => platform().fetch(url);

/** The source to load. Never throws: with nothing installed, the load itself fails. */
export const installedSource = (): GeocodingSource => installed?.source?.() ?? 'openstreetmap';
