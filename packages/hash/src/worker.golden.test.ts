// createHashHandler against the recording (worker.golden.test-utils.ts says how it's made). Each
// script runs on a fresh copy of the package, as each was recorded on a fresh worker: the engine's
// work counters are per thread, and what a job cost is a difference of them.
import { describe, it, vi } from 'vitest';
import { digest, type MakeHandler, runScript, scripts } from './worker.golden.test-utils';
import { digestGoldens } from '../../../tooling/vitest/digests.test-utils';

const golden = digestGoldens(import.meta.url);

describe('createHashHandler, against the recording', () => {
  it('runs every recorded script', () => {
    golden.keys(
      scripts().map((s) => s.name),
      'GOLDEN',
    );
  });

  for (const script of scripts()) {
    it(`posts the recorded replies: ${script.name}`, async () => {
      vi.resetModules();
      const { createHashHandler } = await import('./worker');
      const make: MakeHandler = (post, images) => createHashHandler(post, images);
      const { text, replies } = await runScript(make, script);
      golden.check([replies, digest(text)], 'GOLDEN', script.name);
    }, 60_000);
  }
});
