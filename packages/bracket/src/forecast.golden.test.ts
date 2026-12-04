// The forecast side against its recording: the same generated tournaments give the same tree, the
// same five forecasts, every per-player reading, leverage and the seeding and results analysis,
// bit for bit (golden.test-utils.ts says how the digests were made).
import { pairwiseStrength } from '@tpg-kit/worldcup';
import { describe, it } from 'vitest';
import * as B from './index';
import { digest, forecastCase, goldenTournaments } from './golden.test-utils';
import { digestGoldens } from '../../../tooling/vitest/digests.test-utils';

/** The fixture's GOLDEN: tournament → digest of forecastCase's text, the recording. */
const golden = digestGoldens(import.meta.url);

describe('the forecast, the tree and the analysis, against their recording', () => {
  const tournaments = goldenTournaments();
  it('covers every recorded tournament', () => {
    golden.keys(
      tournaments.map((t) => t.name),
      'GOLDEN',
    );
  });
  for (const [ti, t] of tournaments.entries()) {
    it(t.name, () => {
      golden.check(digest(forecastCase(B, pairwiseStrength, t.data, ti)), 'GOLDEN', t.name);
    });
  }
});
