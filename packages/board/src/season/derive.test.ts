import { describe, it, expect } from 'vitest';
import { standInSeason } from './stand-in.test-utils';
import type { SeasonFile } from './types';
import { eliminationRace, playerRounds, finderSpeedTable, placementPct, fmtHours, roundByN, resultLatLng, finishLine, playerByName } from './derive';

const season: SeasonFile = standInSeason();

describe('the stand-in season file', () => {
  it('has every round, in order, with a ranked result for each player alive', () => {
    expect(season.rounds.map((r) => r.n)).toEqual(Array.from({ length: 13 }, (_, i) => i + 1));
    for (const r of season.rounds) {
      const ranked = r.results.filter((x) => x.rank != null);
      expect(ranked.length, `round ${r.n}`).toBe(r.alive);
      expect(ranked.map((x) => x.rank)).toEqual([...ranked.map((x) => x.rank)].sort((a, b) => a! - b!));
    }
  });

  it('lists finders in the host order, matching each result’s find position', () => {
    for (const r of season.rounds) {
      const byOrder = r.results
        .filter((x) => x.found > 0)
        .sort((a, b) => a.found - b.found)
        .map((x) => x.p);
      expect(byOrder, `round ${r.n}`).toEqual(r.finders);
    }
  });

  it('scores round 9 on player-h’s worse post, as the sheet did', () => {
    const h = roundByN(season, 9)!.results.find((x) => x.p === 'player-h')!;
    expect(h.rank).toBe(5);
    expect(h.km).toBeCloseTo(150.51, 1);
    const finals = roundByN(season, 9)!.posts.filter((p) => p.p === 'player-h' && p.final);
    expect(finals).toHaveLength(1);
    expect(finals[0].ll).toEqual(h.ll);
  });

  it('ends with the final: player-m 5Ks, player-j goes out', () => {
    expect(season.status).toBe('final');
    expect(season.winner).toBe('player-m');
    expect(season.finalists).toEqual(['player-m', 'player-j']);
    const final = roundByN(season, 13)!;
    expect(final.out).toEqual(['player-j']);
    expect(final.results.map((r) => [r.p, r.rank, !!r.fiveK])).toEqual([
      ['player-m', 1, true],
      ['player-j', 2, false],
    ]);
    expect(playerByName(season, 'player-j')!.place).toBe(2);
  });

  it('keeps the round 8 tiebreak on round 8', () => {
    const tb = roundByN(season, 8)!.tiebreak!;
    expect(tb.finders).toEqual(['player-f', 'player-g']);
    expect(tb.out).toEqual(['player-g']);
  });
});

describe('eliminationRace', () => {
  it('puts each round’s eliminated player at the bottom of the three-round race', () => {
    const r9 = eliminationRace(season, 9);
    expect(r9[0].name).toBe('player-n');
    expect(r9[0].avg).toBeCloseTo(16 / 3, 5);
    expect(
      r9
        .slice(1, 3)
        .map((r) => r.name)
        .sort(),
    ).toEqual(['player-f', 'player-j']);
    expect(eliminationRace(season, 10)[0].name).toBe('player-e');
  });

  it('averages only the rounds a player was ranked in', () => {
    const row = eliminationRace(season, 3).find((r) => r.name === 'player-e')!;
    expect(row.ranks).toEqual([3, 4, 8]);
  });
});

describe('5Ks', () => {
  it('sit on the target, since they are claimed without coordinates', () => {
    for (const n of [6, 9, 12, 13]) {
      const round = roundByN(season, n)!;
      const fiveK = round.results.find((r) => r.fiveK)!;
      expect(fiveK.ll, `round ${n}`).toBeNull();
      expect(resultLatLng(fiveK, round)).toEqual(round.target);
    }
  });
});

describe('player views', () => {
  it('follows a finalist through all 13 rounds', () => {
    const g = playerRounds(season, 'player-j');
    expect(g).toHaveLength(13);
    expect(g.filter((x) => x.result.rank === 1)).toHaveLength(season.players.find((p) => p.name === 'player-j')!.wins);
  });

  it('describes how each player finished', () => {
    expect(finishLine(season, playerByName(season, 'player-m')!)).toBe('Won the season · played all 13 rounds');
    expect(finishLine(season, playerByName(season, 'player-j')!)).toBe('Finished 2nd · out in round 13');
    expect(finishLine(season, playerByName(season, 'player-g')!)).toBe('Finished 7th · out in round 8 (tiebreak)');
  });

  it('ranks finder speed among players with enough finds', () => {
    const t = finderSpeedTable(season);
    expect(t.every((p) => p.finds >= 5)).toBe(true);
    expect(t[0].finder!.speed).toBeGreaterThanOrEqual(t[t.length - 1].finder!.speed);
  });
});

describe('formatting', () => {
  it('places and durations', () => {
    expect(placementPct(1, 25)).toBe(0);
    expect(placementPct(25, 25)).toBe(1);
    expect(fmtHours(0.5)).toBe('30 min');
    expect(fmtHours(1.49)).toBe('1 h 29 m');
    expect(fmtHours(2)).toBe('2 h');
  });
});
