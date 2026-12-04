// grid.ts and stats.ts against their recording: every function over seeded inputs, bit for bit
// (golden.test-utils.ts says how the digest was made).
import { it } from 'vitest';
import * as grid from './grid';
import { digest, gridScript } from './golden.test-utils';
import * as stats from './stats';
import { digestGoldens } from '../../../tooling/vitest/digests.test-utils';

/** The fixture's GOLDEN: [lines, digest of the script's output], the recording. */
const golden = digestGoldens(import.meta.url);

it('gives what the recorded grid and statistics gave', () => {
  const lines = gridScript({ grid, stats });
  golden.check([lines.length, digest(lines.join('\n'))], 'GOLDEN');
});
