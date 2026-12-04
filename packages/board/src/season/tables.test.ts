import { describe, it, expect } from 'vitest';
import { standInSeason } from './stand-in.test-utils';
import type { SeasonFile } from './types';
import { cutRows, gameLog, hotSeatRows, meanPlacementShare, records, roundRows, seasonGrid } from './tables';

const season: SeasonFile = standInSeason();

describe('meanPlacementShare', () => {
  it('puts each place against the field it was in', () => {
    const share = meanPlacementShare(season);
    expect(share.size).toBe(season.players.length);
    for (const v of share.values()) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
    // the plain mean rank favours the finalists; the share doesn't
    const best = [...share].sort((a, b) => a[1] - b[1])[0];
    expect(best[0]).toBe('player-e');
    expect(share.get('player-m')).toBeCloseTo(0.3955, 4);
  });
});

describe('roundRows', () => {
  it('summarises each round from its official results', () => {
    const rows = roundRows(season);
    expect(rows).toHaveLength(13);
    const r13 = rows.find((r) => r.round.n === 13)!;
    expect(r13.top).toBe('player-m');
    expect(r13.fiveK).toEqual(['player-m']);
    expect(rows.find((r) => r.round.n === 11)!.closestKm).toBeCloseTo(0.4, 1);
    // round 1 ran before the thread: ranks, no distances
    expect(rows[0].closestKm).toBeNull();
    expect(rows[0].medianKm).toBeNull();
  });
});

describe('hotSeatRows', () => {
  it('adds up to the season totals', () => {
    const rows = hotSeatRows(season);
    expect(rows.reduce((a, r) => a + r.seats, 0)).toBe(season.stats.hotSeat.appearances);
    expect(rows.reduce((a, r) => a + r.seats - r.gotAway, 0)).toBe(season.stats.hotSeat.eliminatedNext);
  });

  it('agrees with the analysis wherever it counted escapes', () => {
    for (const r of hotSeatRows(season)) {
      if (r.player.hotSeatSurvived != null) expect(r.gotAway, r.player.name).toBe(r.player.hotSeatSurvived);
    }
    const winner = hotSeatRows(season).find((r) => r.player.name === 'player-m')!;
    expect([winner.seats, winner.gotAway]).toEqual([3, 3]);
  });
});

describe('cutRows', () => {
  const cuts = cutRows(season);

  it('has a row for everyone who went out or left', () => {
    expect(cuts).toHaveLength(season.players.filter((p) => p.status !== 'alive').length);
  });

  it('explains the cuts the race alone does not', () => {
    const f = cuts.find((c) => c.n === 12)!;
    expect(f.player).toBe('player-f');
    expect(f.note).toBe('player-m safe with a 5K');
    expect(f.margin!).toBeLessThan(0);
    expect(cuts.find((c) => c.n === 8)!.note).toBe('Lost the tiebreak to player-f');
    const left = cuts.find((c) => c.player === 'player-a')!;
    expect([left.n, left.note, left.avg]).toEqual([4, 'Left the game', null]);
    expect(cuts.find((c) => c.player === 'player-i')!.note).toBe('Tied with player-k');
  });

  it('otherwise puts out the worst three-round average', () => {
    for (const c of cuts) {
      if (c.note || c.margin == null) continue;
      expect(c.margin, `round ${c.n} ${c.player}`).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('gameLog', () => {
  it('follows a player round by round with the race behind them', () => {
    const log = gameLog(season, 'player-m');
    expect(log).toHaveLength(13);
    const r12 = log.find((r) => r.round.n === 12)!;
    expect(r12.avg).toBeCloseTo(8 / 3, 5);
    expect(r12.hotSeat).toBe(true);
    expect(log.find((r) => r.round.n === 10)!.closerKm).toBeCloseTo(5.7, 1);
    expect(log.find((r) => r.round.n === 11)!.closerKm).toBeNull();
    expect(log.find((r) => r.round.n === 13)!.beforeClose! * 60).toBeCloseTo(5, 0);
  });
});

describe('seasonGrid', () => {
  it('lays every player against every round, by final place', () => {
    const grid = seasonGrid(season, 'place');
    expect(grid).toHaveLength(16);
    expect(grid[0].player.name).toBe('player-m');
    expect(grid.every((row) => row.cells.length === 13)).toBe(true);
    const j13 = grid[1].cells[12];
    expect([j13.text, j13.out, j13.found]).toEqual(['2', true, 2]);
    expect(grid[0].cells[12]).toMatchObject({ fiveK: true, text: '5K' });
    for (const row of grid) for (const c of row.cells) if (c.level != null) expect(c.level).toBeGreaterThanOrEqual(0);
  });

  it('shades the race by standing and leaves distance-free rounds blank', () => {
    const race = seasonGrid(season, 'race');
    const e = race.find((r) => r.player.name === 'player-e')!;
    expect(e.cells[2].text).toBe(String(Math.round((3 + 4 + 8) / 3)));
    // a 5K shows gold but keeps its number for the export
    expect(race[0].cells[12]).toMatchObject({ text: '5K', value: 2 });
    const dist = seasonGrid(season, 'distance');
    expect(dist[0].cells[0]).toMatchObject({ played: true, level: null });
  });
});

describe('records', () => {
  it('lists the season bests', () => {
    const t = Object.fromEntries(records(season).map((r) => [r.id, r]));
    expect(t.wins.rows[0]).toMatchObject({ label: 'player-m', value: '2' });
    expect(t.finds.rows[0]).toMatchObject({ label: 'player-j', value: '6' });
    expect(t.fivek.rows.map((r) => r.round)).toEqual([6, 9, 12, 13]);
    expect(t.nobody.rows).toHaveLength(2);
    expect(t.owners.rows[0].label).toBe('host-a (host)');
  });
});
