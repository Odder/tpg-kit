// Fetches, decodes and indexes geocoding maps off the main thread: the
// country map (about a million vertices) and coastline tiles. The index comes
// back as transferred typed arrays (no copy). One worker serves every request.

import { fetchMapData } from './geocoder-fetch';
import { geocoderTransferables } from './geocoder-index';
import type { FetchLike } from './platform';
import type { GeocoderWorkerReply, GeocoderWorkerRequest } from './worker-protocol';

/** Where the handler's replies go: the app's Worker entry hands each to `self.postMessage`. An index's arrays are handed over. */
export type GeocoderPost = (data: GeocoderWorkerReply, transfer?: ArrayBuffer[]) => void;

/**
 * The geocoder Worker's message handler (D37): give it each message's data. `fetch` is the fetch
 * it uses (the app passes `(url) => fetch(url)`). It keeps no state.
 */
export function createGeocoderHandler(post: GeocoderPost, fetch: FetchLike): (req: GeocoderWorkerRequest) => Promise<void> {
  const send = post;

  return async (req: GeocoderWorkerRequest) => {
    const { id, url, grid } = req;
    try {
      const data = await fetchMapData(url, grid, fetch);
      send({ id, ok: true, data }, geocoderTransferables(data));
    } catch (err) {
      send({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  };
}
