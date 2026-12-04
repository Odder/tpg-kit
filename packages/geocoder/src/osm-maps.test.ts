// osmMaps is what the app hands targets' setOsmMaps. It has targets' OsmMaps shape
// without depending on targets: the assignment below is the type check (the test
// program compiles it), and the rest pins the country list's own fetch.
// generator-osm.test.ts draws targets through it.
import type { MapIndex, OsmMaps } from '@tpg-kit/targets';
import { describe, expect, it, vi } from 'vitest';
import { DATA_URL, diskFetch, readData } from './geodata.test-utils';
import { osmMaps } from './osm-maps';
import { setGeocoderPlatform } from './platform';

const fits: OsmMaps = osmMaps;

describe('osmMaps', () => {
  it('fits targets’ OsmMaps, and its maps fit MapIndex', async () => {
    setGeocoderPlatform({ baseUrl: DATA_URL, fetch: diskFetch() });
    const territories: MapIndex = await fits.territories();
    expect(territories.features.length).toBeGreaterThan(0);
    expect(territories.lookup(48.8566, 2.3522)).toBeGreaterThanOrEqual(0);
  });

  it('reads the country list as it is on disk', async () => {
    setGeocoderPlatform({ baseUrl: DATA_URL, fetch: diskFetch() });
    expect(await osmMaps.countriesInfo()).toEqual(JSON.parse(readData('geocoding/countries.json').toString('utf8')));
  });

  it('fails the country list with a message naming the status', async () => {
    setGeocoderPlatform({ baseUrl: DATA_URL, fetch: diskFetch(DATA_URL, () => 503) });
    await expect(osmMaps.countriesInfo()).rejects.toThrow('Failed to load the country list (503)');
  });

  it('loads land through the same land module the geocoder uses', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetch = diskFetch();
    setGeocoderPlatform({ baseUrl: DATA_URL, fetch });
    const check = await osmMaps.landCheck();
    expect(check?.(48.8566, 2.3522)).toBe(true);
    expect(check?.(0, -30)).toBe(false);
    await osmMaps.loadLandFor([{ lat: 43.72, lng: 7.275 }]);
    expect(osmMaps.preciseLandAt(43.72, 7.275)).not.toBeNull();
    expect(await osmMaps.preloadLandTiles([[7, 43, 8, 44]])).toBe(true);
  });
});
