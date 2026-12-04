// The country boundaries a draw over land, water or countries samples, for targets'
// setBoundariesLoader (D31), which main.tsx installs (the site's is ui/shell platform.ts's
// boundariesLoaderFor): embeddedBoundaries reads the dataset baked into the file, and loadBoundaries
// fetches it (targets normalises the features and caches). BOUNDARIES_URL is the build's base ('./'
// in the file: vite.config.ts) and the pinned dataset's version token.
import { COUNTRIES_VERSION } from '@tpg-kit/targets';

/** The dataset a draw is committed against, on the site the file was built for. */
export const BOUNDARIES_URL = `${import.meta.env.BASE_URL}data/countries-10m.geojson?v=${COUNTRIES_VERSION}`;

/**
 * A boundaries dataset baked into the single-file offline verifier (the verify
 * page's download handler fills the #fairdraw-dataset placeholder). The saved
 * file must never fetch — it's airgapped except for drand — and embedding also
 * pins the exact dataset bytes the draw was committed against.
 */
function embeddedBoundaries(): GeoJSON.FeatureCollection | null {
  try {
    const text = typeof document !== 'undefined' ? document.getElementById('fairdraw-dataset')?.textContent : null;
    const parsed = text ? (JSON.parse(text) as GeoJSON.FeatureCollection | null) : null;
    return parsed?.type === 'FeatureCollection' ? parsed : null;
  } catch {
    return null;
  }
}

/** The embedded dataset; else, opened from disk, a refusal; else the site's file. */
export async function loadBoundaries(): Promise<GeoJSON.FeatureCollection> {
  let geojson = embeddedBoundaries();
  if (!geojson) {
    // The offline verifier must not fetch — a boundaries draw only verifies
    // when the dataset was baked in at download time.
    if (typeof location !== 'undefined' && location.protocol === 'file:') {
      throw new Error(
        'This draw samples within country boundaries, which are not baked into this file — ' +
          "download the offline verifier from the draw's verify link (it embeds the map data).",
      );
    }
    const response = await fetch(BOUNDARIES_URL);
    if (!response.ok) throw new Error(`Failed to load country boundaries (${response.status})`);
    geojson = (await response.json()) as GeoJSON.FeatureCollection;
  }
  return geojson;
}
