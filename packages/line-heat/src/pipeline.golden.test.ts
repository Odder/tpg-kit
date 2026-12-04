// End to end: the client and the handler together, Workers in this thread (messages
// structured-cloned and delivered on a 0 ms timer, sums transferred), against the recording of a
// client with its worker body in each Worker. Every callback, the totals as they grew and the final one,
// bit for bit (golden.test-utils.ts says how the digests were made).
import { beforeAll, describe, it } from 'vitest';
import { createLineHeatClient } from './client';
import { InProcessWorker, PIPELINE_RUNS, installOsm, runPipeline } from './golden.test-utils';
import { europeanLines } from './presets';
import { createLineHeatHandler } from './worker';
import { digestGoldens } from '../../../tooling/vitest/digests.test-utils';

/** The fixture's GOLDEN: run → [outline, digest of the callback log], the recording. */
const golden = digestGoldens(import.meta.url);

beforeAll(() => installOsm());

describe('the client and the handler, against the recorded client and worker body', () => {
  it('covers every recorded run', () => {
    golden.keys(Object.keys(PIPELINE_RUNS), 'GOLDEN');
  });
  for (const name of Object.keys(PIPELINE_RUNS)) {
    it(name, async () => {
      const client = createLineHeatClient(
        () => {
          const w = new InProcessWorker();
          w.inbox = createLineHeatHandler((msg, transfer) => w.answer(msg, transfer));
          return w;
        },
        { hardwareConcurrency: () => PIPELINE_RUNS[name].cores },
      );
      golden.check(await runPipeline(name, { europeanLines }, (s, r, cb) => client.runLineHeat(s, r, cb)), 'GOLDEN', name);
    });
  }
});
