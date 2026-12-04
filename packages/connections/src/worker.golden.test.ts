// The handler against the recording: the same messages in, the same replies out, in the same
// order, bit for bit (golden.test-utils.ts says how the digest was made). The recording ran a
// fresh worker module; this is a fresh handler.
import { afterAll, beforeAll, describe, it } from 'vitest';
import { pinLocale, runWorkerScript } from './golden.test-utils';
import * as M from './index';
import { createConnectionsHandler } from './worker';
import { digestGoldens } from '../../../tooling/vitest/digests.test-utils';

/** The fixture's GOLDEN: "<reply outline> | <digest of every reply in order>". */
const golden = digestGoldens(import.meta.url);

let unpin = () => {};
beforeAll(() => {
  unpin = pinLocale();
});
afterAll(() => unpin());

describe('createConnectionsHandler, against the recording', () => {
  it('posts the recorded replies', async () => {
    golden.check(await runWorkerScript(M, (post) => createConnectionsHandler(post)), 'GOLDEN');
  });
});
