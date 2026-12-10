// The Tracker's lists keep their rows when the data is built anew. An alias change builds the
// Explorer's table again (and Connections' people), with new rows for the same records: the alias
// map that arrives after the page opens (the Discord one, folded into the tracker's) is the common
// path. A list kept by the objects it's handed would build every row again, losing its focus and
// state, and Solid's attribution engine says so (UNSTABLE_LIST_IDENTITY). Each list is kept by what
// it shows (a person by key, a country, a round, a game, a place), and a row reads its record
// through its accessor, so what changed shows in the row that stays.
//
// Engine on, as attribution.test.tsx has it: every view of the Explorer with its lists open, and
// Connections' My list, through an alias change that brings nothing new for these players and one
// that merges two others. None may draw a diagnostic. Then the rows themselves: the same element for
// the same person, and the name a person's alias group now goes by shown in that same row.
import { buildTable, roundStandings, writeState, type ExplorerState } from '@tpg-kit/explorer';
import { flush } from 'solid-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pinDefaultLocale } from '../../../packages/explorer/src/golden.test-utils';
import { $$, type Case, click, play, type Step } from '../../../tooling/vitest/equiv.test-utils';
import { pageCase, step } from './cases.test-utils';
import { ALIASES as CONNECTIONS_ALIASES, INDEX as CONNECTIONS_INDEX, LOCALS } from './connections.cases.test-utils';
import { onTheTestSite, portKit } from './equivalence.test-utils';
import { INDEX } from './explorer.cases.test-utils';
import { tilesIn } from './map-probe.test-utils';
import type { Setup, World } from './tracker.world.test-utils';

vi.mock('@tpg-kit/shell/tracker', async () => (await import('./tracker.mocks.test-utils')).trackerMock());
vi.mock('@tpg-kit/shell/settings', async () => (await import('./tracker.mocks.test-utils')).settingsMock());
vi.mock('@tpg-kit/shell/sources', async () => (await import('./tracker.mocks.test-utils')).sourcesMock());
vi.mock('@tpg-kit/import', async (o) => (await import('./tracker.mocks.test-utils')).importMock(await o()));
vi.mock('@tpg-kit/widgets', async (o) => (await import('./tracker.mocks.test-utils')).widgetsMock(await o()));
vi.mock('@tpg-kit/geocoder', async (o) => (await import('./tracker.mocks.test-utils')).geocoderMock(await o()));
vi.mock('./explorer/tile-client', async () => (await import('./tracker.mocks.test-utils')).tileClientMock());
vi.mock('maplibre-gl', async () => (await import('./tracker.mocks.test-utils')).maplibreMock());
vi.mock('@tpg-kit/map', async (o) => (await import('./tracker.mocks.test-utils')).mapMock(await o()));

const unpin = pinDefaultLocale();
const { default: TrackerExplorer } = await import('./TrackerExplorer');
const { default: TrackerConnections } = await import('./TrackerConnections');
const kit = portKit({ TrackerExplorer, TrackerConnections });
onTheTestSite({ unpin, proximity: false });

/** What console.warn and console.error were given since the test began: Solid's diagnostics arrive there too. */
let said: string[] = [];
const isDiagnostic = (line: string) => /\[[A-Z][A-Z_]{7,}\]/.test(line) && !/^\[[A-Z_]+\] (what it means|agent repair guide|deeper evidence)/.test(line);
const diagnostics = () => said.filter((entry) => isDiagnostic(entry.split('\n')[0])).map((entry) => entry.split('\n')[0].slice(0, 140));
beforeEach(() => {
  said = [];
  for (const level of ['warn', 'error'] as const)
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void said.push(args.map(String).join(' ')));
});
afterEach(() => {
  vi.restoreAllMocks();
});

// ─── the Explorer's data, and the views it opens on ───

const TABLE = buildTable(INDEX, {});
const byMost = [...INDEX.users].sort((a, b) => b.n - a.n || a.h.localeCompare(b.h));
const [TOP, SECOND] = byMost;
/** Two players merged in the second change: the two with the fewest submissions. */
const [FEWEST, NEXT_FEWEST] = byMost.slice(-2).reverse();
/** The scored round with the most players. */
const ROUND = TABLE.rounds
  .map((R, r) => ({ R, r }))
  .filter(({ R }) => R.scored)
  .sort((a, b) => roundStandings(TABLE, b.r).length - roundStandings(TABLE, a.r).length)[0];
const roundRef = { game: TABLE.games[ROUND.R.game], season: ROUND.R.season, round: ROUND.R.round };
/** A game TOP played. */
const TOP_GAME = TABLE.games[TABLE.rounds[TABLE.round[TABLE.person.indexOf(TABLE.personByKey.get(TOP.h)!)]].game];

const url = (over: Partial<ExplorerState['query']> = {}, rest: Partial<Omit<ExplorerState, 'query'>> = {}) =>
  `/tracker/explore${writeState({ query: { players: [], games: [], area: null, ...over }, lens: 'players', colour: 'auto', sort: 'wins', ...rest })}`;

/** Expands every folded row of the games list until none is left. */
const openEverything = step('open every game and season', () => {
  for (let k = 0; k < 60; k++) {
    const folded = document.querySelector('button[aria-label="Expand"]');
    if (!folded) return;
    click(folded);
    // One click after another: each opened row's rows are on the page at the flush between them.
    flush();
  }
});

// Every view but a picked submission's card: the pick ends with the table it was picked in (its
// rows are numbered with it), so an alias change takes the card away rather than building it anew.
const VIEWS: [name: string, url: string, open: Step[]][] = [
  ['the players list', url(), []],
  ['the players list coloured by round (its legend)', url({}, { colour: 'round' }), []],
  ['the games list, everything open', url({}, { lens: 'games' }), [openEverything]],
  ['the places list', url({}, { lens: 'places' }), []],
  ['a round: its standings', url({ games: [roundRef] }), []],
  ['a player: their countries, re-used spots and games', url({ players: [TOP.h] }), []],
  ['a player in one game: their rounds', url({ players: [TOP.h], games: [{ game: TOP_GAME }] }), []],
  ['two players: their rounds together', url({ players: [TOP.h, SECOND.h] }), []],
  ['a spot: its rounds and who submitted most there', url({ area: { kind: 'circle', lat: TOP.p[0][0], lng: TOP.p[0][1], km: 2000 } }), []],
];

/**
 * The two alias changes, each a step: the same aliases in a new map, with the rows' elements read
 * before and after it (`rows`), then two players merged.
 */
const aliasChanges = (world: () => World, rows: () => Element[], seen: Seen): Step[] => [
  { name: 'the rows', act: () => void (seen.before = rows()) },
  step('the alias map again, nothing new for these players', () => world().changeAliases((a) => ({ ...a }))),
  { name: 'the rows again', act: () => void (seen.after = rows()) },
  step(`${FEWEST.h} merged into ${NEXT_FEWEST.h}`, () => world().changeAliases((a) => ({ ...a, [NEXT_FEWEST.h]: [...(a[NEXT_FEWEST.h] ?? []), FEWEST.h] }))),
  standing(seen),
];
interface Seen {
  before: Element[];
  after: Element[];
  /** What the case's error boundary shows once the players are merged, or nothing. */
  error?: string | null;
}
/** The page still standing: its case's error boundary shows nothing. */
const standing = (seen: Seen): Step => ({
  name: 'the page, still standing',
  act: () => void (seen.error = document.querySelector('[data-probe="error"]')?.textContent ?? null),
});
/** The panel's rows: each button or row-like element in it. */
const panelRows = () => $$('div.overflow-y-auto button, div.overflow-y-auto div[role="button"]');
/** Every row the element it was, in the same order. */
const kept = (seen: Seen) => {
  expect(seen.after).toHaveLength(seen.before.length);
  seen.before.forEach((row, i) => expect(seen.after[i], `row ${i + 1}: ${(row.textContent ?? '').trim().slice(0, 40)}`).toBe(row));
  expect(seen.error).toBeNull();
};

const page = (id: string, url: string, steps: (world: () => World) => Step[], setup: Setup = {}): Case =>
  pageCase(kit, 'TrackerExplorer', id, { url, index: INDEX, ...setup }, (world) => [
    step("the new paint's tiles are in", () => tilesIn('explorer-submissions-b')),
    ...steps(world),
  ]);

describe('the Explorer, with Solid’s attribution on: an alias change builds its table anew', () => {
  for (const [name, at, open] of VIEWS)
    it(`${name}: every row kept, and no Solid diagnostic`, async () => {
      const seen: Seen = { before: [], after: [] };
      await play(page(name, at, (world) => [...open, ...aliasChanges(world, panelRows, seen)]));
      // The view had its lists open: rows to keep.
      expect(seen.before.length).toBeGreaterThan(3);
      kept(seen);
      expect(diagnostics()).toEqual([]);
    });
});

describe('Connections’ My list, with Solid’s attribution on: an alias change', () => {
  it('every row kept, and no Solid diagnostic', async () => {
    const seen: Seen = { before: [], after: [] };
    const listed = () => $$('button[aria-label^="Remove "]').map((b) => b.parentElement!);
    await play(
      pageCase(
        kit,
        'TrackerConnections',
        'my list',
        { url: '/tracker/connections', connections: true, aliases: CONNECTIONS_ALIASES, locals: LOCALS, index: CONNECTIONS_INDEX },
        (world) => [
          { name: 'the rows', act: () => void (seen.before = listed()) },
          step('the alias map again, nothing new for these players', () => world().changeAliases((a) => ({ ...a }))),
          { name: 'the rows again', act: () => void (seen.after = listed()) },
          step('player-a merged into player-b', () => world().changeAliases((a) => ({ ...a, 'player-b': ['player-a'] }))),
          standing(seen),
        ],
        {
          seed: {
            tpg_connections_scope: 'custom',
            tpg_connections_roster: JSON.stringify(
              ['player-a', 'player-c', 'player-e', 'player-g', 'player-j', 'player-m', 'player-o'].map((h) => ({ id: `tracker:${h}`, name: h })),
            ),
          },
        },
      ),
    );
    expect(seen.before).toHaveLength(7);
    kept(seen);
    expect(diagnostics()).toEqual([]);
  });
});

describe('the players list’s rows through an alias change', () => {
  it('stay the elements they were, and the name a group now goes by shows in its row', async () => {
    // A group whose key isn't a player of the index goes by its first member's name: here FEWEST's,
    // until NEXT_FEWEST (who comes first in the index) joins it.
    const GROUP = 'player-group';
    const [first, second] = [FEWEST, NEXT_FEWEST].sort((a, b) => INDEX.users.indexOf(a) - INDEX.users.indexOf(b));
    const rowsByTitle = () => new Map($$('div[role="button"][title^="Look at "]').map((r) => [r.getAttribute('title')!, r]));
    let before = new Map<string, Element>();
    let after = new Map<string, Element>();
    await play(
      page(
        'the players list, a group renamed',
        url(),
        (world) => [
          { name: 'the rows before', act: () => void (before = rowsByTitle()) },
          step(`${first.h} joins the group`, () => world().changeAliases((a) => ({ ...a, [GROUP]: [first.h, second.h] }))),
          { name: 'the rows after', act: () => void (after = rowsByTitle()) },
        ],
        { aliases: { [GROUP]: [second.h] } },
      ),
    );
    const was = `Look at ${second.d}`;
    const now = `Look at ${first.d}`;
    expect(before.has(was)).toBe(true);
    expect(before.has(now)).toBe(true);
    // The group's row is the one it was, under the name it goes by now; the first member's own row is gone.
    expect(after.get(now)).toBe(before.get(was));
    expect(after.has(was)).toBe(false);
    expect(after.size).toBe(before.size - 1);
    // Everyone else's row is the element it was.
    for (const [title, row] of before) if (title !== was && title !== now) expect(after.get(title), title).toBe(row);
    expect(diagnostics()).toEqual([]);
  });
});
