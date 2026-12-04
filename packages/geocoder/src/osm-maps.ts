// The maps @tpg-kit/targets draws countries and land from: what the app hands
// targets' setOsmMaps (D31). It has the shape of targets' OsmMaps, without
// depending on targets (osm-maps.test.ts checks the fit).
//
//   setOsmMaps(osmMaps);

import { loadMap } from './geocoder-load';
import { COUNTRIES_INFO_VERSION } from './geocoding-version';
import { loadLandCheck, loadLandFor, preciseLandAt, preloadLandTiles } from './land';
import { dataUrl, fetch } from './platform';
import { loadTerritories } from './territories';

export const osmMaps = {
  /** The country map (territories.bin), indexed. */
  territories: loadTerritories,
  /** The country list's info (countries.json). */
  countriesInfo: async (): Promise<unknown> => {
    const res = await fetch(`${dataUrl()}geocoding/countries.json?v=${COUNTRIES_INFO_VERSION}`);
    if (!res.ok) throw new Error(`Failed to load the country list (${res.status})`);
    return res.json();
  },
  /** A map file countries.json names (the countries' light shapes), indexed. */
  map: (file: string) => loadMap(`${dataUrl()}geocoding/${file}`),
  landCheck: loadLandCheck,
  preloadLandTiles,
  loadLandFor,
  preciseLandAt,
};
