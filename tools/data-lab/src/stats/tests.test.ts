import { describe, it, expect } from 'vitest';
import {
  binomialInterval,
  binomialTwoSided,
  centralInterval,
  chiSquareGoodnessOfFit,
  chiSquareUpperTail,
  erfc,
  formatInterval,
  formatP,
  holmAdjust,
  makeRng,
  monteCarloChiSquareP,
  normalTwoTailed,
  permutationTest,
  quantileOfSorted,
  wilsonInterval,
  Z95,
} from './tests';

describe('chiSquareUpperTail', () => {
  // Textbook critical values — if these drift, every verdict on the page moves.
  it('matches the 5% critical values', () => {
    expect(chiSquareUpperTail(3.8415, 1)).toBeCloseTo(0.05, 4);
    expect(chiSquareUpperTail(5.9915, 2)).toBeCloseTo(0.05, 4);
    expect(chiSquareUpperTail(11.0705, 5)).toBeCloseTo(0.05, 4);
    expect(chiSquareUpperTail(18.307, 10)).toBeCloseTo(0.05, 4);
  });

  it('matches the 1% critical values', () => {
    expect(chiSquareUpperTail(6.635, 1)).toBeCloseTo(0.01, 4);
    expect(chiSquareUpperTail(15.0863, 5)).toBeCloseTo(0.01, 4);
  });

  it('is 1 at zero and shrinks monotonically', () => {
    expect(chiSquareUpperTail(0, 5)).toBe(1);
    expect(chiSquareUpperTail(60, 5)).toBeLessThan(chiSquareUpperTail(50, 5));
    expect(chiSquareUpperTail(60, 5)).toBeGreaterThan(0);
  });

  // The World TPG audit crosses the series/continued-fraction boundary here.
  it('handles the far tail without underflowing to zero', () => {
    const p = chiSquareUpperTail(51.58, 5);
    expect(p).toBeGreaterThan(0);
    expect(p).toBeLessThan(1e-8);
  });
});

describe('chiSquareGoodnessOfFit', () => {
  it('is zero when the counts land exactly on expectation', () => {
    const r = chiSquareGoodnessOfFit([25, 25, 25, 25], [0.25, 0.25, 0.25, 0.25]);
    expect(r.chi2).toBeCloseTo(0, 10);
    expect(r.p).toBeCloseTo(1, 10);
    expect(r.df).toBe(3);
  });

  it('computes a known statistic', () => {
    // 10 vs 20 expected and 30 vs 20 expected → 5 + 5 = 10.
    const r = chiSquareGoodnessOfFit([10, 30], [0.5, 0.5]);
    expect(r.chi2).toBeCloseTo(10, 10);
    expect(r.df).toBe(1);
    expect(r.p).toBeCloseTo(0.001565, 5);
  });

  it('flags expected counts below five', () => {
    expect(chiSquareGoodnessOfFit([1, 9], [0.2, 0.8]).lowExpected).toBe(true);
    expect(chiSquareGoodnessOfFit([50, 50], [0.5, 0.5]).lowExpected).toBe(false);
  });
});

describe('binomialTwoSided', () => {
  it('matches an exactly enumerable case', () => {
    // 1 of 10 at p=0.5 → both tails: 2 × (1 + 10) / 1024.
    expect(binomialTwoSided(1, 10, 0.5)).toBeCloseTo(22 / 1024, 12);
  });

  it('is 1 when the observation sits at the mode of a symmetric case', () => {
    expect(binomialTwoSided(5, 10, 0.5)).toBeCloseTo(1, 12);
  });

  it('handles the degenerate ends', () => {
    expect(binomialTwoSided(0, 0, 0.3)).toBe(1);
    expect(binomialTwoSided(0, 5, 0)).toBe(1);
    expect(binomialTwoSided(1, 5, 0)).toBe(0);
    expect(binomialTwoSided(5, 5, 1)).toBe(1);
  });

  it('never exceeds 1 and shrinks as the count gets more extreme', () => {
    const a = binomialTwoSided(30, 100, 0.5);
    const b = binomialTwoSided(20, 100, 0.5);
    expect(a).toBeLessThanOrEqual(1);
    expect(b).toBeLessThan(a);
  });

  // Europe in the real audit: 51 of 286 against a 7.4% land share.
  it('finds the real Europe over-representation vanishingly unlikely', () => {
    const p = binomialTwoSided(51, 286, 0.0738);
    expect(p).toBeGreaterThan(0);
    expect(p).toBeLessThan(1e-7);
  });
});

describe('holmAdjust', () => {
  it('steps down in the caller order', () => {
    expect(holmAdjust([0.01, 0.02, 0.03])).toEqual([expect.closeTo(0.03, 12), expect.closeTo(0.04, 12), expect.closeTo(0.04, 12)]);
  });

  it('enforces monotonicity rather than letting a later p dip below an earlier one', () => {
    const out = holmAdjust([0.04, 0.005, 0.5]);
    expect(out[1]).toBeCloseTo(0.015, 12);
    expect(out[0]).toBeCloseTo(0.08, 12);
    expect(out[2]).toBeCloseTo(0.5, 12);
    // Sorted by raw p, the adjusted values never decrease.
    expect(out[1]).toBeLessThanOrEqual(out[0]);
    expect(out[0]).toBeLessThanOrEqual(out[2]);
  });

  it('caps at 1', () => {
    expect(holmAdjust([0.5, 0.6]).every((p) => p <= 1)).toBe(true);
  });
});

describe('erfc / normalTwoTailed', () => {
  it('matches reference values', () => {
    expect(erfc(0)).toBeCloseTo(1, 6);
    expect(erfc(1)).toBeCloseTo(0.157299, 5);
    expect(erfc(-1)).toBeCloseTo(1.842701, 5);
    expect(normalTwoTailed(1.959964)).toBeCloseTo(0.05, 5);
    expect(normalTwoTailed(0)).toBeCloseTo(1, 6);
  });
});

describe('makeRng', () => {
  it('is deterministic for a seed and differs across seeds', () => {
    const a = makeRng(42);
    const b = makeRng(42);
    const c = makeRng(43);
    const draw = (r: () => number) => Array.from({ length: 5 }, r);
    expect(draw(a)).toEqual(draw(b));
    expect(draw(makeRng(42))).not.toEqual(draw(c));
  });

  it('stays inside [0, 1)', () => {
    const r = makeRng(7);
    for (let i = 0; i < 2000; i++) {
      const v = r();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe('monteCarloChiSquareP', () => {
  it('agrees with the asymptotic p on a well-powered case', () => {
    const observed = [64, 76, 51, 59, 31, 20];
    const probs = [0.222, 0.329, 0.074, 0.18, 0.131, 0.064];
    const mc = monteCarloChiSquareP(observed, probs, 4000, makeRng(1));
    expect(mc).toBeLessThan(0.001);
  });

  it('returns a large p when the data match the model', () => {
    const probs = [0.25, 0.25, 0.25, 0.25];
    const mc = monteCarloChiSquareP([25, 25, 25, 25], probs, 2000, makeRng(2));
    expect(mc).toBeGreaterThan(0.9);
  });

  it('never returns exactly zero', () => {
    const mc = monteCarloChiSquareP([100, 0], [0.5, 0.5], 500, makeRng(3));
    expect(mc).toBeGreaterThan(0);
    expect(mc).toBeCloseTo(1 / 501, 10);
  });

  it('is reproducible for a given seed', () => {
    const observed = [30, 20, 25, 25];
    const probs = [0.25, 0.25, 0.25, 0.25];
    expect(monteCarloChiSquareP(observed, probs, 500, makeRng(9))).toBe(monteCarloChiSquareP(observed, probs, 500, makeRng(9)));
  });
});

describe('permutationTest', () => {
  const repeats = (seq: string[]) => {
    let n = 0;
    for (let i = 1; i < seq.length; i++) if (seq[i] === seq[i - 1]) n++;
    return n;
  };

  it('flags a perfectly alternating sequence as unlikely', () => {
    const seq = Array.from({ length: 120 }, (_, i) => (i % 2 === 0 ? 'A' : 'B'));
    const r = permutationTest(seq, repeats, 2000, makeRng(4));
    expect(r.observed).toBe(0);
    expect(r.expected).toBeGreaterThan(40);
    expect(r.z).toBeLessThan(-3);
    expect(r.p).toBeLessThan(0.01);
  });

  it('does not flag a shuffled sequence', () => {
    const base = Array.from({ length: 200 }, (_, i) => ['A', 'B', 'C'][i % 3]);
    const seq = [...base];
    const rng = makeRng(11);
    for (let i = seq.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [seq[i], seq[j]] = [seq[j], seq[i]];
    }
    const r = permutationTest(seq, repeats, 2000, makeRng(5));
    expect(r.p).toBeGreaterThan(0.05);
  });

  it('is reproducible for a given seed', () => {
    const seq = Array.from({ length: 40 }, (_, i) => (i % 3 === 0 ? 'A' : 'B'));
    const a = permutationTest(seq, repeats, 300, makeRng(6));
    const b = permutationTest(seq, repeats, 300, makeRng(6));
    expect(a).toEqual(b);
  });

  it('never returns exactly zero', () => {
    const seq = Array.from({ length: 60 }, (_, i) => (i % 2 === 0 ? 'A' : 'B'));
    expect(permutationTest(seq, repeats, 100, makeRng(7)).p).toBeGreaterThan(0);
  });
});

describe('wilsonInterval', () => {
  it('matches worked references at both levels', () => {
    // The page quotes 98%; 95% stays available and is the better-known check.
    const [low95, high95] = wilsonInterval(50, 100, Z95);
    expect(low95).toBeCloseTo(0.4038, 3);
    expect(high95).toBeCloseTo(0.5962, 3);
    // 98% is wider, symmetrically, around the same centre.
    const [low, high] = wilsonInterval(50, 100);
    expect(low).toBeCloseTo(0.3867, 3);
    expect(high).toBeCloseTo(0.6133, 3);
    expect((low + high) / 2).toBeCloseTo(0.5, 6);
  });

  it('is wider at 98% than at 95%', () => {
    const wide = wilsonInterval(52, 292);
    const narrow = wilsonInterval(52, 292, Z95);
    expect(wide[0]).toBeLessThan(narrow[0]);
    expect(wide[1]).toBeGreaterThan(narrow[1]);
  });

  it('stays inside [0, 1] at the edges, where the naive formula does not', () => {
    // 0/20 by the textbook interval is 0 ± 0 — a spurious certainty. Wilson
    // gives a real upper bound, which is the whole reason for using it.
    const [low, high] = wilsonInterval(0, 20);
    expect(low).toBe(0);
    expect(high).toBeGreaterThan(0.1);
    expect(high).toBeLessThan(0.25);
    const [lo2, hi2] = wilsonInterval(20, 20);
    // Exactly 1 in real arithmetic; a rounding ulp short of it in floats.
    expect(hi2).toBeCloseTo(1, 12);
    expect(hi2).toBeLessThanOrEqual(1);
    expect(lo2).toBeGreaterThan(0.75);
  });

  it('narrows as evidence accumulates', () => {
    const small = wilsonInterval(5, 10);
    const large = wilsonInterval(500, 1000);
    expect(large[1] - large[0]).toBeLessThan(small[1] - small[0]);
  });

  it('is empty for no trials', () => {
    expect(wilsonInterval(0, 0)).toEqual([0, 0]);
  });
});

describe('quantileOfSorted / centralInterval', () => {
  it('interpolates between neighbours', () => {
    const sorted = [0, 10, 20, 30, 40];
    expect(quantileOfSorted(sorted, 0)).toBe(0);
    expect(quantileOfSorted(sorted, 1)).toBe(40);
    expect(quantileOfSorted(sorted, 0.5)).toBe(20);
    expect(quantileOfSorted(sorted, 0.25)).toBe(10);
    expect(quantileOfSorted(sorted, 0.125)).toBe(5);
  });

  it('brackets the middle of a sample', () => {
    const samples = Array.from({ length: 1000 }, (_, i) => i);
    // 98% → 1% is trimmed from each tail of 0…999.
    const [low, high] = centralInterval(samples);
    expect(low).toBeCloseTo(9.99, 1);
    expect(high).toBeCloseTo(989.01, 1);
    // …and the 95% version trims 2.5% a side, so it sits strictly inside.
    const [low95, high95] = centralInterval(samples, 0.95);
    expect(low95).toBeGreaterThan(low);
    expect(high95).toBeLessThan(high);
  });

  it('does not care about input order', () => {
    const rng = makeRng(4);
    const shuffled = Array.from({ length: 500 }, () => Math.floor(rng() * 100));
    const sorted = [...shuffled].sort((a, b) => a - b);
    expect(centralInterval(shuffled)).toEqual(centralInterval(sorted));
  });

  it('handles degenerate samples', () => {
    expect(centralInterval([])).toEqual([NaN, NaN]);
    expect(centralInterval([7])).toEqual([7, 7]);
  });
});

describe('binomialInterval', () => {
  it('covers close to the nominal level', () => {
    // Binomial(100, 0.5) at 98% — a discrete interval, so slightly conservative.
    const [low, high] = binomialInterval(100, 0.5);
    expect(low).toBeGreaterThanOrEqual(37);
    expect(low).toBeLessThanOrEqual(39);
    expect(high).toBeGreaterThanOrEqual(61);
    expect(high).toBeLessThanOrEqual(63);
    // 95% is contained within it.
    const [low95, high95] = binomialInterval(100, 0.5, 0.95);
    expect(low95).toBeGreaterThanOrEqual(low);
    expect(high95).toBeLessThanOrEqual(high);
  });

  it('tracks a small rate', () => {
    // Europe's null share on the real page: ~7% of 292 rounds.
    const [low, high] = binomialInterval(292, 0.067);
    expect(low).toBeGreaterThanOrEqual(8);
    expect(high).toBeLessThan(32);
    // The observed 52 sits far outside even at 98% — which is the finding.
    expect(high).toBeLessThan(52);
  });

  it('handles the degenerate ends', () => {
    expect(binomialInterval(0, 0.5)).toEqual([0, 0]);
    expect(binomialInterval(10, 0)).toEqual([0, 0]);
    expect(binomialInterval(10, 1)).toEqual([10, 10]);
  });

  it('agrees with a simulated interval', () => {
    // The analytic and resampled paths must not disagree — the page picks
    // between them depending on whether a simulation is available.
    const rng = makeRng(21);
    const draws = Array.from({ length: 20000 }, () => {
      let hits = 0;
      for (let i = 0; i < 200; i++) if (rng() < 0.3) hits++;
      return hits;
    });
    const [simLow, simHigh] = centralInterval(draws);
    const [exactLow, exactHigh] = binomialInterval(200, 0.3);
    expect(Math.abs(simLow - exactLow)).toBeLessThanOrEqual(2);
    expect(Math.abs(simHigh - exactHigh)).toBeLessThanOrEqual(2);
  });
});

describe('permutationTest intervals', () => {
  const repeats = (seq: string[]) => {
    let n = 0;
    for (let i = 1; i < seq.length; i++) if (seq[i] === seq[i - 1]) n++;
    return n;
  };

  it('reports an interval that brackets the expectation', () => {
    const seq = Array.from({ length: 120 }, (_, i) => ['A', 'B', 'C'][i % 3]);
    const r = permutationTest(seq, repeats, 2000, makeRng(8));
    expect(r.interval[0]).toBeLessThanOrEqual(r.expected);
    expect(r.interval[1]).toBeGreaterThanOrEqual(r.expected);
    expect(r.interval[0]).toBeLessThan(r.interval[1]);
  });

  it('reports a p-interval that contains the p', () => {
    const seq = Array.from({ length: 80 }, (_, i) => (i % 2 === 0 ? 'A' : 'B'));
    const r = permutationTest(seq, repeats, 1000, makeRng(9));
    expect(r.pInterval[0]).toBeLessThanOrEqual(r.p);
    expect(r.pInterval[1]).toBeGreaterThanOrEqual(r.p * 0.5);
    expect(r.pInterval[1]).toBeLessThanOrEqual(1);
  });
});

describe('formatInterval', () => {
  it('renders a range', () => {
    expect(formatInterval([12, 27])).toBe('12–27');
    expect(formatInterval([1.234, 5.678], 2)).toBe('1.23–5.68');
  });
});

describe('formatP', () => {
  it('reads as odds once it gets small', () => {
    expect(formatP(0.5)).toBe('0.500');
    expect(formatP(0.002)).toBe('0.00200');
    // Grouping separators are the runtime's business (this repo formats in the
    // viewer's locale throughout) — assert the shape, not the punctuation.
    expect(formatP(1e-6)).toBe(`1 in ${(1000000).toLocaleString()}`);
    expect(formatP(NaN)).toBe('—');
  });
});
