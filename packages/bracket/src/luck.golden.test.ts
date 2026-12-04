// Draw luck against its recording: the same tournaments, an explicit rngSeed and Math.random's
// (seeded), give the same percentiles and the same progress, bit for bit (golden.test-utils.ts
// says how the digests were made).
import { pairwiseStrength } from '@tpg-kit/worldcup';
import { describe, it } from 'vitest';
import * as B from './index';
import { digest, goldenTournaments, luckCase } from './golden.test-utils';
import { digestGoldens } from '../../../tooling/vitest/digests.test-utils';

/** The fixture's GOLDEN: tournament → digest of luckCase's text, the recording. */
const golden = digestGoldens(import.meta.url);

describe('draw luck, against its recording', () => {
  const tournaments = goldenTournaments();
  it('covers every recorded tournament', () => {
    golden.keys(
      tournaments.map((t) => t.name),
      'GOLDEN',
    );
  });
  for (const [ti, t] of tournaments.entries()) {
    it(t.name, async () => {
      golden.check(digest(await luckCase(B, pairwiseStrength, t.data, ti)), 'GOLDEN', t.name);
    });
  }
});
