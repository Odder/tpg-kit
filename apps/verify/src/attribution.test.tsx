// @vitest-environment jsdom
// The offline verifier with Solid's attribution engine on: no Solid diagnostic.
//
// The engine reports what only a running graph shows (an effect that runs again for its own write, a
// list whose rows are built again for the same records). The dev server switches it on in a browser
// and vitest doesn't, so this file switches it on itself, before the verifier's modules load, and
// plays every case of offline.cases.test-utils.tsx on the verifier (set up as
// offline.equivalence.test.tsx sets them up). What it found here, and what a revert brings back:
//
// - the automatic run. Its effect followed a memo that asked `verifying`, and the run it starts writes
//   `verifying`: every case where the file verifies by itself said EFFECT_WRITES_OWN_SOURCE;
// - the checklist. A step is replaced by a new object at each change of its mark, and the list kept a
//   row by its object, so a second run built every row again: "drand unreachable: the randomness by
//   hand" said UNSTABLE_LIST_IDENTITY. The last test looks at the rows themselves.
import type { JSX } from '@solidjs/web';
import { setBoundariesLoader } from '@tpg-kit/targets';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { $$, play } from '../../../tooling/vitest/equiv.test-utils';
import { loadBoundaries } from './boundaries';
import { CLOCK, cases, type Kit, type World } from './offline.cases.test-utils';

const holder = vi.hoisted(() => ({ world: null as World | null }));
vi.mock('./stored-draws', () => ({ getContract: (code: string) => holder.world!.getContract(code) }));

// The engine, as the dev server's plugin has it in a browser: no log of every re-run and no cost
// checks. What it finds arrives as diagnostics on console.warn. Then the verifier.
(await import('solid-js/attribution')).attribution.enable({ log: false, checks: false });
const { OfflineVerify } = await import('./OfflineVerify');

const kit: Kit = {
  OfflineVerify,
  Provide: (p: { world: World; children: JSX.Element }) => {
    holder.world = p.world;
    return p.children;
  },
};
const all = cases(kit);

/**
 * What the console said since the test began, and Solid's diagnostics in it: an entry that starts with a
 * code in capitals, in brackets. The first entry of a code carries, on lines of its own, where to read
 * about it, so an entry is judged by its first line; said alone, those lines are no diagnostic.
 */
let said: string[] = [];
const diagnostics = () =>
  said
    .map((entry) => entry.split('\n')[0])
    .filter((line) => /\[[A-Z][A-Z_]{7,}\]/.test(line) && !/^\[[A-Z_]+\] (what it means|agent repair guide|deeper evidence)/.test(line))
    .map((line) => line.slice(0, 200));

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(CLOCK);
  setBoundariesLoader(loadBoundaries);
});
afterAll(() => {
  vi.useRealTimers();
  setBoundariesLoader(null);
});
beforeEach(() => {
  said = [];
  for (const level of ['warn', 'error'] as const)
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void said.push(args.map(String).join(' ')));
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('the offline verifier, with Solid’s attribution on, draws no Solid diagnostic', () => {
  for (const c of all) {
    it(c.id, async () => {
      await play(c);
      expect(diagnostics()).toEqual([]);
    });
  }
});

describe('the checklist', () => {
  /** The checklist's rows: the list under "Verification steps". */
  const rows = () => [...($$('ul').find((ul) => ul.previousElementSibling?.textContent === 'Verification steps')?.children ?? [])];
  const marks = (lis: Element[]) => lis.map((li) => li.firstElementChild?.textContent).join('');

  it('keeps its rows when the randomness is then entered by hand: the same elements, with the new run’s marks and words', async () => {
    const c = all.find((x) => x.id === 'drand unreachable: the randomness by hand')!;
    const steps = c.steps ?? [];
    const at = steps.findIndex((s) => s.name === 'verify with it');
    expect(at).toBeGreaterThan(0);
    let before: Element[] = [];
    let marksBefore = '';
    let after: Element[] = [];
    await play({
      ...c,
      steps: [
        ...steps.slice(0, at),
        // The automatic run stopped at the relays: its checklist is on the page as the run by hand starts.
        {
          name: steps[at].name,
          act: async (log) => {
            before = rows();
            marksBefore = marks(before);
            await steps[at].act(log);
            after = rows();
          },
        },
      ],
    });
    expect(before).toHaveLength(4);
    expect(marksBefore).toBe('✓✗○○');
    expect(marks(after)).toBe('✓✓✓✓');
    for (const [i, li] of before.entries()) expect(after[i], `row ${i + 1}`).toBe(li);
    expect(diagnostics()).toEqual([]);
  });
});
