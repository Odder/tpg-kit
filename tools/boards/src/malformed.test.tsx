// A board is JSON a host published, and the page reads it as it is. A tab that can't read the board breaks
// alone, under a boundary of its own (leaderboard/TabBoundary.tsx): its panel says so, and the masthead,
// the tab bar and the other tabs go on working. A republished board that can't be shown never replaces
// one on screen (board-shape.ts). Each board here is scored-cup (or spring-cup, which is in play) with one
// part taken away or changed, the way a hand-edited file can be.
import type { MockControl } from '@tpg-kit/client/mock';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Case, play, type Run } from '../../../tooling/vitest/equiv.test-utils';
import { SCORED } from './board.cases.test-utils';
import { boardProblem } from './board-shape';
import { VERIFY } from './boards.site.test-utils';
import { all, type BoardSpec, CLOCK, LONDON, patchBoard, scoredBoard, withBoards, withLiveRound } from './boards.world.test-utils';
import { button, type Kit, one, pageCase, poll, press, step } from './cases.test-utils';
import { CHANNELS, onTheTestSite, portKit } from './equivalence.test-utils';
import { Leaderboard } from './Leaderboard';
import { TAB_PROBLEM_ADVICE, TAB_PROBLEM_HEADING } from './leaderboard/TabBoundary';

vi.hoisted(() => {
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

onTheTestSite([VERIFY]);
// The Scoring page loads lazily; loaded here first, as on a warm page.
beforeAll(async () => {
  await import('./leaderboard/ScoringTab');
});

const k: Kit = portKit(Leaderboard);
const playing = (c: Case) => play(c, { channels: CHANNELS });

/**
 * What the board told the console: the tabs' errors and the page's warnings, each call's first argument
 * (the map's own performance notes, which depend on the machine's speed, left out).
 */
let errors: string[] = [];
let warnings: string[] = [];
beforeEach(() => {
  errors = [];
  warnings = [];
  const board = (said: string[]) => (first: unknown) => void (String(first).startsWith('[boards]') && said.push(String(first)));
  vi.spyOn(console, 'error').mockImplementation(board(errors));
  vi.spyOn(console, 'warn').mockImplementation(board(warnings));
});
afterEach(() => {
  vi.restoreAllMocks();
});

// biome-ignore lint/suspicious/noExplicitAny: a board is changed the way a hand-edited JSON file can be.
type Json = Record<string, any>;
/** Change a board's published snapshot by hand, and its version when `lastUpdated` is given (a republish). */
const mangle = (slug: string, change: (s: Json) => void, lastUpdated?: number) => (control: MockControl) =>
  control.edit((state) => {
    const board = state.boards.get(slug);
    if (!board) throw new Error(`no board ${slug}`);
    const snapshot = JSON.parse(board.snapshot);
    change(snapshot);
    state.boards.set(slug, {
      ...board,
      snapshot: JSON.stringify(snapshot),
      meta: { ...board.meta, ...(lastUpdated != null ? { last_updated_ms: lastUpdated } : {}) },
    });
  });

/** Each way a board can be broken, as the audit found them (and the two lists the masthead reads). */
const BROKEN: Record<string, (s: Json) => void> = {
  'no standings': (s) => delete s.standings,
  'a round without rows': (s) => delete s.rounds[1].rows,
  'a target without coordinates': (s) => delete s.rounds[0].targets[0].coord,
  'a round with no target': (s) => (s.rounds[2].targets = []),
  'scoring rules with no current rules': (s) => delete s.scoring.current,
  'no rounds': (s) => delete s.rounds,
  'no players': (s) => delete s.competitors,
  'no format': (s) => delete s.format,
  'a latest round that is no round': (s) => (s.rounds[2] = null),
  'hidden tabs that are no list': (s) => (s.hiddenTabs = { scoring: true }),
  'a row without coordinates': (s) => delete s.rounds[0].rows[0].coord,
  'a player without a key': (s) => delete s.competitors[0].key,
};
/** The tabs, by their path and their words in the tab bar. */
const TABS = [
  ['', 'Overview'],
  ['rounds', 'Rounds'],
  ['table', 'Table'],
  ['map', 'Map'],
  ['players', 'Players'],
  ['h2h', 'Head to head'],
  ['seeds', 'Seeds'],
  ['fivek', '5K tracker'],
  ['scoring', 'Scoring'],
  ['rules', 'Rules'],
] as const;

/** A frame's words, in order. */
const words = (run: Run, name: string): string => {
  const frame = run.frames.find((f) => f.step === name);
  if (!frame) throw new Error(`no frame "${name}" (${run.frames.map((f) => f.step).join(', ')})`);
  return frame.dom
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('"'))
    .map((l) => l.slice(1, -1))
    .join('|');
};
const dom = (run: Run, name: string): string => run.frames.find((f) => f.step === name)?.dom ?? '';
const NOTICE = `${TAB_PROBLEM_HEADING}|${TAB_PROBLEM_ADVICE}`;
/** The masthead's first words and the tab bar, as scored-cup has them. */
const MASTHEAD = 'Scored Cup|Public dashboard|·|Final standings|';
const TAB_BAR = TABS.map(([, label]) => label).join('|');
/** No frame of a run is the case's own error boundary (the shell's page boundary, in the site). */
const noneBroke = (run: Run) => expect(run.frames.filter((f) => f.dom.includes('data-probe="error"'))).toEqual([]);
/** What the console is told when a tab can't show the board. */
const tabError = (label: string) => `[boards] the ${label} tab couldn't show this board:`;
/** The tab's name in the console, by its words in the tab bar. */
const consoleName = (label: string) => ({ 'Head to head': 'head to head', '5K tracker': '5K' })[label] ?? label.toLowerCase();
/** A tab, by its words in the tab bar. */
const tab = (label: string) => button(label, { within: one('.lb-tabs') });

/** The tabs that can't read each board (the rest show it as they always did). */
const CANT_READ: Record<keyof typeof BROKEN, string[]> = {
  'no standings': ['Overview', 'Rounds', 'Table', 'Map', 'Players', 'Head to head'],
  'a round without rows': ['Overview', 'Rounds', 'Table', 'Players', 'Head to head', '5K tracker', 'Scoring'],
  'a target without coordinates': ['Overview', 'Rounds', 'Table', 'Players'],
  // the Scoring page's sandbox can't start from that round, and starts empty
  'a round with no target': [],
  'scoring rules with no current rules': ['Scoring'],
  'no rounds': ['Overview', 'Rounds', 'Table', 'Map', 'Players', 'Head to head', '5K tracker', 'Scoring'],
  'no players': ['Overview', 'Rounds', 'Map', 'Head to head'],
  'no format': [],
  'a latest round that is no round': ['Overview', 'Rounds', 'Table', 'Map', 'Players', 'Head to head', '5K tracker', 'Scoring'],
  'hidden tabs that are no list': [],
  'a row without coordinates': ['Overview', 'Rounds', 'Table', 'Players'],
  'a player without a key': ['Overview', 'Rounds'],
};

/** The masthead's chips (format, players, round), by their class: a board that lacks a chip's part leaves it out. */
const CHIPS: Record<string, string[]> = {
  whole: ['class="lb-chip"', 'class="lb-chip"', 'class="lb-chip lb-chip-accent"'],
  'no format': ['class="lb-chip hidden"', 'class="lb-chip"', 'class="lb-chip lb-chip-accent"'],
  'no players': ['class="lb-chip"', 'class="lb-chip hidden"', 'class="lb-chip lb-chip-accent"'],
  'no rounds': ['class="lb-chip"', 'class="lb-chip"', 'class="lb-chip lb-chip-accent hidden"'],
  'a latest round that is no round': ['class="lb-chip"', 'class="lb-chip"', 'class="lb-chip lb-chip-accent hidden"'],
};

describe('a board that a tab can’t read, opened at each tab: the masthead and the tab bar stay, and only that tab says so', () => {
  for (const [name, change] of Object.entries(BROKEN))
    for (const [path, label] of TABS)
      it(`${name}: ${label}`, async () => {
        const run = await playing(
          pageCase(
            k,
            `${name}, ${label}`,
            { url: `/leaderboard/scored-cup${path ? `/${path}` : ''}`, edit: all(withBoards(SCORED), mangle('scored-cup', change)) },
            () => [],
          ),
        );
        noneBroke(run);
        const said = words(run, 'open');
        expect(said.startsWith(MASTHEAD)).toBe(true);
        expect(said).toContain(`|${TAB_BAR}|`);
        // a chip whose part is missing is left out
        expect(
          dom(run, 'open')
            .match(/class="lb-chip[^"]*"/g)
            ?.slice(0, 3),
        ).toEqual(CHIPS[name] ?? CHIPS.whole);
        const broken = CANT_READ[name].includes(label);
        expect(said.includes(NOTICE)).toBe(broken);
        // said once on the console, with what was thrown
        expect(errors).toEqual(broken ? [tabError(consoleName(label))] : []);
      });

  it('a round with no target, the latest: the Scoring page shows, its sandbox starts empty, and the console says why', async () => {
    const run = await playing(
      pageCase(
        k,
        'no target, the sandbox',
        { url: '/leaderboard/scored-cup/scoring', edit: all(withBoards(SCORED), mangle('scored-cup', BROKEN['a round with no target'])) },
        () => [],
      ),
    );
    noneBroke(run);
    expect(words(run, 'open')).toContain('How points work');
    // the table's heading, then no row before the legend
    expect(words(run, 'open')).toContain('|Where the points come from|Points|Distance points|Place points|Bonus|Landmark bonus|+ Add a submission|');
    expect(warnings).toEqual(["[boards] the sandbox couldn't start from this round:"]);
  });
});

describe('another tab', () => {
  for (const [name, change] of Object.entries(BROKEN)) {
    const cant = CANT_READ[name];
    const can = TABS.find(([, label]) => !cant.includes(label));
    if (cant.length === 0 || !can) continue;
    const [brokenPath, brokenLabel] = TABS.find(([, label]) => cant.includes(label))!;
    it(`${name}: picked after ${brokenLabel}, shows the board; ${brokenLabel} again says it can't`, async () => {
      const run = await playing(
        pageCase(
          k,
          `${name}, from tab to tab`,
          { url: `/leaderboard/scored-cup${brokenPath ? `/${brokenPath}` : ''}`, edit: all(withBoards(SCORED), mangle('scored-cup', change)) },
          () => [step(`${can[1]} picked`, () => press(tab(can[1]))), step(`${brokenLabel} again`, () => press(tab(brokenLabel)))],
        ),
      );
      noneBroke(run);
      expect(words(run, 'open')).toContain(NOTICE);
      expect(words(run, `${can[1]} picked`)).not.toContain(NOTICE);
      expect(words(run, `${can[1]} picked`).startsWith(MASTHEAD)).toBe(true);
      expect(words(run, `${brokenLabel} again`)).toContain(NOTICE);
      // its panel is made anew each time it's picked, and says so each time
      expect(errors).toEqual([tabError(consoleName(brokenLabel)), tabError(consoleName(brokenLabel))]);
    });
  }
});

/** scored-cup in play: a live board, so it looks again every half a minute and takes a republished board in. */
const SCORED_LIVE: BoardSpec = {
  ...SCORED,
  slug: 'scored-live-cup',
  title: 'Scored Live Cup',
  status: 'live',
  server: 'SERVER-A',
  extra: { ...SCORED.extra, liveFeed: { players: {}, teams: [] }, discordServer: 'SERVER-A' },
};
const POSTS = [
  { who: 'member' as const, at: { lat: 51.6, lng: -0.2 } },
  { who: 'admin' as const, at: { lat: 52.1, lng: 0.4 } },
];
const liveUp = all(withBoards(SCORED_LIVE), withLiveRound(SCORED_LIVE.slug, LONDON, POSTS));
const LIVE = { url: `/leaderboard/${SCORED_LIVE.slug}`, who: 'member' as const };
const requests = (run: Run) => run.log.filter((l) => l.startsWith('request '));

describe('a board in play, first opened broken', () => {
  for (const [name, change] of Object.entries(BROKEN))
    it(`${name}: the masthead and the tab bar stay, and the round in play is left out of a board the page can't show`, async () => {
      const run = await playing(
        pageCase(k, `scored-live-cup, first opened: ${name}`, { ...LIVE, edit: all(liveUp, mangle(SCORED_LIVE.slug, change)) }, () => []),
      );
      noneBroke(run);
      const said = words(run, 'open');
      expect(said.startsWith('Scored Live Cup|Public dashboard|·|Live|')).toBe(true);
      expect(said).toContain(`|${TAB_BAR}|`);
      const shown = boardProblem(brokenBoard(change)) === null;
      expect(said.includes('Placings are provisional until the host finishes the round.')).toBe(shown);
      expect(said.includes(NOTICE)).toBe(CANT_READ[name].includes('Overview'));
    });
});

describe('a board in play, published again', () => {
  it('first opened broken, a mended board heals the tab that couldn’t read it', async () => {
    const run = await playing(
      pageCase(k, 'scored-live-cup, broken, then mended', { ...LIVE, edit: all(liveUp, mangle(SCORED_LIVE.slug, BROKEN['a round without rows'])) }, (w) => [
        step('the host publishes it again, mended', () => all(liveUp, patchBoard(SCORED_LIVE.slug, {}, CLOCK))(w().control)),
        poll('the next look'),
      ]),
    );
    noneBroke(run);
    expect(words(run, 'open')).toContain(NOTICE);
    // the board as published: the round in play isn't folded into a board the page can't read
    expect(words(run, 'open')).toContain('|Standard|4| player|s|Round 3|');
    expect(words(run, 'the next look')).not.toContain(NOTICE);
    expect(words(run, 'the next look')).toContain('Overall standings');
    // the round in play, folded into the mended board, and its live strip
    expect(words(run, 'the next look')).toContain('|Standard|4| player|s|Round 4|');
    expect(words(run, 'open')).not.toContain('Placings are provisional until the host finishes the round.');
    expect(words(run, 'the next look')).toContain('Placings are provisional until the host finishes the round.');
    expect(errors).toEqual([tabError('overview')]);
  });

  it('first opened with no current scoring rules, a mended board shows the Scoring page again', async () => {
    const run = await playing(
      pageCase(
        k,
        'scored-live-cup, no current rules, then mended',
        { ...LIVE, url: `${LIVE.url}/scoring`, edit: all(liveUp, mangle(SCORED_LIVE.slug, BROKEN['scoring rules with no current rules'])) },
        (w) => [step('the host publishes it again, mended', () => all(liveUp, patchBoard(SCORED_LIVE.slug, {}, CLOCK))(w().control)), poll('the next look')],
      ),
    );
    noneBroke(run);
    expect(words(run, 'open')).toContain(NOTICE);
    expect(words(run, 'the next look')).not.toContain(NOTICE);
    expect(words(run, 'the next look')).toContain('How points work');
    expect(errors).toEqual([tabError('scoring')]);
  });

  // A round with no target is a board the page shows (board-shape.ts): the Scoring page's sandbox starts
  // empty there, and says so on the console.
  const NO_TARGET = BROKEN['a round with no target'];

  for (const [name, change] of Object.entries(BROKEN)) {
    if (change === NO_TARGET) continue;
    it(`broken (${name}): the board on screen stays, said once on the console, and that version isn't asked for again`, async () => {
      const run = await playing(
        pageCase(k, `scored-live-cup, republished: ${name}`, { ...LIVE, edit: liveUp }, (w) => [
          // with a new title too: a board taken in would show it
          step('the host publishes it again, broken', () =>
            mangle(
              SCORED_LIVE.slug,
              (s) => {
                s.title = 'Scored Live Cup, again';
                change(s);
              },
              CLOCK,
            )(w().control),
          ),
          poll('the next look'),
          poll('the look after'),
        ]),
      );
      noneBroke(run);
      expect(dom(run, 'the next look')).toBe(dom(run, 'open'));
      expect(dom(run, 'the look after')).toBe(dom(run, 'open'));
      expect(warnings).toEqual([
        `[boards] the board was published again, but I can't show it (${boardProblem(brokenBoard(change))}), so the one on screen stays.`,
      ]);
      expect(errors).toEqual([]);
      // the new version was asked for once, and never again
      const asked = requests(run).filter((l) => l.startsWith(`request GET /leaderboards/${SCORED_LIVE.slug} `));
      expect(asked).toEqual([`request GET /leaderboards/${SCORED_LIVE.slug} 200`, `request GET /leaderboards/${SCORED_LIVE.slug} 200`]);
      // and the looks went on: the board's version, at the first look and at each of the two after
      expect(requests(run).filter((l) => l === `request GET /leaderboards/${SCORED_LIVE.slug}/meta 200`)).toHaveLength(3);
    });
  }
});

/** scored-cup's published board with one part changed: what the page's warning names. */
const brokenBoard = (change: (s: Json) => void) => {
  const b = structuredClone(scoredBoard(SCORED_LIVE).snapshot) as Json;
  change(b);
  return b;
};
