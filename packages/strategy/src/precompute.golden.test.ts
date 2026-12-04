// Precompute against its recording: the same calls, in the same order (the pool-distance cache
// lives as long as the module), give the same worker inputs, bit for bit, and reuse the same
// arrays (golden.test-utils.ts says how the digest was made).
import { beforeAll, it, vi } from 'vitest';
import { digest, precomputeScript } from './golden.test-utils';
import { buildSeedPool, precomputeWorkerInput } from './precompute';
import { digestGoldens } from '../../../tooling/vitest/digests.test-utils';

/** The fixture's GOLDEN: [events, digest of the event log], the recording. */
const golden = digestGoldens(import.meta.url);

beforeAll(() => {
  // geo's JS fallback says it's the fallback, and its perf timers log each call.
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

it('builds the recorded inputs', () => {
  const events = precomputeScript({ precomputeWorkerInput, buildSeedPool });
  golden.check([events.length, digest(events.join('\n'))], 'GOLDEN');
});
