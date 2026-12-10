// The classic Midpoint pages, where the recording says nothing: what a page does that no golden case
// plays. Set up as midpoint.equivalence.test.tsx sets its cases up (the same stand-ins, kit and world),
// each test a golden case's page and seed with steps of its own.
import { flush } from 'solid-js';
import { describe, expect, it, vi } from 'vitest';
import { $$, type Case, click, play, type Run, type Step, typeInto } from '../../../tooling/vitest/equiv.test-utils';
import { cases } from './midpoint.cases.test-utils';
import { kit, onTheTestSite } from './midpoint.kit.test-utils';
import { settle } from './midpoint.world.test-utils';

// The stand-ins (midpoint.mocks.test-utils.ts says what each is).
vi.mock('@tpg-kit/shell/settings', (o) => import('./midpoint.mocks.test-utils').then((m) => m.mocks['@tpg-kit/shell/settings'](o)));
vi.mock('@tpg-kit/geo-wasm', (o) => import('./midpoint.mocks.test-utils').then((m) => m.mocks['@tpg-kit/geo-wasm'](o)));
vi.mock('@tpg-kit/geo-gpu', (o) => import('./midpoint.mocks.test-utils').then((m) => m.mocks['@tpg-kit/geo-gpu'](o)));
vi.mock('@tpg-kit/geocoder', (o) => import('./midpoint.mocks.test-utils').then((m) => m.mocks['@tpg-kit/geocoder'](o)));
vi.mock('@tpg-kit/import', (o) => import('./midpoint.mocks.test-utils').then((m) => m.mocks['@tpg-kit/import'](o)));
vi.mock('@tpg-kit/geo', (o) => import('./midpoint.mocks.test-utils').then((m) => m.mocks['@tpg-kit/geo'](o)));
vi.mock('@tpg-kit/map', (o) => import('./midpoint.mocks.test-utils').then((m) => m.mocks['@tpg-kit/map'](o)));
vi.mock('@tpg-kit/widgets', (o) => import('./midpoint.mocks.test-utils').then((m) => m.mocks['@tpg-kit/widgets'](o)));

onTheTestSite();

/** A step of the test's own: it acts, then the page goes still. */
const step = (name: string, act: () => unknown): Step => ({
  name,
  act: async () => {
    await act();
    await settle(name);
  },
});

/** The golden case whose id starts with `prefix`, opened, then the test's own steps in place of its own (and its closing ones). */
function played(prefix: string, mine: Step[]): Promise<Run> {
  const c = cases(kit).find((x) => x.id.startsWith(prefix));
  if (!c?.steps) throw new Error(`no case "${prefix}…"`);
  const own: Case = { ...c, id: 'a test of its own', steps: [c.steps[0], ...mine, ...c.steps.slice(-2)] };
  return play(own);
}

describe('Single’s minimum distance between the two points', () => {
  const toggle = () => $$('button[title="Toggle km/miles"]')[0] as HTMLButtonElement;
  const field = () => toggle().parentElement?.querySelector('input') as HTMLInputElement;

  it('is shown as a whole number after a switch of unit, in miles and back in km, and as it was typed until then', async () => {
    const seen: Record<string, string> = {};
    await played('Single: all midpoints (the limit above a fifth), a min distance', [
      step('the stored minimum, in km', () => {
        seen.stored = `${field().value} ${toggle().textContent?.trim()}`;
      }),
      step('km → mi', () => click(toggle())),
      step('in miles', () => {
        seen.miles = `${field().value} ${toggle().textContent?.trim()}`;
      }),
      step('10 mi typed and left', () => {
        typeInto(field(), '10');
        // typing and leaving are two tasks in a browser: Solid has flushed between them
        flush();
        field().dispatchEvent(new FocusEvent('blur'));
      }),
      step('applied', () => {
        seen.applied = `${field().value} ${toggle().textContent?.trim()}`;
      }),
      step('mi → km', () => click(toggle())),
      step('back in km', () => {
        // 10 mi are 16.09344 km: the field shows whole kilometres
        seen.back = `${field().value} ${toggle().textContent?.trim()}`;
      }),
      step('km → mi again', () => click(toggle())),
      step('and in miles again', () => {
        seen.again = `${field().value} ${toggle().textContent?.trim()}`;
      }),
    ]);
    expect(seen).toEqual({ stored: '300 km', miles: '186 mi', applied: '10 mi', back: '16 km', again: '10 mi' });
  });
});
