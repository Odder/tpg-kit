// The player list and each player's points come from a PlayerSource the app passes in. These pin
// what the functions return and how often they ask it, on synthetic players.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Point } from '@tpg-kit/geo';
import {
  isValidGroupMember,
  isValidPlayerMatch,
  isValidTeamMatch,
  loadMatchedGroups,
  loadMatchedPlayers,
  loadMatchedTeams,
  matchGroupsToUsers,
  matchPlayersToUsers,
  matchTeamsToUsers,
  parseExcelGroups,
  parseExcelPlayers,
  parseExcelTeams,
  type PlayerSource,
} from './excel-parser';
import type { User } from './user';

const A: User = { discord_id: 'tracker:player-a', name: 'player-a', username: 'player-a', pointCount: 2 };
const B: User = { discord_id: 'tracker:player-b', name: 'player-b', username: 'player-b', pointCount: 1, aliases: ['bee'] };
const C: User = { discord_id: 'tracker:player-c', name: 'player-c', username: 'player-c', pointCount: 0 };
const POINTS: Record<string, Point[]> = {
  'tracker:player-a': [
    { lat: 1, lng: 2, description: 'Place 1' },
    { lat: 3, lng: 4 },
  ],
  'tracker:player-b': [{ lat: 5, lng: 6 }],
};

/** A source that records every call; player-c's points can't be loaded. */
function source() {
  const calls: string[] = [];
  const s: PlayerSource = {
    fetchUserList: async () => {
      calls.push('list');
      return [A, B, C];
    },
    fetchUserPoints: async (id) => {
      calls.push(id);
      if (id === C.discord_id) throw new Error('unavailable');
      return POINTS[id] ?? [];
    },
  };
  return { s, calls };
}

afterEach(() => vi.restoreAllMocks());

describe('players', () => {
  it('matches each pasted name once against one fetched list', async () => {
    const { s, calls } = source();
    const rows = parseExcelPlayers('player-a\nplayer-bb\nnobody-here\nbee\nplayer-c');
    const matched = await matchPlayersToUsers(rows, s);
    expect(matched.map((m) => [m.playerName, m.playerUser?.discord_id ?? null])).toEqual([
      ['player-a', A.discord_id],
      ['player-bb', B.discord_id], // the clean name inside flair
      ['nobody-here', null],
      ['bee', B.discord_id], // an alias
      ['player-c', C.discord_id],
    ]);
    expect(matched.map(isValidPlayerMatch)).toEqual([true, true, false, true, true]);
    expect(calls).toEqual(['list']);
  });

  it('loads matched players in order, skipping the unmatched and dropping a failed load', async () => {
    const { s, calls } = source();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const matched = await matchPlayersToUsers(parseExcelPlayers('player-a\nnobody-here\nplayer-c\nplayer-b'), s);
    calls.length = 0;
    const loaded = await loadMatchedPlayers(matched, s);
    expect(loaded).toEqual([
      { playerName: 'player-a', user: A, points: POINTS[A.discord_id] },
      { playerName: 'player-b', user: B, points: POINTS[B.discord_id] },
    ]);
    expect(calls).toEqual([A.discord_id, C.discord_id, B.discord_id]);
    expect(console.warn).toHaveBeenCalledTimes(1);
  });
});

describe('teams', () => {
  it('matches both halves and loads only whole, loadable teams', async () => {
    const { s, calls } = source();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const rows = parseExcelTeams('player-a\tplayer-b\nplayer-c\tplayer-a\nnobody-here\tplayer-b\nlonely');
    expect(rows).toHaveLength(3); // a line without a tab is no team
    const matched = await matchTeamsToUsers(rows, s);
    expect(matched.map(isValidTeamMatch)).toEqual([true, true, false]);
    expect(calls).toEqual(['list']);
    calls.length = 0;
    const loaded = await loadMatchedTeams(matched, s);
    expect(loaded).toEqual([
      {
        playerAName: 'player-a',
        playerBName: 'player-b',
        playerA: { user: A, points: POINTS[A.discord_id] },
        playerB: { user: B, points: POINTS[B.discord_id] },
      },
    ]);
    // both halves of a team are asked for together, team by team
    expect(calls).toEqual([A.discord_id, B.discord_id, C.discord_id, A.discord_id]);
  });
});

describe('groups', () => {
  it('reads columns as groups, matches every member, and keeps a member whose points fail (empty)', async () => {
    const { s, calls } = source();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const groups = parseExcelGroups('player-a\tplayer-c\nplayer-b\t\nnobody-here\tplayer-a');
    expect(groups.map((g) => [g.index, g.members.map((m) => m.name)])).toEqual([
      [0, ['player-a', 'player-b', 'nobody-here']],
      [1, ['player-c', 'player-a']],
    ]);
    const matched = await matchGroupsToUsers(groups, s);
    expect(matched.map((g) => g.members.map(isValidGroupMember))).toEqual([
      [true, true, false],
      [true, true],
    ]);
    expect(calls).toEqual(['list']);
    calls.length = 0;
    const loaded = await loadMatchedGroups(matched, s);
    expect(loaded).toEqual([
      {
        index: 0,
        members: [
          { name: 'player-a', user: A, points: POINTS[A.discord_id] },
          { name: 'player-b', user: B, points: POINTS[B.discord_id] },
        ],
      },
      {
        index: 1,
        members: [
          { name: 'player-c', user: C, points: [] },
          { name: 'player-a', user: A, points: POINTS[A.discord_id] },
        ],
      },
    ]);
    expect(calls).toEqual([A.discord_id, B.discord_id, C.discord_id, A.discord_id]);
  });
});
