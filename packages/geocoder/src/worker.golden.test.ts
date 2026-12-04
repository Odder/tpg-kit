// createGeocoderHandler against its recording (worker.golden.test-utils.ts says how it was made),
// over @tpg-kit/geodata's real files.
import { describe, it } from 'vitest';
import { readData } from './geodata.test-utils';
import { createGeocoderHandler } from './worker';
import { digest, runScript } from './worker.golden.test-utils';
import { digestGoldens } from '../../../tooling/vitest/digests.test-utils';

const golden = digestGoldens(import.meta.url);

const read = (path: string): Uint8Array | null => {
  try {
    return new Uint8Array(readData(path));
  } catch {
    return null;
  }
};

describe('createGeocoderHandler, against the recorded worker', () => {
  it('posts the recorded indexes, errors and transfer lists, in their order', async () => {
    const { text, replies } = await runScript((post, fetch) => createGeocoderHandler(post, fetch), read);
    golden.check([replies, digest(text)], 'GOLDEN');
  }, 60_000);
});
