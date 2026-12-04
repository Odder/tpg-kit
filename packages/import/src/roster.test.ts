// The roster's players come from a PlayerSource passed in. Same synthetic players as
// excel-parser.test.ts.
import { describe, expect, it } from 'vitest';
import type { Point } from '@tpg-kit/geo';
import type { PlayerSource } from './excel-parser';
import { loadRosterFromNames, matchRosterNames, playerFromUser } from './roster';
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

describe('rosters from a name list', () => {
  it('loads each matched player once, reports the unmatched, and keeps a player whose dataset failed', async () => {
    const { s, calls } = source();
    const out = await matchRosterNames(['player-a', 'player-b', 'player-a', 'nobody-here', 'player-c'], s);
    expect(out.unmatched).toEqual(['nobody-here']);
    expect(out.players).toEqual([playerFromUser(A, POINTS[A.discord_id]), playerFromUser(B, POINTS[B.discord_id]), playerFromUser(C, [])]);
    expect(calls).toEqual(['list', A.discord_id, B.discord_id, C.discord_id]);
  });

  it('loadRosterFromNames is the players of matchRosterNames', async () => {
    const names = ['bee', 'player-c', 'nobody-here'];
    expect(await loadRosterFromNames(names, source().s)).toEqual((await matchRosterNames(names, source().s)).players);
  });

  it('a roster player keeps the matched identity under a u: id', () => {
    expect(playerFromUser(B, [])).toEqual({ id: 'u:tracker:player-b', name: 'player-b', username: 'player-b', user: B, collection: [] });
  });
});
