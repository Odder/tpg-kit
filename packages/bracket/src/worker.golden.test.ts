// The handler against the recorded worker: the same messages in, the same replies out, in the same
// order, bit for bit (golden.test-utils.ts says how the digests were made). Each script gets a
// fresh handler, as each recorded script got a fresh Worker.
import { pairwiseStrength } from '@tpg-kit/worldcup';
import { describe, it } from 'vitest';
import * as B from './index';
import { WORKER_SCRIPTS, runWorkerScript } from './golden.test-utils';
import { createBracketHandler } from './worker';
import { digestGoldens } from '../../../tooling/vitest/digests.test-utils';

/** The fixture's GOLDEN: script → [reply outline, digest of every reply in order], the recording. */
const golden = digestGoldens(import.meta.url);

describe('createBracketHandler, against the recorded worker', () => {
  it('covers every recorded script', () => {
    golden.keys(Object.keys(WORKER_SCRIPTS), 'GOLDEN');
  });
  for (const name of Object.keys(WORKER_SCRIPTS)) {
    it(name, async () => {
      golden.check(await runWorkerScript(B, pairwiseStrength, (post) => createBracketHandler(post), name), 'GOLDEN', name);
    });
  }
});
