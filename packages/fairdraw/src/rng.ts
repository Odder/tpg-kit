/**
 * rng.ts — the bridge from the crypto seed to TPG's generator.
 *
 * `createSeededRng` wraps an Expand.v1 byte stream and exposes it as the plain
 * `Rng = () => number` (uniform in [0,1)) that `generator.ts` consumes. This one
 * adapter is what makes the whole generator reproducible: the host and every
 * verifier import it and get the identical stream from the identical seed.
 */

import { createStream } from './expand';
import type { Rng } from '@tpg-kit/targets';

/** A deterministic `Math.random` replacement driven by the derived seed. */
export function createSeededRng(seed: Uint8Array): Rng {
  const stream = createStream(seed);
  return () => stream.readUniformFloat();
}
