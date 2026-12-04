// The radius tiles against their recording (radius.golden.test-utils.ts says how), byte for byte,
// with the vector-tile Writer from @tpg-kit/base.
import { describe, expect, it } from 'vitest';
import { encodeTile } from './mvt';
import { budgetCorpus, digest, encodeCorpus, serviceCorpus } from './radius.golden.test-utils';
import { RadiusService } from './service';
import { digestGoldens } from '../../../../tooling/vitest/digests.test-utils';

const golden = digestGoldens(import.meta.url);

const digests = (sections: Record<string, string>) => Object.fromEntries(Object.entries(sections).map(([k, v]) => [k, digest(v)]));

describe('the radius tiles, against their recording', () => {
  it('serves the same outlines, deadzones, regions and tiles, byte for byte', () => {
    const { sections, counts } = serviceCorpus(RadiusService);
    // 210 of the tiles are a layer with no features (15 bytes), not null: every feature in them
    // encoded to nothing. A known limit (README, "Known limits").
    expect(counts).toEqual({ tilesets: 96, tilesAsked: 23460, tiles: 14386, featureless: 210, bytes: 3207457 });
    golden.check(digests(sections), 'SERVICE');
  });

  it('encodes the same synthetic tiles, byte for byte', () => {
    const { sections, counts } = encodeCorpus(encodeTile);
    expect(counts).toEqual({ cases: 3000, bytes: 14535018, largest: 257664, empty: 224 });
    golden.check(digests(sections), 'ENCODE');
  });

  it('drops the oldest tile index past 4 million vertices, before the count of 8 does', () => {
    const { sections, counts } = budgetCorpus(RadiusService);
    // 10 outlines of about 530,000 vertices each: the 8th, 9th and 10th each drop the oldest left.
    expect(counts).toEqual({ outlines: 10, vertices: 5312623, tilesAsked: 55, dropped: 6 });
    golden.check(digests(sections), 'BUDGET');
  }, 180_000);
});
