// The Natural Earth list's two orders. tpg-gen.v1–v4 draw from it sorted by name under
// the default locale, as they always did; v5 on keep the file's own order, so a v5 draw is the same
// on every machine. The fixture's names are ones collations disagree on: cs sorts Ch after H, lt
// sorts Y with I, et sorts Z after S. Each case re-imports the package with a default forced
// (default-locale.test-utils.ts), so the list is sorted afresh, as on a machine with that default.

import { describe, expect, it, vi } from 'vitest';
import { forceDefaultLocale } from './default-locale.test-utils';
import { digest } from './golden.test-utils';
import { createSeededRng, sha256, utf8 } from './seeded-stream.test-utils';
import type * as Targets from './index';
import type { GenerationSettings } from './types';

const box = (w: number, s: number): GeoJSON.Polygon => ({
  type: 'Polygon',
  coordinates: [
    [
      [w, s],
      [w + 8, s],
      [w + 8, s + 6],
      [w, s + 6],
      [w, s],
    ],
  ],
});
// Names come from geo's table: Iceland, Chad, Yemen, Czechia, Hungary, Japan, Cyprus, Chile.
const FILE_ORDER = ['IS', 'TD', 'YE', 'CZ', 'HU', 'JP', 'CY', 'CL'];
const FIXTURE: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: FILE_ORDER.map((code, i) => ({ type: 'Feature', properties: { iso_a2: code }, geometry: box(-160 + 40 * i, -40 + 10 * (i % 4)) })),
};

/** The by-name order each default gives (keys). */
const BY_NAME: Record<string, string[]> = {
  'en-US': ['TD', 'CL', 'CY', 'CZ', 'HU', 'IS', 'JP', 'YE'],
  da: ['TD', 'CL', 'CY', 'CZ', 'HU', 'IS', 'JP', 'YE'],
  cs: ['CY', 'CZ', 'HU', 'TD', 'CL', 'IS', 'JP', 'YE'],
  lt: ['TD', 'CL', 'CY', 'CZ', 'HU', 'IS', 'YE', 'JP'],
  et: ['TD', 'CL', 'CZ', 'CY', 'HU', 'IS', 'JP', 'YE'],
};

const LAND: GenerationSettings = {
  area: 'land',
  countryCodes: [],
  customGeoJson: '',
  customGeoJsonName: '',
  targetMode: 'point',
  targetCount: 12,
  minSeparationKm: 0,
};

/** The package freshly imported under a forced default, with the fixture installed. */
async function under<T>(tag: string, run: (targets: typeof Targets) => Promise<T>): Promise<T> {
  const restore = forceDefaultLocale(tag);
  try {
    vi.resetModules();
    const targets = await import('./index');
    targets.setBoundariesLoader(async () => JSON.parse(JSON.stringify(FIXTURE)));
    return await run(targets);
  } finally {
    restore();
  }
}

const draw = (targets: typeof Targets, algo: string) =>
  targets.generateTargets(LAND, undefined, { algo, dataset: 'natural-earth', rng: createSeededRng(sha256(utf8(`order-${algo}`))) });

describe('the Natural Earth orders', () => {
  it('v1–v4 and no id sort by name; v5 and later keep the file order', async () => {
    const targets = await import('./index');
    expect([undefined, 'tpg-gen.v1', 'tpg-gen.v2', 'tpg-gen.v3', 'tpg-gen.v4'].map((a) => targets.naturalEarthOrder(a))).toEqual(Array(5).fill('by-name'));
    expect([targets.GEN_ALGO_V5, 'tpg-gen.v6'].map((a) => targets.naturalEarthOrder(a))).toEqual(['file', 'file']);
  });

  it.each(Object.keys(BY_NAME))('%s: by name follows the default collation; the file order never does', async (tag) => {
    const lists = await under(tag, async (targets) => ({
      byName: (await targets.loadNaturalEarthAreas('by-name')).map((a) => a.key),
      file: (await targets.loadNaturalEarthAreas('file')).map((a) => a.key),
      default: (await targets.loadNaturalEarthAreas()).map((a) => a.key),
    }));
    expect(lists).toEqual({ byName: BY_NAME[tag], file: FILE_ORDER, default: BY_NAME[tag] });
  });

  it('a v5 draw is the same under every default; a v4 one follows the collation (the known limit)', async () => {
    const v5: Record<string, string> = {};
    const v4: Record<string, string> = {};
    for (const tag of Object.keys(BY_NAME)) {
      await under(tag, async (targets) => {
        v5[tag] = digest(JSON.stringify(await draw(targets, targets.GEN_ALGO_V5)));
        v4[tag] = digest(JSON.stringify(await draw(targets, targets.GEN_ALGO_V4)));
      });
    }
    expect(new Set(Object.values(v5)).size).toBe(1);
    expect(v5['en-US']).toBe('coiokcdpkoobblcpikbcjgkepgkkeedpifhgojeoaedahdcnedfeplclhffmmijj');
    expect(v4.da).toBe(v4['en-US']);
    for (const tag of ['cs', 'lt', 'et']) expect(v4[tag], tag).not.toBe(v4['en-US']);
    expect(v5['en-US']).not.toBe(v4['en-US']);
  });

  it('loads the file once and keeps each order apart, whichever is asked for first', async () => {
    for (const first of ['by-name', 'file'] as const) {
      await under('en-US', async (targets) => {
        let calls = 0;
        targets.setBoundariesLoader(async () => {
          calls++;
          return JSON.parse(JSON.stringify(FIXTURE));
        });
        const other = first === 'file' ? 'by-name' : 'file';
        const [a, b] = await Promise.all([targets.loadNaturalEarthAreas(first), targets.loadNaturalEarthAreas(other)]);
        const lists = { [first]: a, [other]: b } as Record<'by-name' | 'file', Targets.CountryArea[]>;
        expect(
          lists.file.map((x) => x.key),
          first,
        ).toEqual(FILE_ORDER);
        expect(
          lists['by-name'].map((x) => x.key),
          first,
        ).toEqual(BY_NAME['en-US']);
        expect(await targets.loadNaturalEarthAreas('file')).toBe(lists.file);
        expect(await targets.loadNaturalEarthAreas('by-name')).toBe(lists['by-name']);
        expect(await targets.loadNaturalEarthAreas()).toBe(lists['by-name']);
        expect(new Set(lists['by-name'])).toEqual(new Set(lists.file)); // the same areas, two orders
        expect(calls, first).toBe(1);
      });
    }
  });
});
