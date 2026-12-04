// The client against the recording: the same calls give the same Workers, messages, results,
// progress and warnings, in the same order, bit for bit (golden.test-utils.ts says how the
// digests were made). Behind the Worker is the handler (its own golden test pins its replies).
import { afterAll, beforeAll, describe, it } from 'vitest';
import { createConnectionsClient } from './client';
import { FakeWorker, pinLocale, runClientScript, ThrowingWorker } from './golden.test-utils';
import * as M from './index';
import { createConnectionsHandler } from './worker';
import { digestGoldens } from '../../../tooling/vitest/digests.test-utils';

/** The fixture's GOLDEN: mode → "<events> <digest of every event in order>". */
const golden = digestGoldens(import.meta.url);

let unpin = () => {};
beforeAll(() => {
  unpin = pinLocale();
});
afterAll(() => unpin());

describe('createConnectionsClient, against the recording', () => {
  it('with a Worker', async () => {
    const got = await runClientScript(
      M,
      () => createConnectionsClient(() => new FakeWorker()),
      (reply) => createConnectionsHandler(reply),
    );
    golden.check(got, 'GOLDEN', 'worker');
  });
  it('without one: the engine on this thread', async () => {
    const got = await runClientScript(
      M,
      () => createConnectionsClient(() => new ThrowingWorker() as never),
      (reply) => createConnectionsHandler(reply),
    );
    golden.check(got, 'GOLDEN', 'no-worker');
  });
});
