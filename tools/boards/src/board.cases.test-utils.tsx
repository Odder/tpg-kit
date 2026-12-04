// The cases for the public board's frame, data tabs and score breakdowns, played on the page
// (board.equivalence.test.tsx), over the mock's synthetic world (boards.world.test-utils.ts). The
// mock's own boards: spring-cup (in play,
// with the bot's live round), winter-cup and open-cup (finished), hidden-cup (private, SERVER-A).
// The cases add boards scored with the real engine where they need published rules: scored-cup (a
// finished standard board with a hand-given bonus, one row the host adjusted by hand, Markdown rules,
// a Fair Draw round), gauntlet-cup (a gauntlet in play, rules in a doc), land-cup (a formula that
// reads isLand, one submission at sea), land-live-cup (that formula in play: the bot's round has a post at
// sea) and matched-cup (scored-cup again, for a roster match the field strength reads).
import { RECORDED_DRAW_TIME } from '@tpg-kit/client/mock';
import type { Case } from '../../../tooling/vitest/equiv.test-utils';
import {
  all,
  AT_SEA,
  BONUS_RULES,
  type BoardSpec,
  CLOCK,
  keyOf,
  LAND_RULES,
  LONDON,
  PARIS,
  patchBoard,
  POOL_SEEDS,
  ROME,
  rules,
  withBoards,
  withLiveRound,
  withV4Contract,
} from './boards.world.test-utils';
import { button, find, go, hover, keyOn, type Kit, logLocation, logTitle, now, one, pageCase, poll, pointerDown, press, step } from './cases.test-utils';

const near = (c: { lat: number; lng: number }, dLat: number, dLng: number) => ({
  lat: Math.round((c.lat + dLat) * 1e4) / 1e4,
  lng: Math.round((c.lng + dLng) * 1e4) / 1e4,
});

/** A finished standard board: the default formula with a hand-given landmark bonus, scored by the engine. */
export const SCORED: BoardSpec = {
  slug: 'scored-cup',
  title: 'Scored Cup',
  status: 'final',
  rules: BONUS_RULES,
  rounds: [
    {
      name: 'Opening',
      target: PARIS,
      location: 'Paris',
      entries: [
        { name: 'player-a', at: near(PARIS, 0.02, 0.01) },
        { name: 'player-b', at: near(PARIS, 0.3, -0.2), marks: { landmark: 1 } },
        { name: 'player-c', at: near(PARIS, 1.0, 0.5) },
        { name: 'player-d', at: near(PARIS, 2.5, -1.5) },
      ],
    },
    {
      name: 'All roads',
      target: ROME,
      location: 'Rome',
      entries: [
        { name: 'player-c', at: near(ROME, 0.01, 0.02), marks: { landmark: 1 } },
        { name: 'player-a', at: near(ROME, 0.4, 0.3) },
        { name: 'player-d', at: near(ROME, -0.8, 0.9) },
        { name: 'player-b', at: near(ROME, 2.0, -2.2) },
      ],
    },
    {
      name: 'Bridges',
      target: LONDON,
      location: 'London',
      fairDraw: { code: 'MockDraw1', specHash: '6d18edfe75b31491' },
      entries: [
        { name: 'player-b', at: near(LONDON, 0.005, 0.004) },
        { name: 'player-d', at: near(LONDON, 0.2, 0.3) },
        { name: 'player-a', at: near(LONDON, -0.6, 0.5) },
        { name: 'player-c', at: near(LONDON, 1.5, 1.8) },
      ],
    },
  ],
  // The host gave player-c 250 more in round 2 by hand: the replay can't explain that row.
  adjust: [{ round: 2, name: 'player-c', by: 250 }],
  extra: {
    rules: { kind: 'markdown', markdown: '# House rules\n\nClosest wins. A named landmark in your photo adds **500**.\n\nWithin $100$ m is a 5K.' },
    poolSeeds: POOL_SEEDS,
    discordThreadUrl: 'https://discord.com/channels/guild-a/chan-a',
  },
};

/** A gauntlet in play: one out a round; round 3 is live, player-b hasn't submitted yet. */
export const GAUNTLET: BoardSpec = {
  slug: 'gauntlet-cup',
  title: 'Gauntlet Cup',
  status: 'live',
  mode: 'gauntlet',
  cut: 1,
  // As it stands, the cut takes player-b, who hasn't submitted (the engine scores no-shows worst).
  provisionalCut: ['player-b'],
  rules: rules([{ id: 'dist', kind: 'distance', enabled: true, maxPoints: 10000, zeroKm: 20000, shape: 'squared' }]),
  rounds: [
    {
      name: 'First cut',
      target: PARIS,
      entries: [
        { name: 'player-a', at: near(PARIS, 0.1, 0.1) },
        { name: 'player-b', at: near(PARIS, 0.4, 0.2) },
        { name: 'player-c', at: near(PARIS, -0.7, 0.6) },
        { name: 'player-d', at: near(PARIS, 1.1, -1.2) },
        { name: 'player-e', at: near(PARIS, 3.0, 3.0) },
      ],
    },
    {
      name: 'Second cut',
      target: ROME,
      entries: [
        { name: 'player-b', at: near(ROME, 0.05, 0.05) },
        { name: 'player-a', at: near(ROME, 0.3, -0.2) },
        { name: 'player-c', at: near(ROME, 0.9, 0.4) },
        { name: 'player-d', at: near(ROME, -2.0, 1.5) },
      ],
    },
    {
      name: 'Third cut',
      target: LONDON,
      entries: [
        { name: 'player-c', at: near(LONDON, 0.03, 0.02) },
        { name: 'player-a', at: near(LONDON, 0.5, 0.4) },
      ],
    },
  ],
  extra: { rules: { kind: 'link', url: 'https://docs.example.invalid/gauntlet-rules' }, poolSeeds: POOL_SEEDS },
};

/** Distance plus 500 on land: player-b's first submission is at sea (no bonus there). */
export const LAND: BoardSpec = {
  slug: 'land-cup',
  title: 'Land Cup',
  status: 'final',
  rules: LAND_RULES,
  rounds: [
    {
      name: 'Inland',
      target: PARIS,
      entries: [
        { name: 'player-a', at: { lat: 48.9, lng: 2.35 } },
        { name: 'player-b', at: AT_SEA },
        { name: 'player-c', at: { lat: 49.2, lng: 2.6 } },
      ],
    },
    {
      name: 'Plateau',
      target: { lat: 40.4168, lng: -3.7038 },
      entries: [
        { name: 'player-a', at: { lat: 40.5, lng: -3.6 } },
        { name: 'player-b', at: { lat: 40.8, lng: -3.3 } },
        { name: 'player-c', at: { lat: 40.3, lng: -3.9 } },
      ],
    },
  ],
};

/** Every point the land board's submissions sit at: what the land check needs to answer. */
const LAND_POINTS = LAND.rounds.flatMap((r) => r.entries.map((e) => e.at));

/** Madrid, and a spot on its plateau: the land board's second round, all land. */
const MADRID = { lat: 40.4168, lng: -3.7038 };
const PLATEAU = { lat: 40.5, lng: -3.6 };
/** The land formula in play (SERVER-A's, so its members see the bot's round): one scored round on land, then the bot's round, where player-b posts at sea. */
export const LAND_LIVE: BoardSpec = {
  slug: 'land-live-cup',
  title: 'Land Live Cup',
  status: 'live',
  server: 'SERVER-A',
  rules: LAND_RULES,
  rounds: [
    {
      name: 'Inland',
      target: PARIS,
      entries: [
        { name: 'player-b', at: { lat: 48.9, lng: 2.35 } },
        { name: 'player-d', at: { lat: 49.2, lng: 2.6 } },
      ],
    },
  ],
  extra: { liveFeed: { players: {}, teams: [] }, discordServer: 'SERVER-A' },
};
/** The round in play's posts: player-b (the member) at sea, player-d on the plateau. */
const LIVE_POSTS = [
  { who: 'member' as const, at: AT_SEA },
  { who: 'admin' as const, at: PLATEAU },
];
const liveLandUp = all(withBoards(LAND_LIVE), withLiveRound(LAND_LIVE.slug, MADRID, LIVE_POSTS));

/** scored-cup under its own slug: the field strength is cached by slug, so this board's runs afresh. */
export const MATCHED: BoardSpec = { ...SCORED, slug: 'matched-cup', title: 'Matched Cup' };
/** The roster's saved matches (the World Cup's, @tpg-kit/browser/players' key): player-c matched by hand to nobody. */
const SAVED_MATCHES = { tpg_wc_player_overrides: JSON.stringify({ 'player-c': null }) };

const boardsUp = withBoards(SCORED, GAUNTLET, LAND);
/** A tab of the board, by its words in the tab bar. */
const tab = (label: string) => button(label, { within: one('.lb-tabs') });
/** A breakdown's trigger, by the start of its label ("player-a · R2", "player-b · season"), and which one in page order. */
const trigger = (whose: string, nth = 0) => one(`.lb-bd-trigger[aria-label^="${whose}"]`, null, nth);

/** The next round's draw: in three hours and twelve minutes, or at the recorded draw (long past). */
const SOON = new Date(CLOCK + (3 * 60 + 12) * 60_000 + 9_000).toISOString();

export function boardCases(k: Kit): Case[] {
  return [
    // ─── the frame: loading, not found, errors, the .kml link, the title, the yaml() hatch ───
    pageCase(k, "spring-cup in play: the overview, with the bot's round in play and its live strip", { url: '/leaderboard/spring-cup', who: 'member' }, () => [
      logTitle(),
      poll(),
      logTitle(),
    ]),
    pageCase(
      k,
      'spring-cup in play: the host republishes, and half a minute later the board shows it',
      { url: '/leaderboard/spring-cup', who: 'member' },
      (w) => [step('the host republishes', () => patchBoard('spring-cup', { title: 'Spring Cup, round 2 scored' }, CLOCK)(w().control)), poll(), logTitle()],
    ),
    pageCase(
      k,
      'spring-cup in play while the bot can’t be read: live updates are paused',
      { url: '/leaderboard/spring-cup/table', who: 'member', edit: (c) => c.fail('bot *', { status: 503 }) },
      () => [],
    ),
    pageCase(
      k,
      'a board not started yet: results coming soon, and the thread to join',
      {
        url: '/leaderboard/open-cup',
        edit: patchBoard('open-cup', { status: 'live', rounds: [], discordThreadUrl: 'https://discord.com/channels/guild-a/chan-a' }),
      },
      () => [],
    ),
    pageCase(
      k,
      'a board with its Players and Map pages hidden: no tab for them, and names and rounds lead nowhere',
      { url: '/leaderboard/scored-cup', edit: all(boardsUp, patchBoard('scored-cup', { hiddenTabs: ['players', 'map'] })) },
      () => [
        step('a name', () => press(find('.lb-name-link', 'player-d', { nth: 0 }))),
        step('a round in a record', () => press(one('.lb-row', null, 0))),
        step('its first round', () => press(one('.lb-roundrow', null, 0))),
        logLocation(),
        go('/leaderboard/scored-cup/players', 'the hidden page by its link'),
      ],
    ),
    pageCase(k, 'a board that isn’t there: not found', { url: '/leaderboard/no-such-cup' }, () => [logTitle()]),
    pageCase(
      k,
      'the Worker fails: something broke, then Retry loads it',
      { url: '/leaderboard/open-cup', edit: (c) => c.fail('GET /leaderboards/:slug', { status: 500 }) },
      (w) => [step('the Worker is back', () => w().control.clearFaults()), step('Retry', () => press(button('Retry')))],
    ),
    pageCase(k, 'a .kml link: the board’s KML downloads and the board shows', { url: '/leaderboard/open-cup.kml' }, () => [logLocation()]),
    pageCase(k, 'yaml() in the console downloads the board as YAML', { url: '/leaderboard/open-cup' }, () => [
      step('yaml()', (log) => log(`yaml() → ${(window as unknown as { yaml: () => string }).yaml()}`)),
    ]),
    pageCase(k, 'a tab from the tab bar, then back to the overview, and a tab the board hasn’t got', { url: '/leaderboard/open-cup' }, () => [
      step('Table', () => press(tab('Table'))),
      logLocation(),
      logTitle(),
      step('Overview', () => press(tab('Overview'))),
      logLocation(),
      go('/leaderboard/open-cup/rules', 'a Rules link on a board without rules'),
    ]),

    // ─── the private board ───
    pageCase(
      k,
      'spring-cup (SERVER-A’s members) signed out: sign in to see it; player-b signs in and it opens',
      { url: '/leaderboard/spring-cup/table' },
      (w) => [step('player-b signs in', () => w().signIn('member'))],
    ),
    pageCase(k, 'spring-cup as player-c, in none of its servers: members only, and try again', { url: '/leaderboard/spring-cup', who: 'outsider' }, () => [
      step('try again', () => press(button('try again'))),
    ]),
    pageCase(k, 'spring-cup as player-e, signed in before the servers scope: reconnect', { url: '/leaderboard/spring-cup', who: 'noScope' }, () => []),
    pageCase(
      k,
      'hidden-cup, private to its owner: player-b finds nothing, and signing in as the owner doesn’t look again (only a refusal does)',
      { url: '/leaderboard/hidden-cup', who: 'member' },
      (w) => [step('player-a signs in', () => w().signIn('owner'))],
    ),
    pageCase(k, 'hidden-cup as its owner, player-a: it opens', { url: '/leaderboard/hidden-cup', who: 'owner' }, () => []),

    // ─── the overview ───
    pageCase(k, 'winter-cup finished: the podium and the confetti', { url: '/leaderboard/winter-cup', who: 'member' }, () => [
      step('the third row’s record', () => press(one('.lb-row', null, 2))),
      step('copy names', () => press(button('copy names'))),
    ]),
    pageCase(k, 'gauntlet-cup in play: the survival ladder, its danger and elimination lines', { url: '/leaderboard/gauntlet-cup', edit: boardsUp }, () => [
      step('copy names (the ones still in)', () => press(button('copy names'))),
      step('player-a’s round by round', () => press(one('.lb-row', null, 0))),
      step('full profile', () => press(button('full profile →'))),
      logLocation(),
    ]),
    pageCase(k, 'scored-cup finished: the overview’s scores and their breakdowns', { url: '/leaderboard/scored-cup', edit: boardsUp }, () => [
      now('the mouse comes over the leader’s total', () => hover(one('.lb-bd-trigger', null, 0))),
      step('a beat later, the card', () => {}),
      step('the mouse leaves', () => hover(one('.lb-bd-trigger', null, 0), 'pointerleave')),
      step('a click pins it open', () => press(one('.lb-bd-trigger', null, 0))),
      step('a press elsewhere closes it', () => pointerDown(one('h1'))),
      step('Enter on a closest-this-round score', () => keyOn(trigger('player-b · R3'), 'Enter')),
      step('Escape', () => keyOn(document, 'Escape')),
      step('open it again, then How scoring works', () => press(one('.lb-bd-trigger', null, 0))),
      step('How scoring works →', () => press(button('How scoring works →'))),
      logLocation(),
    ]),
    pageCase(
      k,
      'scored-cup on a touch screen: a tap opens a breakdown as a bottom sheet',
      { url: '/leaderboard/scored-cup', edit: boardsUp, touch: true },
      () => [step('tap the leader’s total', () => press(one('.lb-bd-trigger', null, 0))), step('tap the scrim', () => press(one('.lb-bd-scrim')))],
    ),

    // ─── the rounds ───
    pageCase(k, 'spring-cup in play: the rounds, live first', { url: '/leaderboard/spring-cup/rounds', who: 'member' }, () => [
      step('round 1’s results', () => press(button('results', { nth: 1 }))),
    ]),
    pageCase(k, 'scored-cup finished: the rounds, their breakdowns and the verify link', { url: '/leaderboard/scored-cup/rounds', edit: boardsUp }, () => [
      step('round 2’s results', () => press(button('results', { nth: 1 }))),
      step('a round score’s card', () => press(trigger('player-a · R2', 0))),
      step('Escape', () => keyOn(document, 'Escape')),
      step('see it on the map', () => press(button('map →', { nth: 0 }))),
      logLocation(),
    ]),
    pageCase(k, 'gauntlet-cup in play: the rounds, who each cut, who’s at risk', { url: '/leaderboard/gauntlet-cup/rounds', edit: boardsUp }, () => [
      step('the cut player’s profile', () => press(one('.lb-tag-click', null, 0))),
      logLocation(),
    ]),

    // ─── the table ───
    pageCase(
      k,
      'scored-cup finished: the table, a cell’s breakdown, the adjusted cell, metrics and fullscreen',
      { url: '/leaderboard/scored-cup/table', edit: boardsUp },
      () => [
        step('a cell’s card', () => press(one('td .lb-bd-trigger', null, 0))),
        step('Escape', () => keyOn(document, 'Escape')),
        step('Distance', () => press(button('Distance'))),
        step('Rank', () => press(button('Rank'))),
        step('fullscreen', () => press(button('fullscreen'))),
        step('Escape leaves fullscreen', () => keyOn(window, 'Escape')),
        step('a round’s header', () => press(button('R2'))),
        logLocation(),
      ],
    ),
    pageCase(k, 'gauntlet-cup in play: the table, by distance, who’s out', { url: '/leaderboard/gauntlet-cup/table', edit: boardsUp }, () => []),
    pageCase(k, 'winter-cup finished: the table, no published rules so no breakdowns', { url: '/leaderboard/winter-cup/table', who: 'member' }, () => []),

    // ─── the players ───
    pageCase(k, 'scored-cup finished: a player, their coverage and matchups', { url: '/leaderboard/scored-cup/players', edit: boardsUp }, () => [
      step('a matchup', () => press(one('.lb-name-link', one('.lb-panel:last-child'), 0))),
      step('their season total’s card', () => press(one('.lb-bd-trigger', null, 0))),
    ]),
    pageCase(k, 'gauntlet-cup in play: the players, with the field strength', { url: '/leaderboard/gauntlet-cup/players', edit: boardsUp }, () => [
      step('a round in their history', () => press(one('.lb-roundrow', null, 0))),
      logLocation(),
    ]),
    pageCase(
      k,
      'matched-cup: the field strength reads the roster’s saved matches (player-c, matched by hand to nobody)',
      { url: '/leaderboard/matched-cup/players', edit: withBoards(MATCHED) },
      () => [],
      { seed: SAVED_MATCHES },
    ),
    pageCase(
      k,
      'spring-cup in play: the players when the site has no player source',
      { url: '/leaderboard/spring-cup/players', who: 'member', players: 'none', edit: patchBoard('spring-cup', { poolSeeds: POOL_SEEDS }) },
      () => [],
    ),
    pageCase(k, 'a player link from the overview opens their profile', { url: '/leaderboard/scored-cup', edit: boardsUp }, () => [
      step('player-d', () => press(find('.lb-name-link', 'player-d', { nth: 0 }))),
      logLocation(),
    ]),

    // ─── the seeds ───
    pageCase(k, 'scored-cup finished: the power seeds, by points', { url: '/leaderboard/scored-cup/seeds', edit: boardsUp }, () => []),
    pageCase(k, 'gauntlet-cup in play: the power seeds, by survival', { url: '/leaderboard/gauntlet-cup/seeds', edit: boardsUp }, () => []),

    // ─── the rules ───
    pageCase(k, 'scored-cup finished: the rules in Markdown', { url: '/leaderboard/scored-cup/rules', edit: boardsUp }, () => [logTitle()]),
    pageCase(k, 'gauntlet-cup in play: the rules in a doc', { url: '/leaderboard/gauntlet-cup/rules', edit: boardsUp }, () => []),

    // ─── the next draw ───
    pageCase(
      k,
      'the next round draws in three hours: the countdown and the setup’s link',
      { url: '/leaderboard/open-cup', edit: patchBoard('open-cup', { upcoming: { drawTimeUtc: SOON, code: 'MockDraw1' } }) },
      () => [],
    ),
    pageCase(
      k,
      'past the draw time: the board draws the round itself from drand',
      {
        url: '/leaderboard/open-cup',
        edit: all(withV4Contract('DrawV4'), patchBoard('open-cup', { upcoming: { drawTimeUtc: RECORDED_DRAW_TIME, code: 'DrawV4' } })),
      },
      () => [now('Copy', () => press(button('Copy'))), step('a beat later', () => {})],
    ),
    pageCase(
      k,
      'past the draw time, the contract unreadable: watch the draw',
      { url: '/leaderboard/open-cup', edit: patchBoard('open-cup', { upcoming: { drawTimeUtc: RECORDED_DRAW_TIME, code: 'NoSuchDraw' } }) },
      () => [],
    ),
    pageCase(
      k,
      'past the draw time with no contract: results land shortly',
      { url: '/leaderboard/open-cup', edit: patchBoard('open-cup', { upcoming: { drawTimeUtc: RECORDED_DRAW_TIME } }) },
      () => [],
    ),

    // ─── the land check (the formula reads isLand) ───
    // First: no land-board case has asked yet, so the coastline isn't known when the round replays.
    pageCase(
      k,
      'land-cup before the coastline is known: the replay takes the sea for land, so that row has no breakdown',
      { url: '/leaderboard/land-cup/table', edit: boardsUp },
      () => [step('player-a’s first round', () => press(one('td .lb-bd-trigger', null, 0)))],
    ),
    pageCase(
      k,
      'land-cup with the coastline in: the row at sea scores without the land bonus, and its card has only the distance',
      { url: '/elsewhere', edit: boardsUp },
      () => [
        step('the coastline loads', () => k.loadLand(LAND_POINTS)),
        go('/leaderboard/land-cup/table', 'open the board'),
        step('player-b’s round at sea', () => press(trigger('player-b · R1', 0))),
        step('Escape', () => keyOn(document, 'Escape')),
        step('player-b’s season', () => press(trigger('player-b · season', 0))),
      ],
    ),
    // The round in play is scored in the browser by the same engine, with the same land check.
    pageCase(
      k,
      'land-live-cup in play with the coastline in: the bot’s post at sea scores without the land bonus, and its card has only the distance',
      { url: '/elsewhere', who: 'member', edit: liveLandUp },
      () => [
        step('the coastline loads', () => k.loadLand([...LAND_LIVE.rounds.flatMap((r) => r.entries.map((e) => e.at)), ...LIVE_POSTS.map((p) => p.at)])),
        go('/leaderboard/land-live-cup/table', 'open the board'),
        step('player-b’s round in play, at sea', () => press(trigger('player-b · Round 2', 0))),
        step('Escape', () => keyOn(document, 'Escape')),
        step('the overview', () => press(tab('Overview'))),
      ],
    ),

    // ─── the demo (a dev build) ───
    pageCase(k, 'the demo board (a dev build): demo-big’s overview, sixty players', { url: '/leaderboard/demo-big' }, () => [logTitle()]),
    pageCase(k, 'the demo board (a dev build): demo-standard with its round in play', { url: '/leaderboard/demo-standard/rounds' }, () => []),
  ];
}

/** The rows the cases touch, by key (the equivalence test checks them in the goldens). */
export const KEYS = { a: keyOf('player-a'), b: keyOf('player-b'), c: keyOf('player-c') };
