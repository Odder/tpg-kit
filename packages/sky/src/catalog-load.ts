/**
 * Loader for the star data. The app hands it the catalogue's URL (stars.bin is a
 * content-hashed build asset, so the service worker's 30-day cache can never
 * serve a stale catalogue), the star names and a fetch; catalog.ts parses it.
 */

import { parseStarCatalog, type StarCatalog } from './catalog';

/** What the loader reads of a fetch Response. A DOM Response is one. */
export interface StarCatalogResponse {
  ok: boolean;
  status: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface StarCatalogLoaderOptions {
  /** Where stars.bin is served (the app imports `@tpg-kit/sky/data/stars.bin?url`). */
  starsUrl: string;
  /** `data/star-names.json`: [catalogue index, IAU name] pairs. */
  names: Array<[number, string]>;
  /** Reads `starsUrl`; in a page or a Worker, the global fetch. */
  fetch: (url: string) => Promise<StarCatalogResponse>;
}

/**
 * The catalogue, loaded once: calls share the load in flight or done, and a failed load is
 * forgotten, so the next call tries again. It fails with "Star catalogue: HTTP <status>" when the
 * answer isn't OK.
 */
export function createStarCatalogLoader({ starsUrl, names, fetch }: StarCatalogLoaderOptions): () => Promise<StarCatalog> {
  let pending: Promise<StarCatalog> | null = null;

  return function loadStarCatalog(): Promise<StarCatalog> {
    pending ??= fetch(starsUrl)
      .then((r) => {
        if (!r.ok) throw new Error(`Star catalogue: HTTP ${r.status}`);
        return r.arrayBuffer();
      })
      .then((buf) => parseStarCatalog(buf, names as Array<[number, string]>))
      .catch((e) => {
        pending = null;
        throw e;
      });
    return pending;
  };
}
