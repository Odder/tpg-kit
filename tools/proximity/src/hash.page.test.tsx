// The Hashed TPG, where the recording says nothing: what the page does that no golden case plays, or
// that a golden's frames (taken once the page is quiet) can't show. Set up as hash.equivalence.test.tsx
// sets its cases up (the same stand-ins, kit and world), each test a golden case's opening steps and
// then steps of its own.
import { flush } from 'solid-js';
import { describe, expect, it, vi } from 'vitest';
import { $, type Case, type Run, type Step } from '../../../tooling/vitest/equiv.test-utils';
import { cases, playCase } from './hash.cases.test-utils';
import { kit, onTheTestSite } from './hash.kit.test-utils';
import { settle } from './hash.world.test-utils';

// The stand-ins (hash.mocks.test-utils.ts says what each is).
vi.mock('@tpg-kit/map', (o) => import('./hash.mocks.test-utils').then((m) => m.mocks['@tpg-kit/map'](o)));
vi.mock('@tpg-kit/widgets', (o) => import('./hash.mocks.test-utils').then((m) => m.mocks['@tpg-kit/widgets'](o)));
vi.mock('@tpg-kit/shell/settings', (o) => import('./hash.mocks.test-utils').then((m) => m.mocks['@tpg-kit/shell/settings'](o)));
vi.mock('@tpg-kit/shell/sources', (o) => import('./hash.mocks.test-utils').then((m) => m.mocks['@tpg-kit/shell/sources'](o)));
vi.mock('@tpg-kit/shell/auth', (o) => import('./hash.mocks.test-utils').then((m) => m.mocks['@tpg-kit/shell/auth'](o)));
vi.mock('@tpg-kit/shell/api', (o) => import('./hash.mocks.test-utils').then((m) => m.mocks['@tpg-kit/shell/api'](o)));
vi.mock('@tpg-kit/browser/datasets', (o) => import('./hash.mocks.test-utils').then((m) => m.mocks['@tpg-kit/browser/datasets'](o)));
vi.mock('@tpg-kit/import', (o) => import('./hash.mocks.test-utils').then((m) => m.mocks['@tpg-kit/import'](o)));
vi.mock('maplibre-gl', (o) => import('./hash.mocks.test-utils').then((m) => m.mocks['maplibre-gl'](o)));

onTheTestSite();

/** A step of the test's own: it acts, then the page goes quiet. */
const step = (name: string, act: () => unknown): Step => ({
  name,
  act: async () => {
    await act();
    await settle();
  },
});

/** The golden case whose id starts with `prefix`, up to and including its step `until`, then the test's own steps. */
function played(prefix: string, until: string, then: Step[]): Promise<Run> {
  const k = kit();
  const c = cases(k).find((x) => x.id.startsWith(prefix));
  const at = c?.steps?.findIndex((s) => s.name === until) ?? -1;
  if (!c?.steps || at < 0) throw new Error(`no case "${prefix}…" with a step "${until}"`);
  const mine: Case = { ...c, id: 'a test of its own', steps: [...c.steps.slice(0, at + 1), ...then] };
  return playCase(k, mine);
}

describe('the fudge’s box', () => {
  const box = () => $('input[title="Any other fudge"]') as HTMLInputElement;
  /** A value typed into the box and committed; what the box says straight after, before Solid has flushed. */
  const commit = (value: string): string => {
    box().value = value;
    box().dispatchEvent(new Event('change', { bubbles: true }));
    return box().value;
  };

  it('says what was taken as the change is handled: a fudge past 50 m is capped there, and what isn’t a fudge leaves the one that stood', async () => {
    const said: Record<string, string> = {};
    await played('the rules:', 'picker page: photos-a', [
      step('the fudge’s box', () => {
        said.before = box().value;
        // The handler writes the box itself, from the value it worked out: a read of the signal there
        // would still give the fudge from before (2 m), which the box would say until the flush.
        said.capped = commit('80');
        flush();
        said.cappedShown = box().value;
        // two events are two flushes: the second handler sees the first's fudge
        said.refused = commit('-4');
        flush();
        said.refusedShown = box().value;
        said.taken = commit('3.5');
      }),
    ]);
    expect(said).toEqual({ before: '2', capped: '50', cappedShown: '50', refused: '50', refusedShown: '50', taken: '3.5' });
  });
});
