// The host storage stack against its recording (host-persist.ts, host-model.ts, host-migrate.ts and
// @tpg-kit/host-db's backend). Every case in host.cases.test-utils.ts, played on a fresh copy of the
// modules, must give exactly the recorded lines (__fixtures__/host-goldens.json): what each call
// returned or threw, the console, and every IndexedDB record and localStorage key left behind. A locked
// round's engine (D50) the cases keep aside, so the golden doesn't change with the engine's version:
// it is checked on its own below.
import { SCORING_ENGINE } from '@tpg-kit/scoring';
import { describe, expect, it, vi } from 'vitest';
import { goldenRecorder, recording, withoutMeta } from '../../../../tooling/vitest/goldens.test-utils';
import goldens from './__fixtures__/host-goldens.json';
import { type HostApi, hostCases, playHost, stamps } from './host.cases.test-utils';

const cases = hostCases();
const recorded = goldens as unknown as Record<string, string[]>;
const recorder = goldenRecorder(import.meta.url, './__fixtures__/host-goldens.json', { ids: cases.map((c) => c.name) });

async function load(): Promise<HostApi> {
  vi.resetModules();
  const persist = await import('./host-persist');
  const { readKvState } = await import('./host-read');
  return {
    persist: { ...persist, readKvState },
    model: await import('./host-model'),
    migrate: await import('./host-migrate'),
    db: await import('@tpg-kit/host-db'),
  };
}

describe('the host storage stack matches its recording', () => {
  it.skipIf(recording())('has a golden for every case and a case for every golden', () => {
    expect(Object.keys(withoutMeta(recorded)).sort()).toEqual(cases.map((c) => c.name).sort());
    expect(cases.length).toBe(42);
  });

  it.each(cases.map((c) => [c.name, c] as const))('%s', async (_name, c) => {
    const got = await playHost(c, load);
    if (!recorder.record(c.name, got)) expect(got).toEqual(recorded[c.name]);
  });

  it('stamps each round it locks with this engine (D50), the field the golden leaves out', () => {
    // The lock case's round; the standard case's first round, then it and the round after it; and each
    // gauntlet context's locked round. Each locked, and no locked round without one (T-084b).
    expect(stamps.map((s) => s.engine)).toEqual(Array.from({ length: 6 }, () => SCORING_ENGINE));
    for (const s of stamps) expect(s.locked, s.round).toBe(true);
  });
});
