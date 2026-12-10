// The World Cup page with Solid's attribution engine on: no Solid diagnostic.
//
// The engine reports what only a running graph shows (a list whose rows are built again for the same
// records). The dev server switches it on in a browser and vitest doesn't, so this file switches it on
// itself, before the page's modules load, and plays the case that drew a diagnostic (set up as
// worldcup.equivalence.test.tsx sets its cases up), then the Overview and the Players tab while the
// live data is read again, which the cases do under Head to Head only. What it found here was lists
// that kept a row by its object while the objects are made anew (UNSTABLE_LIST_IDENTITY), and what a
// revert brings back:
//
// - the odds: the rows are made anew for every search, every sort and every pass of the forecast.
//   A row is kept by its player, and a sort moves it;
// - the overview's latest results and next matchday (a row is kept by its match), and its form and
//   luck tables (by its player); the Players tab's matchups (by the opponent);
// - the Players tab's road to the title, six stages written as a list of six new objects: a line is
//   kept by its stage and the player shown.
//
// The tests on the rows themselves are here because the engine speaks only when most of a list's new
// rows equal the old ones, field for field; the rows staying is the thing itself.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { $, $$, play } from '../../../tooling/vitest/equiv.test-utils';
import { around, kept, playerRows, playersOf, solidDiagnostics } from './attribution.test-utils';
import { CLOCK, CSV, cases, click, local, pageCase, quiet, tab, typeInto } from './worldcup.cases.test-utils';
import { installTestSite, TRACKER } from './worldcup.site.test-utils';

vi.mock('@tpg-kit/shell/settings', async () => (await import('./worldcup.mocks.test-utils')).settingsMock());
vi.mock('@tpg-kit/shell/tracker', async () => (await import('./worldcup.mocks.test-utils')).trackerMock());
vi.mock('@tpg-kit/shell/sources', async () => (await import('./worldcup.mocks.test-utils')).sourcesMock());
vi.mock('@tpg-kit/shell/api', async () => (await import('./worldcup.mocks.test-utils')).apiMock());
vi.mock('@tpg-kit/geo-wasm', async (importOriginal) => (await import('./worldcup.mocks.test-utils')).geoWasmMock(await importOriginal<object>()));
vi.mock('@tpg-kit/targets', async (importOriginal) => (await import('./worldcup.mocks.test-utils')).targetsMock(await importOriginal<object>()));

// The engine, as the dev server's plugin has it in a browser: no log of every re-run and no cost
// checks. What it finds arrives as diagnostics on console.warn. Then the page.
(await import('solid-js/attribution')).attribution.enable({ log: false, checks: false });
const kit = { WorldCup: (await import('./WorldCup')).WorldCup };
const all = cases(kit);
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

const ODDS = 'odds: a search, a sort by each column, a group';
const SETUP = 'setup: match players by hand (search, pick, clear, auto), refresh the data';
const REFRESH = 'refresh live data';

describe('the World Cup page, with Solid’s attribution on, draws no Solid diagnostic', () => {
  it(ODDS, async () => {
    await play(the(ODDS));
    expect(diagnostics()).toEqual([]);
  });
});

describe('a tab, while the live data is read again', () => {
  // The setup case's own steps, under another tab and at either stage of the cup: the setup opened, then
  // the data read again.
  for (const [stage, label] of [
    ['groups', 'Overview'],
    ['groups', 'Players'],
    ['knockouts', 'Overview'],
    ['knockouts', 'Players'],
  ] as const) {
    it(`${label}, in the ${stage}: no Solid diagnostic, and a row of the same players, in the same list, is the element it was`, async () => {
      let before: Element[] = [];
      let after: Element[] = [];
      await play(
        around(
          pageCase(kit, `${label} in the ${stage}, read again`, local(CSV[stage]), () => [tab(label), stepOf(SETUP, 'open the setup'), stepOf(SETUP, REFRESH)]),
          REFRESH,
          async (act) => {
            before = playerRows();
            await act();
            after = playerRows();
          },
        ),
      );
      expect(diagnostics()).toEqual([]);
      const { again, rebuilt } = kept(before, after, playersOf);
      expect(again).toBeGreaterThanOrEqual(1);
      expect(rebuilt).toEqual([]);
    });
  }
});

describe('the odds’ rows', () => {
  const rows = () => [...document.querySelectorAll('tbody tr')];
  /** A row's player: the words of its second cell. */
  const of = (row: Element) => row.children[1]?.textContent?.trim() ?? '';
  const order = (list: Element[]) => list.map(of).join();

  it('keeps its rows through a sort and a search: a sort moves them, and a search leaves the rows it keeps', async () => {
    let opened: Element[] = [];
    let sorted: Element[] = [];
    let found: Element[] = [];
    let orders: string[] = [];
    const c = the(ODDS);
    const steps = c.steps ?? [];
    // The case's own way in (the page opened, then the Odds tab), then a sort and a search of this test's.
    const open = steps.slice(0, steps.findIndex((s) => s.name === 'the Odds tab') + 1);
    expect(open.length).toBeGreaterThanOrEqual(1);
    await play({
      ...c,
      steps: [
        ...open,
        quiet('sort by the player’s name', () => {
          opened = rows();
          orders = [order(opened)];
          click($$('th')[1] ?? null);
        }),
        {
          name: 'the table, sorted',
          act: () => {
            sorted = rows();
            orders.push(order(sorted));
          },
        },
        quiet('search', () => typeInto($('input[placeholder="Search players…"]'), 'player-b')),
        {
          name: 'the table, searched',
          act: () => {
            found = rows();
          },
        },
      ],
    });
    expect(opened.length).toBeGreaterThanOrEqual(10);
    // The sort did move the rows, and every one is the element it was.
    expect(orders[1]).not.toBe(orders[0]);
    expect(kept(opened, sorted, of)).toEqual({ again: opened.length, rebuilt: [] });
    // The search left some of them, the elements they were.
    expect(found.length).toBeGreaterThanOrEqual(1);
    expect(found.length).toBeLessThan(opened.length);
    expect(kept(opened, found, of)).toEqual({ again: found.length, rebuilt: [] });
    expect(diagnostics()).toEqual([]);
  });
});
