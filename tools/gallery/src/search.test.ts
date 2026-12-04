import type { GalleryEntry } from '@tpg-kit/ui';
import { describe, expect, it } from 'vitest';
import type { PackageEntries } from './entries';
import { matches, search } from './search';

const entry = (id: string, extra: Partial<GalleryEntry> = {}): GalleryEntry => ({
  id,
  title: id.split('/')[1],
  covers: [],
  frame: 'block',
  states: [{ id: 'plain', title: 'plain', render: () => null }],
  ...extra,
});

const button = entry('ui/button', { title: 'Button', covers: ['Button'], notes: 'Four variants in three sizes.' });
const flags = entry('ui/flag-text', {
  title: 'FlagText',
  covers: ['FlagText', 'CountryFlag'],
  states: [{ id: 'a-run', title: 'a run of flags', golden: 'FlagText a run of flags', render: () => null }],
});
const map = entry('map/map', { title: 'Map', covers: ['Map'] });
const GROUPS: PackageEntries[] = [
  { pkg: 'ui', entries: [button, flags] },
  { pkg: 'map', entries: [map] },
];

describe('the search', () => {
  it('matches the id, the title, what it covers, the notes, and the states’ ids, titles and goldens, in any case', () => {
    for (const q of ['ui/butt', 'BUTTON', 'variants in', 'countryflag', 'a-run', 'run of', 'flagtext a run'])
      expect([button, flags].filter((e) => matches(e, q)).length, q).toBeGreaterThan(0);
    expect(matches(button, 'countryflag')).toBe(false);
    expect(matches(map, 'nothing like it')).toBe(false);
  });

  it('keeps the packages’ grouping and drops a package left empty', () => {
    expect(search(GROUPS, 'flag')).toEqual([{ pkg: 'ui', entries: [flags] }]);
    expect(search(GROUPS, '  MAP ')).toEqual([{ pkg: 'map', entries: [map] }]);
    expect(search(GROUPS, 'zzz')).toEqual([]);
  });

  it('an empty query shows everything', () => {
    expect(search(GROUPS, '')).toEqual(GROUPS);
    expect(search(GROUPS, '   ')).toEqual(GROUPS);
  });
});
