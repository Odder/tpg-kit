import { describe, it, expect } from 'vitest';
import { auditRounds, countRepeats, headline, meanHopKm, type AuditResult } from './audit';
import { CONTINENTS, type Continent, type ContinentIndex } from './continents';
import { makeRng } from './stats/tests';
import { distance } from '@tpg-kit/geo';
import { buildLandPool, simulateUnderRule } from './simulate';
import type { Round } from '@tpg-kit/board';

/**
 * A genuinely random band sequence, seeded so the suite stays deterministic.
 *
 * Hand-typing an "arbitrary-looking" list does not work here: people
 * under-produce repeats badly (a typed run of 60 had 2 where chance wants 10),
 * and the order tests catch that immediately — which is the whole point of them.
 */
function randomBands(count: number, seed: number): number[] {
  const rng = makeRng(seed);
  return Array.from({ length: count }, () => Math.floor(rng() * CONTINENTS.length));
}

/**
 * A toy world of six equal continents laid out in 60°-wide longitude bands, so
 * the maths can be checked without the 11 MB country dataset. Anything south of
 * 60°S is "ocean" and cannot be placed.
 */
function fakeIndex(shares?: number[]): ContinentIndex {
  const even = CONTINENTS.map(() => 1 / CONTINENTS.length);
  const used = shares ?? even;
  return {
    model: 'split',
    areaKm2: Object.fromEntries(CONTINENTS.map((c, i) => [c, used[i] * 1e8])) as Record<Continent, number>,
    population: Object.fromEntries(CONTINENTS.map((c, i) => [c, used[i] * 1e9])) as Record<Continent, number>,
    at: (lng, lat) => {
      if (lat < -60) return null;
      const band = Math.min(CONTINENTS.length - 1, Math.floor((lng + 180) / 60));
      return { continent: CONTINENTS[band], country: `Country ${band}`, coastal: false };
    },
    /**
     * The land the simulation samples from, which must be the same ground the
     * synthetic rounds below actually stand on. If the pool covers the whole
     * globe while the targets sit in an equatorial strip, the simulated and
     * permuted nulls are describing different planets and comparing them says
     * nothing — so this mirrors `round()`'s placement exactly.
     */
    strictAt: (lng, lat) => {
      if (lat < -20 || lat > 25) return null;
      const offsetInBand = (((lng + 180) % 60) + 60) % 60;
      if (offsetInBand < 5 || offsetInBand > 55) return null;
      return CONTINENTS[Math.min(CONTINENTS.length - 1, Math.floor((lng + 180) / 60))];
    },
    shares: () => used,
    featuresOf: () => [],
    hemispheres: { north: 0.68, east: 0.62 },
  };
}

/**
 * A round whose target sits in the band for `continentIndex`.
 *
 * Targets are spread across their band rather than stacked on one point: the
 * constrained sampler needs somewhere to go, and identical coordinates make
 * every same-continent step a zero-km hop that no exclusion rule can permit.
 */
function round(number: number, continentIndex: number, extra: Partial<Round> = {}): Round {
  return {
    number,
    game: 1,
    season: 1,
    target: {
      lat: -20 + ((number * 17) % 45),
      lng: -180 + continentIndex * 60 + 5 + ((number * 13) % 50),
    },
    ongoing: false,
    country: 'XX',
    startTs: null,
    endTs: null,
    water: false,
    ...extra,
  };
}

const TRIALS = 800;

/**
 * A draw built by actually obeying an exclusion rule: walk the targets in a
 * random order, only ever stepping somewhere at least `radiusKm` away, then
 * renumber so round order is draw order. This is a sample *from* the null the
 * constrained test compares against, so the test should clear it.
 */
function ruleRespectingDraw(count: number, radiusKm: number, seed: number): Round[] {
  const rng = makeRng(seed);
  const pool = Array.from({ length: count }, (_, i) => round(i + 1, i % CONTINENTS.length));

  for (let attempt = 0; attempt < 200; attempt++) {
    const remaining = [...pool];
    // Fisher-Yates so the starting point isn't always the same round.
    for (let i = remaining.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [remaining[i], remaining[j]] = [remaining[j], remaining[i]];
    }
    const ordered: Round[] = [remaining.pop()!];
    let stuck = false;
    while (remaining.length > 0) {
      const last = ordered[ordered.length - 1];
      const options = remaining.filter((r) => distance(last.target, r.target) >= radiusKm);
      if (options.length === 0) {
        stuck = true;
        break;
      }
      const pick = options[Math.floor(rng() * options.length)];
      ordered.push(pick);
      remaining.splice(remaining.indexOf(pick), 1);
    }
    if (!stuck) return ordered.map((r, i) => ({ ...r, number: i + 1 }));
  }
  throw new Error('could not build a rule-respecting draw');
}

describe('countRepeats / meanHopKm', () => {
  it('counts adjacent equal pairs', () => {
    expect(countRepeats(['Asia', 'Asia', 'Europe', 'Europe', 'Europe'] as Continent[])).toBe(3);
    expect(countRepeats(['Asia', 'Europe', 'Asia'] as Continent[])).toBe(0);
    expect(countRepeats([])).toBe(0);
  });

  it('averages consecutive great-circle distances', () => {
    // Three points a quarter-turn apart along the equator: two ~10 007 km hops.
    const mean = meanHopKm([
      { lat: 0, lng: 0 },
      { lat: 0, lng: 90 },
      { lat: 0, lng: 180 },
    ]);
    expect(mean).toBeGreaterThan(9900);
    expect(mean).toBeLessThan(10100);
    expect(meanHopKm([{ lat: 0, lng: 0 }])).toBe(0);
  });
});

describe('auditRounds — what gets counted', () => {
  it('drops ongoing, water and unplaceable rounds, and says so', () => {
    const rounds: Round[] = [
      round(1, 0),
      round(2, 1, { ongoing: true }),
      round(3, 2, { water: true }),
      round(4, 3, { target: { lat: -80, lng: 0 } }), // "Antarctica"
      round(5, 4),
    ];
    const result = auditRounds(rounds, fakeIndex(), { nullModel: 'area', trials: TRIALS });
    expect(result.n).toBe(2);
    expect(result.excluded).toEqual({ ongoing: 1, water: 1, unplaced: 1 });
    expect(result.rounds.map((r) => r.number)).toEqual([1, 5]);
  });

  it('keeps water rounds in the chain the exclusion rule runs along', () => {
    // Round 2 landed in water, so round 3 had to avoid *round 2*, not round 1.
    // Checking only placeable rounds compares 1→3 and invents a breach that
    // never happened — the real bug this guards.
    const rounds: Round[] = [
      { ...round(1, 0), target: { lat: 0, lng: 0 } },
      { ...round(2, 1), target: { lat: 0, lng: 90 }, water: true },
      { ...round(3, 2), target: { lat: 0, lng: 88 } },
    ];
    const result = auditRounds(rounds, fakeIndex(), {
      nullModel: 'area',
      trials: TRIALS,
      radiusOf: () => 5000,
    });
    // Only the placeable rounds are audited…
    expect(result.n).toBe(2);
    // …but compliance saw both hops, and 1→2 and 2→3 are the real pairs.
    expect(result.compliance?.checked).toBe(2);
    const pairs = result.compliance!.pairs.map((p) => `${p.from}->${p.to}`);
    expect(pairs).toEqual(['1->2', '2->3']);
    // 2→3 is 2° apart — a real breach. Skipping the water round would compare
    // 1→3 instead (88° apart) and report a clean sheet.
    expect(result.compliance?.violations).toBe(1);
    expect(result.compliance?.worst?.from).toBe(2);
  });

  it('never treats rounds either side of a filtered-out gap as adjacent', () => {
    // Rounds 1 and 9 are close together but eight rounds apart in the draw.
    const rounds: Round[] = [
      { ...round(1, 0), target: { lat: 0, lng: 0 } },
      { ...round(9, 1), target: { lat: 0, lng: 3 } },
    ];
    const result = auditRounds(rounds, fakeIndex(), {
      nullModel: 'area',
      trials: TRIALS,
      radiusOf: () => 5000,
    });
    expect(result.compliance?.checked).toBe(0);
    expect(result.compliance?.violations).toBe(0);
  });

  it('orders rounds by game then round number for the sequence tests', () => {
    const rounds = [round(3, 0), round(1, 1), round(2, 2)];
    const result = auditRounds(rounds, fakeIndex(), { nullModel: 'area', trials: TRIALS });
    expect(result.rounds.map((r) => r.number)).toEqual([1, 2, 3]);
  });

  it('reports the seasons it saw', () => {
    const rounds = [round(1, 0, { season: 4 }), round(2, 1, { season: 2 }), round(3, 2, { season: 4 })];
    const result = auditRounds(rounds, fakeIndex(), { nullModel: 'area', trials: TRIALS });
    expect(result.seasons).toEqual([2, 4]);
  });
});

describe('auditRounds — composition', () => {
  it('calls an even spread fair', () => {
    // 20 rounds per continent against equal shares.
    const rounds = Array.from({ length: 120 }, (_, i) => round(i + 1, i % 6));
    const result = auditRounds(rounds, fakeIndex(), { nullModel: 'area', trials: TRIALS });
    expect(result.composition.chi2).toBeCloseTo(0, 6);
    expect(result.compositionMonteCarlo).toBeGreaterThan(0.9);
    for (const row of result.rows) {
      expect(row.ratio).toBeCloseTo(1, 6);
      expect(row.pAdjusted).toBeCloseTo(1, 6);
    }
  });

  it('catches one continent hogging the draw', () => {
    // 60 of 120 rounds in one band that is only entitled to a sixth.
    const rounds = Array.from({ length: 120 }, (_, i) => round(i + 1, i < 60 ? 0 : (i % 5) + 1));
    const result = auditRounds(rounds, fakeIndex(), { nullModel: 'area', trials: TRIALS });
    expect(result.compositionMonteCarlo).toBeLessThan(0.01);
    const africa = result.rows.find((r) => r.continent === 'Africa');
    expect(africa?.observed).toBe(60);
    expect(africa?.ratio).toBeCloseTo(3, 6);
    expect(africa?.pAdjusted).toBeLessThan(0.001);
  });

  it('expects and totals correctly', () => {
    const rounds = Array.from({ length: 60 }, (_, i) => round(i + 1, i % 6));
    const result = auditRounds(rounds, fakeIndex(), { nullModel: 'area', trials: TRIALS });
    expect(result.rows.reduce((s, r) => s + r.observed, 0)).toBe(result.n);
    expect(result.rows.reduce((s, r) => s + r.expected, 0)).toBeCloseTo(result.n, 6);
    expect(result.rows.reduce((s, r) => s + r.share, 0)).toBeCloseTo(1, 10);
  });

  it('switches yardstick with the null model', () => {
    const skewed = [0.5, 0.1, 0.1, 0.1, 0.1, 0.1];
    const rounds = Array.from({ length: 120 }, (_, i) => round(i + 1, i % 6));
    const area = auditRounds(rounds, fakeIndex(), { nullModel: 'area', trials: TRIALS });
    const pop = auditRounds(rounds, fakeIndex(skewed), { nullModel: 'population', trials: TRIALS });
    expect(area.compositionMonteCarlo).toBeGreaterThan(0.9);
    expect(pop.compositionMonteCarlo).toBeLessThan(0.05);
  });
});

describe('auditRounds — order', () => {
  it('flags a draw that never repeats a continent', () => {
    // Perfect round-robin: composition is flawless, ordering is impossible.
    const rounds = Array.from({ length: 120 }, (_, i) => round(i + 1, i % 6));
    const result = auditRounds(rounds, fakeIndex(), { nullModel: 'area', trials: TRIALS });
    expect(result.repeats.observed).toBe(0);
    expect(result.repeats.expected).toBeGreaterThan(10);
    expect(result.repeats.p).toBeLessThan(0.01);
    expect(result.compositionMonteCarlo).toBeGreaterThan(0.9);
  });

  it('flags a draw that clusters by continent', () => {
    // All of one continent, then all of the next.
    const rounds = Array.from({ length: 120 }, (_, i) => round(i + 1, Math.floor(i / 20)));
    const result = auditRounds(rounds, fakeIndex(), { nullModel: 'area', trials: TRIALS });
    expect(result.repeats.observed).toBeGreaterThan(result.repeats.expected);
    expect(result.repeats.p).toBeLessThan(0.01);
    // Clustering also means short hops between consecutive targets.
    expect(result.hops.observed).toBeLessThan(result.hops.expected);
  });

  it('leaves a genuinely shuffled draw alone', () => {
    const rounds = randomBands(120, 2024).map((b, i) => round(i + 1, b));
    const result = auditRounds(rounds, fakeIndex(), { nullModel: 'area', trials: TRIALS });
    expect(result.repeats.p).toBeGreaterThan(0.05);
    expect(result.hops.p).toBeGreaterThan(0.05);
  });

  it('stays silent when there is nothing to order', () => {
    const result = auditRounds([round(1, 0), round(2, 1)], fakeIndex(), { nullModel: 'area', trials: TRIALS });
    expect(result.hops.p).toBe(1);
    expect(result.hops.trials).toBe(0);
  });
});

describe('the three nulls must tell a coherent story', () => {
  /**
   * Repeats get measured three different ways. They condition on different
   * things and so won't be identical, but they must not contradict each other —
   * if the constrained reordering and the full simulation disagreed about what
   * a rule-abiding draw looks like, at least one of them would be wrong.
   */
  async function threeWays(radiusKm: number, seed: number) {
    const rounds = ruleRespectingDraw(120, radiusKm, seed);
    const index = fakeIndex();
    const bare = auditRounds(rounds, index, {
      nullModel: 'area',
      trials: TRIALS,
      radiusOf: () => radiusKm,
    });
    const poolForSim = await buildLandPool(index, 3000, 2);
    const simulated = await simulateUnderRule(poolForSim, {
      n: bare.n,
      radii: [radiusKm],
      lapseRate: 0,
      runs: 1200,
      seed: 99,
    });
    const full = auditRounds(rounds, index, {
      nullModel: 'area',
      trials: TRIALS,
      radiusOf: () => radiusKm,
      nullSample: simulated,
    });
    return { free: full.repeats, constrained: full.constrained!, simulated: full.simulatedOrder! };
  }

  it('agrees that the rule suppresses repeats, and by roughly how much', async () => {
    const { free, constrained, simulated } = await threeWays(5000, 31);

    // The free shuffle ignores the rule, so it must expect the most repeats.
    expect(free.expected).toBeGreaterThan(constrained.repeats.expected);
    expect(free.expected).toBeGreaterThan(simulated.repeats.expected);

    // The two rule-aware nulls should land in the same neighbourhood. They
    // differ legitimately — the simulation redraws targets, so it carries the
    // null's continent mix rather than the observed one — but a gap wider than
    // this would mean one of them isn't modelling the rule it claims to.
    const gap = Math.abs(constrained.repeats.expected - simulated.repeats.expected);
    const scale = Math.max(constrained.repeats.expected, simulated.repeats.expected);
    expect(gap / scale).toBeLessThan(0.5);

    // And neither should flag a draw that was generated by following the rule.
    expect(constrained.repeats.p).toBeGreaterThan(0.05);
    expect(simulated.repeats.p).toBeGreaterThan(0.05);
  }, 60000);

  it('reports intervals that contain their own expectations', async () => {
    const { free, constrained, simulated } = await threeWays(5000, 32);
    for (const r of [free, constrained.repeats, simulated.repeats, simulated.hops]) {
      expect(r.interval[0]).toBeLessThanOrEqual(r.expected + 1e-9);
      expect(r.interval[1]).toBeGreaterThanOrEqual(r.expected - 1e-9);
      expect(r.pInterval[0]).toBeLessThanOrEqual(r.pInterval[1]);
    }
  }, 60000);

  it('collapses to the free shuffle when the rule constrains nothing', async () => {
    // A zero radius is no rule at all, so every null should converge.
    const { free, constrained, simulated } = await threeWays(0, 33);
    const spread =
      Math.max(free.expected, constrained.repeats.expected, simulated.repeats.expected) -
      Math.min(free.expected, constrained.repeats.expected, simulated.repeats.expected);
    expect(spread / free.expected).toBeLessThan(0.35);
  }, 60000);
});

describe('headline requires corroboration for a residual', () => {
  it('will not claim a residual that only one rule-aware null can see', async () => {
    const radiusKm = 5000;
    const rounds = ruleRespectingDraw(120, radiusKm, 31);
    const index = fakeIndex();
    const poolForSim = await buildLandPool(index, 3000, 2);
    const simulated = await simulateUnderRule(poolForSim, {
      n: 120,
      radii: [radiusKm],
      lapseRate: 0,
      runs: 1200,
      seed: 99,
    });
    const base = auditRounds(rounds, index, {
      nullModel: 'area',
      trials: TRIALS,
      radiusOf: () => radiusKm,
      nullSample: simulated,
    });

    // Force the disagreement: the constrained null screams, the simulated one
    // shrugs. The headline must side with caution.
    const split: AuditResult = {
      ...base,
      constrained: {
        ...base.constrained!,
        hops: { ...base.constrained!.hops, p: 0.001 },
      },
      simulatedOrder: {
        ...base.simulatedOrder!,
        repeats: { ...base.simulatedOrder!.repeats, p: 0.6 },
        hops: { ...base.simulatedOrder!.hops, p: 0.4 },
      },
    };
    const h = headline(split, 'area');
    expect(h.title).not.toMatch(/beyond the exclusion rule/);
    expect(h.detail).toMatch(/unproven/);
  }, 60000);

  it('does claim it when both agree', async () => {
    const radiusKm = 5000;
    const rounds = ruleRespectingDraw(120, radiusKm, 31);
    const index = fakeIndex();
    const poolForSim = await buildLandPool(index, 3000, 2);
    const simulated = await simulateUnderRule(poolForSim, {
      n: 120,
      radii: [radiusKm],
      lapseRate: 0,
      runs: 1200,
      seed: 99,
    });
    const base = auditRounds(rounds, index, {
      nullModel: 'area',
      trials: TRIALS,
      radiusOf: () => radiusKm,
      nullSample: simulated,
    });
    const agreed: AuditResult = {
      ...base,
      constrained: { ...base.constrained!, hops: { ...base.constrained!.hops, p: 0.0001 } },
      simulatedOrder: {
        ...base.simulatedOrder!,
        hops: { ...base.simulatedOrder!.hops, p: 0.0001 },
      },
    };
    expect(headline(agreed, 'area').title).toMatch(/beyond the exclusion rule/);
  }, 60000);
});

describe('continent rows carry their uncertainty', () => {
  it('brackets the expectation and spans 1× when the draw is fair', () => {
    const rounds = randomBands(300, 4242).map((b, i) => round(i + 1, b));
    const result = auditRounds(rounds, fakeIndex(), { nullModel: 'area', trials: TRIALS });
    for (const row of result.rows) {
      expect(row.nullInterval[0], row.continent).toBeLessThanOrEqual(row.expected);
      expect(row.nullInterval[1], row.continent).toBeGreaterThanOrEqual(row.expected);
      expect(row.ratioInterval[0], row.continent).toBeLessThanOrEqual(row.ratio);
      expect(row.ratioInterval[1], row.continent).toBeGreaterThanOrEqual(row.ratio);
      // An even draw: every continent's ratio interval should admit 1×.
      expect(row.ratioInterval[0], row.continent).toBeLessThanOrEqual(1);
      expect(row.ratioInterval[1], row.continent).toBeGreaterThanOrEqual(1);
    }
  });

  it('excludes 1× for a continent that really is over-picked', () => {
    const rounds = Array.from({ length: 180 }, (_, i) => round(i + 1, i < 90 ? 0 : (i % 5) + 1));
    const result = auditRounds(rounds, fakeIndex(), { nullModel: 'area', trials: TRIALS });
    const africa = result.rows.find((r) => r.continent === 'Africa')!;
    expect(africa.ratioInterval[0]).toBeGreaterThan(1);
    expect(africa.nullInterval[1]).toBeLessThan(africa.observed);
  });
});

describe('auditRounds — reproducibility', () => {
  it('gives the identical p-value every run', () => {
    const rounds = Array.from({ length: 90 }, (_, i) => round(i + 1, i % 6));
    const a = auditRounds(rounds, fakeIndex(), { nullModel: 'area', trials: TRIALS });
    const b = auditRounds(rounds, fakeIndex(), { nullModel: 'area', trials: TRIALS });
    expect(a.compositionMonteCarlo).toBe(b.compositionMonteCarlo);
    expect(a.repeats).toEqual(b.repeats);
    expect(a.hops).toEqual(b.hops);
  });
});

describe('hemispheres', () => {
  it('tests north and east against the land shares', () => {
    const rounds = Array.from({ length: 60 }, (_, i) => round(i + 1, i % 6, { target: { lat: i < 30 ? 10 : -10, lng: -180 + (i % 6) * 60 + 30 } }));
    const result = auditRounds(rounds, fakeIndex(), { nullModel: 'area', trials: TRIALS });
    const north = result.hemispheres.find((h) => h.label.startsWith('Northern'));
    expect(north?.observed).toBe(30);
    expect(north?.share).toBeCloseTo(0.68, 6);
    expect(north?.expected).toBeCloseTo(40.8, 6);
    expect(north?.p).toBeLessThan(0.01);
  });
});

describe('headline', () => {
  const build = (rounds: Round[], shares?: number[]) => auditRounds(rounds, fakeIndex(shares), { nullModel: 'area', trials: TRIALS });

  it('refuses to call it on too few rounds', () => {
    const h = headline(build(Array.from({ length: 10 }, (_, i) => round(i + 1, i % 6))), 'area');
    expect(h.verdict).toBe('thin');
  });

  it('calls a clean draw fair', () => {
    const h = headline(build(randomBands(150, 77).map((b, i) => round(i + 1, b))), 'area');
    expect(h.verdict).toBe('fair');
  });

  it('separates a bad order from a bad spread', () => {
    // Even spread, impossible order.
    const roundRobin = headline(build(Array.from({ length: 120 }, (_, i) => round(i + 1, i % 6))), 'area');
    expect(roundRobin.verdict).toBe('suspect');
    expect(roundRobin.title).toMatch(/order/i);
  });

  it('calls out both when both fail', () => {
    // One continent hogs the draw *and* the order alternates mechanically.
    const bands = Array.from({ length: 120 }, (_, i) => (i % 2 === 0 ? 0 : ((i / 2) % 5) + 1));
    const h = headline(build(bands.map((b, i) => round(i + 1, Math.floor(b)))), 'area');
    expect(h.verdict).toBe('suspect');
    expect(h.title).toMatch(/Neither the spread nor the order/);
    expect(h.detail).toMatch(/×/);
    // With no rule known it must still concede the innocent explanation.
    expect(h.detail).toMatch(/exclusion rule/);
  });

  it('is not fooled into a finding by a single short hop', () => {
    // A rule-abiding draw with one lapse in it. Shrinking the radius to fit
    // that lapse — the obvious fix, and the one I had first — leaves a rule so
    // weak that the draw looks structured against it and the page reports
    // residual rigging that isn't there. Matching the lapse count instead keeps
    // the rule at full strength and clears the draw.
    const clean = ruleRespectingDraw(100, 5000, 91);
    const withLapse: Round[] = clean.map((r, i) => (i === 50 ? { ...r, target: { lat: clean[49].target.lat + 2, lng: clean[49].target.lng + 2 } } : r));

    const result = auditRounds(withLapse, fakeIndex(), {
      nullModel: 'area',
      trials: TRIALS,
      radiusOf: () => 5000,
    });
    expect(result.compliance!.violations).toBeGreaterThan(0);
    expect(result.constrained!.budget).toBeGreaterThan(0);
    expect(result.constrained!.degenerate).toBe(false);

    // The planted lapse does drag the mean hop down a little, so a whiff of
    // signal is honest here. What must not happen is the *extreme* result the
    // radius-shrinking version produced: it put this draw five standard
    // deviations out at p ≈ 0.0005. Bounding the z-score catches that
    // regression without pinning the test to a knife-edge p threshold.
    for (const test of [result.constrained!.repeats, result.constrained!.hops]) {
      expect(Math.abs(test.z)).toBeLessThan(3);
      expect(test.p).toBeGreaterThan(0.01);
    }
    expect(headline(result, 'area').verdict).not.toBe('rigged');
  });

  it('does not cry rigged over a handful of pairs under the line', () => {
    // One close pair in a draw that otherwise clears 5 000 km everywhere. A
    // loosely stated radius explains that far better than misconduct does.
    const rounds: Round[] = [
      ...ruleRespectingDraw(60, 5000, 5),
      { ...round(61, 0), target: { lat: 10, lng: -150 } },
      { ...round(62, 0), target: { lat: 11, lng: -149 } },
    ];
    const withRule = auditRounds(rounds, fakeIndex(), {
      nullModel: 'area',
      trials: TRIALS,
      radiusOf: () => 5000,
    });
    expect(withRule.compliance!.violations).toBeGreaterThan(0);
    expect(withRule.compliance!.violations / withRule.compliance!.checked).toBeLessThan(0.25);
    expect(headline(withRule, 'area').verdict).not.toBe('rigged');
  });

  it('calls it rigged when the rule stops describing the draw at all', () => {
    // Every hop a few hundred km, against a 5 000 km rule.
    const rounds = Array.from({ length: 60 }, (_, i) => ({
      ...round(i + 1, i % 6),
      target: { lat: 10 + i * 0.4, lng: -150 + i * 0.4 },
    }));
    const withRule = auditRounds(rounds, fakeIndex(), {
      nullModel: 'area',
      trials: TRIALS,
      radiusOf: () => 5000,
    });
    expect(withRule.compliance!.violations / withRule.compliance!.checked).toBeGreaterThan(0.25);
    const h = headline(withRule, 'area');
    expect(h.verdict).toBe('rigged');
    expect(h.title).toMatch(/does not follow the rule/);
  });

  it('stops blaming the order once the rule explains it', () => {
    // A draw generated by honestly following a 5 000 km exclusion rule. The
    // free shuffle test flags it — that's the rule showing up, not misconduct —
    // and the constrained test, which knows about the rule, clears it.
    const rounds = ruleRespectingDraw(120, 5000, 31);

    const free = auditRounds(rounds, fakeIndex(), { nullModel: 'area', trials: TRIALS });
    expect(free.hops.p).toBeLessThan(0.05);
    expect(headline(free, 'area').verdict).toBe('suspect');

    const withRule = auditRounds(rounds, fakeIndex(), {
      nullModel: 'area',
      trials: TRIALS,
      radiusOf: () => 5000,
    });
    expect(withRule.compliance?.violations).toBe(0);
    expect(withRule.constrained?.degenerate).toBe(false);
    expect(withRule.constrained!.hops.p).toBeGreaterThan(0.05);
    const h = headline(withRule, 'area');
    expect(h.verdict).toBe('fair');
    expect(h.title).toMatch(/as published/);
  });
});
