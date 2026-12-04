// geocoder.ts through the platform slot, on the real maps: the same answers as
// the index built straight from the files, one shared load, and geocoderReady (a
// Readable now, a Solid signal before) turning true exactly once.
import { getCountryName } from '@tpg-kit/geo';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildGeocoderIndex, type GeocoderIndex } from './geocoder-index';
import { DATA_URL, diskFetch, readData, seededPoints, territoriesReference } from './geodata.test-utils';
import type { FetchLike, GeocodingSource } from './platform';

async function fresh(fetch: FetchLike = diskFetch(), source?: () => GeocodingSource) {
  vi.resetModules();
  const platform = await import('./platform');
  platform.setGeocoderPlatform({ baseUrl: DATA_URL, fetch, source });
  return import('./geocoder');
}

/** What geocode answers, from an index: the feature, named as placeName names it. */
const expected = (index: GeocoderIndex, placeName: (c: readonly string[], n: string) => string, lat: number, lng: number) => {
  const i = index.lookup(lat, lng);
  if (i < 0) return null;
  const f = index.features[i];
  return { code: f.code, claims: f.claims, name: placeName(f.claims, f.name) };
};

const POINTS = seededPoints(3, 3000);

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('loadGeocoder', () => {
  it('loads once for every caller, and geocoderReady turns true once', async () => {
    const fetch = diskFetch();
    const geocoder = await fresh(fetch);
    const seen: boolean[] = [];
    geocoder.geocoderReady.subscribe((v) => seen.push(v));
    expect(geocoder.geocoderReady.get()).toBe(false);
    expect(geocoder.geocode(48.8566, 2.3522)).toBeNull();
    expect(await Promise.all([geocoder.loadGeocoder(), geocoder.loadGeocoder()])).toEqual([true, true]);
    expect(await geocoder.loadGeocoder()).toBe(true);
    expect(fetch.urls).toHaveLength(1);
    expect(seen).toEqual([true]);
    expect(geocoder.geocoderReady.get()).toBe(true);
  });

  it('answers what the country map answers (OpenStreetMap, the default)', async () => {
    const geocoder = await fresh();
    await geocoder.loadGeocoder();
    const ref = territoriesReference();
    for (const p of POINTS) expect(geocoder.geocode(p.lat, p.lng)).toEqual(expected(ref, geocoder.placeName, p.lat, p.lng));
    expect(geocoder.geocodeMany(POINTS.slice(0, 50))).toEqual(POINTS.slice(0, 50).map((p) => geocoder.geocode(p.lat, p.lng)));
    expect(geocoder.geocode(48.8566, 2.3522)?.code).toBe('FR');
  });

  it('answers what the Delusional map answers when that is the source', async () => {
    const fetch = diskFetch();
    const geocoder = await fresh(fetch, () => 'delusional');
    await geocoder.loadGeocoder();
    expect(fetch.urls).toEqual([`${DATA_URL}geocoding.geojson`]);
    const ref = buildGeocoderIndex(JSON.parse(readData('geocoding.geojson').toString('utf8')));
    for (const p of POINTS) expect(geocoder.geocode(p.lat, p.lng)).toEqual(expected(ref, geocoder.placeName, p.lat, p.lng));
  });

  it('resolves false when the map fails, asks for the source again, and retries on the next call', async () => {
    let fail = true;
    const fetch = diskFetch(DATA_URL, () => (fail ? 500 : undefined));
    const source = vi.fn((): GeocodingSource => 'openstreetmap');
    const geocoder = await fresh(fetch, source);
    expect(await geocoder.loadGeocoder()).toBe(false);
    expect(geocoder.geocoderReady.get()).toBe(false);
    expect(console.error).toHaveBeenCalled();
    fail = false;
    expect(await geocoder.loadGeocoder()).toBe(true);
    expect(fetch.urls).toHaveLength(2);
    expect(source).toHaveBeenCalledTimes(2);
    expect(geocoder.geocoderReady.get()).toBe(true);
  });
});

describe('placeName', () => {
  it('names one country by our name for it, else the map’s, else its code', async () => {
    const { placeName } = await fresh();
    expect(placeName(['FR'], 'map name')).toBe(getCountryName('FR'));
    expect(placeName(['QX'], 'Area one')).toBe('Area one');
    expect(placeName(['QX'], '')).toBe('QX');
  });

  it('names land no one claims, and every claimant of a disputed area', async () => {
    const { placeName } = await fresh();
    expect(placeName([], '')).toBe('Unclaimed land');
    expect(placeName([], 'Area one')).toBe('Area one');
    const ar = getCountryName('AR');
    const cl = getCountryName('CL');
    expect(placeName(['AR', 'CL'], '')).toBe(`${ar} / ${cl}`);
    expect(placeName(['AR', 'CL', 'QX'], 'Area one')).toBe(`Area one (${ar} / ${cl} / QX)`);
  });
});

describe('a lookup before the platform is installed', () => {
  it('fails that once, and loads once the platform is installed', async () => {
    vi.resetModules();
    const platform = await import('./platform');
    const geocoder = await import('./geocoder');
    expect(await geocoder.loadGeocoder()).toBe(false);
    expect(geocoder.geocoderReady.get()).toBe(false);
    platform.setGeocoderPlatform({ baseUrl: DATA_URL, fetch: diskFetch() });
    expect(await geocoder.loadGeocoder()).toBe(true);
    expect(geocoder.geocoderReady.get()).toBe(true);
  });
});
