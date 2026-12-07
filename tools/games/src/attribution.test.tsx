// The Games pages with Solid's attribution engine on: no Solid diagnostic.
//
// The engine reports what only a running graph shows (a list whose rows are built again for the same
// records, an effect that writes what it reads, requests that wait on each other). The dev server
// switches it on in a browser and vitest doesn't, so this file switches it on itself, before the pages'
// modules load, and plays every case of pages.cases.test-utils.tsx and season.cases.test-utils.tsx on
// the pages (set up as the two equivalence tests set them up, on the site with the boards). What it
// found here, and what a revert brings back:
//
// - /admin's lists. Every action asks for the queue again, the answer is new objects for the same
//   boards, and the lists kept a row by its object: every row was built again (UNSTABLE_LIST_IDENTITY).
//   They keep a row by its board's slug;
// - the explorer's timeline. Its columns are made anew whenever the view or the player changes, and
//   the list kept a column by its object: every button was built again, and the focus on one was lost.
//   It keeps a column by its round.
//
// Each has one more test, on the rows themselves. The engine speaks only when most of a list's new rows
// equal the old ones, field for field; the rows staying is the thing itself.
//
// Not here: the player page's three requests in a row (loading.test.tsx holds them, and with the engine
// on that run says ASYNC_WATERFALL). Each needs the answer before it: PlayerPage.tsx says what.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Case, play } from '../../../tooling/vitest/equiv.test-utils';
import { find, one } from './cases.test-utils';
import { CHANNELS, onTheTestSite, portKit } from './equivalence.test-utils';
import { BOARDS } from './games.site.test-utils';
import { pageCases } from './pages.cases.test-utils';
import { seasonCases } from './season.cases.test-utils';

vi.mock('@tpg-kit/shell/api', async () => (await import('./games.mocks.test-utils')).apiMock());
vi.mock('@tpg-kit/shell/auth', async () => (await import('./games.mocks.test-utils')).authMock());
vi.mock('@tpg-kit/shell/aliases', async () => (await import('./games.mocks.test-utils')).aliasesMock());
vi.mock('maplibre-gl', async () => (await import('./games.mocks.test-utils')).maplibreMock());
vi.mock('@tpg-kit/map', async (o) => (await import('./games.mocks.test-utils')).mapMock(await o()));

// The engine, as the dev server's plugin has it in a browser: no log of every re-run and no cost
// checks. What it finds arrives as diagnostics on console.warn. Then the pages.
(await import('solid-js/attribution')).attribution.enable({ log: false, checks: false });
const kit = portKit({
  GamesOverview: (await import('./GamesOverview')).GamesOverview,
  GamePage: (await import('./GamePage')).GamePage,
  SeasonPage: (await import('./SeasonPage')).SeasonPage,
  PlayerPage: (await import('./PlayerPage')).PlayerPage,
  Admin: (await import('./Admin')).Admin,
  SeasonExplorer: (await import('./season/SeasonExplorer')).SeasonExplorer,
  SeasonStats: (await import('./season/stats/SeasonStats')).SeasonStats,
});
const all = [...pageCases(kit), ...seasonCases(kit)];
const the = (id: string) => {
  const c = all.find((x) => x.id === id);
  if (!c) throw new Error(`no case "${id}"`);
  return c;
};

onTheTestSite([BOARDS]);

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

/** A case with one of its steps wrapped: `around` runs the step and looks before and after it. */
const around = (c: Case, name: string, look: (act: () => Promise<void>) => Promise<void>): Case => {
  if (!c.steps?.some((s) => s.name === name)) throw new Error(`"${c.id}" has no step "${name}"`);
  return { ...c, steps: c.steps.map((s) => (s.name === name ? { name, act: (log) => look(async () => void (await s.act(log))) } : s)) };
};

describe('the Games pages, with Solid’s attribution on, draw no Solid diagnostic', () => {
  for (const c of all) {
    it(c.id, async () => {
      await play(c, { channels: CHANNELS });
      expect(diagnostics()).toEqual([]);
    });
  }
});

describe('/admin’s lists', () => {
  /** The Decided rows, by their board's title. */
  const decided = () => {
    const section = find('section', 'Decided', { prefix: true });
    return new Map([...section.children].filter((e) => e.tagName === 'DIV').map((row) => [row.querySelector('a')?.textContent ?? '', row]));
  };
  const chip = (row: Element | undefined) => row?.querySelector('span')?.textContent;

  it('keep their rows through a reload: after "Feature", every board still decided has the row it had, and the featured one says so', async () => {
    let before = new Map<string, Element>();
    let after = new Map<string, Element>();
    let chipBefore: string | undefined;
    let chipAfter: string | undefined;
    await play(
      around(the('/admin as the admin: the queue, and each action'), 'feature Winter Cup', async (act) => {
        before = decided();
        chipBefore = chip(before.get('Winter Cup'));
        await act();
        after = decided();
        chipAfter = chip(after.get('Winter Cup'));
      }),
      { channels: CHANNELS },
    );
    expect(before.size).toBeGreaterThanOrEqual(3);
    expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
    for (const [title, row] of before) expect(after.get(title), title).toBe(row);
    expect(chipBefore).toBe('approved');
    expect(chipAfter).toBe('featured');
    expect(diagnostics()).toEqual([]);
  });
});

describe('the explorer’s timeline', () => {
  const columns = () => [...one('div[role="group"]').querySelectorAll('button')];

  it('keeps its columns when the view changes, and the focus on one: from the season view to a round', async () => {
    let before: Element[] = [];
    let after: Element[] = [];
    let focused: Element | null = null;
    let focusedAfter: Element | null = null;
    let picked: (string | null)[] = [];
    await play(
      around(the("the season view: the spots, a target's menu, then the target opens its round"), "round 3's target opens its round", async (act) => {
        before = columns();
        (before[0] as HTMLElement).focus();
        focused = document.activeElement;
        await act();
        after = columns();
        focusedAfter = document.activeElement;
        picked = after.map((b) => b.getAttribute('aria-current'));
      }),
      { channels: CHANNELS },
    );
    expect(before).toHaveLength(5);
    expect(focused).toBe(before[0]);
    for (const [i, column] of before.entries()) expect(after[i], `round ${i + 1}`).toBe(column);
    expect(focusedAfter).toBe(before[0]);
    // The view did change: round 3 is the one picked now.
    expect(picked).toEqual([null, null, 'true', null, null]);
    expect(diagnostics()).toEqual([]);
  });

  it('keeps its columns when another player is picked, and they show that player’s season', async () => {
    let before: Element[] = [];
    let after: Element[] = [];
    // The labels are read as the step ends: the columns stay to the end of the case, and say other things by then.
    const labels = (buttons: Element[]) => buttons.map((b) => b.getAttribute('aria-label')).join();
    let labelsBefore = '';
    let labelsAfter = '';
    await play(
      around(the("a player's season: placements on the timeline, another player, a round"), 'pick player-e', async (act) => {
        before = columns();
        labelsBefore = labels(before);
        await act();
        after = columns();
        labelsAfter = labels(after);
      }),
      { channels: CHANNELS },
    );
    expect(before).toHaveLength(5);
    for (const [i, column] of before.entries()) expect(after[i], `round ${i + 1}`).toBe(column);
    expect(labelsBefore).toContain('player-c');
    expect(labelsAfter).toContain('player-e');
    expect(labelsAfter).not.toContain('player-c');
    expect(diagnostics()).toEqual([]);
  });
});
