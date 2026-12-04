// createRadiusHandler against its recording (radius.golden.test-utils.ts says how). Each script
// gets a fresh handler, as each got a fresh copy of the recorded worker.
import { describe, it } from 'vitest';
import { digest, type MakeHandler, runScript, scripts } from './radius.golden.test-utils';
import { createRadiusHandler } from './worker';
import { digestGoldens } from '../../../../tooling/vitest/digests.test-utils';

const golden = digestGoldens(import.meta.url);

const make: MakeHandler = (post, images) => createRadiusHandler(post, images);

describe('createRadiusHandler, against the recorded worker', () => {
  it('runs every recorded script', () => {
    golden.keys(
      scripts().map((s) => s.name),
      'GOLDEN',
    );
  });

  for (const script of scripts()) {
    it(`posts the recorded replies: ${script.name}`, async () => {
      const { text, replies } = await runScript(make, script);
      golden.check([replies, digest(text)], 'GOLDEN', script.name);
    }, 60_000);
  }
});
