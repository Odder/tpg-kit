// The board's display helpers: the 5K and updatedAgo tests.

import { describe, it, expect } from 'vitest';
import { fiveKHits, is5K, updatedAgo } from './display';
import type { LeaderboardSnapshot, SnapshotRow } from './snapshot';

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

describe('updatedAgo', () => {
  it('counts seconds, then minutes, and never runs backwards', () => {
    expect(updatedAgo(12_400)).toBe('Updated 12 s ago');
    expect(updatedAgo(-3_000)).toBe('Updated 0 s ago');
    expect(updatedAgo(180_000)).toBe('Updated 3 min ago');
  });
});
