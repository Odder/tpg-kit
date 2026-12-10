// The board with Solid's attribution engine on: no Solid diagnostic.
//
// The engine reports what only a running graph shows (a list whose rows are built again for the same
// records, an effect that writes what it reads). The dev server switches it on in a browser and vitest
// doesn't, so this file switches it on itself, before the page's modules load, and plays the cases
// that drew a diagnostic (set up as board.tabs.equivalence.test.tsx sets its cases up: every tab the
// real one). What it found here, three lists that kept a row by its object while the objects are worked
// out anew (UNSTABLE_LIST_IDENTITY), and what a revert brings back:
//
// - a player's round history (PlayersTab): new lines for every snapshot and every player picked. A row,
//   a button, is kept by its round;
// - head to head's chips, one per shared round (HeadToHeadTab): new for every snapshot and every pair.
//   A chip is kept by its round;
// - the Scoring tab's fine print: new items for every version of the rules. An item is kept by its key.
//
// Each has one more test, on the rows themselves. The engine speaks only when most of a list's new rows
// equal the old ones, field for field; the rows staying is the thing itself.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Case, play } from '../../../tooling/vitest/equiv.test-utils';
import { boardCases } from './board.cases.test-utils';
import { tabCases } from './board.tabs.cases.test-utils';
import { VERIFY } from './boards.site.test-utils';
import { CHANNELS, onTheTestSite, portKit } from './equivalence.test-utils';

vi.hoisted(() => {
  // 2030-03-14 12:00 UTC, the mock's clock (MOCK_EPOCH), before any module reads Date.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.UTC(2030, 2, 14, 12, 0, 0));
});
vi.mock('@tpg-kit/shell/api', async () => (await import('./boards.mocks.test-utils')).apiMock());
vi.mock('@tpg-kit/shell/auth', async (o) => (await import('./boards.mocks.test-utils')).authMock(await o()));
vi.mock('@tpg-kit/shell/sources', async (o) => (await import('./boards.mocks.test-utils')).sourcesMock(await o()));
vi.mock('@tpg-kit/shell/tracker', async (o) => (await import('./boards.mocks.test-utils')).trackerMock(await o()));
vi.mock('@tpg-kit/geo-wasm', async (o) => (await import('./boards.mocks.test-utils')).wasmMock(await o()));
vi.mock('@tpg-kit/shell/markdown', async () => (await import('./boards.mocks.test-utils')).markdownMock());
vi.mock('maplibre-gl', async () => (await import('./boards.mocks.test-utils')).maplibreMock());
vi.mock('@tpg-kit/map', async (o) => (await import('./boards.mocks.test-utils')).mapMock(await o()));
vi.mock('@tpg-kit/import', async (o) => (await import('./boards.mocks.test-utils')).importMock(await o()));
vi.mock('@tpg-kit/geocoder', async (o) => (await import('./boards.mocks.test-utils')).geocoderMock(await o()));

// The engine, as the dev server's plugin has it in a browser: no log of every re-run and no cost
// checks. What it finds arrives as diagnostics on console.warn. Then the page.
(await import('solid-js/attribution')).attribution.enable({ log: false, checks: false });
const kit = portKit((await import('./Leaderboard')).Leaderboard);
const all = [...boardCases(kit), ...tabCases(kit)];
const the = (id: string) => {
  const c = all.find((x) => x.id === id);
  if (!c) throw new Error(`no case "${id}"`);
  return c;
};

// The board loads the Scoring tab lazily; loaded first, it comes from the module cache, as a warm page has it.
beforeAll(async () => {
  await import('./leaderboard/ScoringTab');
});
onTheTestSite([VERIFY]);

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
const texts = (elements: Element[]) => elements.map((e) => (e.textContent ?? '').replace(/\s+/g, ' ').trim());

describe('the board, with Solid’s attribution on, draws no Solid diagnostic', () => {
  for (const id of [
    'spring-cup in play: the players when the site has no player source',
    'spring-cup in play: head to head when the site has no player source',
    'atlas-cup: rules changed after round 1: the versions, the typed bonus, dense ties, every target mode',
  ]) {
    it(id, async () => {
      await play(the(id), { channels: CHANNELS });
      expect(diagnostics()).toEqual([]);
    });
  }
});

describe('a player’s round history', () => {
  const rows = () => [...document.querySelectorAll('.lb-roundrow')];

  it('keeps its rows when another player is picked: the same buttons, with that player’s lines', async () => {
    let before: Element[] = [];
    let after: Element[] = [];
    let saidBefore: string[] = [];
    let saidAfter: string[] = [];
    await play(
      around(the('scored-cup finished: a player, their coverage and matchups'), 'a matchup', async (act) => {
        before = rows();
        saidBefore = texts(before);
        await act();
        after = rows();
        saidAfter = texts(after);
      }),
      { channels: CHANNELS },
    );
    expect(before.length).toBeGreaterThanOrEqual(2);
    expect(after).toHaveLength(before.length);
    for (const [i, row] of before.entries()) expect(after[i], `round ${i + 1}`).toBe(row);
    // Another player's lines: the words moved, the rows didn't.
    expect(saidAfter).not.toEqual(saidBefore);
    expect(diagnostics()).toEqual([]);
  });
});

describe('head to head’s chips', () => {
  const chips = () => [...document.querySelectorAll('.lb-h2h-round')];

  it('keep their elements when another pair is picked: one chip a shared round, with that pair’s result', async () => {
    let before: Element[] = [];
    let after: Element[] = [];
    let saidBefore: (string | null)[] = [];
    let saidAfter: (string | null)[] = [];
    await play(
      around(the('scored-cup: head to head: the top two, their record, the coverage odds and who wins where'), 'player-d picked from the list', async (act) => {
        before = chips();
        saidBefore = before.map((c) => c.getAttribute('title'));
        await act();
        after = chips();
        saidAfter = after.map((c) => c.getAttribute('title'));
      }),
      { channels: CHANNELS },
    );
    expect(before.length).toBeGreaterThanOrEqual(2);
    expect(texts(after)).toEqual(texts(before));
    for (const [i, chip] of before.entries()) expect(after[i], texts(before)[i]).toBe(chip);
    expect(saidAfter).not.toEqual(saidBefore);
    expect(diagnostics()).toEqual([]);
  });
});

describe('the Scoring tab’s fine print', () => {
  const items = () => [...document.querySelectorAll('.lb-sc-fine-item')];

  it('keeps its items, open as they were and the focus on one, when another version of the rules is shown', async () => {
    let before: Element[] = [];
    let after: Element[] = [];
    let focused: Element | null = null;
    let focusedAfter: Element | null = null;
    let openAfter = 0;
    await play(
      around(
        the('atlas-cup: rules changed after round 1: the versions, the typed bonus, dense ties, every target mode'),
        'the current rules again',
        async (act) => {
          before = items();
          (before[0].querySelector('.lb-sc-fine-row') as HTMLElement).focus();
          focused = document.activeElement;
          await act();
          after = items();
          focusedAfter = document.activeElement;
          openAfter = after.filter((item) => item.querySelector('.lb-sc-fine-text')).length;
        },
      ),
      { channels: CHANNELS },
    );
    expect(before.length).toBeGreaterThanOrEqual(3);
    expect(after).toHaveLength(before.length);
    for (const [i, item] of before.entries()) expect(after[i], `item ${i + 1}`).toBe(item);
    expect(focused).toBe(before[0].querySelector('.lb-sc-fine-row'));
    expect(focusedAfter).toBe(focused);
    // Every line was opened a step before, and stays open.
    expect(openAfter).toBe(before.length);
    expect(diagnostics()).toEqual([]);
  });
});
