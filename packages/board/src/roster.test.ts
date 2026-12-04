import { describe, it, expect } from 'vitest';
import { memberNames, roundField, rosterText } from './roster';
import type { LeaderboardSnapshot, SnapshotRound, SnapshotRow } from './snapshot';
import type { StandingsRow } from '@tpg-kit/scoring';

const at = { lat: 0, lng: 0 };

function row(players: string[], playerIds: string[]): SnapshotRow {
  return { rank: 1, name: players.join(' + '), players, playerIds, coord: at, sourceCoords: [at], distanceKm: 1, points: 0 };
}

function round(index: number, rows: SnapshotRow[], manualEliminated?: string[]): SnapshotRound {
  return { index, summary: '', targetMode: 'point', targets: [{ coord: at }], rows, ...(manualEliminated ? { manualEliminated } : {}) };
}

function standing(key: string, eliminatedRound?: number): StandingsRow {
  return { key, name: key, total: 0, perRound: [], rank: 1, ...(eliminatedRound ? { eliminatedRound } : {}) };
}

function board(kind: 'standard' | 'gauntlet', competitors: [string, string][], rounds: SnapshotRound[], standings: StandingsRow[] = []) {
  return {
    competitors: competitors.map(([key, name]) => ({ key, name, color: '#fff' })),
    standings: { kind, rows: standings, roundCount: rounds.length },
    rounds,
  } as unknown as LeaderboardSnapshot;
}

describe('memberNames', () => {
  it('names solo players by their canonical nickname and teams by their members', () => {
    const s = board(
      'standard',
      [
        ['a', 'Ann'],
        ['b|c', 'Team Blue'],
      ],
      [round(1, [row(['ann_old'], ['a']), row(['Bo', 'Cy'], ['b', 'c'])])],
    );
    const m = memberNames(s);
    expect(m.get('a')).toEqual(['Ann']);
    expect(m.get('b|c')).toEqual(['Bo', 'Cy']);
  });

  it('reads old boards keyed by lowercased names', () => {
    const s = board('standard', [['bo|cy', 'Bo + Cy']], [round(1, [row(['Bo', 'Cy'], [])])]);
    expect(memberNames(s).get('bo|cy')).toEqual(['Bo', 'Cy']);
  });

  it('falls back to the competitor name when no row names the members', () => {
    const s = board('standard', [['x|y', 'Ghosts']], []);
    expect(memberNames(s).get('x|y')).toEqual(['Ghosts']);
  });
});

describe('roundField', () => {
  it('is every competitor on a standard board', () => {
    const s = board(
      'standard',
      [
        ['a', 'Ann'],
        ['b', 'Bo'],
      ],
      [round(1, [row(['Ann'], ['a'])])],
    );
    expect(roundField(s, s.rounds[0])).toEqual(['a', 'b']);
  });

  it('keeps gauntlet players still in when the round began, minus the host’s removals', () => {
    const r1 = round(1, []);
    const r2 = round(2, [], ['d']);
    const s = board(
      'gauntlet',
      [
        ['a', 'Ann'],
        ['b', 'Bo'],
        ['c', 'Cy'],
        ['d', 'Di'],
      ],
      [r1, r2],
      [standing('a'), standing('b', 2), standing('c', 1), standing('d', 2)],
    );
    // Cy went out in round 1: in its field, not in round 2's. Bo is cut in round 2
    // (still played it); Di was removed by hand during it.
    expect(roundField(s, r1)).toEqual(['a', 'b', 'c', 'd']);
    expect(roundField(s, r2)).toEqual(['a', 'b']);
  });
});

describe('rosterText', () => {
  it('writes one competitor per line, team members tab-separated', () => {
    const s = board(
      'standard',
      [
        ['a', 'Ann'],
        ['b|c', 'Team'],
      ],
      [round(1, [row(['Bo', 'Cy'], ['b', 'c'])])],
    );
    expect(rosterText(s, ['b|c', 'a'])).toBe('Bo\tCy\nAnn');
  });
});
