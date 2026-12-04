// The client against its recording: the same script of jobs, supersedes, replies and crashes gives
// the same Worker made, the same messages to it (bit for bit) and the same settled promises and
// callbacks (golden.test-utils.ts says how the digest was made).
import { it } from 'vitest';
import { createWorldCupClient } from './client';
import { FakeWorker, clientScript, digest } from './golden.test-utils';
import { digestGoldens } from '../../../tooling/vitest/digests.test-utils';

/** The fixture's GOLDEN: [events, digest of the event log, Workers made], as recorded. */
const golden = digestGoldens(import.meta.url);

it('runs the script as recorded', async () => {
  FakeWorker.reset();
  const log = await clientScript(createWorldCupClient(() => new FakeWorker()));
  golden.check([log.length, digest(log.join('\n')), FakeWorker.made.length], 'GOLDEN');
});
