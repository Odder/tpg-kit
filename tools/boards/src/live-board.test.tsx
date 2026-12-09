// A live board as posts land: every look that finds a new post folds it in, and the board is worked out
// anew. What the visitor set on a tab stays as they set it. Here, the Scoring page's charts: each opens on
// the board's typical numbers (its median distance, its typical round size), which a post can move, and
// follows them until the visitor moves the chart.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { type Case, play, type Run } from '../../../tooling/vitest/equiv.test-utils';
import { LAND_LIVE } from './board.cases.test-utils';
import { VERIFY } from './boards.site.test-utils';
import { all, AT_SEA, type BoardSpec, PARIS, rules, withBoards, withLiveRound } from './boards.world.test-utils';
import { button, type Kit, keyOn, one, pageCase, poll, press, step } from './cases.test-utils';
import { CHANNELS, onTheTestSite, portKit } from './equivalence.test-utils';
import { Leaderboard } from './Leaderboard';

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
// The Scoring page loads lazily; loaded here first, it comes from the module cache, as on a warm page,
// and no case depends on how long its first load takes.
beforeAll(async () => {
  await import('./leaderboard/ScoringTab');
});

const k: Kit = portKit(Leaderboard);
const playing = (c: Case) => play(c, { channels: CHANNELS });

/** The land board in play with a rule for each chart: distance (its curve), place (its ladder) and a formula of distance (its curve). */
const CHARTS_LIVE: BoardSpec = {
  ...LAND_LIVE,
  slug: 'charts-live-cup',
  title: 'Charts Live Cup',
  rules: rules([
    { id: 'dist', kind: 'distance', enabled: true, maxPoints: 5000, zeroKm: 20000 },
    { id: 'place', kind: 'rank', enabled: true, maxPoints: 1000 },
    { id: 'closer', kind: 'custom', enabled: true, label: 'Closer', expr: '5000 - distance' },
  ]),
};
/** The round in play's posts. With round 1's two, the board's median distance is 1053 km and its rounds are two submissions each. */
const TWO = [
  { who: 'member' as const, at: AT_SEA },
  { who: 'admin' as const, at: { lat: 40.4, lng: -3.7 } },
];
/** A third post lands: the median distance is 829 km, and the typical round has three. */
const THREE = [...TWO, { who: 'owner' as const, at: { lat: 41.4, lng: 2.2 } }];
const chartsUp = all(withBoards(CHARTS_LIVE), withLiveRound(CHARTS_LIVE.slug, PARIS, TWO));
const SCORING = { url: `/leaderboard/${CHARTS_LIVE.slug}/scoring`, who: 'member' as const, edit: chartsUp };

/** The distance chart and the formula's, in the rules' order. */
const slider = (nth: 0 | 1) => one('svg[role="slider"]', null, nth);
/** What the three charts show: where each curve's readout is, and the ladder's round and place. */
const charts = (log: (line: string) => void) =>
  log(
    `charts: distance ${slider(0).getAttribute('aria-valuenow')} km · formula ${slider(1).getAttribute('aria-valuenow')} km · ` +
      `round of ${one('.lb-sc-stepper b').textContent} · ${one('.lb-sc-rung-on').getAttribute('aria-label')}`,
  );
const chartLines = (run: Run) => run.log.filter((l) => l.startsWith('charts: '));

describe('the Scoring page’s charts on a live board', () => {
  it('open on the board’s typical numbers, and follow them as a post moves them', async () => {
    const run = await playing(
      pageCase(k, 'charts-live-cup, a post lands', SCORING, (w) => [
        step('the charts', charts),
        step('a third post lands at the bot', () => withLiveRound(CHARTS_LIVE.slug, PARIS, THREE)(w().control)),
        poll('the next look'),
        step('the charts again', charts),
      ]),
    );
    expect(chartLines(run)).toEqual([
      'charts: distance 1053 km · formula 1053 km · round of 2 · 1st place: 1,000 points',
      'charts: distance 829 km · formula 829 km · round of 3 · 2nd place: 500 points',
    ]);
  });

  it('stay where the visitor put them when a post lands: each curve’s readout, the ladder’s round and its place', async () => {
    const run = await playing(
      pageCase(k, 'charts-live-cup, the charts moved, a post lands', SCORING, (w) => [
        step('the distance chart, a step right', () => keyOn(slider(0), 'ArrowRight')),
        step('the formula’s chart, two steps left', () => keyOn(slider(1), 'ArrowLeft')),
        step('a step more', () => keyOn(slider(1), 'ArrowLeft')),
        step('a bigger round', () => press(button('+'))),
        step('bigger again', () => press(button('+'))),
        step('4th place picked', () => press(one('[aria-label^="4th place"]'))),
        step('the charts', charts),
        step('a third post lands at the bot', () => withLiveRound(CHARTS_LIVE.slug, PARIS, THREE)(w().control)),
        poll('the next look'),
        step('the charts again', charts),
      ]),
    );
    const moved = 'charts: distance 1253 km · formula 653 km · round of 4 · 4th place: 0 points';
    expect(chartLines(run)).toEqual([moved, moved]);
  });

  it('a place picked on the ladder keeps the ladder as it was: its round too', async () => {
    const run = await playing(
      pageCase(k, 'charts-live-cup, a place picked, a post lands', SCORING, (w) => [
        step('1st place picked', () => press(one('[aria-label^="1st place"]'))),
        step('the charts', charts),
        step('a third post lands at the bot', () => withLiveRound(CHARTS_LIVE.slug, PARIS, THREE)(w().control)),
        poll('the next look'),
        step('the charts again', charts),
      ]),
    );
    expect(chartLines(run)).toEqual([
      'charts: distance 1053 km · formula 1053 km · round of 2 · 1st place: 1,000 points',
      // the curves weren't moved: they follow the board
      'charts: distance 829 km · formula 829 km · round of 2 · 1st place: 1,000 points',
    ]);
  });
});

/** Every tab the board shows, by its path and its words in the tab bar. */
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
] as const;

describe('a post lands on each tab of a live board', () => {
  // The shared setup fails a test during which Solid reports anything: a list that rebuilds its rows for
  // the same records (UNSTABLE_LIST_IDENTITY) among it. A second look with the same posts changes nothing.
  for (const [path, label] of TABS)
    it(`${label}: the post is folded in, and nothing the post didn't change is made anew`, async () => {
      const run = await playing(
        pageCase(k, `charts-live-cup, ${label}, a post lands`, { ...SCORING, url: `/leaderboard/${CHARTS_LIVE.slug}${path ? `/${path}` : ''}` }, (w) => [
          step('a third post lands at the bot', () => withLiveRound(CHARTS_LIVE.slug, PARIS, THREE)(w().control)),
          poll('the next look'),
          poll('the look after, the same posts'),
        ]),
      );
      expect(run.frames.filter((f) => f.dom.includes('data-probe="error"'))).toEqual([]);
      expect(run.frames.find((f) => f.step === 'the look after, the same posts')?.dom).toBe(run.frames.find((f) => f.step === 'the next look')?.dom);
    });

  /** A case on a tab that notes the elements `selector` finds before a post lands, and after the next look. */
  const across = async (path: string, selector: string) => {
    let before: Element[] = [];
    let after: Element[] = [];
    await playing(
      pageCase(k, `charts-live-cup, ${path}, its elements across a post`, { ...SCORING, url: `/leaderboard/${CHARTS_LIVE.slug}/${path}` }, (w) => [
        step('a third post lands at the bot', () => {
          before = [...document.querySelectorAll(selector)];
          withLiveRound(CHARTS_LIVE.slug, PARIS, THREE)(w().control);
        }),
        poll('the next look'),
        step('what it shows then', () => {
          after = [...document.querySelectorAll(selector)];
        }),
      ]),
    );
    return { before, after };
  };

  it('the Scoring page’s equation keeps its tokens', async () => {
    const { before, after } = await across('scoring', '.lb-sc-eq > *');
    expect(before.length).toBeGreaterThanOrEqual(5);
    expect(after).toEqual(before);
    for (const [i, token] of before.entries()) expect(after[i], `token ${i + 1}`).toBe(token);
  });

  it('a player’s rounds keep the segments under their scores', async () => {
    const { before, after } = await across('players', '.lb-roundrow .lb-bd-under > span');
    expect(before.length).toBeGreaterThanOrEqual(2);
    for (const [i, segment] of before.entries()) expect(after[i], `segment ${i + 1}`).toBe(segment);
  });

  it('the seeds keep their rows, one a player', async () => {
    const { before, after } = await across('seeds', '.lb-rank');
    expect(before.length).toBeGreaterThanOrEqual(2);
    expect(new Set(after.map((rank) => rank.parentElement))).toEqual(new Set(before.map((rank) => rank.parentElement)));
  });
});

describe('the Map tab on a live board', () => {
  /** The round the map shows (its chip in the switcher), and the switcher's chips. */
  const onMap = (log: (line: string) => void) => {
    const on = one('.lb-seg-on');
    log(`map on ${on.textContent} of ${[...(on.parentElement?.children ?? [])].map((c) => c.textContent).join(', ')}`);
  };
  const mapLines = (run: Run) => run.log.filter((l) => l.startsWith('map on '));

  it('a round followed from elsewhere, then another picked: a post that lands leaves the map on the one picked', async () => {
    const run = await playing(
      pageCase(k, 'charts-live-cup, a round linked, another picked, a post lands', { ...SCORING, url: `/leaderboard/${CHARTS_LIVE.slug}/rounds` }, (w) => [
        // the rounds, live first: round 1's link to the map is the last
        step('round 1’s map link', () => press([...document.querySelectorAll('.lb-map-jump')].at(-1)!)),
        step('the map', onMap),
        step('Current picked', () => press(button('Current'))),
        step('the map then', onMap),
        step('a third post lands at the bot', () => withLiveRound(CHARTS_LIVE.slug, PARIS, THREE)(w().control)),
        poll('the next look'),
        step('the map after the look', onMap),
      ]),
    );
    expect(mapLines(run)).toEqual(['map on R1 of R1, Current', 'map on Current of R1, Current', 'map on Current of R1, Current']);
  });

  it('on Current when the round in play comes in: the map moves to it', async () => {
    const run = await playing(
      pageCase(
        k,
        'charts-live-cup, the map on Current, the round in play comes in',
        {
          ...SCORING,
          url: `/leaderboard/${CHARTS_LIVE.slug}/map`,
          // the first look can't reach the bot: the board opens as published, round 1 its latest
          edit: (c) => (chartsUp(c), c.fail('GET /leaderboards/:slug/live', { status: 503 }, { times: 1 })),
        },
        () => [step('the map', onMap), poll('the next look, which reaches the bot'), step('the map then', onMap)],
      ),
    );
    expect(mapLines(run)).toEqual(['map on Current of Current', 'map on Current of R1, Current']);
  });
});
