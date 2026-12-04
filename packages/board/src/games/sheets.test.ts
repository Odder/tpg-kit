import { describe, it, expect } from 'vitest';
import { parseLeaderboardCsv } from './sheets';

describe('parseLeaderboardCsv', () => {
  // A title row, then the header (note: an extra "Rank" column and a 🌊 round),
  // then players — columns must be found by header name, not fixed index.
  const csv = [
    'SEASON 3 POINTS LEADERBOARD,,,,,,,',
    'Place, Player ,,Rank,Streak,Total Points,241,242,243🌊',
    '1,Ada,,Diamond,5,"24,500.00","15,000.00","9,500.00",',
    '2,Bo,,Gold,3,"19,000.00","9,500.00",,"9,500.00"',
    ',,,,,,,,',
    'footer junk,,,,,,,,',
  ].join('\n');

  it('finds columns by header and parses rounds + rows', () => {
    const p = parseLeaderboardCsv(csv);
    expect(p.rounds).toEqual([241, 242, 243]); // 🌊 stripped
    expect(p.rows).toHaveLength(2); // blank + footer skipped

    const [ada, bo] = p.rows;
    expect(ada.name).toBe('Ada');
    expect(ada.total).toBe(24500);
    expect(ada.place).toBe(1);
    expect(ada.perRound.get(241)).toBe(15000);
    expect(ada.perRound.get(242)).toBe(9500);
    expect(ada.perRound.has(243)).toBe(false); // empty cell → no entry

    expect(bo.perRound.get(243)).toBe(9500);
    expect(bo.perRound.has(242)).toBe(false);
  });

  it('returns empty when there is no Place header', () => {
    expect(parseLeaderboardCsv('just,some,text\n1,2,3')).toEqual({ rounds: [], rows: [] });
  });
});
