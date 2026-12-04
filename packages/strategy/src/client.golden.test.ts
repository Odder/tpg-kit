// The client against its recording: the same script of runs, cancels and Worker replies gives the
// same callbacks, the same messages to the Worker (bit for bit) and the Worker made at the same
// moment (golden.test-utils.ts says how the digest was made). Precompute uses @tpg-kit/geo's
// plain-JS distances, as in the recording.
import { beforeAll, expect, it, vi } from 'vitest';
import { createStrategyClient } from './client';
import { FakeWorker, clientScript, digest } from './golden.test-utils';
import { digestGoldens } from '../../../tooling/vitest/digests.test-utils';

/** The fixture's GOLDEN: [events, digest of the event log], the recording. */
const golden = digestGoldens(import.meta.url);

beforeAll(() => {
  // geo's JS fallback says it's the fallback, and its perf timers log each call.
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

it('runs the script as recorded', () => {
  const events = clientScript(createStrategyClient(() => new FakeWorker()));
  expect(FakeWorker.made).toHaveLength(1);
  golden.check([events.length, digest(events.join('\n'))], 'GOLDEN');
});
