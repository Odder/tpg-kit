// The flags against their goldens: every case in flags.cases.test-utils.ts, played on a fresh copy
// (started with the four flags, as the site install starts it), must log exactly what the goldens
// hold (__fixtures__/flags-goldens.json): what it answers, what it leaves under tpg_flags, and how often
// a memo over flagEnabled re-ran, after loading and after every step.
import { describe, expect, it, vi } from 'vitest';
import goldens from '../__fixtures__/flags-goldens.json';
import { goldenRecorder, recording, withoutMeta } from '../../../../tooling/vitest/goldens.test-utils';
import type { FlagDefinition } from '../types';
import { type FlagsApi, flagsCases, PINNED_FLAG_NAMES, playFlags } from './flags.cases.test-utils';

const DECLARED: FlagDefinition[] = PINNED_FLAG_NAMES.map((id) => ({ id, default: false, note: `the old list's ${id}` }));
const cases = flagsCases();
const recorded = goldens as unknown as Record<string, string[]>;
const recorder = goldenRecorder(import.meta.url, '../__fixtures__/flags-goldens.json', { ids: cases.map((c) => c.name) });

describe('the flags match the recording', () => {
  it.skipIf(recording())('has a golden for every case and a case for every golden', () => {
    expect(Object.keys(withoutMeta(recorded)).sort()).toEqual(cases.map((c) => c.name).sort());
    expect(cases.length).toBe(157);
  });

  it.each(cases.map((c) => [c.name, c] as const))('%s', async (_name, c) => {
    vi.resetModules();
    const solid = await import('solid-js');
    const log = await playFlags(
      c,
      async () => {
        const state = await import('./state');
        state.startFlags(DECLARED);
        return state as unknown as FlagsApi;
      },
      solid,
    );
    if (recorder.record(c.name, log)) return;
    expect(log).toEqual(recorded[c.name]);
  });
});
