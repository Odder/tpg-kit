// E2: the Natural Earth boundaries come from the installed loader. With none installed, a draw
// that needs them and the list itself reject (and nothing is cached); a world draw needs none.
// Installed: the country list is the recorded one, built from the same bytes (the digest), loaded
// once.

import { describe, expect, it } from 'vitest';
import { loadNaturalEarthAreas, setBoundariesLoader } from './areas';
import { generateTargets } from './generator';
import { digest, NATURAL_EARTH } from './golden.test-utils';
import type { GenerationSettings } from './types';

const settings = (over: Partial<GenerationSettings>): GenerationSettings => ({
  area: 'world',
  countryCodes: [],
  customGeoJson: '',
  customGeoJsonName: '',
  targetMode: 'point',
  targetCount: 3,
  minSeparationKm: 0,
  ...over,
});
const NONE = 'No country boundaries are installed (setBoundariesLoader).';

describe('the Natural Earth boundaries', () => {
  it('a draw that needs them fails while none are installed', async () => {
    await expect(generateTargets(settings({ area: 'land' }), undefined, { dataset: 'natural-earth' })).rejects.toThrow(NONE);
    await expect(loadNaturalEarthAreas()).rejects.toThrow(NONE);
  });

  it('a world draw needs none', async () => {
    await expect(generateTargets(settings({}), undefined, { dataset: 'natural-earth' })).resolves.toHaveLength(3);
  });

  it('once installed, the list is the recorded one, loaded once', async () => {
    let calls = 0;
    setBoundariesLoader(async () => {
      calls++;
      return JSON.parse(JSON.stringify(NATURAL_EARTH));
    });
    const list = await loadNaturalEarthAreas();
    expect(digest(JSON.stringify(list))).toBe('fpcphfdodkcmhcbfpkefcdjajacbfpioobbhglndjcmcmcalkdehhcdbhfnjbnfm');
    expect(await loadNaturalEarthAreas()).toBe(list);
    expect(calls).toBe(1);
  });
});
