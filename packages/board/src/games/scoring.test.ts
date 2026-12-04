import { describe, it, expect } from 'vitest';
import { distancePoints, rankingPoints, bonusPoints, roundPoints, computeSeasonStandings, scoreRoundSubmissions } from './scoring';
import { officialFieldSize } from './corrections';
import type { RawSubmission, Round } from './types';

const mkRound = (lat: number, lng: number): Round => mkRound2(1, lat, lng);
const mkRound2 = (number: number, lat: number, lng: number, game = 999): Round => ({
  number,
  game, // 999 = no field-size override in tests (real overrides are game 1)
  target: { lat, lng },
  season: 1,
  ongoing: false,
  country: null,
  startTs: null,
  endTs: null,
  water: false,
});
const mkSub = (lat: number, lng: number, id: string, place = 0): RawSubmission => ({
  id: 1,
  round: 1,
  latitude: lat,
  longitude: lng,
  place,
  '5k': false,
  antipode_5k: false,
  discord_id: id,
  is_tie: false,
  game: 1,
});

describe('distancePoints', () => {
  it('is 5000 at the target, falling 1 per 4.003006 km to 0 at the antipode', () => {
    expect(distancePoints(0)).toBe(5000);
    expect(distancePoints(10000)).toBeCloseTo(5000 - 10000 / 4.003006, 6);
    expect(distancePoints(20015.03)).toBeCloseTo(0, 1); // antipodal half-circumference
    expect(distancePoints(25000)).toBe(0); // clamped
  });
  it('treats negative / non-finite distance as a bullseye', () => {
    expect(distancePoints(-5)).toBe(5000);
    expect(distancePoints(NaN)).toBe(5000);
  });
});

describe('rankingPoints', () => {
  it('rewards 5000 for first and 0 for last, linear between', () => {
    expect(rankingPoints(1, 10)).toBe(5000);
    expect(rankingPoints(10, 10)).toBe(0);
    expect(rankingPoints(5, 9)).toBe(2500);
  });
  it('gives a solo field the full 5000', () => {
    expect(rankingPoints(1, 1)).toBe(5000);
  });
});

describe('bonusPoints', () => {
  it('awards the 5K bonus above any tier bonus', () => {
    expect(bonusPoints({ tier: 1, is5k: true, isAntipode5k: false })).toBe(5000);
    expect(bonusPoints({ tier: 9, is5k: false, isAntipode5k: true })).toBe(5000);
  });
  it('awards tier bonuses (dense groups) when there is no 5K', () => {
    expect(bonusPoints({ tier: 1, is5k: false, isAntipode5k: false })).toBe(3000);
    expect(bonusPoints({ tier: 2, is5k: false, isAntipode5k: false })).toBe(2000);
    expect(bonusPoints({ tier: 3, is5k: false, isAntipode5k: false })).toBe(1000);
    expect(bonusPoints({ tier: 4, is5k: false, isAntipode5k: false })).toBe(0);
  });
});

describe('roundPoints', () => {
  it('sums the three components', () => {
    const p = roundPoints({ rankPlace: 1, tier: 1, fieldSize: 3, distanceKm: 0, is5k: false, isAntipode5k: false });
    expect(p.distance).toBe(5000);
    expect(p.ranking).toBe(5000);
    expect(p.bonus).toBe(3000);
    expect(p.total).toBe(13000);
  });
});

describe('scoreRoundSubmissions (place + 5K)', () => {
  it('places guesses by distance to the target', () => {
    const scored = scoreRoundSubmissions(mkRound(0, 0), [mkSub(0, 2, 'C'), mkSub(0, 0, 'A'), mkSub(0, 1, 'B')]);
    const byId = Object.fromEntries(scored.map((s) => [s.discordId, s]));
    expect(byId.A.place).toBe(1);
    expect(byId.B.place).toBe(2);
    expect(byId.C.place).toBe(3);
    expect(byId.A.is5k).toBe(true); // sitting on the target
    expect(byId.B.is5k).toBe(false);
  });

  it('treats every 5K as a tie at the top (rank 1, full ranking + bonus)', () => {
    const subs = [
      mkSub(0, 0, 'p1'), // on target
      mkSub(0, 0.0005, 'p2'), // ~56 m
      mkSub(0, 0.0008, 'p3'), // ~89 m
      mkSub(0, 1, 'far'), // ~111 km
    ];
    const by = Object.fromEntries(scoreRoundSubmissions(mkRound(0, 0), subs).map((s) => [s.discordId, s]));
    for (const id of ['p1', 'p2', 'p3']) {
      expect(by[id].is5k).toBe(true);
      expect(by[id].place).toBe(1);
      expect(by[id].points.ranking).toBe(5000); // rank 1
      expect(by[id].points.bonus).toBe(5000); // 5K bonus
    }
    expect(by.far.is5k).toBe(false);
    expect(by.far.place).toBe(4); // after the three 5Ks
  });

  it('treats a guess as a 5K only within 100 m', () => {
    // ~111 m east of the target (0.001°) is NOT a 5K; the target itself is.
    const scored = scoreRoundSubmissions(mkRound(0, 0), [mkSub(0, 0, 'on'), mkSub(0, 0.001, 'near')]);
    const by = Object.fromEntries(scored.map((s) => [s.discordId, s]));
    expect(by.on.is5k).toBe(true);
    expect(by.near.is5k).toBe(false);
  });
});

describe('scoreRoundSubmissions (ties)', () => {
  it('uses competition place for rank, dense tier for the bonus', () => {
    // Derived (place 0). Distance groups (none within 100 m): 3 @ ~1.1km,
    // 2 @ ~2.2km, 3 @ ~3.3km, 1 @ ~4.4km → standard ranks 1,1,1,4,4,6,6,6,9.
    const subs = [
      mkSub(0, 0.01, 'a1'),
      mkSub(0, 0.01, 'a2'),
      mkSub(0, 0.01, 'a3'),
      mkSub(0, 0.02, 'b1'),
      mkSub(0, 0.02, 'b2'),
      mkSub(0, 0.03, 'c1'),
      mkSub(0, 0.03, 'c2'),
      mkSub(0, 0.03, 'c3'),
      mkSub(0, 0.04, 'd1'),
    ];
    const by = Object.fromEntries(scoreRoundSubmissions(mkRound(0, 0), subs).map((s) => [s.discordId, s]));

    // Standard-competition place (1,1,1,4,4,6,6,6,9).
    expect([by.a1, by.a2, by.a3].map((s) => s.place)).toEqual([1, 1, 1]);
    expect([by.b1, by.b2].map((s) => s.place)).toEqual([4, 4]);
    expect([by.c1, by.c2, by.c3].map((s) => s.place)).toEqual([6, 6, 6]);
    expect(by.d1.place).toBe(9);

    // Dense bonus tiers (1,1,1,2,2,3,3,3,4) → 3000/2000/1000/0.
    expect(by.a1.points.bonus).toBe(3000);
    expect(by.b1.points.bonus).toBe(2000);
    expect(by.c1.points.bonus).toBe(1000);
    expect(by.d1.points.bonus).toBe(0);

    // Tied players share ranking points.
    expect(by.a1.points.ranking).toBe(by.a2.points.ranking);
    // None within 100 m.
    expect(Object.values(by).every((s) => !s.is5k)).toBe(true);
  });

  it('gives a tie-group the mean rank, so members score identically', () => {
    // Target (0,0). Three guesses within ~11 m of each other chain into a tie
    // (positions 1–3 → mean rank 2); a 4th ~100 m further is its own group
    // (rank 4). None are 5Ks.
    const subs = [
      mkSub(0, 0.0012, 't1'), // ~134 m
      mkSub(0, 0.0013, 't2'), // ~145 m
      mkSub(0, 0.0014, 't3'), // ~156 m
      mkSub(0, 0.0023, 'solo'), // ~256 m
    ];
    const by = Object.fromEntries(scoreRoundSubmissions(mkRound(0, 0), subs).map((s) => [s.discordId, s]));

    expect([by.t1, by.t2, by.t3].every((s) => s.place === 1 && s.isTie)).toBe(true);
    expect(by.solo.place).toBe(4);
    expect(by.solo.isTie).toBe(false);

    // Tied members get the average of their untied scores → identical totals.
    expect(by.t1.points.total).toBe(by.t2.points.total);
    expect(by.t1.points.total).toBe(by.t3.points.total);
    expect(by.t1.points.ranking).toBeCloseTo((5000 * (4 - 2)) / 3, 5); // mean rank 2 of 4
    expect(by.solo.points.ranking).toBe(0); // rank 4 of 4

    // Dense tiers: 1st group → 3000, 2nd → 2000.
    expect(by.t1.points.bonus).toBe(3000);
    expect(by.solo.points.bonus).toBe(2000);
    expect(Object.values(by).every((s) => !s.is5k)).toBe(true);
  });

  it('ties guesses within 40 m of each other and splits those beyond', () => {
    const subs = [
      mkSub(0, 0.001, 'a'), // ~111 m
      mkSub(0, 0.0013, 'b'), // ~145 m — 33 m from a → ties
      mkSub(0, 0.0018, 'c'), // ~200 m — 56 m from b → splits
    ];
    const by = Object.fromEntries(scoreRoundSubmissions(mkRound(0, 0), subs).map((s) => [s.discordId, s]));
    expect(by.a.place).toBe(1);
    expect(by.b.place).toBe(1);
    expect(by.a.isTie).toBe(true);
    expect(by.a.points.total).toBe(by.b.points.total); // averaged → identical
    expect(by.c.place).toBe(3);
    expect(by.c.isTie).toBe(false);
  });

  it('does not chain a tie across more than 40 m (no single-linkage mega-groups)', () => {
    // Four guesses ~33 m apart each: consecutive gaps are ≤40 m, but the span
    // p1→p4 is ~100 m. They must split into {p1,p2} and {p3,p4}, not one tie.
    const subs = [
      mkSub(0, 0.001, 'p1'), // ~111 m
      mkSub(0, 0.0013, 'p2'), // ~145 m
      mkSub(0, 0.0016, 'p3'), // ~178 m
      mkSub(0, 0.0019, 'p4'), // ~211 m
    ];
    const by = Object.fromEntries(scoreRoundSubmissions(mkRound(0, 0), subs).map((s) => [s.discordId, s]));
    expect(by.p1.place).toBe(1);
    expect(by.p2.place).toBe(1);
    expect(by.p3.place).toBe(3);
    expect(by.p4.place).toBe(3);
    expect(by.p1.points.total).toBe(by.p2.points.total);
    expect(by.p3.points.total).toBe(by.p4.points.total);
    expect(by.p1.points.total).not.toBe(by.p3.points.total); // different ties
  });
});

describe('field-size override', () => {
  it('returns the official size for known rounds, else the API count', () => {
    expect(officialFieldSize(1, 292, 313)).toBe(314);
    expect(officialFieldSize(1, 293, 304)).toBe(305);
    expect(officialFieldSize(1, 299, 290)).toBe(290); // no override
    expect(officialFieldSize(999, 1, 5)).toBe(5);
  });

  it('scores ranking against the overridden field size', () => {
    // game 1 round 292 → N forced to 314 even with only two subs present.
    const scored = scoreRoundSubmissions(mkRound2(292, 0, 0, 1), [
      mkSub(0, 1, 'first'), // ~111 km
      mkSub(0, 2, 'second'), // ~222 km
    ]);
    const by = Object.fromEntries(scored.map((s) => [s.discordId, s]));
    expect(by.first.points.ranking).toBeCloseTo(5000, 5); // rank 1
    expect(by.second.points.ranking).toBeCloseTo((5000 * (314 - 2)) / 313, 5); // rank 2 of 314
  });
});

describe('computeSeasonStandings', () => {
  it('aggregates points, stats and ranks across a season', () => {
    // R1 target (0,0): A bullseye, B ~56km, C ~111km.
    // R2 target (10,10): B bullseye, A ~55km.
    const rounds = [mkRound2(1, 0, 0), mkRound2(2, 10, 10)];
    const subsByRound = new Map<number, RawSubmission[]>([
      [1, [mkSub(0, 0, 'A'), mkSub(0, 0.5, 'B'), mkSub(0, 1, 'C')]],
      [2, [mkSub(10, 10, 'B'), mkSub(10, 10.5, 'A')]],
    ]);
    const names = new Map([
      ['A', 'Ada'],
      ['B', 'Bo'],
      ['C', 'Cy'],
    ]);

    const standings = computeSeasonStandings(rounds, subsByRound, names);
    const by = Object.fromEntries(standings.map((s) => [s.name, s]));

    // Each of A/B wins their bullseye round and is runner-up in the other.
    expect(by.Ada.wins).toBe(1);
    expect(by.Bo.wins).toBe(1);
    expect(by.Ada.fives).toBe(1);
    expect(by.Bo.fives).toBe(1);
    expect(by.Ada.podiums).toBe(2);
    expect(by.Ada.avgPlace).toBe(1.5);
    expect(by.Ada.roundsPlayed).toBe(2);

    // Cy played one round, finished 3rd, no win/5K.
    expect(by.Cy.wins).toBe(0);
    expect(by.Cy.fives).toBe(0);
    expect(by.Cy.avgPlace).toBe(3);
    expect(by.Cy.roundsPlayed).toBe(1);

    // A bullseye round (~15000) dwarfs a single mid-pack finish.
    expect(by.Ada.totalPoints).toBeGreaterThan(by.Cy.totalPoints);
    expect(by.Bo.totalPoints).toBeGreaterThan(by.Cy.totalPoints);
    expect(standings[0].rank).toBe(1);
    expect(standings[standings.length - 1].name).toBe('Cy');
  });

  it('falls back to the discord id when a name is unknown', () => {
    const rounds = [mkRound2(1, 0, 0)];
    const subsByRound = new Map([[1, [mkSub(0, 0, 'Z')]]]);
    const standings = computeSeasonStandings(rounds, subsByRound, new Map());
    expect(standings[0].name).toBe('Z');
  });
});
