// The cases for the Games pages and /admin, played on the pages (pages.equivalence.test.tsx), over the
// mock's synthetic world
// (games.world.test-utils.ts): its three official games (game-1 with two seasons, a sheet for season
// 2 and a live round; game-3 with one season, live; game-2 with none), the cast, the boards and the
// games directory (spring-cup and winter-cup on SERVER-A, autumn-cup featured on SERVER-B, pending-cup
// waiting, muted-cup hidden).
import type { MockControl } from '@tpg-kit/client/mock';
import type { Case } from '../../../tooling/vitest/equiv.test-utils';
import { button, find, type Kit, link, logLocation, logTitle, one, pageCase, press, step, typeIn } from './cases.test-utils';

/** A player's page: the cast's ids (MOCK_IDS, the allowlisted synthetic series). */
const PLAYER_A = '/games/players/100000000000000001';
const UNKNOWN = '/games/players/100000000000000007';

/**
 * The official API answers a user's submissions with a list, empty when they have none. The mock does so for
 * the players it knows (the cast): an id it doesn't know is its 404, so a case makes one a player with none.
 */
const noSubmissions =
  (...ids: string[]) =>
  (c: MockControl) =>
    c.edit((state) => {
      for (const id of ids) state.official.set(`submissions/user/${id}`, []);
    });

/** /admin's row for a board, by its title. */
const row = (title: string) => find('a', title).closest('div.flex.flex-wrap') as HTMLElement;

export function pageCases(k: Kit): Case[] {
  return [
    // ─── the overview ───
    pageCase(k, 'the overview, signed out: the official games, and a prompt to sign in for the boards', { url: '/games' }, () => [logTitle()]),
    pageCase(
      k,
      'the overview, signed in as player-a (SERVER-A and SERVER-B): the boards by server, then My games',
      { url: '/games', who: 'owner', aliases: ['player-a-alt'] },
      () => [step('My games', () => press(link('My games'))), logLocation(), logTitle(), step('All games', () => press(link('All games'))), logLocation()],
    ),
    pageCase(k, '/games/mine signed out: a prompt to sign in', { url: '/games/mine' }, () => [logTitle()]),
    pageCase(k, '/games/mine as player-b, who plays game-1 nowhere: the boards they compete on', { url: '/games/mine', who: 'member' }, () => []),
    pageCase(k, '/games/mine as player-f, on no board and in no game: nothing yet', { url: '/games/mine', who: 'host' }, () => []),
    pageCase(k, 'the overview signed in without the guilds scope: sign in for the boards', { url: '/games', who: 'noScope' }, () => []),
    pageCase(k, 'the overview signed in to no TPG server: no community boards yet', { url: '/games', who: 'outsider' }, () => []),
    pageCase(
      k,
      "the overview when the official API is down: the games can't load",
      { url: '/games', edit: (c) => c.fail('GET /official/*', { status: 503 }) },
      () => [],
    ),
    pageCase(k, 'a community card opens its board', { url: '/games', who: 'owner' }, () => [
      step('open Spring Cup', () => press(find('.group.relative.block', 'Spring Cup', { prefix: true }))),
      logLocation(),
    ]),
    pageCase(k, 'an official card opens its game', { url: '/games' }, () => [
      step('open game-1', () => press(find('.group.relative.block', 'game-1', { prefix: true }))),
      logLocation(),
      logTitle(),
    ]),

    // ─── a game ───
    pageCase(k, 'game-1: two seasons with their winners, round 4 live on the map', { url: '/games/1' }, () => [
      logTitle(),
      step('open season 2 from the live round', () => press(link('Open season 2 →'))),
      logLocation(),
    ]),
    pageCase(k, 'game-1: a season card opens its season', { url: '/games/1' }, () => [
      step('open season 1', () => press(one('a[href="/games/1/seasons/1"]'))),
      logLocation(),
    ]),
    pageCase(k, 'game-3, one season: straight to it', { url: '/games/3' }, () => [logLocation(), logTitle()]),
    pageCase(k, 'game-2, no rounds yet', { url: '/games/2' }, () => [logTitle()]),
    pageCase(k, 'a game the API has no name for', { url: '/games/9', edit: (c) => c.edit((state) => void state.official.set('rounds/9', [])) }, () => [
      logTitle(),
    ]),

    // ─── a season ───
    pageCase(k, "game-1 season 2: the official sheet's standings, round 4 live with its pending submissions", { url: '/games/1/seasons/2' }, () => [
      logTitle(),
      step('round 3', () => press(find('button', 'R3', { prefix: true }))),
      step('round 4, live', () => press(find('button', 'R4', { prefix: true }))),
      step('all', () => press(button('All'))),
      step('back to the game', () => press(link('game-1', { prefix: true }))),
      logLocation(),
    ]),
    pageCase(k, 'game-1 season 1: standings worked out from the API, round by round', { url: '/games/1/seasons/1' }, () => [
      step('round 1', () => press(find('button', 'R1', { prefix: true }))),
      step('round 2, ended though the API says ongoing', () => press(find('button', 'R2', { prefix: true }))),
    ]),
    pageCase(
      k,
      "game-1 season 1 when the shown round's submissions can't be read",
      { url: '/games/1/seasons/1', edit: (c) => c.fail('official GET /submissions/game/:game/round/:round', { status: 404 }, { times: 1 }) },
      () => [],
    ),
    pageCase(k, 'game-3 season 1: a live round nobody is pending in', { url: '/games/3/seasons/1' }, () => [
      step('round 1', () => press(find('button', 'R1', { prefix: true }))),
    ]),
    pageCase(k, 'a season with no rounds', { url: '/games/2/seasons/1' }, () => [logTitle()]),

    // ─── a player ───
    pageCase(k, "player-a's page: two seasons of game-1, the sheet's points for season 2", { url: PLAYER_A }, () => [
      logTitle(),
      step('fold game-1', () => press(find('button', 'game-1', { prefix: true }))),
      step('unfold game-1', () => press(find('button', 'game-1', { prefix: true }))),
      step('season 1', () => press(find('button', 'Season 1', { prefix: true }))),
      step('a round opens its season', () => press(one('a[href="/games/1/seasons/1"]'))),
      logLocation(),
    ]),
    pageCase(k, 'a player with no submissions', { url: UNKNOWN, edit: noSubmissions('100000000000000007') }, () => [logTitle()]),

    // ─── /admin ───
    pageCase(k, '/admin signed out, on the Worker: sign in with Discord', { url: '/admin' }, () => [
      logTitle(),
      step('sign in', () => press(button('Sign in with Discord'))),
    ]),
    pageCase(k, "/admin signed out, on the mock: the dev sign-in is the mock cast's admin", { url: '/admin', backend: 'mock' }, () => [
      step('continue as the tester', () => press(button('Continue as Tester (dev)'))),
    ]),
    pageCase(k, '/admin as player-b, not on the admin list', { url: '/admin', who: 'member' }, () => []),
    pageCase(
      k,
      "/admin when the listing can't load",
      { url: '/admin', who: 'admin', edit: (c) => c.fail('GET /admin/listing', { status: 500, body: { error: 'Listing failed' } }) },
      () => [],
    ),
    pageCase(k, '/admin as the admin: the queue, and each action', { url: '/admin', who: 'admin' }, () => [
      step('approve Pending Cup', () => press(button('Approve', { within: row('Pending Cup') }))),
      step('feature Winter Cup', () => press(button('Feature', { within: row('Winter Cup') }))),
      step('hide Spring Cup', () => press(button('Hide', { within: row('Spring Cup') }))),
      step('clear Muted Cup', () => press(button('Clear', { within: row('Muted Cup') }))),
      step('end Spring Cup', () => press(button('End', { within: row('Spring Cup') }))),
      step('reopen Winter Cup', () => press(button('Reopen', { within: row('Winter Cup') }))),
      step('a slug that is no slug', () => typeIn(one('input[placeholder="board-slug"]'), 'Not A Slug!')),
      step('approve Open Cup by its slug', () => {
        typeIn(one('input[placeholder="board-slug"]'), 'open-cup');
        press(button('Approve', { within: find('section', 'Any board, by slug', { prefix: true }) }));
      }),
      step('end List Cup by its slug', () => {
        typeIn(one('input[placeholder="board-slug"]'), 'list-cup');
        press(button('End', { within: find('section', 'Any board, by slug', { prefix: true }) }));
      }),
    ]),
    pageCase(
      k,
      '/admin as the admin when an action fails',
      { url: '/admin', who: 'admin', edit: (c) => c.fail('POST /admin/listing/:slug', { status: 500, body: { error: 'Moderation failed' } }) },
      () => [step('approve Pending Cup', () => press(button('Approve', { within: row('Pending Cup') })))],
    ),
  ];
}
