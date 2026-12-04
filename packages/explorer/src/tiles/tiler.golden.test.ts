// The tiler's own corpus against its recording (tiler.golden.test-utils.ts says how), byte for
// byte, with the Writer from @tpg-kit/base.
import { describe, expect, it } from 'vitest';
import { PointTiler } from './tiler';
import { digest, tilerCorpus } from './tiler.golden.test-utils';
import { digestGoldens } from '../../../../tooling/vitest/digests.test-utils';

const golden = digestGoldens(import.meta.url);

describe('PointTiler, against the recorded tiles', () => {
  it('cuts the same tiles at the clamps, past the palette and across evicted versions', () => {
    const { sections, counts } = tilerCorpus(PointTiler);
    expect(counts).toEqual({ tilesAsked: 4734, tiles: 976, bytes: 10498226 });
    golden.check(Object.fromEntries(Object.entries(sections).map(([k, v]) => [k, digest(v)])), 'GOLDEN');
  }, 60_000);
});
