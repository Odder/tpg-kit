import { describe, it, expect } from 'vitest';
import {
  BASIS_RULE,
  conditionPhrase,
  explainerFor,
  EXTRA_RULE,
  finePrint,
  fmtKm,
  FORMAT_RULE,
  FORMAT_SHORT,
  MEASURE_RULE,
  ordinal,
  roundList,
  sampleContext,
  scoreEquation,
  TARGET_RULE,
  TEAM_RULE,
  TERM_EXPLAINERS,
  termName,
  TIE_RULE,
  tieRule,
  VARIABLE_MEANING,
  type ExplainEnv,
} from './scoring-explain';
import { fiveKLabel } from './five-k';
import { DEFAULT_FORMULA, FORMULA_PRESETS, makeTerm, SCORE_VARIABLES } from './formula';
import type { ScoreTerm, ScoreTermKind } from './types';

const ENV: ExplainEnv = { furthest: false, lowerWins: false, fieldSize: 6, exampleKm: 340 };

/** Every kind the formula editor can add (makeTerm is exhaustive over the union). */
const KINDS = Object.keys(TERM_EXPLAINERS) as ScoreTermKind[];

function words(...parts: (string | null)[]): string {
  return parts.filter(Boolean).join(' ');
}

describe('every rule a host can build has plain English', () => {
  it.each(KINDS)('%s: a name, a rule, and a why line — no gaps', (kind) => {
    const term = makeTerm(kind, 't1');
    const ex = explainerFor(term);
    const ctx = sampleContext(340, 4, 6, ENV);
    const text = words(
      termName(term),
      ex.rule(term, ENV),
      ex.rule(term, { ...ENV, furthest: true, lowerWins: true }),
      ex.example(term, ENV),
      ex.why(term, { distanceKm: 340, rank: 4, count: 6, points: 1234, mark: 1, before: 5000, ctx }, ENV),
      ex.why(term, { distanceKm: 340, rank: 4, count: 6, points: 0, ctx }, ENV),
    );
    expect(text.length).toBeGreaterThan(20);
    expect(text).not.toMatch(/undefined|NaN|null|\[object/);
  });

  it('covers every term kind the type allows', () => {
    // A new ScoreTermKind fails to compile until TERM_EXPLAINERS has it; this
    // pins that makeTerm and the registry agree on the list.
    const made = KINDS.map((k) => makeTerm(k, 'x').kind);
    expect(made).toEqual(KINDS);
  });

  it('every score variable a custom formula can use has a meaning', () => {
    for (const v of SCORE_VARIABLES) expect(VARIABLE_MEANING[v.key]).toBeTruthy();
  });

  it('every built-in preset reads cleanly', () => {
    for (const preset of FORMULA_PRESETS) {
      for (const term of preset.formula.terms) {
        expect(explainerFor(term).rule(term, ENV)).not.toMatch(/undefined|NaN/);
      }
    }
  });
});

describe('Main TPG in words', () => {
  const [dist, rank, bonus] = DEFAULT_FORMULA.terms as [ScoreTerm, ScoreTerm, ScoreTerm];

  it('distance: the cost per 1,000 km', () => {
    expect(explainerFor(dist).rule(dist, ENV)).toBe(
      'A perfect hit gets 5,000. Every 1,000 km away costs 250, down to 0 at 20,000 km, about the other side of the world.',
    );
    expect(explainerFor(dist).example(dist, ENV)).toBe('340 km away → 4,915');
  });

  it("place: evenly spaced, and the worked example uses the board's round size", () => {
    expect(explainerFor(rank).rule(rank, ENV)).toContain('spaced evenly');
    expect(explainerFor(rank).example(rank, ENV)).toBe('4th of 6 → 2,000');
  });

  it('bonus: the cascade conditions, and which one a submission got', () => {
    if (bonus.kind !== 'when') throw new Error('expected a When term');
    expect(bonus.branches.map((b) => conditionPhrase(b.conditions[0]))).toEqual(['within 100 m of the target', '1st place', '2nd place', '3rd place']);
    const why = (km: number, place: number, points: number) =>
      explainerFor(bonus).why(bonus, { distanceKm: km, rank: place, count: 6, points, ctx: sampleContext(km, place, 6, ENV) }, ENV);
    expect(why(0.05, 1, 5000)).toBe('Within 100 m of the target');
    expect(why(12, 2, 2000)).toBe('2nd place');
    expect(why(340, 4, 0)).toBe('None of these');
  });

  it('the round score as an equation: the rules, joined', () => {
    expect(scoreEquation(DEFAULT_FORMULA.terms)).toEqual([
      { kind: 'term', index: 0 },
      { kind: 'op', text: '+' },
      { kind: 'term', index: 1 },
      { kind: 'op', text: '+' },
      { kind: 'term', index: 2 },
    ]);
  });
});

describe("in the reader's unit", () => {
  const MILES = { ...ENV, unit: 'miles' as const };
  const dist: ScoreTerm = { id: 'd', kind: 'distance', enabled: true, maxPoints: 5000, zeroKm: 20000 };
  const within = (right: number, unit?: 'km' | 'm' | 'mi' | 'ft') => ({ left: 'distance', op: '<=', right, ...(unit ? { unit } : {}) }) as const;

  it('a distance rule counts in round steps of that unit', () => {
    const ex = explainerFor(dist);
    expect(ex.rule(dist, ENV)).toBe('A perfect hit gets 5,000. Every 1,000 km away costs 250, down to 0 at 20,000 km, about the other side of the world.');
    expect(ex.rule(dist, MILES)).toBe('A perfect hit gets 5,000. Every 1,000 mi away costs 402.34, down to 0 at 12,427 mi, about the other side of the world.');
    expect(ex.why(dist, { distanceKm: 340, rank: 4, count: 6, points: 1, ctx: sampleContext(340, 4, 6, ENV) }, MILES)).toBe('211 mi away');
  });

  it('a limit the host typed stays as typed for a reader of the same kind of unit, and is converted for another', () => {
    expect(conditionPhrase(within(100, 'm'), 'km')).toBe('within 100 m of the target');
    expect(conditionPhrase(within(100, 'm'), 'miles')).toBe('within 328 ft of the target');
    expect(conditionPhrase(within(100), 'miles')).toBe('within 62.14 mi of the target');
    expect(conditionPhrase(within(500, 'mi'), 'miles')).toBe('within 500 mi of the target');
    expect(conditionPhrase(within(500, 'mi'), 'km')).toBe('within 804.67 km of the target');
    // With no reader's unit, as typed.
    expect(conditionPhrase(within(500, 'mi'))).toBe('within 500 mi of the target');
  });

  it('the ties, the 5K and a short distance', () => {
    expect(tieRule({ mode: 'standard', tolerance: 50, unit: 'm' }, 'miles')).toContain('within 164 ft of each other');
    expect(EXTRA_RULE.fiveK(100, 'miles')).toBe('A 5K is a submission within 328 ft of the target.');
    expect([fiveKLabel(undefined, 'miles'), fiveKLabel(5000, 'miles'), fiveKLabel(100, 'smoots')]).toEqual(['328 ft', '3.11 mi', '58.8 smoots']);
    expect([fmtKm(0.042, 'miles'), fmtKm(3.4, 'miles'), fmtKm(1250, 'miles'), fmtKm(1, 'smoots')]).toEqual(['138 ft', '2.1 mi', '777 mi', '588 smoots']);
  });
});

describe('the score equation', () => {
  const dist: ScoreTerm = { id: 'd', kind: 'distance', enabled: true, maxPoints: 5000, zeroKm: 20000 };
  const rank: ScoreTerm = { id: 'r', kind: 'rank', enabled: true, maxPoints: 5000 };
  const times: ScoreTerm = { id: 'x', kind: 'review', enabled: true, control: 'mark', op: 'multiply', amount: 1.5 };
  const late: ScoreTerm = { id: 'c', kind: 'constant', enabled: true, value: -100 };
  const text = (terms: ScoreTerm[]) =>
    scoreEquation(terms)
      .map((t) => (t.kind === 'term' ? terms[t.index].id : t.text))
      .join(' ');

  it('brackets what a multiplier scales', () => {
    expect(text([dist, rank, times])).toBe('( d + r ) × x');
    expect(text([dist, times])).toBe('d × x');
    expect(text([dist, times, rank])).toBe('d × x + r');
  });

  it('subtracts a flat penalty', () => {
    expect(text([dist, late])).toBe('d − c');
  });
});

describe('the fine print', () => {
  const base = {
    scorer: 'closest' as const,
    ties: { mode: 'standard' as const, tolerance: 0, unit: 'km' as const },
    teamMode: 'individual' as const,
    lowerWins: false,
    format: { mode: 'standard' as const },
    targetModes: ['point' as const],
    multiTarget: false,
    manualOut: false,
    fiveKMeters: 100,
  };

  it('a one-liner for each setting, with the detail behind it', () => {
    const items = finePrint(base);
    expect(items.map((i) => i.short)).toEqual([
      'Closest wins',
      'Measured straight to the target',
      'Ties share a place',
      'Highest season total wins',
      '5K = within 100 m',
    ]);
    for (const i of items) expect(i.text.length).toBeGreaterThan(i.short.length);
  });

  it('adds what only some competitions have', () => {
    const keys = finePrint({
      ...base,
      teamMode: 'all',
      format: { mode: 'gauntlet', eliminateCount: 3 },
      targetModes: ['point', 'line'],
      multiTarget: true,
      manualOut: true,
    }).map((i) => i.key);
    expect(keys).toEqual(['measure', 'target', 'ties', 'team', 'season', 'immunity', 'manualOut', 'fiveK']);
    expect(FORMAT_SHORT.gauntlet({ mode: 'gauntlet', eliminateCount: 3 }, false)).toBe('Worst 3 out each round');
  });
});

describe('settings vocabularies', () => {
  it('have words for every value', () => {
    for (const r of Object.values(MEASURE_RULE)) expect(r.text).toBeTruthy();
    for (const r of Object.values(TARGET_RULE)) expect(r).toBeTruthy();
    for (const r of Object.values(TIE_RULE)) expect(r.text).toBeTruthy();
    expect(Object.keys(TEAM_RULE)).toEqual(['individual', 'all', 'any']);
    for (const b of Object.values(BASIS_RULE)) expect(b(3)).toBeTruthy();
    for (const f of Object.values(FORMAT_RULE)) expect(f({ mode: 'standard' }, false)).toBeTruthy();
  });

  it('spells out a gauntlet cut', () => {
    expect(FORMAT_RULE.gauntlet({ mode: 'gauntlet', eliminateCount: 2, basis: 'rollingAvg', window: 3 }, false)).toBe(
      'After each round the worst 2 are eliminated, judged on their average points over the last 3 rounds. Not submitting counts as the worst result, and the last one standing wins.',
    );
  });

  it('adds a tie tolerance', () => {
    expect(tieRule({ mode: 'standard', tolerance: 50, unit: 'm' })).toContain('within 50 m of each other count as equal');
  });

  it('small helpers', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 101].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '101st']);
    expect(roundList([3, 1, 2, 5])).toBe('Rounds 1–3, 5');
    expect(roundList([4])).toBe('Round 4');
  });
});
