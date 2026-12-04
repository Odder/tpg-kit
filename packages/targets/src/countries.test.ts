// E3: the OpenStreetMap country list from the installed maps. With none installed it rejects (and
// nothing is cached). Installed: the list is the recorded one, built from the same maps (the
// digest), and it's registered for name lookups.

import { describe, expect, it } from 'vitest';
import { countriesLoaded } from './areas';
import { buildCountryAreas, loadCountryAreas } from './countries';
import { COUNTRIES_INFO, digest, fakeOsmMaps } from './golden.test-utils';
import { setOsmMaps } from './osm-maps';

const NONE = 'The OpenStreetMap maps are not installed (setOsmMaps).';

describe('the OpenStreetMap country list', () => {
  it('rejects while no maps are installed', async () => {
    await expect(loadCountryAreas()).rejects.toThrow(NONE);
    expect(countriesLoaded()).toBeNull();
  });

  it('is the recorded list, built from the maps, and registered', async () => {
    const { maps } = fakeOsmMaps();
    const info = JSON.parse(JSON.stringify(COUNTRIES_INFO));
    const built = buildCountryAreas(info, await maps.map(COUNTRIES_INFO.shapes), await maps.territories());
    expect(digest(JSON.stringify(built))).toBe('ojapbfkmojcnfjpdgdgmdmboenljikkppkcblcbmipmcimmgnfbjjpacgcmiekck');
    setOsmMaps(maps);
    const loaded = await loadCountryAreas();
    expect(loaded).toEqual(built);
    expect(countriesLoaded()).toBe(loaded);
    expect(await loadCountryAreas()).toBe(loaded);
  });
});
