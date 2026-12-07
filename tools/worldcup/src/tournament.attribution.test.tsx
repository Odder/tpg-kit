// The Tournament page with Solid's attribution engine on: no Solid diagnostic.
//
// The engine reports what only a running graph shows (a list whose rows are built again for the same
// records). The dev server switches it on in a browser and vitest doesn't, so this file switches it on
// itself, before the page's modules load, and plays the cases that drew a diagnostic (set up as
// tournament.equivalence.test.tsx sets its cases up), then every tab while the bracket is read again
// from Challonge, which the cases do under one tab only. What it found here was lists that kept a row
// by its object while the objects are made anew (UNSTABLE_LIST_IDENTITY), and what a revert brings back:
//
// - the overview's lists (the contenders, running hot and cold, the seeds, the draw's luck, the matches),
//   the Bracket tab's title odds, the Players tab's field, and the Profile tab's exits, best and worst
//   matchups and threats: every pass of the simulation, and every read of the bracket, makes their
//   entries anew. A row is kept by its player (its match, its stage);
// - the selects of players (the matchup's two, the Profile's, the Bracket's, your run's): the bracket
//   read again is new objects for the same players. An option is kept by its player;
// - the matchup's two rows of distances, one a side, written as a list of two new objects: a row is
//   its place.
//
// The tests on the rows themselves are here because the engine speaks only when most of a list's new
// rows equal the old ones, field for field; the rows staying is the thing itself.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { play } from '../../../tooling/vitest/equiv.test-utils';
import { around, kept, playerRows, playersOf, solidDiagnostics } from './attribution.test-utils';
import { CLOCK, cases, tab } from './tournament.cases.test-utils';
import { installTestSite, TRACKER } from './worldcup.site.test-utils';

vi.mock('@tpg-kit/shell/settings', async () => (await import('./tournament.mocks.test-utils')).settingsMock());
vi.mock('@tpg-kit/shell/tracker', async () => (await import('./tournament.mocks.test-utils')).trackerMock());
vi.mock('@tpg-kit/shell/sources', async () => (await import('./tournament.mocks.test-utils')).sourcesMock());
vi.mock('@tpg-kit/shell/auth', async () => (await import('./tournament.mocks.test-utils')).authMock());
vi.mock('@tpg-kit/shell/aliases', async () => (await import('./tournament.mocks.test-utils')).aliasesMock());
vi.mock('@tpg-kit/shell/api', async () => (await import('./tournament.mocks.test-utils')).apiMock());
vi.mock('@tpg-kit/geo-wasm', async (importOriginal) => (await import('./tournament.mocks.test-utils')).geoWasmMock(await importOriginal<object>()));
vi.mock('@tpg-kit/targets', async (importOriginal) => (await import('./tournament.mocks.test-utils')).targetsMock(await importOriginal<object>()));

// The engine, as the dev server's plugin has it in a browser: no log of every re-run and no cost
// checks. What it finds arrives as diagnostics on console.warn. Then the page.
(await import('solid-js/attribution')).attribution.enable({ log: false, checks: false });
const all = cases({ Tournament: (await import('./Tournament')).Tournament });
const the = (id: string) => {
  const c = all.find((x) => x.id === id);
  if (!c) throw new Error(`no case "${id}"`);
  return c;
};
const stepOf = (id: string, name: string) => {
  const step = the(id).steps?.find((s) => s.name === name);
  if (!step) throw new Error(`"${id}" has no step "${name}"`);
  return step;
};

beforeAll(() => {
  installTestSite([TRACKER]);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(CLOCK);
});
afterAll(() => {
  vi.useRealTimers();
});
const diagnostics = solidDiagnostics();

const SETTINGS = 'each setting changed and stored (possible targets, re-draws), each re-runs';
const MATCHUP = 'matchup: both sides picked, the same player twice, open that match, compare anyone instead';
const SETUP = 'setup: the roster, a match by hand (search, pick), clear, auto, refresh from Challonge';
const REFRESH = 'refresh from Challonge';

/** The options of the selects of players (the setup has selects of its own, of a few numbers): the players', not a select's first line of words. */
const playerOptions = () =>
  [...document.querySelectorAll('select')]
    .filter((select) => select.options.length > 20)
    .flatMap((select) => [...select.options].filter((option) => option.value !== ''));

describe('the Tournament page, with Solid’s attribution on, draws no Solid diagnostic', () => {
  for (const id of [SETTINGS, MATCHUP, SETUP, "Challonge can't be reached: the Worker's snapshot (an offline copy), then try live"]) {
    it(id, async () => {
      await play(the(id));
      expect(diagnostics()).toEqual([]);
    });
  }
});

describe('every tab, while the bracket is read again from Challonge', () => {
  // The setup case's own page and steps, under each tab: the setup opened, then the bracket read again.
  // How many selects of players a tab shows (23 players a select).
  for (const [label, selects] of [
    ['Overview', 0],
    ['Profile', 1],
    ['Players', 0],
    ['Bracket', 1],
    ['Matches', 0],
    ['Matchup', 2],
  ] as const) {
    it(`${label}: no Solid diagnostic, and the selects of players keep their options`, async () => {
      const c = the(SETUP);
      let before: Element[] = [];
      let after: Element[] = [];
      let fieldBefore: Element[] = [];
      let fieldAfter: Element[] = [];
      /** The Players tab's field: a row a player (the setup's roster has rows of its own). */
      const field = () => (label === 'Players' ? [...document.querySelectorAll('tbody tr[title="Open their profile"]')] : []);
      await play(
        around({ ...c, steps: [(c.steps ?? [])[0], tab(label), stepOf(SETUP, 'open the setup'), stepOf(SETUP, REFRESH)] }, REFRESH, async (act) => {
          before = playerOptions();
          fieldBefore = field();
          await act();
          after = playerOptions();
          fieldAfter = field();
        }),
      );
      expect(diagnostics()).toEqual([]);
      expect(before).toHaveLength(23 * selects);
      expect(after).toHaveLength(before.length);
      for (const [i, option] of before.entries()) expect(after[i], option.textContent ?? '').toBe(option);
      if (label === 'Players') {
        expect(fieldBefore).toHaveLength(23);
        expect(kept(fieldBefore, fieldAfter, (row) => row.children[1]?.textContent ?? '')).toEqual({ again: 23, rebuilt: [] });
      }
    });
  }
});

describe('the overview’s lists', () => {
  it('keep their rows through another pass of the simulation: a row of the same player, in the same list, is the element it was', async () => {
    let before: Element[] = [];
    let after: Element[] = [];
    await play(
      around(the(SETTINGS), '2,500 possible targets', async (act) => {
        before = playerRows();
        await act();
        after = playerRows();
      }),
    );
    const { again, rebuilt } = kept(before, after, playersOf);
    // The contenders, the two form lists, the four seed and luck lists and the match lists: a dozen rows and more.
    expect(before.length).toBeGreaterThanOrEqual(12);
    expect(again).toBeGreaterThanOrEqual(12);
    expect(rebuilt).toEqual([]);
    expect(diagnostics()).toEqual([]);
  });
});

describe('the matchup', () => {
  /** The two rows of "How close each of them lands": one a side. */
  const sides = () => [...document.querySelectorAll('tbody')].at(-1)?.querySelectorAll('tr') ?? [];

  it('keeps its two rows of distances when another player is picked: the same rows, the other player’s numbers', async () => {
    let before: Element[] = [];
    let after: Element[] = [];
    let saidBefore = '';
    let saidAfter = '';
    await play(
      around(the(MATCHUP), 'seed 7 on the right', async (act) => {
        before = [...sides()];
        saidBefore = before[1]?.textContent ?? '';
        await act();
        after = [...sides()];
        saidAfter = after[1]?.textContent ?? '';
      }),
    );
    expect(before).toHaveLength(2);
    expect(after[0]).toBe(before[0]);
    expect(after[1]).toBe(before[1]);
    expect(saidAfter).not.toBe(saidBefore);
    expect(diagnostics()).toEqual([]);
  });
});
