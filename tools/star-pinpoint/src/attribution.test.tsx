// The Star Pinpoint page with Solid's attribution engine on: no Solid diagnostic.
//
// The engine reports what only a running graph shows (a list whose rows are built again for the same
// records). The dev server switches it on in a browser and vitest doesn't, so this file switches it on
// itself, before the page's modules load, and plays a sky that solves twice, as
// star-pinpoint.solved.test.tsx does (its made-up answers and steps: star-pinpoint.solved.test-utils.ts).
// What it found here, and what a revert brings back:
//
// - the answer bar's chips, "Each clue on its own". Every fix brings new objects for the same clues,
//   and the bar kept a chip by its object: every chip was built again at each fix
//   (UNSTABLE_LIST_IDENTITY). A chip is kept by its clue.
//
// The test looks at the chips themselves too: the engine speaks only when most of a list's new rows
// equal the old ones, field for field; the chips staying is the thing itself.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, play } from '../../../tooling/vitest/equiv.test-utils';
import { byText, CLOCK, pageView } from './star-pinpoint.cases.test-utils';
import { fixAt, SOLVES, solved, thenShows } from './star-pinpoint.solved.test-utils';

vi.mock('maplibre-gl', () => import('../../../ui/map/src/fake-maplibre.test-utils'));
vi.mock('@tpg-kit/map', async (importOriginal) => {
  const map = await importOriginal<typeof import('@tpg-kit/map')>();
  const { makeMapProbe } = await import('./map-probe.test-utils');
  return { ...map, Map: makeMapProbe(map.MapProvider) };
});
vi.mock('@tpg-kit/shell', () => ({ installedSite: () => ({ name: "Cellery's TPG Tools" }) }));
vi.mock('@tpg-kit/shell/photos', () => ({ photoDecoder: () => undefined }));

// The engine, as the dev server's plugin has it in a browser: no log of every re-run and no cost
// checks. What it finds arrives as diagnostics on console.warn. Then the page.
(await import('solid-js/attribution')).attribution.enable({ log: false, checks: false });
const StarPinpoint = (await import('./StarPinpoint')).default;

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

describe('the Star Pinpoint page, with Solid’s attribution on', () => {
  /** The chips after "Each clue on its own:". */
  const chips = () => [
    ...([...document.querySelectorAll('span')].find((s) => s.textContent === 'Each clue on its own:')?.parentElement?.querySelectorAll('span.rounded-full') ??
      []),
  ];

  it('draws no Solid diagnostic, and keeps the answer bar’s chips through another fix: the same chips, by their clues', async () => {
    let before: Element[] = [];
    let after: Element[] = [];
    await play({
      id: 'a place, then another',
      view: pageView({ StarPinpoint }, SOLVES, [fixAt(48.2, 16.4), fixAt(40.4, -3.7)]),
      steps: [
        solved,
        {
          name: 'the chips of the first fix',
          act: () => {
            before = chips();
          },
        },
        // "Held level" switched off asks for a fix again; the made-up second answer names the same two clues.
        thenShows('held level off: the next fix', () => click(byText('Held level')), /40\.400°N/),
        {
          name: 'the chips of the second',
          act: () => {
            after = chips();
          },
        },
      ],
    });
    expect.soft(diagnostics()).toEqual([]);
    expect(before.map((chip) => chip.textContent?.trim())).toEqual(["Stars alone can't tell", 'Held level ±49 km']);
    expect(after).toHaveLength(2);
    expect(after[0]).toBe(before[0]);
    expect(after[1]).toBe(before[1]);
  });
});
