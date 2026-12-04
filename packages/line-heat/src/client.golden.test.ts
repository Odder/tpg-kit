// The client against its recording: the same script of runs, replies, Worker errors and cancels
// gives the same Workers made, the same messages to them (bit for bit), the same terminates and
// the same callbacks (golden.test-utils.ts says how the digest was made). The recorded client read
// navigator.hardwareConcurrency at every run; here the script sets what the option answers.
import { it } from 'vitest';
import { createLineHeatClient } from './client';
import { FakeWorker, clientScript, digest, seeded } from './golden.test-utils';
import { digestGoldens } from '../../../tooling/vitest/digests.test-utils';

/** The fixture's GOLDEN: [events, digest of the event log, Workers made], the recording. */
const golden = digestGoldens(import.meta.url);

it('runs the script as recorded', async () => {
  FakeWorker.reset();
  let cores: number | undefined;
  const client = createLineHeatClient(() => new FakeWorker(), { hardwareConcurrency: () => cores });
  const log = await seeded(1, 13, () =>
    clientScript(client, (n) => {
      cores = n;
    }),
  );
  golden.check([log.length, digest(log.join('\n')), FakeWorker.made.length], 'GOLDEN');
});
