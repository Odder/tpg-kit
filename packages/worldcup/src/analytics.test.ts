import { describe, it, expect } from 'vitest';
import { parseWorldCupCsv } from './api';
import { computeAnalytics, pairOdds, distancePercentileOf, normalCdf, normalQuantile, computeBribeTracker } from './analytics';

// Tiny 1-group tournament: Ace dominates, Mid is average, Dud has no data.
const CSV = `Date,Round,Group,Player 1,Player 2,Player 1 Score,Player 2 Score
6/11,Group,Group A,Ace,Mid,,
6/11,Group,Group A,Ace,Dud,,
6/11,Group,Group A,Mid,Dud,,
`;

const SEEDS = 8;
function row(value: number): Float64Array {
  return new Float64Array(SEEDS).fill(value);
}

function makeRows() {
  return new Map<string, Float64Array | null>([
    ['Ace', row(50)],
    ['Mid', row(500)],
    ['Dud', null],
  ]);
}

describe('computeAnalytics', () => {
  it('ranks strength by round-robin expected score', () => {
    const data = parseWorldCupCsv(CSV, 0);
    const a = computeAnalytics(data, makeRows(), SEEDS);

    // Ace beats both (1.0), Mid beats Dud only, Dud loses both.
    expect(a.strength[a.indexByName.get('Ace')!]).toBe(1);
    expect(a.strength[a.indexByName.get('Mid')!]).toBe(0.5);
    expect(a.strength[a.indexByName.get('Dud')!]).toBe(0);
    expect(a.seedByName.get('Ace')).toBe(1);
    expect(a.seedByName.get('Mid')).toBe(2);
    expect(a.seedByName.get('Dud')).toBe(3);
  });

  it('pairwise probabilities are complementary', () => {
    const data = parseWorldCupCsv(CSV, 0);
    const a = computeAnalytics(data, makeRows(), SEEDS);
    const odds = pairOdds(a, 'Ace', 'Mid')!;
    expect(odds.win + odds.draw + odds.loss).toBeCloseTo(1, 9);
    const reverse = pairOdds(a, 'Mid', 'Ace')!;
    expect(reverse.win).toBe(odds.loss);
    expect(reverse.draw).toBe(odds.draw);
  });

  it('group strength averages member strengths', () => {
    const data = parseWorldCupCsv(CSV, 0);
    const a = computeAnalytics(data, makeRows(), SEEDS);
    expect(a.groupStrengths).toHaveLength(1);
    expect(a.groupStrengths[0].avg).toBeCloseTo((1 + 0.5 + 0) / 3, 9);
    expect(a.groupStrengths[0].members[0].name).toBe('Ace');
  });

  it('tracks performance vs expectation and flags upsets', () => {
    // Mid beats Ace (a huge upset — model gives Mid 0%), Ace beats Dud.
    const playedCsv = CSV.replace('6/11,Group,Group A,Ace,Mid,,', '6/11,Group,Group A,Ace,Mid,900,20').replace(
      '6/11,Group,Group A,Ace,Dud,,',
      '6/11,Group,Group A,Ace,Dud,50,19000',
    );
    const data = parseWorldCupCsv(playedCsv, 0);
    const a = computeAnalytics(data, makeRows(), SEEDS);

    const ace = a.performance.get('Ace')!;
    expect(ace.played).toBe(2);
    expect(ace.points).toBe(3); // lost to Mid, beat Dud
    expect(ace.expPoints).toBeCloseTo(6, 9); // model expected two wins
    expect(ace.delta).toBeCloseTo(-3, 9);

    const mid = a.performance.get('Mid')!;
    expect(mid.points).toBe(3);
    expect(mid.expPoints).toBeCloseTo(0, 9);
    expect(mid.delta).toBeCloseTo(3, 9);

    expect(a.upsets).toHaveLength(1);
    expect(a.upsets[0].winner).toBe('Mid');
    expect(a.upsets[0].loser).toBe('Ace');
    expect(a.upsets[0].winnerProb).toBe(0);
  });

  it('a 5 km gap is a win, not a draw', () => {
    const playedCsv = CSV.replace('6/11,Group,Group A,Ace,Mid,,', '6/11,Group,Group A,Ace,Mid,100,105');
    const data = parseWorldCupCsv(playedCsv, 0);
    const a = computeAnalytics(data, makeRows(), SEEDS);
    expect(a.performance.get('Ace')!.points).toBe(3);
    expect(a.performance.get('Ace')!.wins).toBe(1);
    expect(a.performance.get('Mid')!.points).toBe(0);
  });

  it('an exact tie falls back to a shared point (theoretical)', () => {
    const playedCsv = CSV.replace('6/11,Group,Group A,Ace,Mid,,', '6/11,Group,Group A,Ace,Mid,100,100');
    const data = parseWorldCupCsv(playedCsv, 0);
    const a = computeAnalytics(data, makeRows(), SEEDS);
    expect(a.performance.get('Ace')!.points).toBe(1);
    expect(a.performance.get('Mid')!.points).toBe(1);
    expect(a.upsets).toHaveLength(0);
  });
});

describe('normal helpers', () => {
  it('Φ and Φ⁻¹ behave at known points', () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 6);
    expect(normalCdf(1.959964)).toBeCloseTo(0.975, 4);
    expect(normalCdf(-1.959964)).toBeCloseTo(0.025, 4);
    expect(normalQuantile(0.5)).toBeCloseTo(0, 6);
    expect(normalQuantile(0.975)).toBeCloseTo(1.959964, 3);
    expect(normalCdf(normalQuantile(0.123))).toBeCloseTo(0.123, 4);
  });
});

describe('performance z-score', () => {
  it('standardizes delta by the true per-match variance', () => {
    // Ace (50 km) beats Mid (500 km) with P(win)=1 → var 0 → no z movement.
    // Then make Mid beat Ace: delta −3 over var 0 → zScore stays 0 (deterministic
    // fixtures carry no variance), which keeps no-data blowouts from polluting form.
    const playedCsv = `Date,Round,Group,Player 1,Player 2,Player 1 Score,Player 2 Score
6/11,Group,Group A,Ace,Mid,900,20
`;
    const data = parseWorldCupCsv(playedCsv, 0);
    const rows = new Map<string, Float64Array | null>([
      ['Ace', new Float64Array(8).fill(50)],
      ['Mid', new Float64Array(8).fill(500)],
    ]);
    const a = computeAnalytics(data, rows, 8);
    const ace = a.performance.get('Ace')!;
    expect(ace.varPoints).toBeCloseTo(0, 9);
    expect(ace.zScore).toBe(0);
  });

  it('gives a positive z to a genuine overperformer', () => {
    // Two equal players (50/50 with no draws impossible — use distinct rows
    // where half the seeds favor each).
    const playedCsv = `Date,Round,Group,Player 1,Player 2,Player 1 Score,Player 2 Score
6/11,Group,Group A,P,Q,10,500
`;
    const data = parseWorldCupCsv(playedCsv, 0);
    const rowP = new Float64Array(8);
    const rowQ = new Float64Array(8);
    for (let i = 0; i < 8; i++) {
      rowP[i] = i < 4 ? 10 : 500; // wins half the seeds
      rowQ[i] = i < 4 ? 500 : 10;
    }
    const a = computeAnalytics(
      data,
      new Map([
        ['P', rowP],
        ['Q', rowQ],
      ]),
      8,
    );
    const p = a.performance.get('P')!;
    // E[pts] = 1.5, Var = 9·0.5 − 1.5² = 2.25, delta = 1.5 → z = 1.
    expect(p.expPoints).toBeCloseTo(1.5, 9);
    expect(p.zScore).toBeCloseTo(1, 9);
    expect(a.performance.get('Q')!.zScore).toBeCloseTo(-1, 9);
  });
});

describe('Bribe Tracker™', () => {
  it('pools Monte Carlo draw luck and form, with verdicts attached', () => {
    const data = parseWorldCupCsv(CSV, 0);
    const a = computeAnalytics(data, makeRows(), SEEDS);
    const luck = [
      { name: 'Ace', group: 'Group A', pct: 0.3 },
      { name: 'Mid', group: 'Group A', pct: 0.95 },
      { name: 'Dud', group: 'Group A', pct: 0.5 },
    ];
    const bribes = computeBribeTracker(a, luck);
    expect(bribes).toHaveLength(3);
    expect(bribes[0].name).toBe('Mid'); // luckiest, no form data → top suspicion
    expect(bribes[0].score).toBeGreaterThan(bribes[2].score);
    for (const b of bribes) {
      // Salted picks must always land inside the tier's pool.
      expect(typeof b.verdict).toBe('string');
      expect(b.verdict.length).toBeGreaterThan(0);
    }
    // Sorted descending.
    expect([...bribes].sort((x, y) => y.score - x.score)).toEqual(bribes);
  });

  it('shrinks form evidence when the sample is tiny', () => {
    // Same +2σ form, same neutral draw — but one player earned it over four
    // matches, the other over a single game. More matches → more suspicion.
    const perf = (name: string, played: number) => ({
      name,
      played,
      wins: played,
      draws: 0,
      losses: 0,
      points: played * 3,
      expPoints: played * 1.5,
      delta: played * 1.5,
      varPoints: 1,
      zScore: 2,
    });
    const fake = {
      performance: new Map([
        ['OneGame', perf('OneGame', 1)],
        ['FourGames', perf('FourGames', 4)],
      ]),
    } as unknown as Parameters<typeof computeBribeTracker>[0];
    const bribes = computeBribeTracker(fake, [
      { name: 'OneGame', group: 'Group A', pct: 0.5 },
      { name: 'FourGames', group: 'Group B', pct: 0.5 },
    ]);
    const one = bribes.find((b) => b.name === 'OneGame')!;
    const four = bribes.find((b) => b.name === 'FourGames')!;
    expect(four.score).toBeGreaterThan(one.score);
    expect(one.score).toBeGreaterThan(0.5); // still counts, just toned down
    // Meter is the centered dial: positive for both, larger with more games.
    expect(one.meter).toBeGreaterThan(0);
    expect(four.meter).toBeGreaterThan(one.meter);
    expect(four.meter).toBeLessThanOrEqual(100);
  });

  it('meter is centered: neutral evidence sits at 0', () => {
    const fake = {
      performance: new Map(),
    } as unknown as Parameters<typeof computeBribeTracker>[0];
    const bribes = computeBribeTracker(fake, [{ name: 'Average', group: 'Group A', pct: 0.5 }]);
    expect(bribes[0].meter).toBeCloseTo(0, 6);
    expect(bribes[0].verdict.length).toBeGreaterThan(0);
  });

  it('extreme percentiles are clamped, never ±∞', () => {
    const data = parseWorldCupCsv(CSV, 0);
    const a = computeAnalytics(data, makeRows(), SEEDS);
    const bribes = computeBribeTracker(a, [
      { name: 'Ace', group: 'Group A', pct: 0 },
      { name: 'Mid', group: 'Group A', pct: 1 },
    ]);
    for (const b of bribes) {
      expect(Number.isFinite(b.score)).toBe(true);
      expect(b.score).toBeGreaterThan(0);
      expect(b.score).toBeLessThan(1);
    }
  });
});

describe('distancePercentileOf', () => {
  it('returns the fraction of seeds strictly better than the value', () => {
    const row = Float64Array.from([10, 20, 30, 40]);
    expect(distancePercentileOf(row, 5)).toBe(0); // dream day
    expect(distancePercentileOf(row, 25)).toBe(0.5);
    expect(distancePercentileOf(row, 100)).toBe(1); // nightmare
  });
});
