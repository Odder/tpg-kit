// What the polygon filter and the KML overlay stores import for My Maps links, from
// @tpg-kit/browser/datasets (with the fetch fetchMyMapsGeoJson takes), so the stores' import lines stay
// one line each.
//
// A My Maps link is read with the site's fetch (siteFetch(), as the tracker's maps are): on a Worker site
// the global fetch; on a mock site the mock backend's network, which answers its own synthetic maps, so
// nothing leaves the mock.
import { fetchMyMapsGeoJson as fetchWith } from '@tpg-kit/browser/datasets';
import { siteFetch } from '@tpg-kit/shell/api';

export { isMyMapsUrl, parseGeoFile } from '@tpg-kit/browser/datasets';

/** fetchMyMapsGeoJson(url), on the site's fetch, looked up at each call (the site is installed by then). */
export function fetchMyMapsGeoJson(url: string): Promise<GeoJSON.FeatureCollection> {
  return fetchWith(url, (kmlUrl) => siteFetch()(kmlUrl));
}
