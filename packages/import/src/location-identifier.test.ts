// The location identifier over the real geocoder (@tpg-kit/geodata's country map, the platform
// installed as an app does): its labels, its batch keys, enrichment, readiness (geocoderReady is a
// Readable), the timers' names, and what happens with no platform. locations.golden.test.ts pins
// all of it to the recording over many more points.
import { decodeGeoMap, geocoderFromData, indexPolygons, type GeocoderIndex } from '@tpg-kit/geocoder';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DATA_URL, geodataFetch, readGeodata, seededPoints } from './geodata.test-utils';

// Each test loads the country map, about 0.5 s alone: leave room under ci:local's parallel load.
vi.setConfig({ testTimeout: 30_000 });

/** Fresh modules (a new geocoder with nothing loaded), the platform installed unless `install` is false. */
async function fresh(install = true) {
  vi.resetModules();
  const geocoder = await import('@tpg-kit/geocoder');
  const fetch = geodataFetch();
  if (install) geocoder.setGeocoderPlatform({ baseUrl: DATA_URL, fetch });
  const id = await import('./location-identifier');
  return { geocoder, fetch, id, geo: await import('@tpg-kit/geo'), base: await import('@tpg-kit/base') };
}

/** A point inside the map's first feature that `claims` describes (centre of a cell of its box). */
function pointIn(index: GeocoderIndex, claims: (c: string[]) => boolean): { lat: number; lng: number } {
  const { polyFeature, bbox, scale } = index.data;
  for (let p = 0; p < polyFeature.length; p++) {
    if (!claims(index.features[polyFeature[p]].claims)) continue;
    const [w, s, e, n] = [bbox[p * 4], bbox[p * 4 + 1], bbox[p * 4 + 2], bbox[p * 4 + 3]].map((v) => v / scale);
    for (let i = 0; i < 9; i++) {
      for (let j = 0; j < 9; j++) {
        const q = { lat: s + ((i + 0.5) * (n - s)) / 9, lng: w + ((j + 0.5) * (e - w)) / 9 };
        if (index.lookup(q.lat, q.lng) === polyFeature[p]) return q;
      }
    }
  }
  throw new Error('no such feature');
}

const territories = () => geocoderFromData(indexPolygons(decodeGeoMap(readGeodata('geocoding/territories.bin') as Uint8Array)));
const POINTS = seededPoints(7, 2000);

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('identifyLocation', () => {
  it('labels a point with its country: code, claims, name, flag and "flag name"', async () => {
    const { id } = await fresh();
    expect(await id.identifyLocation(46, 2)).toEqual({
      countryCode: 'FR',
      claims: ['FR'],
      countryName: 'France',
      flag: '🇫🇷',
      formatted: '🇫🇷 France',
    });
  });

  it("gives the geocoder's place, with every claimant's flag, and null at sea", async () => {
    const { geocoder, geo, id } = await fresh();
    let sea = 0;
    for (const p of POINTS) {
      const info = await id.identifyLocation(p.lat, p.lng);
      const place = geocoder.geocode(p.lat, p.lng);
      if (!place) {
        sea++;
        expect(info).toBeNull();
        continue;
      }
      const flag = place.claims.map(geo.countryCodeToFlag).join('');
      expect(info).toEqual({ countryCode: place.code, claims: place.claims, countryName: place.name, flag, formatted: `${flag} ${place.name}` });
    }
    expect(sea).toBeGreaterThan(POINTS.length / 3);
    expect(sea).toBeLessThan(POINTS.length);
  });

  it('joins the flags of a disputed area, and shows the globe where no one claims the land', async () => {
    const { geo, id } = await fresh();
    const index = territories();
    const disputed = pointIn(index, (c) => c.length === 2);
    const two = await id.identifyLocation(disputed.lat, disputed.lng);
    expect(two?.countryCode).toBe('');
    expect(two?.claims).toHaveLength(2);
    expect(two?.flag).toBe(`${geo.countryCodeToFlag(two?.claims[0] ?? '')}${geo.countryCodeToFlag(two?.claims[1] ?? '')}`);
    expect(two?.formatted).toBe(`${two?.flag} ${two?.countryName}`);
    const unclaimed = pointIn(index, (c) => c.length === 0);
    const none = await id.identifyLocation(unclaimed.lat, unclaimed.lng);
    expect(none).toMatchObject({ countryCode: '', claims: [], flag: '🌍' });
    expect(none?.formatted).toBe(`🌍 ${none?.countryName}`);
  });
});

describe('identifyLocationsBatch', () => {
  it('answers nothing for no points, without loading the map', async () => {
    const { fetch, id } = await fresh();
    expect(await id.identifyLocationsBatch([])).toEqual(new Map());
    expect(fetch.urls).toEqual([]);
    expect(id.areBoundariesLoaded()).toBe(false);
  });

  it('keys each answer by "lat,lng" at 4 decimals, as identifyLocation answers it', async () => {
    const { id } = await fresh();
    const batch = await id.identifyLocationsBatch(POINTS);
    expect(batch.size).toBe(POINTS.length);
    for (const p of POINTS) expect(batch.get(`${p.lat.toFixed(4)},${p.lng.toFixed(4)}`)).toEqual(await id.identifyLocation(p.lat, p.lng));
    expect([...batch.keys()][0]).toBe(`${POINTS[0].lat.toFixed(4)},${POINTS[0].lng.toFixed(4)}`);
  });

  it('gives points that round alike one key, in the first one’s place; -0 rounds to 0.0000', async () => {
    const { id } = await fresh();
    const batch = await id.identifyLocationsBatch([
      { lat: 46.00001, lng: 2 },
      { lat: 0.5, lng: -30 },
      { lat: 46.00004, lng: 2.00002 },
      { lat: -0, lng: -0 },
      { lat: -0.00001, lng: 0 },
    ]);
    expect([...batch.keys()]).toEqual(['46.0000,2.0000', '0.5000,-30.0000', '0.0000,0.0000', '-0.0000,0.0000']);
    expect(batch.get('46.0000,2.0000')?.countryCode).toBe('FR');
    expect(batch.get('0.5000,-30.0000')).toBeNull();
  });

  it('identifyLocations (deprecated) is the same batch, and never reports progress', async () => {
    const { id } = await fresh();
    const progress = vi.fn();
    expect(await id.identifyLocations(POINTS.slice(0, 50), progress)).toEqual(await id.identifyLocationsBatch(POINTS.slice(0, 50)));
    expect(progress).not.toHaveBeenCalled();
  });
});

describe('the map loads once, and areBoundariesLoaded says when it has', () => {
  it('is false before and while loading, true once loaded, as geocoderReady is', async () => {
    const { fetch, geocoder, id } = await fresh();
    expect(id.areBoundariesLoaded()).toBe(false);
    id.preloadBoundaries();
    expect(id.areBoundariesLoaded()).toBe(false);
    const [one, batch] = await Promise.all([
      id.identifyLocation(46, 2),
      id.identifyLocationsBatch(POINTS.slice(0, 10)),
      id.enrichPointsWithLocation([{ lat: 46, lng: 2 }]),
    ]);
    expect(one?.countryCode).toBe('FR');
    expect(batch.size).toBe(10);
    expect(fetch.urls).toHaveLength(1);
    expect(id.areBoundariesLoaded()).toBe(true);
    expect(geocoder.geocoderReady.get()).toBe(true);
  });
});

describe('enrichPointsWithLocation', () => {
  it('labels the points that have no location, keeps those that do, and leaves the sea alone', async () => {
    const { id } = await fresh();
    const points: { lat: number; lng: number; location?: string }[] = [
      { lat: 46, lng: 2 },
      { lat: 46, lng: 2, location: 'kept' },
      { lat: 46, lng: 2, location: '' },
      { lat: 0.5, lng: -30 },
    ];
    const progress = vi.fn();
    await id.enrichPointsWithLocation(points, progress);
    expect(points).toEqual([
      { lat: 46, lng: 2, location: '🇫🇷 France' },
      { lat: 46, lng: 2, location: 'kept' },
      { lat: 46, lng: 2, location: '🇫🇷 France' },
      { lat: 0.5, lng: -30 },
    ]);
    expect(progress.mock.calls).toEqual([[100]]);
  });

  it('does nothing for no points: no load, no progress', async () => {
    const { fetch, id } = await fresh();
    const progress = vi.fn();
    await id.enrichPointsWithLocation([], progress);
    expect(progress).not.toHaveBeenCalled();
    expect(fetch.urls).toEqual([]);
  });
});

describe('with no platform installed', () => {
  it('answers null, and skips enrichment with a warning, as when the map could not be fetched', async () => {
    const { id } = await fresh(false);
    expect(await id.identifyLocation(46, 2)).toBeNull();
    const points = [{ lat: 46, lng: 2 }];
    const progress = vi.fn();
    await id.enrichPointsWithLocation(points, progress);
    expect(points).toEqual([{ lat: 46, lng: 2 }]);
    expect(progress).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledWith('[LocationID] No country map loaded, skipping enrichment');
    expect(console.error).toHaveBeenCalled();
    expect(id.areBoundariesLoaded()).toBe(false);
  });
});

describe('the timers', () => {
  it('keep their categories and names', async () => {
    const { base, id } = await fresh();
    const threshold = base.perfConfig.logThresholdMs;
    base.perfConfig.logThresholdMs = 0;
    try {
      await id.identifyLocationsBatch(POINTS.slice(0, 20));
      await id.enrichPointsWithLocation(POINTS.slice(0, 20).map((p) => ({ ...p })));
    } finally {
      base.perfConfig.logThresholdMs = threshold;
    }
    const said = [console.log, console.warn, console.error].flatMap((f) => vi.mocked(f).mock.calls.map((c) => String(c[0])));
    for (const line of [
      '[PERF:LOCATION] loadGeocoder: ',
      '[PERF:LOCATION] identifyLocationsBatch: ',
      '[PERF:BATCH] identifyLocationsBatch: ',
      '[PERF:LOCATION] enrichPointsWithLocation: ',
      '[PERF:BATCH] enrichPointsWithLocation: ',
    ]) {
      expect(said.some((s) => s.includes(line))).toBe(true);
    }
  });
});

describe('the country names and flags', () => {
  it('are @tpg-kit/geo’s, re-exported', async () => {
    const { geo, id } = await fresh();
    expect(id.getCountryName).toBe(geo.getCountryName);
    expect(id.countryCodeToFlag).toBe(geo.countryCodeToFlag);
  });
});
