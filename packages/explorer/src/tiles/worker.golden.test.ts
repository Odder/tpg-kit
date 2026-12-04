// The handler against the recorded worker: the same messages in, the same replies out, in the same
// order, with the same transfer lists, bit for bit (golden.test-utils.ts says how the digest was
// made). The recording ran a fresh worker module; this is a fresh handler.
import { afterAll, describe, it } from 'vitest';
import { pinDefaultLocale, runTileScript } from '../golden.test-utils';
import { createTileHandler } from './worker';
import { digestGoldens } from '../../../../tooling/vitest/digests.test-utils';

// Before the engine loads: the script's paints sort labels with table.ts's collator.
const unpin = pinDefaultLocale();
const X = await import('../index');
afterAll(() => unpin());

/** The fixture's GOLDEN: "<replies> <digest of every reply in order>", the recording. */
const golden = digestGoldens(import.meta.url);

describe('createTileHandler, against the recorded worker', () => {
  it('posts the recorded replies', async () => {
    golden.check(await runTileScript(X, (post) => createTileHandler(post)), 'GOLDEN');
  });
});
