// The handler against its recording: the same messages in, the same replies out, in the same
// order, bit for bit (golden.test-utils.ts says how the digests were made). Each script gets a
// fresh handler.
import { afterAll, beforeAll, describe, it } from 'vitest';
import { WORKER_SCRIPTS, pinLocale, runWorkerScript } from './golden.test-utils';
import { createWorldCupHandler } from './worker';
import { digestGoldens } from '../../../tooling/vitest/digests.test-utils';

/** The fixture's GOLDEN: script → [reply outline, digest of every reply in order], as recorded. */
const golden = digestGoldens(import.meta.url);

let unpin = () => {};
beforeAll(() => {
  unpin = pinLocale();
});
afterAll(() => unpin());

describe('createWorldCupHandler, against the recording', () => {
  it('covers every recorded script', () => {
    golden.keys(Object.keys(WORKER_SCRIPTS), 'GOLDEN');
  });
  for (const name of Object.keys(WORKER_SCRIPTS)) {
    it(name, async () => {
      golden.check(await runWorkerScript((post) => createWorldCupHandler(post), name), 'GOLDEN', name);
    });
  }
});
