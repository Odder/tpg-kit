// Equivalence with the recording (golden.test-utils.ts says how the digests were taken; the cases
// are in decode.golden.test-utils.ts): createDecodeHandler posts the same replies, hands the canvas
// the same pixels and calls libheif, utif and the canvas the same way as recorded. The handler is
// handed libheif-js (D41). Without it, see decode-worker.test.ts.
import { describe, it, vi } from 'vitest';
import { digest } from '../golden.test-utils';
import { DECODE_SEEDS, LIBHEIF_WASM_URL, type MakeDecodeHandler, decodeCase, decodeReplies } from './decode.golden.test-utils';
import { digestGoldens } from '../../../../tooling/vitest/digests.test-utils';

const make: MakeDecodeHandler = async (post, fake) => {
  vi.resetModules();
  const { createDecodeHandler } = await import('./decode-worker');
  return createDecodeHandler(post, {
    libheif: async () => {
      if (fake.loadError) throw new Error(fake.loadError);
      return { factory: fake.factory, wasmUrl: LIBHEIF_WASM_URL };
    },
  });
};

const golden = digestGoldens(import.meta.url);

describe('the decode worker matches the recording', () => {
  it(`${DECODE_SEEDS.length} requests, HEIC and TIFF, every reply`, async () => {
    const got: string[] = [];
    for (const seed of DECODE_SEEDS) got.push(digest(await decodeCase(make, seed)));
    golden.check(got, 'GOLDEN', 'cases');
    // Every reply, as often as in the recording: a JPEG and each failure.
    golden.check(decodeReplies(), 'GOLDEN', 'replies');
  });
});
