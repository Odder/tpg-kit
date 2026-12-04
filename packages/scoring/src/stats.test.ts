import { describe, it, expect } from 'vitest';
import { competitionStats } from './stats';
import { competitorKey } from './formats';
import type { HostLeaderboardRow, HostRound, HostTeam, RoundMatch } from './types';

function row(name: string, points: number, rank = 1): HostLeaderboardRow {
  return {
    name,
    players: [name],
    playerIds: [name],
    coord: { lat: 0, lng: 0 },
    sourceCoords: [],
    distanceKm: rank,
    rank,
    points,
    breakdown: [],
    imageUrls: [],
  };
}
function locked(index: number, rows: HostLeaderboardRow[], eliminated: string[] = [], matches?: RoundMatch[]): HostRound {
  return {
    id: `r${index}`,
    index,
    status: 'locked',
    snapshot: { scoring: { teamMode: 'individual' } } as HostRound['snapshot'],
    outcome: { rows, eliminated, summary: '', matches },
  };
}
function soloTeams(...n: string[]): HostTeam[] {
  return n.map((x) => ({ id: x, name: x, memberIds: [x] }));
}
const find = (items: { label: string; value: string; detail?: string }[], label: string) => items.find((i) => i.label === label);

describe('competitionStats', () => {
  it('is empty with no locked rounds', () => {
    expect(competitionStats([], { mode: 'standard' }, [])).toEqual([]);
  });

  it('names everyone sharing the lead on equal totals', () => {
    const rounds = [locked(1, [row('Alice', 300), row('Bob', 300), row('Cara', 100)])];
    const s = competitionStats(rounds, { mode: 'standard' }, soloTeams('Alice', 'Bob', 'Cara'));
    expect(find(s, 'Leader')).toBeUndefined();
    expect(find(s, 'Joint leaders')!.value).toBe('Alice & Bob');
    expect(find(s, 'Joint leaders')!.detail).toBe('300 pts');
  });

  it('summarizes a standard competition', () => {
    const rounds = [locked(1, [row('Alice', 100), row('Bob', 50)]), locked(2, [row('Alice', 80), row('Bob', 200)])];
    const s = competitionStats(rounds, { mode: 'standard' }, soloTeams('Alice', 'Bob'));
    expect(find(s, 'Rounds played')!.value).toBe('2');
    expect(find(s, 'Competitors')!.value).toBe('2');
    expect(find(s, 'Leader')!.value).toBe('Bob'); // 250 > 180
    expect(find(s, 'Best round')!.value).toBe('Bob'); // 200 in R2
    expect(find(s, 'Best round')!.detail).toContain('R2');
    expect(find(s, 'Best average')!.value).toBe('Bob'); // 125 > 90
  });

  it('reports eliminations for gauntlet', () => {
    const rounds = [locked(1, [row('Alice', 100), row('Cara', 0)], [competitorKey(['Cara'])])];
    const s = competitionStats(rounds, { mode: 'gauntlet' }, soloTeams('Alice', 'Cara'));
    expect(find(s, 'Eliminated')!.value).toBe('1');
  });

  it('reports the tournament champion once decided', () => {
    const seeds = ['A', 'B'].map((x) => competitorKey([x]));
    const rounds = [locked(1, [row('A', 100), row('B', 50)], [], [{ a: seeds[0], b: seeds[1], winner: seeds[0] }])];
    const s = competitionStats(rounds, { mode: 'tournament', bracket: 'single', seeds }, soloTeams('A', 'B'));
    expect(find(s, 'Champion')!.value).toBe('A');
  });
});
