// E3: the OpenStreetMap sampling over the installed maps. With none installed, loading it and a
// draw over land reject, and a later install works. Installed: membership, parts and the land
// loaders answer as recorded (the digest), and a countries draw with nothing
// selected says so.

import { describe, expect, it } from 'vitest';
import { generateTargets } from './generator';
import { digest, fakeOsmMaps, probeOsm } from './golden.test-utils';
import { setOsmMaps } from './osm-maps';
import { loadOsmSampling } from './osm-sampling';
import type { GenerationSettings } from './types';

const settings = (over: Partial<GenerationSettings>): GenerationSettings => ({
  area: 'world',
  countryCodes: [],
  customGeoJson: '',
  customGeoJsonName: '',
  targetMode: 'point',
  targetCount: 1,
  minSeparationKm: 0,
  ...over,
});
const NONE = 'The OpenStreetMap maps are not installed (setOsmMaps).';

describe('the OpenStreetMap sampling', () => {
  it('rejects while no maps are installed', async () => {
    await expect(loadOsmSampling()).rejects.toThrow(NONE);
    await expect(generateTargets(settings({ area: 'land' }))).rejects.toThrow(NONE);
  });

  it('answers as recorded, once installed', async () => {
    const { maps, log } = fakeOsmMaps();
    setOsmMaps(maps);
    expect(digest(JSON.stringify(await probeOsm(await loadOsmSampling(), log)))).toBe('cabpoepghdkjnpbapehijhbinmkjlhnnbojkjmjnlaaogplacbfcojelknifkiio');
  });

  it('a countries draw with nothing selected says so', async () => {
    await expect(generateTargets(settings({ area: 'countries' }))).rejects.toThrow('No countries selected — pick at least one.');
  });
});
