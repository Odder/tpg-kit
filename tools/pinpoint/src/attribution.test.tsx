// The Pinpoint page with Solid's attribution engine on: no Solid diagnostic.
//
// The engine reports what only a running graph shows (a list whose rows are built again for the same
// records). The dev server switches it on in a browser and vitest doesn't, so this file switches it on
// itself, before the page's modules load, and plays the case that drew a diagnostic (set up as
// pinpoint.equivalence.test.tsx sets its cases up). What it found here, and what a revert brings back:
//
// - the photo's alignment lines, one per landmark, where the solve says the landmark should stand.
//   The page works them out anew at every solve, and the photo pane kept a line by its object: every
//   line was built again (UNSTABLE_LIST_IDENTITY). A line is kept by its landmark.
//
// The test looks at the lines themselves too: the engine speaks only when most of a list's new rows
// equal the old ones, field for field; the lines staying is the thing itself.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Case, play } from '../../../tooling/vitest/equiv.test-utils';
import { CLOCK, cases } from './pinpoint.cases.test-utils';

vi.mock('maplibre-gl', () => import('./maplibre.test-utils'));
vi.mock('@tpg-kit/map', async (importOriginal) => {
  const map = await importOriginal<typeof import('@tpg-kit/map')>();
  const { makeMapProbe } = await import('./map-probe.test-utils');
  return { ...map, Map: makeMapProbe(map.MapProvider) };
});
vi.mock('@tpg-kit/shell/markdown', () => import('./markdown-probe.test-utils'));
vi.mock('@tpg-kit/shell', async (importOriginal) => ({ ...(await importOriginal<object>()), installedSite: () => ({ name: "Cellery's TPG Tools" }) }));
vi.mock('@tpg-kit/shell/photos', () => ({
  photoDecoder: () => async () => {
    throw new Error('no decoding in these cases');
  },
}));

// The engine, as the dev server's plugin has it in a browser: no log of every re-run and no cost
// checks. What it finds arrives as diagnostics on console.warn. Then the page.
(await import('solid-js/attribution')).attribution.enable({ log: false, checks: false });
const all = cases({ Pinpoint: (await import('./Pinpoint')).default });
const the = (id: string) => {
  const c = all.find((x) => x.id === id);
  if (!c) throw new Error(`no case "${id}"`);
  return c;
};

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(CLOCK);
});
afterAll(() => {
  vi.useRealTimers();
});

/**
 * What the console said since the test began, and Solid's diagnostics in it: an entry that starts with a
 * code in capitals, in brackets. The first entry of a code carries, on lines of its own, where to read
 * about it, so an entry is judged by its first line; said alone, those lines are no diagnostic.
 */
let said: string[] = [];
const isDiagnostic = (line: string) => /\[[A-Z][A-Z_]{7,}\]/.test(line) && !/^\[[A-Z_]+\] (what it means|agent repair guide|deeper evidence)/.test(line);
/** Where Solid says an entry is: its "at" line, without the test server's address. */
const where = (entry: string) => /\n\s+at (?:https?:\/\/[^/]+\/)?(\S+)/.exec(entry)?.[1] ?? 'nowhere it names';
const diagnostics = () =>
  said.filter((entry) => isDiagnostic(entry.split('\n')[0])).map((entry) => `${entry.split('\n')[0].slice(0, 110)}… at ${where(entry)}`);

beforeEach(() => {
  said = [];
  for (const level of ['warn', 'error'] as const)
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void said.push(args.map(String).join(' ')));
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** A case with one of its steps wrapped: `look` runs the step and looks before and after it. */
const around = (c: Case, name: string, look: (act: () => Promise<void>) => Promise<void>): Case => {
  if (!c.steps?.some((s) => s.name === name)) throw new Error(`"${c.id}" has no step "${name}"`);
  return { ...c, steps: c.steps.map((s) => (s.name === name ? { name, act: (log) => look(async () => void (await s.act(log))) } : s)) };
};

const PINS = 'pins placed: photo then map, map then photo, two make a line; names, coordinates, remove, clear';

describe('the Pinpoint page, with Solid’s attribution on', () => {
  /** The alignment lines over the photo: one upright hairline a landmark. */
  const lines = () => [...document.querySelectorAll('.w-px.inset-y-0')];

  it('draws no Solid diagnostic, and keeps the photo’s alignment lines through another solve: a fourth pin leaves the three lines the elements they were', async () => {
    let before: Element[] = [];
    let after: Element[] = [];
    await play(
      around(the(PINS), 'a fourth on the photo', async (act) => {
        before = lines();
        await act();
        after = lines();
      }),
    );
    expect.soft(diagnostics()).toEqual([]);
    expect(before).toHaveLength(3);
    expect(after).toHaveLength(3);
    for (const [i, line] of before.entries()) expect(after[i], `landmark ${i + 1}`).toBe(line);
  });
});
