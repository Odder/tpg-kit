import { describe, it, expect } from 'vitest';
import { evaluateFormula, expressionError, migrateRulesToFormula, FORMULA_PRESETS, type ScoreContext } from './formula';
import type { Formula, ScoringRule } from './types';

function ctx(over: Partial<ScoreContext> = {}): ScoreContext {
  return { distance: 0, rank: 1, count: 5, lat: 0, lng: 0, isLand: 1, furthest: false, ...over };
}

const preset = (id: string): Formula => FORMULA_PRESETS.find((p) => p.id === id)!.formula;

describe('expression evaluator (via custom term)', () => {
  const evalExpr = (expr: string, c: Partial<ScoreContext> = {}) =>
    evaluateFormula({ terms: [{ id: 't', kind: 'custom', enabled: true, expr }] }, ctx(c)).total;

  it('does arithmetic with correct precedence', () => {
    expect(evalExpr('2 + 3 * 4')).toBe(14);
    expect(evalExpr('(2 + 3) * 4')).toBe(20);
    expect(evalExpr('2 ^ 3 ^ 2')).toBe(512); // right-associative
    expect(evalExpr('-5 + 2')).toBe(-3);
  });

  it('supports functions', () => {
    expect(evalExpr('clamp(0, 100, 250)')).toBe(100);
    expect(evalExpr('clamp(0, 100, -5)')).toBe(0);
    expect(evalExpr('max(1, 9, 4)')).toBe(9);
    expect(evalExpr('round(sqrt(2) * 100)')).toBe(141);
    expect(evalExpr('if(distance < 1, 5000, 0)', { distance: 0.5 })).toBe(5000);
  });

  it('resolves variables and comparisons', () => {
    expect(evalExpr('rank == 1', { rank: 1 })).toBe(1);
    expect(evalExpr('rank == 1', { rank: 2 })).toBe(0);
    expect(evalExpr('distance <= 0.1 && isLand == 1', { distance: 0.05 })).toBe(1);
  });

  it('reports an unknown variable as a per-term error, scoring 0', () => {
    const r = evaluateFormula({ terms: [{ id: 't', kind: 'custom', enabled: true, expr: 'elevation * 2' }] }, ctx());
    expect(r.total).toBe(0);
    expect(r.errors[0]).toContain('unknown variable "elevation"');
  });

  it('flags syntax errors', () => {
    expect(expressionError('2 +')).toBeTruthy();
    expect(expressionError('clamp(0, 1')).toBeTruthy();
    expect(expressionError('clamp(0, 1, distance)')).toBeNull();
  });
});

describe('term types', () => {
  it('distance curve: full at 0, zero at zeroKm, clamped, flips for furthest', () => {
    const f: Formula = { terms: [{ id: 'd', kind: 'distance', enabled: true, maxPoints: 5000, zeroKm: 5000 }] };
    expect(evaluateFormula(f, ctx({ distance: 0 })).total).toBe(5000);
    expect(evaluateFormula(f, ctx({ distance: 2500 })).total).toBe(2500);
    expect(evaluateFormula(f, ctx({ distance: 9000 })).total).toBe(0); // clamped
    expect(evaluateFormula(f, ctx({ distance: 1000, furthest: true })).total).toBe(1000);
  });

  it('rank curve: max for 1st, 0 for last', () => {
    const f: Formula = { terms: [{ id: 'r', kind: 'rank', enabled: true, maxPoints: 5000 }] };
    expect(evaluateFormula(f, ctx({ rank: 1, count: 5 })).total).toBe(5000);
    expect(evaluateFormula(f, ctx({ rank: 3, count: 5 })).total).toBe(2500);
    expect(evaluateFormula(f, ctx({ rank: 5, count: 5 })).total).toBe(0);
  });

  it('rankValue = finishing place', () => {
    const f: Formula = { terms: [{ id: 'g', kind: 'rankValue', enabled: true }] };
    expect(evaluateFormula(f, ctx({ rank: 4 })).total).toBe(4);
  });

  it('skips disabled terms', () => {
    const f: Formula = { terms: [{ id: 'c', kind: 'constant', enabled: false, value: 999 }] };
    expect(evaluateFormula(f, ctx()).total).toBe(0);
  });
});

describe('curve shapes', () => {
  const distAt = (shape: 'linear' | 'squared' | 'rooted' | 'log', distance: number): number => {
    const f: Formula = { terms: [{ id: 'd', kind: 'distance', enabled: true, maxPoints: 1000, zeroKm: 1000, shape }] };
    return evaluateFormula(f, ctx({ distance })).total;
  };

  it('shapes the distance fraction (frac 0.5 at 500 km of 1000)', () => {
    expect(distAt('linear', 500)).toBe(500);
    expect(distAt('squared', 500)).toBe(250); // 0.5² · 1000
    expect(distAt('rooted', 500)).toBe(707); // √0.5 · 1000
    expect(distAt('log', 500)).toBe(620); // log1p(0.5·(e-1)) · 1000
  });

  it('endpoints are unaffected by shape', () => {
    expect(distAt('squared', 0)).toBe(1000);
    expect(distAt('rooted', 1000)).toBe(0);
  });
});

describe('review terms (hand-applied in Review)', () => {
  const base: Formula['terms'][number] = { id: 'd', kind: 'distance', enabled: true, maxPoints: 5000, zeroKm: 5000 };

  it('mark + add: applies the term amount only when marked', () => {
    const f: Formula = { terms: [base, { id: 'rv', kind: 'review', enabled: true, control: 'mark', op: 'add', amount: 500 }] };
    expect(evaluateFormula(f, ctx({ distance: 2500 })).total).toBe(2500);
    const marked = evaluateFormula(f, ctx({ distance: 2500, marks: { rv: 1 } }));
    expect(marked.total).toBe(3000);
    expect(marked.breakdown.find((b) => b.id === 'rv')!.points).toBe(500);
  });

  it('mark + multiply: scales everything above it; breakdown records the delta', () => {
    const f: Formula = { terms: [base, { id: 'rv', kind: 'review', enabled: true, control: 'mark', op: 'multiply', amount: 2 }] };
    expect(evaluateFormula(f, ctx({ distance: 2500 })).total).toBe(2500);
    const marked = evaluateFormula(f, ctx({ distance: 2500, marks: { rv: 1 } }));
    expect(marked.total).toBe(5000);
    expect(marked.breakdown.find((b) => b.id === 'rv')!.points).toBe(2500);
    // The breakdown still sums to the total.
    expect(marked.breakdown.reduce((s, b) => s + b.points, 0)).toBe(marked.total);
  });

  it('amount + add: the typed value lands as-is (negatives = penalty)', () => {
    const f: Formula = { terms: [base, { id: 'rv', kind: 'review', enabled: true, control: 'amount', op: 'add' }] };
    expect(evaluateFormula(f, ctx({ distance: 2500, marks: { rv: 750 } })).total).toBe(3250);
    expect(evaluateFormula(f, ctx({ distance: 2500, marks: { rv: -1000 } })).total).toBe(1500);
    expect(evaluateFormula(f, ctx({ distance: 2500 })).total).toBe(2500);
  });

  it('amount + multiply: the typed value scales; absent = ×1', () => {
    const f: Formula = { terms: [base, { id: 'rv', kind: 'review', enabled: true, control: 'amount', op: 'multiply' }] };
    expect(evaluateFormula(f, ctx({ distance: 2500, marks: { rv: 1.5 } })).total).toBe(3750);
    expect(evaluateFormula(f, ctx({ distance: 2500 })).total).toBe(2500);
  });

  it('a multiplier only scales terms ABOVE it', () => {
    const f: Formula = {
      terms: [
        base,
        { id: 'rv', kind: 'review', enabled: true, control: 'mark', op: 'multiply', amount: 2 },
        { id: 'flat', kind: 'constant', enabled: true, value: 100 },
      ],
    };
    expect(evaluateFormula(f, ctx({ distance: 2500, marks: { rv: 1 } })).total).toBe(5000 + 100);
  });
});

describe('example 1 — distance + rank + bullseye override', () => {
  const formula = preset('main');

  it('podium bonus by place when not within 100 m', () => {
    // rank 1, 2000 km of 20000 → dist 4500, rank 5000, podium 3000
    const r = evaluateFormula(formula, ctx({ distance: 2000, rank: 1, count: 5 }));
    expect(r.breakdown.find((b) => b.label === 'Bonus')!.points).toBe(3000);
    expect(r.total).toBe(4500 + 5000 + 3000);
  });

  it('within 100 m overrides the podium bonus (first match wins)', () => {
    // 50 m, also 1st place: bonus is 5000 (the bullseye), NOT 5000 + 3000.
    const r = evaluateFormula(formula, ctx({ distance: 0.05, rank: 1, count: 5 }));
    expect(r.breakdown.find((b) => b.label === 'Bonus')!.points).toBe(5000);
  });

  it('non-podium, non-bullseye gets the otherwise value (0)', () => {
    const r = evaluateFormula(formula, ctx({ distance: 2000, rank: 4, count: 5 }));
    expect(r.breakdown.find((b) => b.label === 'Bonus')!.points).toBe(0);
  });
});

describe('example 4 — distance + custom expression term', () => {
  it('evaluates a sqrt-ratio bonus when its variables exist', () => {
    // Stand in for elevation with lat/lng so it runs in the sandbox today.
    const f: Formula = {
      terms: [
        { id: 'd', kind: 'distance', enabled: true, maxPoints: 5000, zeroKm: 5000 },
        { id: 'c', kind: 'custom', enabled: true, expr: 'clamp(0, 3000, 3000 * sqrt(abs(lat)) / sqrt(90))' },
      ],
    };
    const r = evaluateFormula(f, ctx({ distance: 0, lat: 45 }));
    expect(r.total).toBe(5000 + Math.round((3000 * Math.sqrt(45)) / Math.sqrt(90)));
  });
});

describe('migrateRulesToFormula', () => {
  it('maps legacy rules to terms, preserving behaviour', () => {
    const rules: ScoringRule[] = [
      { id: 'dist', enabled: true, type: 'linearDistance', maxPoints: 5000, zeroAtKm: 5000 },
      { id: 'rank', enabled: true, type: 'linearRank', maxPoints: 5000 },
      { id: 'podium', enabled: true, type: 'placementBonus', bonuses: [3000, 2000, 1000] },
      { id: 'bull', enabled: false, type: 'thresholdBonus', points: 15000, withinKm: 0.1 },
      { id: 'show', enabled: true, type: 'participation', points: 500 },
    ];
    const f = migrateRulesToFormula(rules);
    const kinds = f.terms.map((t) => t.kind);
    expect(kinds).toEqual(['distance', 'rank', 'when', 'when', 'constant']);
    // 1st place, 1000 km: dist 4000 + rank 5000 + podium 3000 + (bullseye disabled) + 500
    const r = evaluateFormula(f, ctx({ distance: 1000, rank: 1, count: 5 }));
    expect(r.total).toBe(4000 + 5000 + 3000 + 500);
  });
});
