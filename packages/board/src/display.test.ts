// The board's display helpers: the 5K and updatedAgo tests.

import { describe, it, expect } from 'vitest';
import { computeRoundOutcome, type CompetitionFormat, type RoundSnapshot } from '@tpg-kit/scoring';
import { fiveKHits, is5K, roundSummary, updatedAgo } from './display';
import type { LeaderboardSnapshot, SnapshotRound, SnapshotRow } from './snapshot';

function row(key: string, rank: number): SnapshotRow {
  return {
    rank,
    name: key,
    players: [key],
    playerIds: [key],
    coord: { lat: 0, lng: 0 },
    sourceCoords: [],
    distanceKm: rank * 100,
    points: 0,
  };
}

describe('5K', () => {
  it('uses TPG’s 100 m unless the board sets its own distance', () => {
    expect(is5K(0.1, undefined)).toBe(true);
    expect(is5K(0.1001, undefined)).toBe(false);
    expect(is5K(0.02, 20)).toBe(true);
    expect(is5K(0.05, 20)).toBe(false);
  });

  it('collects hits against the board’s distance, closest first', () => {
    const r = (key: string, m: number): SnapshotRow => ({ ...row(key, 1), distanceKm: m / 1000 });
    const rounds = [{ index: 1, summary: '', targetMode: 'point', targets: [], rows: [r('a', 15), r('b', 60), r('c', 300)] }];
    const old = { rounds } as unknown as LeaderboardSnapshot;
    expect(fiveKHits(old).map((h) => h.name)).toEqual(['a', 'b']);
    expect(fiveKHits({ ...old, fiveKMeters: 20 }).map((h) => h.name)).toEqual(['a']);
  });
});

describe("a round's summary in the reader's unit", () => {
  /** A round as the host's engine scores it: each player this far (degrees) east of the target. */
  const scored = (at: Record<string, number>, format: CompetitionFormat): SnapshotRound => {
    const snap = {
      generation: {},
      targets: [{ input: '0, 0', lineEndInput: '' }],
      targetMode: 'point',
      circleRadius: 0,
      scoring: {
        scorer: 'closest',
        dedupe: 'last',
        formula: { terms: [{ id: 'd', kind: 'distance', enabled: true, maxPoints: 1000, zeroKm: 20000 }] },
        ties: { mode: 'standard', tolerance: 0, unit: 'km' },
        teamMode: 'individual',
      },
      threadMessages: Object.entries(at).map(([name, lng]) => ({
        id: name,
        username: name,
        timestamp: '',
        imageUrls: [],
        source: 'csv',
        entries: [{ playerId: name, player: name, coord: { lat: 0, lng }, sourceLine: '', viaMention: false }],
      })),
      teams: [],
    } as unknown as RoundSnapshot;
    const teams = Object.keys(at).map((name) => ({ id: name, name, memberIds: [name] }));
    const { rows, summary } = computeRoundOutcome(snap, [], format, teams, (id) => id);
    return { index: 1, targetMode: 'point', targets: [], rows, summary } as unknown as SnapshotRound;
  };
  const gauntlet: CompetitionFormat = { mode: 'gauntlet', eliminateMode: 'count', eliminateCount: 1, basis: 'round' };

  it("writes a gauntlet's closest distance again, and leaves the rest as the host's engine wrote it", () => {
    const round = scored({ 'player-a': 1, 'player-b': 2 }, gauntlet);
    expect(roundSummary(round, 'km')).toBe('🏆 player-a closest at 111.2 km. ❌ Eliminated: player-b.');
    expect(roundSummary(round, 'miles')).toBe('🏆 player-a closest at 69.1 mi. ❌ Eliminated: player-b.');
    const close = scored({ 'player-a': 0.0005, 'player-b': 2 }, gauntlet);
    expect(roundSummary(close, 'km')).toContain('closest at 56 m.');
    expect(roundSummary(close, 'miles')).toContain('closest at 182 ft.');
  });

  it('leaves a summary with no distance in it alone', () => {
    const round = scored({ 'player-a': 1, 'player-b': 2 }, { mode: 'standard' });
    expect(roundSummary(round, 'miles')).toBe(round.summary);
    expect(roundSummary({ ...round, rows: [], summary: '' }, 'miles')).toBe('');
  });
});

describe('updatedAgo', () => {
  it('counts seconds, then minutes, and never runs backwards', () => {
    expect(updatedAgo(12_400)).toBe('Updated 12 s ago');
    expect(updatedAgo(-3_000)).toBe('Updated 0 s ago');
    expect(updatedAgo(180_000)).toBe('Updated 3 min ago');
  });
});
