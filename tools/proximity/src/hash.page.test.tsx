// The Hashed TPG, where the recording says nothing: what the page does that no golden case plays, or
// that a golden's frames (taken once the page is quiet) can't show. Set up as hash.equivalence.test.tsx
// sets its cases up (the same stand-ins, kit and world), each test a golden case's opening steps and
// then steps of its own.
import { flush } from 'solid-js';
import { describe, expect, it, vi } from 'vitest';
import { $, $$, type Case, click, type Run, type Step, typeInto } from '../../../tooling/vitest/equiv.test-utils';
import { cases, playCase } from './hash.cases.test-utils';
import { kit, onTheTestSite } from './hash.kit.test-utils';
import { fireHeld, quietly, SECOND_TARGET, settle } from './hash.world.test-utils';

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

const words = (e: Element) => (e.textContent ?? '').replace(/\s+/g, ' ').trim();
const button = (text: string) => {
  const all = $$('button').filter((b) => words(b) === text);
  if (all.length !== 1) throw new Error(`${all.length} buttons with the words ${JSON.stringify(text)}`);
  return all[0];
};
/** Whether the map draws the layer with this id (a probe's `data-props` names it). */
const drawn = (probe: string, id: string) => $$(`[data-probe="${probe}"]`).some((e) => (e.getAttribute('data-props') ?? '').includes(`"id":"${id}"`));
/** The target's box, typed into and committed (the TargetCard probe's). */
const typeTarget = (value: string) => {
  typeInto($('[data-probe="target-input"]'), value);
  click(button('target: type #1'));
};

describe('a found spot', () => {
  it('is let go when the target changes: found for one target, it means nothing for another', async () => {
    const seen: Record<string, boolean> = {};
    await played('reverse hashing:', 'click [Show on the map]', [
      step('the spot is in focus', () => {
        seen.found = drawn('MarkerLayer', 'hash-found');
      }),
      step('another target', () => typeTarget(SECOND_TARGET)),
      step('afterwards', () => {
        seen.foundAfter = drawn('MarkerLayer', 'hash-found');
      }),
    ]);
    expect(seen).toEqual({ found: true, foundAfter: false });
  });
});

describe('the max-points spots near the photos', () => {
  it('are not drawn from a late answer: the target was cleared while the Worker was searching', async () => {
    const seen: Record<string, unknown> = {};
    const run = await played('reverse hashing:', 'picker page: photos-b', [
      step('the spots near the photos', () => {
        seen.near = drawn('MarkerLayer', 'hash-near');
      }),
      {
        name: 'a new search goes out, and the target is cleared before its answer',
        act: async (log) => {
          // another fudge: the spots are searched for again, after the search's delay
          click(button('Off'));
          await quietly();
          log('—— the delay runs out: the search goes to the Worker ——');
          fireHeld();
          // before the Worker answers: no target, so nothing to search around
          click(button('target: clear'));
          flush();
          seen.nearOnceCleared = drawn('MarkerLayer', 'hash-near');
          log('—— the target is cleared ——');
          await settle();
        },
      },
      step('afterwards', () => {
        seen.nearAfter = drawn('MarkerLayer', 'hash-near');
      }),
    ]);
    // the answer did come, after the target was cleared: it is the one this test is about
    const at = (line: string) => run.log.findIndex((l) => l.startsWith(line));
    const sent = run.log.findIndex((l, i) => i > at('—— the delay runs out') && l.startsWith('hash ← {"op":"near"'));
    const answered = run.log.findIndex((l, i) => i > sent && l.startsWith('hash → '));
    expect(sent).toBeGreaterThan(-1);
    expect(sent).toBeLessThan(at('—— the target is cleared'));
    expect(answered).toBeGreaterThan(at('—— the target is cleared'));
    expect(seen).toEqual({ near: true, nearOnceCleared: false, nearAfter: false });
  });
});
