// The verify page with Solid's attribution engine on: no Solid diagnostic.
//
// The engine reports what only a running graph shows (an effect that runs again for its own write, a
// list whose rows are built again for the same records). The dev server switches it on in a browser
// and vitest doesn't, so this file switches it on itself, before the page's modules load, and plays
// every case of verify.cases.test-utils.tsx on the page (set up as verify.equivalence.test.tsx sets
// them up). What it found here, and what a revert brings back:
//
// - the automatic run. Its effect followed a memo that asked `verifying`, and the run it starts writes
//   `verifying`: every case where the page verifies by itself said EFFECT_WRITES_OWN_SOURCE;
// - the checklist. A step is replaced by a new object at each change of its mark, and the list kept a
//   row by its object, so the rows were built again. The engine says so only when most of a list's new
//   rows equal the old ones, which no case here reaches, so the last test looks at the rows themselves.
import type { JSX } from '@solidjs/web';
import { flush } from 'solid-js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { $$, click, play } from '../../../tooling/vitest/equiv.test-utils';
import { CLOCK, cases, type Kit, type World } from './verify.cases.test-utils';

const holder = vi.hoisted(() => ({ world: null as World | null }));
vi.mock('@tpg-kit/shell/api', () => ({
  siteApi: () => ({ fairdraw: { get: (code: string) => holder.world!.getContract(code) } }),
  siteFetch: () => (url: string) => globalThis.fetch(url),
}));
vi.mock('@tpg-kit/shell', async (importOriginal) => ({
  installedSite: () => ({ platform: { dataUrl: '/data/' } }),
  boundariesUrlFor: (await importOriginal<typeof import('@tpg-kit/shell')>()).boundariesUrlFor,
}));
vi.mock('@tpg-kit/map', async (importOriginal) => ({ ...(await importOriginal<object>()), ...(await import('./map-probe.test-utils')) }));

// The engine, as the dev server's plugin has it in a browser: no log of every re-run and no cost
// checks. What it finds arrives as diagnostics on console.warn. Then the page.
(await import('solid-js/attribution')).attribution.enable({ log: false, checks: false });
const { Verify } = await import('./Verify');

const kit: Kit = {
  Verify,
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
});
afterAll(() => {
  vi.useRealTimers();
});
beforeEach(() => {
  said = [];
  for (const level of ['warn', 'error'] as const)
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void said.push(args.map(String).join(' ')));
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('the verify page, with Solid’s attribution on, draws no Solid diagnostic', () => {
  for (const c of all) {
    it(c.id, async () => {
      await play(c);
      expect(diagnostics()).toEqual([]);
    });
  }
});

describe('the checklist', () => {
  const tick = () => new Promise<void>((r) => setTimeout(r, 0));
  const has = (s: string) => !!document.body.textContent?.includes(s);
  const button = (label: string) => $$('button').find((b) => b.textContent?.trim() === label) ?? null;
  /** The checklist's rows: the list under "Verification steps". */
  const rows = () => [...($$('ul').find((ul) => ul.previousElementSibling?.textContent === 'Verification steps')?.children ?? [])];
  const marks = (lis: Element[]) => lis.map((li) => li.firstElementChild?.textContent).join('');

  it('keeps its rows when the draw is verified again: the same elements, with the new run’s marks and words', async () => {
    const c = all.find((x) => x.id === 'a draw that verifies, with its fingerprint: the proof, then copy it')!;
    let before: Element[] = [];
    let during: Element[] = [];
    let after: Element[] = [];
    let marksDuring = '';
    await play({
      ...c,
      steps: [
        // The case ends on an example draw, which leaves the first run's checklist and offers the button.
        ...(c.steps ?? []),
        {
          name: 'verify again',
          act: async () => {
            before = rows();
            click(button('Verify the draw'));
            // The run has started and waits for the relays: its first step is done, the rest are to come.
            flush();
            during = rows();
            marksDuring = marks(during);
            for (let i = 0; i < 2000 && !(has('Verified fair') && !document.querySelector('.animate-spin')); i++) await tick();
            after = rows();
          },
        },
      ],
    });
    expect(before).toHaveLength(5);
    expect(marks(before)).toBe('✓✓✓✓✓');
    expect(marksDuring).toBe('✓○○○○');
    expect(marks(after)).toBe('✓✓✓✓✓');
    for (const [i, li] of before.entries()) {
      expect(during[i], `row ${i + 1}, while the run waits`).toBe(li);
      expect(after[i], `row ${i + 1}, after the run`).toBe(li);
    }
    expect(diagnostics()).toEqual([]);
  });
});
