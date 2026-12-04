/**
 * The Data Lab audit: take the official TPG rounds, put each target on a
 * continent, and ask whether the result looks like a fair draw.
 *
 * Two questions are kept apart on purpose, because they fail independently and
 * the evidence for them is of very different quality:
 *
 *   WHAT got picked — the per-continent counts against a stated null (land area
 *     or population). This one is only as good as the land model, so the page
 *     lets the reader switch models and watch the verdict move.
 *
 *   WHAT ORDER it was picked in — repeats and hops, tested by shuffling the
 *     rounds that actually happened. These condition on the observed targets,
 *     so no argument about Russia or Antarctica can touch them.
 *
 * A rejected null does not mean someone cheated. "Uniform over land" is a
 * deliberately naive baseline — imagery coverage, recognisability and host taste
 * all pull against it. It is a yardstick, not an accusation, and the page says
 * so.
 */

import { distance } from '@tpg-kit/geo';
import {
  binomialInterval,
  binomialTwoSided,
  centralInterval,
  chiSquareGoodnessOfFit,
  holmAdjust,
  makeRng,
  monteCarloChiSquareP,
  monteCarloPInterval,
  permutationTest,
  wilsonInterval,
  type ChiSquareResult,
  type PermutationResult,
} from './stats/tests';
import type { Round } from '@tpg-kit/board';
import { CONTINENTS, type Continent, type ContinentIndex, type NullModel } from './continents';
import { checkCompliance, constrainedOrderTest, type ComplianceResult, type ConstrainedOrderResult, type RadiusOf, type RuleRound } from './rules';
import type { SimulationResult } from './simulate';
import type { AuditRound } from './audit-round';

/** Resamples per test. 20k puts the Monte-Carlo floor at 1 in 20 001. */
export const TRIALS = 20000;
/** Fixed seed: the same rounds must always produce the same p-value. */
export const SEED = 0x7c6a1b3d;

export type { AuditRound } from './audit-round';

export interface ContinentRow {
  continent: Continent;
  observed: number;
  expected: number;
  /** The null's share for this continent, 0–1. */
  share: number;
  /** observed / expected. 1 is dead on. */
  ratio: number;
  /** Exact two-sided binomial p for this continent alone. */
  p: number;
  /** …after Holm correction for testing all six at once. */
  pAdjusted: number;
  /** Counts the middle 98% of fair draws produced — "you'd expect 12 to 27". */
  nullInterval: [number, number];
  /** 98% bounds on the observed rate, expressed as a ratio to expected. */
  ratioInterval: [number, number];
}

export interface SplitTest {
  label: string;
  /** Rounds on the first side, and its share of land under the null. */
  observed: number;
  expected: number;
  share: number;
  p: number;
  /** Counts the middle 98% of fair draws land in. */
  nullInterval: [number, number];
}

export interface AuditResult {
  rounds: AuditRound[];
  n: number;
  excluded: { ongoing: number; water: number; unplaced: number };
  coastal: number;
  rows: ContinentRow[];
  composition: ChiSquareResult;
  /** Monte-Carlo p for the same statistic — the one to quote. */
  compositionMonteCarlo: number;
  /** Consecutive rounds landing on the same continent. */
  repeats: PermutationResult;
  /** Mean great-circle km between consecutive targets. */
  hops: PermutationResult;
  hemispheres: SplitTest[];
  /** Seasons present in the audited rounds, ascending. */
  seasons: number[];
  /** Whether the draw obeyed its own exclusion rule. Null when no rule applies. */
  compliance: ComplianceResult | null;
  /** The order tests re-run against orderings that also obey the rule. */
  constrained: ConstrainedOrderResult | null;
  /** The simulated null the composition was judged against, when there was one. */
  sample: SimulationResult | null;
  /**
   * The same two order questions, asked of the full simulation instead of a
   * reordering of the real targets. Three nulls answering one question is how
   * you find out whether any of them is lying.
   */
  simulatedOrder: { repeats: PermutationResult; hops: PermutationResult } | null;
}

/** Rounds that can carry a verdict: finished, on land, and placeable. */
function placeRounds(rounds: Round[], index: ContinentIndex) {
  const placed: AuditRound[] = [];
  /** Every finished round, water included — the chain the rule ran along. */
  const chain: RuleRound[] = [];
  const excluded = { ongoing: 0, water: 0, unplaced: 0 };

  for (const round of rounds) {
    if (round.ongoing) {
      excluded.ongoing++;
      continue;
    }
    chain.push({
      game: round.game,
      number: round.number,
      season: round.season,
      lat: round.target.lat,
      lng: round.target.lng,
    });
    // Water targets are not draws from the land model — counting them would
    // depress every continent at once and make the whole page a tautology.
    // They stay in `chain` regardless: the next round still had to avoid them.
    if (round.water) {
      excluded.water++;
      continue;
    }
    const hit = index.at(round.target.lng, round.target.lat);
    if (!hit) {
      excluded.unplaced++;
      continue;
    }
    placed.push({
      number: round.number,
      game: round.game,
      season: round.season,
      lat: round.target.lat,
      lng: round.target.lng,
      continent: hit.continent,
      country: hit.country,
      coastal: hit.coastal,
      endTs: round.endTs,
    });
  }

  // Chronological where we can (rounds are numbered per game), so the order
  // tests read the sequence a player actually lived through.
  const byGameThenRound = (a: RuleRound, b: RuleRound) => a.game - b.game || a.number - b.number;
  placed.sort(byGameThenRound);
  chain.sort(byGameThenRound);
  return { placed, chain, excluded };
}

/** Consecutive same-continent pairs in a sequence. */
export function countRepeats(sequence: Continent[]): number {
  let repeats = 0;
  for (let i = 1; i < sequence.length; i++) if (sequence[i] === sequence[i - 1]) repeats++;
  return repeats;
}

/** Mean great-circle distance between consecutive targets, km. */
export function meanHopKm(sequence: { lat: number; lng: number }[]): number {
  if (sequence.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < sequence.length; i++) total += distance(sequence[i - 1], sequence[i]);
  return total / (sequence.length - 1);
}

/**
 * Above this many rounds the pairwise distance matrix stops being worth its
 * memory (n² doubles), and the hop test computes distances as it goes with
 * proportionally fewer resamples.
 */
const MATRIX_LIMIT = 1600;

/** Every pairwise great-circle distance, km, as a flat n×n matrix. */
export function distanceMatrix(placed: AuditRound[]): Float64Array {
  const n = placed.length;
  const matrix = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const km = distance(placed[i], placed[j]);
      matrix[i * n + j] = km;
      matrix[j * n + i] = km;
    }
  }
  return matrix;
}

/**
 * The hop test resamples 20 000 orderings, so recomputing 285 haversines each
 * time would mean ~6 M trig calls and a visibly frozen page. Every distance it
 * could ever need is one of n² fixed pairs — so compute them once and let each
 * shuffle do array lookups instead.
 */
function hopTest(placed: AuditRound[], trials: number, matrix: Float64Array | null): PermutationResult {
  const n = placed.length;
  if (n < 3) {
    return {
      observed: 0,
      expected: 0,
      sd: 0,
      z: 0,
      p: 1,
      pInterval: [0, 1],
      interval: [NaN, NaN],
      trials: 0,
    };
  }

  if (!matrix) {
    const reduced = Math.max(2000, Math.floor(trials / 8));
    return permutationTest(
      placed.map((r) => ({ lat: r.lat, lng: r.lng })),
      meanHopKm,
      reduced,
      makeRng(SEED + 2),
    );
  }

  const order = placed.map((_, i) => i);
  const meanHop = (seq: number[]): number => {
    let total = 0;
    for (let i = 1; i < seq.length; i++) total += matrix[seq[i - 1] * n + seq[i]];
    return total / (seq.length - 1);
  };
  return permutationTest(order, meanHop, trials, makeRng(SEED + 2));
}

/** North/south and east/west land shares, from the same clipped polygons. */
function hemisphereTests(placed: AuditRound[], northShare: number, eastShare: number): SplitTest[] {
  const n = placed.length;
  const north = placed.filter((r) => r.lat >= 0).length;
  const east = placed.filter((r) => r.lng >= 0).length;
  return [
    {
      label: 'Northern hemisphere',
      observed: north,
      expected: n * northShare,
      share: northShare,
      p: binomialTwoSided(north, n, northShare),
      nullInterval: binomialInterval(n, northShare),
    },
    {
      label: 'Eastern hemisphere',
      observed: east,
      expected: n * eastShare,
      share: eastShare,
      p: binomialTwoSided(east, n, eastShare),
      nullInterval: binomialInterval(n, eastShare),
    },
  ];
}

/** χ² of a count vector against `shares`. */
function chiSquare(counts: ArrayLike<number>, offset: number, expected: number[]): number {
  let total = 0;
  for (let i = 0; i < expected.length; i++) {
    if (expected[i] <= 0) continue;
    total += (counts[offset + i] - expected[i]) ** 2 / expected[i];
  }
  return total;
}

/** How often a simulated season is at least as lopsided as the real one. */
function sampledChiSquareP(observed: number[], sample: SimulationResult, shares: number[]): number {
  const k = CONTINENTS.length;
  const expected = shares.map((s) => s * sample.n);
  const target = chiSquare(observed, 0, expected);
  let atLeastAsExtreme = 0;
  for (let run = 0; run < sample.runs; run++) {
    if (chiSquare(sample.counts, run * k, expected) >= target - 1e-9) atLeastAsExtreme++;
  }
  return (atLeastAsExtreme + 1) / (sample.runs + 1);
}

/** Where `observed` sits in a simulated distribution, with its interval. */
function positionIn(observed: number, samples: ArrayLike<number>): PermutationResult {
  const trials = samples.length;
  if (trials === 0) {
    return {
      observed,
      expected: 0,
      sd: 0,
      z: 0,
      p: 1,
      pInterval: [0, 1],
      interval: [NaN, NaN],
      trials: 0,
    };
  }
  let sum = 0;
  for (let i = 0; i < trials; i++) sum += samples[i];
  const mean = sum / trials;
  let varAcc = 0;
  for (let i = 0; i < trials; i++) varAcc += (samples[i] - mean) ** 2;
  const sd = Math.sqrt(varAcc / Math.max(1, trials - 1));
  const gap = Math.abs(observed - mean);
  let atLeastAsExtreme = 0;
  for (let i = 0; i < trials; i++) if (Math.abs(samples[i] - mean) >= gap - 1e-9) atLeastAsExtreme++;
  return {
    observed,
    expected: mean,
    sd,
    z: sd > 0 ? (observed - mean) / sd : 0,
    p: (atLeastAsExtreme + 1) / (trials + 1),
    pInterval: monteCarloPInterval(atLeastAsExtreme, trials),
    interval: centralInterval(samples),
    trials,
  };
}

/** Each continent's two-sided p, straight from the simulated spread. */
function sampledContinentP(observed: number[], sample: SimulationResult): number[] {
  const k = CONTINENTS.length;
  return CONTINENTS.map((_, i) => {
    const mean = sample.shares[i] * sample.n;
    const gap = Math.abs(observed[i] - mean);
    let atLeastAsExtreme = 0;
    for (let run = 0; run < sample.runs; run++) {
      if (Math.abs(sample.counts[run * k + i] - mean) >= gap - 1e-9) atLeastAsExtreme++;
    }
    return (atLeastAsExtreme + 1) / (sample.runs + 1);
  });
}

export interface AuditOptions {
  nullModel: NullModel;
  trials?: number;
  /**
   * Simulated seasons under the exclusion rule. When supplied, the continent
   * shares, the χ² p and every per-continent p come from these runs instead of
   * a closed form — the only way to ask "fair *given the rule*", since the
   * rule's continent distribution has no analytic expression.
   */
  nullSample?: SimulationResult | null;
  /**
   * How far a round's successor had to land from it under the draw's published
   * exclusion rule. Supplying it turns the order tests from "is this random?"
   * (which any exclusion rule fails by construction) into "is there anything
   * here the rule doesn't already explain?".
   */
  radiusOf?: RadiusOf;
}

export function auditRounds(rounds: Round[], index: ContinentIndex, options: AuditOptions): AuditResult {
  const { placed, chain, excluded } = placeRounds(rounds, index);
  const n = placed.length;
  const trials = options.trials ?? TRIALS;
  const observed = CONTINENTS.map((c) => placed.filter((r) => r.continent === c).length);

  // With simulated seasons in hand the whole composition test reads off them;
  // otherwise it falls back to the closed-form uniform null.
  const sample = options.nullSample && options.nullSample.n === n ? options.nullSample : null;
  const shares = sample ? sample.shares : index.shares(options.nullModel);

  const composition = chiSquareGoodnessOfFit(observed, shares);
  const compositionMonteCarlo =
    n === 0 ? 1 : sample ? sampledChiSquareP(observed, sample, shares) : monteCarloChiSquareP(observed, shares, trials, makeRng(SEED));

  const rawP = sample ? sampledContinentP(observed, sample) : CONTINENTS.map((_, i) => binomialTwoSided(observed[i], n, shares[i]));
  const adjusted = holmAdjust(rawP);
  const k = CONTINENTS.length;
  const rows: ContinentRow[] = CONTINENTS.map((continent, i) => {
    const expected = n * shares[i];
    // What a fair draw actually produces — simulated when we have runs,
    // binomial when the null is the closed-form one.
    let nullInterval: [number, number] = [0, 0];
    if (sample) {
      const column = new Int32Array(sample.runs);
      for (let run = 0; run < sample.runs; run++) column[run] = sample.counts[run * k + i];
      nullInterval = centralInterval(column);
    } else if (n > 0) {
      nullInterval = binomialInterval(n, shares[i]);
    }
    // And the uncertainty on our side: the observed count is one sample too.
    const [rateLow, rateHigh] = n > 0 ? wilsonInterval(observed[i], n) : [0, 0];
    return {
      continent,
      observed: observed[i],
      expected,
      share: shares[i],
      ratio: shares[i] > 0 && n > 0 ? observed[i] / expected : 0,
      p: rawP[i],
      pAdjusted: adjusted[i],
      nullInterval,
      ratioInterval: expected > 0 ? [(rateLow * n) / expected, (rateHigh * n) / expected] : [0, 0],
    };
  });

  const sequence = placed.map((r) => r.continent);
  const matrix = n >= 3 && n <= MATRIX_LIMIT ? distanceMatrix(placed) : null;
  const repeats = permutationTest(sequence, countRepeats, trials, makeRng(SEED + 1));
  const hops = hopTest(placed, trials, matrix);

  // Compliance runs along the real chain (water included); the resampling runs
  // over the rounds we could actually place.
  const compliance = options.radiusOf ? checkCompliance(chain, options.radiusOf) : null;
  const constrained =
    options.radiusOf && matrix
      ? constrainedOrderTest(
          placed,
          options.radiusOf,
          matrix,
          repeats.observed,
          hops.observed,
          // The constrained sampler builds a whole ordering per trial and discards
          // the ones that paint themselves into a corner, so it costs orders of
          // magnitude more per resample than a shuffle. It gets a healthy count but
          // not the full one: at 5 000 its p is already good to about ±0.004, and
          // the conclusions here turn on whether two nulls agree, never on a third
          // decimal place. Ten thousand cost forty seconds and changed nothing.
          Math.max(2000, Math.floor(trials / 4)),
          makeRng(SEED + 3),
        )
      : null;

  return {
    rounds: placed,
    n,
    excluded,
    coastal: placed.filter((r) => r.coastal).length,
    rows,
    composition,
    compositionMonteCarlo,
    repeats,
    hops,
    hemispheres: hemisphereTests(placed, index.hemispheres.north, index.hemispheres.east),
    seasons: [...new Set(placed.map((r) => r.season))].sort((a, b) => a - b),
    compliance,
    constrained,
    sample,
    simulatedOrder: sample
      ? {
          repeats: positionIn(repeats.observed, sample.repeats),
          hops: positionIn(hops.observed, sample.meanHops),
        }
      : null,
  };
}

/** The strongest evidence on the page, as one sentence and a severity. */
export type Verdict = 'fair' | 'suspect' | 'rigged' | 'thin';

export interface Headline {
  verdict: Verdict;
  title: string;
  detail: string;
}

const ALPHA = 0.05;

/**
 * The headline reads the evidence in order of how damning it actually is.
 *
 * A draw breaking its own published rule is the only thing here that is
 * genuinely an accusation, so it outranks everything. Below that, a naive order
 * test firing means nothing on its own — the exclusion rule guarantees it — so
 * once a rule is known the constrained test is the one that gets to speak.
 */
export function headline(result: AuditResult, nullModel: NullModel): Headline {
  if (result.n < 30) {
    return {
      verdict: 'thin',
      title: 'Not enough rounds to call it',
      detail: `${result.n} placed round${result.n === 1 ? '' : 's'} can hide a lot. Widen the filters and come back.`,
    };
  }

  const yardstick = nullModel === 'population' ? 'where people live' : 'land area';
  const composition = result.compositionMonteCarlo;
  const worst = [...result.rows].sort((a, b) => b.ratio - a.ratio)[0];
  const compositionOff = composition < ALPHA;
  const compositionLine = `${worst.continent} leads at ${worst.ratio.toFixed(1)}× its share of ${yardstick}.`;

  // 1. Does it follow the rule at all?
  //
  // Only a *wholesale* mismatch is worth leading with. A handful of pairs
  // coming in under the line, spread evenly across every season, is far better
  // explained by the radius being stated loosely than by anyone cheating —
  // a host who ignored the rule would not obey it 92% of the time. So the
  // threshold is set where the rule stops being a plausible description of the
  // draw at all, and anything below it is reported as a footnote, not a charge.
  const compliance = result.compliance;
  const breachRate = compliance && compliance.checked > 0 ? compliance.violations / compliance.checked : 0;
  if (compliance && breachRate > 0.25) {
    return {
      verdict: 'rigged',
      title: 'The draw does not follow the rule it publishes',
      detail: `${compliance.violations} of ${compliance.checked} consecutive pairs land inside the exclusion the rule reserves — too many for the rule to describe this draw at all.`,
    };
  }

  // 2. With the rule accounted for, is there structure left?
  const constrained = result.constrained;
  if (constrained && !constrained.degenerate) {
    // Two statistics, so the smaller p gets a Bonferroni doubling — picking the
    // more extreme of two tests and quoting it raw finds "something" about one
    // time in ten on data with nothing in it.
    const worst = (repeats: number, hops: number) => Math.min(1, 2 * Math.min(repeats, hops));
    const residual = worst(constrained.repeats.p, constrained.hops.p);
    // A second, independent rule-aware null: whole simulated seasons. It asks
    // the same question from a different starting point, and a residual only
    // one of them can see is not a residual — it's the difference between
    // conditioning on these targets and redrawing them.
    const cross = result.simulatedOrder ? worst(result.simulatedOrder.repeats.p, result.simulatedOrder.hops.p) : null;
    const corroborated = cross === null || cross < ALPHA;

    if (residual < 0.01 && corroborated) {
      return {
        verdict: 'suspect',
        title: 'Something beyond the exclusion rule is shaping the order',
        detail:
          `The draw keeps its own rule, but its ordering still doesn't look like the orderings that rule permits. ${compositionOff ? compositionLine : ''}`.trim(),
      };
    }
    if (residual < ALPHA && corroborated) {
      return {
        verdict: compositionOff ? 'suspect' : 'fair',
        title: compositionOff ? `Order is close to the rule; continents don't match ${yardstick}` : 'Mostly the rule, with a hint of something more',
        detail:
          `Once the exclusion rule is accounted for, the order is nearly what the rule alone would give — one of the two order tests is borderline, which on its own is thin evidence. ${compositionOff ? compositionLine : ''}`.trim(),
      };
    }
    if (residual < ALPHA && !corroborated) {
      return {
        verdict: compositionOff ? 'suspect' : 'fair',
        title: compositionOff ? `Order explained by the rule; continents don't match ${yardstick}` : 'Consistent with the rules as published',
        detail:
          `${compositionOff ? compositionLine + ' ' : ''}One of the two rule-aware nulls calls the ordering slightly unusual and the other doesn't, so that hint stays unproven — a finding only one null can see is a difference between the nulls, not a fact about the draw.`.trim(),
      };
    }
    return {
      verdict: compositionOff ? 'suspect' : 'fair',
      title: compositionOff ? `Order explained by the rule; continents don't match ${yardstick}` : 'Consistent with the rules as published',
      detail: compositionOff
        ? `${compositionLine} The order, though, is exactly what the exclusion rule produces and nothing more — the spread is the only thing left to explain.`
        : `Across ${result.n} rounds the continent totals sit within chance of ${yardstick}, and the order is exactly what the exclusion rule produces — no more, no less.`,
    };
  }

  // 3. No rule to account for: the naive order tests are all there is.
  const order = Math.min(result.repeats.p, result.hops.p);
  const avoidsRepeats = result.repeats.observed < result.repeats.expected;
  const orderLine = `consecutive rounds ${avoidsRepeats ? 'avoid each other far more' : 'cluster far more'} than chance allows`;

  if (compositionOff && order < ALPHA) {
    return {
      verdict: 'suspect',
      title: 'Neither the spread nor the order looks random',
      detail: `${compositionLine} And ${orderLine} — though a published exclusion rule would explain the second half of that on its own.`,
    };
  }
  if (order < ALPHA) {
    return {
      verdict: 'suspect',
      title: avoidsRepeats ? 'The spread is fine; the order is not' : 'The spread is fine; the rounds cluster',
      detail: `Continent totals sit within chance of ${yardstick}, but ${orderLine}. An exclusion rule between rounds would produce exactly this.`,
    };
  }
  if (compositionOff) {
    return {
      verdict: 'suspect',
      title: `Continents do not match ${yardstick}`,
      detail: `${compositionLine} The order the rounds came in, though, is indistinguishable from a shuffle.`,
    };
  }
  return {
    verdict: 'fair',
    title: 'Consistent with a fair draw',
    detail: `Across ${result.n} rounds, neither the continent totals nor the order they arrived in departs from what ${yardstick} predicts.`,
  };
}
