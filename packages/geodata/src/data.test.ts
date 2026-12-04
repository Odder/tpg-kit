// The data's versions and names are content hashes. These tie each one to the bytes committed
// here, so a file and the version that busts its cache can't drift apart (D34). The geocoding
// versions themselves live in @tpg-kit/geocoder (its geocoding-version.test.ts).
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { COUNTRIES_VERSION } from '@tpg-kit/targets';
import { describe, expect, it } from 'vitest';
import { HOME_PATH } from '../../../tooling/vitest/home-paths.test-utils';

const data = new URL('../data/', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, data));
const sha1 = (bytes: Uint8Array | string) => createHash('sha1').update(bytes).digest('hex');

describe('the countries file', () => {
  it('is the version targets pins (COUNTRIES_VERSION, the first 8 hex digits of its sha1)', () => {
    expect(sha1(read('countries-10m.geojson')).slice(0, 8)).toBe(COUNTRIES_VERSION);
  });
});

describe('the geocoding files', () => {
  const land = readdirSync(new URL('geocoding/land/', data));
  const bins = land.filter((f) => f.endsWith('.bin'));
  const index = JSON.parse(read('geocoding/land/index.json').toString('utf8')) as {
    coarse: string;
    tiles: [number, number, number, string][];
  };

  it('names each tile, the coarse coastline and the country shapes by the first 12 hex digits of their sha1', () => {
    const shapes = readdirSync(new URL('geocoding/', data)).filter((f) => /^countries-.*\.bin$/.test(f));
    expect(shapes).toHaveLength(1);
    expect(shapes[0]).toBe(`countries-${sha1(read(`geocoding/${shapes[0]}`)).slice(0, 12)}.bin`);
    expect(bins).toHaveLength(401);
    for (const f of bins) {
      const hash = sha1(read(`geocoding/land/${f}`)).slice(0, 12);
      expect(f).toBe(f.startsWith('coarse-') ? `coarse-${hash}.bin` : `${hash}.bin`);
    }
  });

  it('lists exactly the land files there are in index.json, and countries.json names the shapes there are', () => {
    expect([index.coarse, ...index.tiles.map((t) => t[3])].sort()).toEqual([...bins].sort());
    expect(land.filter((f) => !f.endsWith('.bin'))).toEqual(['index.json']);
    const info = JSON.parse(read('geocoding/countries.json').toString('utf8')) as { shapes: string };
    expect(readdirSync(new URL('geocoding/', data))).toContain(info.shapes);
  });
});

// D58: the city files Proximity's classic Cities page reads (their source is unknown until they're
// rebuilt from GeoNames). Each folder's index.json names exactly the grid cells there are, and
// cities.json holds the dataset's cities.
describe('the city files', () => {
  for (const [dir, count] of [
    ['city-data', 200],
    ['city-data-full', 1129],
  ] as const)
    it(`${dir}: ${count} cities, and an index of exactly its grid cells`, () => {
      const cities = JSON.parse(read(`${dir}/cities.json`).toString()) as { n: string; lat: number; lng: number }[];
      expect(cities.length).toBe(count);
      expect(cities.every((c) => typeof c.n === 'string' && Number.isFinite(c.lat) && Number.isFinite(c.lng))).toBe(true);
      const index = JSON.parse(read(`${dir}/index.json`).toString()) as Record<string, number>;
      const files = readdirSync(new URL(`${dir}/`, data));
      expect(files.filter((f) => !f.startsWith('grid_')).sort()).toEqual(['cities.json', 'index.json']);
      expect(
        files
          .filter((f) => f.startsWith('grid_'))
          .map((f) => f.slice(5, -5))
          .sort(),
      ).toEqual(Object.keys(index).sort());
    });
});

// D36: committed build output carries no machine paths. These files are built by the scripts
// below them, so neither may name a home directory. The pattern is the privacy sweep's (one for
// both): any match counts here.
describe('no machine paths', () => {
  const HOME = new RegExp(HOME_PATH, 'iu');
  const walk = (dir: URL): URL[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(new URL(`${e.name}/`, dir)) : [new URL(e.name, dir)]));

  it('in the data or the scripts', () => {
    const files = [...walk(data), ...walk(new URL('../scripts/', import.meta.url))];
    // The 408 data files, the 4,391 city files (D58) and the 7 scripts.
    expect(files.length).toBe(408 + 4391 + 7);
    const named = files.filter((f) => HOME.test(readFileSync(f).toString('latin1'))).map((f) => f.pathname);
    expect(named).toEqual([]);
  });
});
