// Every URL the geocoder asks for, against the URLs the site serves its data at:
// `${import.meta.env.BASE_URL}data/…` resolved against a page of the site. The
// app installs the data folder's absolute URL (baseUrl); with the site's baseUrl,
// the files are asked for at those URLs, version queries included.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BASE_URL, DATA_URL, SITE, diskFetch, landReference } from './geodata.test-utils';

/** Where the site serves a file: its relative URL, resolved against a page of the site. */
const old = (path: string) => new URL(`${BASE_URL}data/${path}`, `${SITE}tools/analysis/proximity`).href;

async function fresh(source?: 'delusional' | 'openstreetmap') {
  vi.resetModules();
  const platform = await import('./platform');
  const fetch = diskFetch();
  platform.setGeocoderPlatform({ baseUrl: DATA_URL, fetch, source: source && (() => source) });
  return {
    fetch,
    geocoder: await import('./geocoder'),
    land: await import('./land'),
    osm: await import('./osm-maps'),
    territories: await import('./territories'),
  };
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('the URLs', () => {
  it('the country map (OpenStreetMap): territories.bin with its version', async () => {
    const { fetch, geocoder, territories } = await fresh();
    expect(await geocoder.loadGeocoder()).toBe(true);
    expect(fetch.urls).toEqual([old('geocoding/territories.bin?v=4edad66f53')]);
    expect(fetch.urls).toEqual(['https://example.invalid/tools/data/geocoding/territories.bin?v=4edad66f53']);
    expect(territories.territoriesUrl()).toBe(fetch.urls[0]);
  });

  it('the Delusional map: geocoding.geojson, with no version', async () => {
    const { fetch, geocoder } = await fresh('delusional');
    expect(await geocoder.loadGeocoder()).toBe(true);
    expect(fetch.urls).toEqual([old('geocoding.geojson')]);
  });

  it('the coastline: the index with its version, then the coarse coastline and the tiles by name', async () => {
    const { fetch, land } = await fresh();
    const ref = landReference();
    expect(await land.loadLandCheck()).not.toBeNull();
    expect(fetch.urls).toEqual([old('geocoding/land/index.json?v=43d9b448f0'), old(`geocoding/land/${ref.index.coarse}`)]);
    expect(ref.index.coarse).toBe('coarse-5b9d8f9a418b.bin');
    // A coastal point's tile.
    const coast = { lat: 43.72, lng: 7.275 };
    expect(ref.coastal(coast.lat, coast.lng)).toBe(true);
    await land.loadLandFor([coast]);
    expect(fetch.urls.slice(2)).toEqual([old(`geocoding/land/${ref.index.tiles[ref.tileAt(coast.lat, coast.lng)].file}`)]);
  });

  it('the country list and its shapes (what targets draws from)', async () => {
    const { fetch, osm } = await fresh();
    const info = (await osm.osmMaps.countriesInfo()) as { shapes: string };
    await osm.osmMaps.map(info.shapes);
    expect(info.shapes).toBe('countries-4de37e4f05a5.bin');
    expect(fetch.urls).toEqual([old('geocoding/countries.json?v=55eb5610fd'), old('geocoding/countries-4de37e4f05a5.bin')]);
  });
});

describe('the platform', () => {
  it('takes only an absolute base URL', async () => {
    vi.resetModules();
    const { setGeocoderPlatform } = await import('./platform');
    expect(() => setGeocoderPlatform({ baseUrl: '/data/', fetch: diskFetch() })).toThrow();
    expect(() => setGeocoderPlatform({ baseUrl: DATA_URL, fetch: diskFetch() })).not.toThrow();
    expect(() => setGeocoderPlatform(null)).not.toThrow();
  });

  it('with none installed, loads fail the way a failed fetch did, and never throw', async () => {
    vi.resetModules();
    const geocoder = await import('./geocoder');
    const land = await import('./land');
    expect(await geocoder.loadGeocoder()).toBe(false);
    expect(await land.loadLandCheck()).toBeNull();
    expect(land.landAt(0, 0)).toBeNull();
  });
});
