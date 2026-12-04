// cities.ts: the city data is read from the site's data folder (site.platform.dataUrl, where
// @tpg-kit/geodata's data/ is served, D58), at each call; a site without a data folder has no city
// data, and a load fails as an unreachable fetch does. These cases pin it on made-up cities: the files
// it asks for, the grid cells near a target, the pairs it ranks.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let dataUrl: string | undefined;
/** No site installed yet: the real installedSite, which throws then. */
let noSite = false;
vi.mock('@tpg-kit/shell', async (original) => {
  const shell = await original<typeof import('@tpg-kit/shell')>();
  return { installedSite: () => (noSite ? shell.installedSite() : { platform: dataUrl === undefined ? {} : { dataUrl } }) };
});

const DATA = 'https://site.example.invalid/data/';
const CITIES = [
  { n: 'City A', lat: 48, lng: 2 },
  { n: 'City B', lat: 50, lng: 4 },
  { n: 'City C', lat: -33, lng: 151 },
];
// (48 + 90) / 5 → 27, (2 + 180) / 5 → 36: the 5° cell City A's pair is filed under
const INDEX = { '27_36': 1 };
const GRID = [[0, 1, 49, 3, 250]];

const asked: string[] = [];
let errors: string[] = [];

beforeEach(() => {
  vi.resetModules();
  noSite = false;
  asked.length = 0;
  errors = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      asked.push(url);
      const file = url.slice(url.lastIndexOf('/') + 1);
      const body = file === 'cities.json' ? CITIES : file === 'index.json' ? INDEX : file === 'grid_27_36.json' ? GRID : null;
      return body === null ? new Response('', { status: 404 }) : new Response(JSON.stringify(body), { status: 200 });
    }),
  );
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void errors.push(args.map(String).join(' ')));
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('with a data folder', () => {
  it("reads the cities and the grid index from the folder's city-data, once", async () => {
    dataUrl = DATA;
    const cities = await import('./cities');
    expect(cities.isDatasetLoaded('top200')).toBe(false);
    expect(await cities.loadCityData()).toBe(true);
    expect(await cities.loadCityData('top200')).toBe(true);
    expect(asked).toEqual([`${DATA}city-data/cities.json`, `${DATA}city-data/index.json`]);
    expect([cities.getCityCount(), cities.getCities()[2].n, cities.isDatasetLoaded('top200'), cities.isDatasetLoaded('full')]).toEqual([
      3,
      'City C',
      true,
      false,
    ]);
    expect(cities.getDatasetInfo('top200')).toEqual({ dir: `${DATA}city-data`, name: 'Top 200 Cities' });
    expect(cities.getDatasetInfo('full')).toEqual({ dir: `${DATA}city-data-full`, name: 'Full (1000+ Cities)' });
  });

  it('ranks the pairs filed near a target by their midpoint, reading each grid cell once', async () => {
    dataUrl = DATA;
    const cities = await import('./cities');
    const pairs = await cities.findBestCityPairs({ lat: 49, lng: 3 }, 'full', 5);
    expect(pairs.map((p) => [p.cityA.n, p.cityB.n, p.midpoint, p.distanceAB, p.distanceToTarget])).toEqual([['City A', 'City B', { lat: 49, lng: 3 }, 250, 0]]);
    await cities.findBestCityPairs({ lat: 49.5, lng: 3 }, 'full', 5);
    expect(asked.filter((u) => u.includes('grid_'))).toEqual([`${DATA}city-data-full/grid_27_36.json`]);
    expect(asked.filter((u) => u.includes('city-data/'))).toEqual([]);
  });

  it('fails when a file is missing', async () => {
    dataUrl = DATA;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 404 })),
    );
    const cities = await import('./cities');
    expect(await cities.loadCityData('full')).toBe(false);
    expect(errors).toEqual(['Failed to load full city data']);
    expect(await cities.findBestCityPairs({ lat: 0, lng: 0 })).toEqual([]);
  });
});

describe('without a data folder', () => {
  it('has no city data: nothing is fetched, and the load fails as an unreachable fetch did', async () => {
    dataUrl = undefined;
    const cities = await import('./cities');
    expect(cities.getDatasetInfo('top200')).toEqual({ dir: null, name: 'Top 200 Cities' });
    expect(await cities.loadCityData()).toBe(false);
    expect(asked).toEqual([]);
    expect(errors).toEqual(['Error loading top200 city data: Error: the site has no data folder']);
    expect(await cities.findBestCityPairs({ lat: 49, lng: 3 })).toEqual([]);
  });
});

describe('before a site is installed', () => {
  // The folder is read inside the try: read outside it, the load would throw instead of failing.
  it('fails as an unreachable fetch did: logged, false, nothing fetched', async () => {
    noSite = true;
    const cities = await import('./cities');
    expect(await cities.loadCityData('full')).toBe(false);
    expect(await cities.findBestCityPairs({ lat: 49, lng: 3 })).toEqual([]);
    expect(asked).toEqual([]);
    expect(errors).toEqual([
      'Error loading full city data: Error: @tpg-kit/shell: no site is installed yet (installSite, which ShellApp calls).',
      'Error loading top200 city data: Error: @tpg-kit/shell: no site is installed yet (installSite, which ShellApp calls).',
    ]);
  });
});
