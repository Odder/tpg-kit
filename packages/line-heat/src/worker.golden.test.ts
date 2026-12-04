// The handler against the recorded worker: the same requests in, the same replies out (payloads,
// order and transfer lists), bit for bit (golden.test-utils.ts says how the digests were made).
// Each case gets a fresh handler, as each recorded case got a fresh Worker.
import { beforeAll, describe, it } from 'vitest';
import { WORKER_CASES, endpoint, installOsm, runWorkerCase } from './golden.test-utils';
import { europeanLines } from './presets';
import { createLineHeatHandler } from './worker';
import { digestGoldens } from '../../../tooling/vitest/digests.test-utils';

/** The fixture's GOLDEN: case → [outline, digest of the canonical reply sequence], the recording. */
const golden = digestGoldens(import.meta.url);

beforeAll(() => installOsm());

describe('createLineHeatHandler, against the recorded worker', () => {
  it('covers every recorded case', () => {
    golden.keys(Object.keys(WORKER_CASES), 'GOLDEN');
  });
  for (const name of Object.keys(WORKER_CASES)) {
    it(name, async () => {
      const ep = endpoint();
      const handle = createLineHeatHandler((msg, transfer) => ep.post(msg, transfer));
      ep.send = (req) => {
        const done = handle(structuredClone(req));
        ep.pending.push(done);
        return done;
      };
      golden.check(await runWorkerCase(ep, name, { europeanLines }), 'GOLDEN', name);
    });
  }
});
