/**
 * The draw's own published rules, and what's left to explain once you account
 * for them.
 *
 * World TPG does not pick uniformly at random and has never claimed to: a round
 * may not land within an exclusion radius of the previous round's target. That
 * rule alone produces exactly the "consecutive rounds avoid each other" and
 * "targets hop further than chance" signals a naive shuffle test screams about
 * — so reporting those as evidence of rigging would be reporting the rule
 * working as designed.
 *
 * So the page asks two better questions instead:
 *   1. Does the draw actually obey its own rule? (a fact, not a p-value)
 *   2. Is there structure left *beyond* the rule? — tested by shuffling into
 *      orders that also satisfy the rule, so the rule cancels out on both sides.
 *
 * Rules as reported by the hosts:
 *   Seasons 0–4  a flat 5 000 km from the previous target.
 *   Season 5     the previous round's *median submission distance* — if everyone
 *                nailed it to 10 km the next round is barely constrained; if the
 *                field was 10 000 km out, half the planet is off the table.
 */

import { distance } from '@tpg-kit/geo';
import { centralInterval, monteCarloPInterval, type PermutationResult } from './stats/tests';
import type { AuditRound } from './audit-round';

/** World TPG. The rules below are its rules; other games get no assumption. */
const WORLD_TPG = 1;

export type ExclusionRule = { kind: 'fixed'; km: number; label: string } | { kind: 'median-submissions'; label: string };

/** The rule in force for the round that a successor has to clear. */
export function ruleFor(game: number, season: number): ExclusionRule | null {
  if (game !== WORLD_TPG) return null;
  if (season <= 4) {
    return { kind: 'fixed', km: 5000, label: '5 000 km from the last target' };
  }
  return { kind: 'median-submissions', label: 'the last round’s median submission distance' };
}

/** The minimum a round needs to take part in the rule checks. */
export interface RuleRound {
  game: number;
  number: number;
  season: number;
  lat: number;
  lng: number;
}

/** How far the *next* target must be from this one, or null if not knowable. */
export type RadiusOf = (round: RuleRound) => number | null;

export interface PairCheck {
  from: number;
  to: number;
  km: number;
  requiredKm: number | null;
  /** null when the requirement for this pair isn't known. */
  ok: boolean | null;
}

export interface ComplianceResult {
  pairs: PairCheck[];
  /** Pairs with a known requirement. */
  checked: number;
  violations: number;
  /** Pairs whose radius we couldn't resolve (e.g. submissions not loaded). */
  unknown: number;
  /** The shortest hop between consecutive rounds, km. */
  minKm: number;
  /** Smallest (actual − required) across checked pairs — the closest call. */
  minMarginKm: number | null;
  /** The tightest violating pair, if any. */
  worst: PairCheck | null;
}

/**
 * Does each round clear the exclusion its predecessor imposed?
 *
 * Must be handed the *whole* chain of finished rounds, water ones included. A
 * round that landed in the sea is still the round the next one had to avoid, so
 * auditing only the rounds that could be placed on a continent silently
 * compares round N against round N−2 and invents breaches that never happened.
 */
export function checkCompliance(placed: RuleRound[], radiusOf: RadiusOf): ComplianceResult {
  const pairs: PairCheck[] = [];
  let violations = 0;
  let unknown = 0;
  let minKm = Infinity;
  let minMarginKm: number | null = null;
  let worst: PairCheck | null = null;

  for (let i = 1; i < placed.length; i++) {
    const previous = placed[i - 1];
    const current = placed[i];
    // Rounds from different games never constrained each other, and neither did
    // rounds with a gap between them — a filtered-out season leaves the two
    // rounds either side of the gap looking adjacent when they never were.
    if (previous.game !== current.game) continue;
    if (current.number !== previous.number + 1) continue;

    const km = distance(previous, current);
    const requiredKm = radiusOf(previous);
    minKm = Math.min(minKm, km);

    if (requiredKm === null) {
      unknown++;
      pairs.push({ from: previous.number, to: current.number, km, requiredKm: null, ok: null });
      continue;
    }
    const ok = km >= requiredKm;
    const pair: PairCheck = { from: previous.number, to: current.number, km, requiredKm, ok };
    pairs.push(pair);
    const margin = km - requiredKm;
    if (minMarginKm === null || margin < minMarginKm) minMarginKm = margin;
    if (!ok) {
      violations++;
      if (!worst || margin < worst.km - (worst.requiredKm ?? 0)) worst = pair;
    }
  }

  return {
    pairs,
    checked: pairs.length - unknown,
    violations,
    unknown,
    minKm: Number.isFinite(minKm) ? minKm : 0,
    minMarginKm,
    worst,
  };
}

/**
 * How many consecutive pairs in this sequence come in under the stated radius.
 *
 * This is what the resampled orderings are allowed to spend, and getting it
 * right is the difference between a real finding and a fabricated one.
 *
 * The constrained test asks "where does the real order sit among the orders the
 * rule permits?" — a question with no answer if the real order isn't one of
 * them, and the observed draw does come in under the stated 5 000 km on about
 * one pair in twelve. An earlier version handled that by shrinking the radius
 * until the draw qualified, but a single 1 859 km outlier drags the whole rule
 * down to a third of its stated size, and against so weak a rule the draw of
 * course looks structured: it reported z ≈ −5 where the honest answer is −0.6.
 *
 * Allowing the *same number of lapses* instead keeps the rule at full strength
 * and compares the draw against orderings that comply exactly as well as it
 * does — which is the comparison the question actually asks for.
 */
export function countUnderRadius(sequence: RuleRound[], radiusOf: RadiusOf): number {
  let under = 0;
  for (let i = 1; i < sequence.length; i++) {
    const previous = sequence[i - 1];
    const current = sequence[i];
    if (previous.game !== current.game) continue;
    const required = radiusOf(previous);
    if (required === null || required <= 0) continue;
    if (distance(previous, current) < required) under++;
  }
  return under;
}

export interface ConstrainedOrderResult {
  repeats: PermutationResult;
  hops: PermutationResult;
  /** Orderings the sampler managed to build. */
  sampled: number;
  /** True when the constraint was too tight to resample honestly. */
  degenerate: boolean;
  /** Lapses each resampled ordering was allowed, matching the real draw's. */
  budget: number;
}

/** Random probes before a step gives up and scans the remaining rounds. */
const QUICK_TRIES = 8;

/**
 * Resample orderings that obey the exclusion rule as well as the real draw did.
 *
 * Built by randomised greedy with restarts: walk the rounds in a random order,
 * stepping only to one that clears the current round's radius. A run with no
 * legal step spends one of its lapses (see `countUnderRadius`) and, once those
 * are gone, is abandoned rather than repaired — repairing would quietly bias the
 * very distribution we're measuring against.
 */
export function constrainedOrderTest(
  placed: AuditRound[],
  radiusOf: RadiusOf,
  matrix: Float64Array,
  observedRepeats: number,
  observedHops: number,
  trials: number,
  rng: () => number,
): ConstrainedOrderResult | null {
  const n = placed.length;
  if (n < 4) return null;

  // Unknown radius → treat as unconstrained for that round, so a partly-loaded
  // season still resamples rather than silently refusing.
  const radius = placed.map((r) => radiusOf(r) ?? 0);
  const continents = placed.map((r) => r.continent);
  // Resampled orderings get the same allowance of under-radius hops the real
  // draw used, so the real draw is squarely inside the null it's tested against.
  const budget = countUnderRadius(placed, radiusOf);

  const repeatSamples: number[] = [];
  const hopSamples: number[] = [];
  /** Indices still unplaced; picking is swap-with-last, so removal is O(1). */
  const remaining = new Int32Array(n);
  const order = new Int32Array(n);
  const candidates: number[] = [];

  let attempts = 0;
  const maxAttempts = trials * 6;

  while (repeatSamples.length < trials && attempts < maxAttempts) {
    attempts++;
    for (let i = 0; i < n; i++) remaining[i] = i;
    let left = n;

    const take = (slot: number): number => {
      const value = remaining[slot];
      remaining[slot] = remaining[left - 1];
      left--;
      return value;
    };

    order[0] = take(Math.floor(rng() * left));
    let spare = budget;
    let stuck = false;

    for (let step = 1; step < n; step++) {
      const last = order[step - 1];
      const need = radius[last];
      const row = last * n;
      let pick = -1;

      // Most of the time a random unplaced round already clears the radius —
      // a 5 000 km exclusion leaves ~85% of the world open — so try a few at
      // random before falling back to scanning. Building the full candidate
      // list every step is O(n) and made this the slowest thing on the page.
      for (let attempt = 0; attempt < QUICK_TRIES && left > 0; attempt++) {
        const slot = Math.floor(rng() * left);
        if (matrix[row + remaining[slot]] >= need) {
          pick = take(slot);
          break;
        }
      }

      if (pick < 0) {
        candidates.length = 0;
        for (let i = 0; i < left; i++) if (matrix[row + remaining[i]] >= need) candidates.push(i);
        if (candidates.length > 0) {
          pick = take(candidates[Math.floor(rng() * candidates.length)]);
        } else if (spare > 0 && left > 0) {
          // Painted into a corner, but the real draw had lapses too — spend one
          // rather than throwing the whole ordering away.
          pick = take(Math.floor(rng() * left));
          spare--;
        } else {
          stuck = true;
          break;
        }
      }
      order[step] = pick;
    }
    if (stuck) continue;

    let repeats = 0;
    let total = 0;
    for (let i = 1; i < n; i++) {
      if (continents[order[i]] === continents[order[i - 1]]) repeats++;
      total += matrix[order[i - 1] * n + order[i]];
    }
    repeatSamples.push(repeats);
    hopSamples.push(total / (n - 1));
  }

  // Too few successes to say anything — the rule leaves almost no freedom.
  if (repeatSamples.length < Math.min(200, trials)) {
    return {
      repeats: summarise(observedRepeats, repeatSamples),
      hops: summarise(observedHops, hopSamples),
      sampled: repeatSamples.length,
      degenerate: true,
      budget,
    };
  }

  return {
    repeats: summarise(observedRepeats, repeatSamples),
    hops: summarise(observedHops, hopSamples),
    sampled: repeatSamples.length,
    degenerate: false,
    budget,
  };
}

/** Two-sided position of `observed` within a resampled distribution. */
function summarise(observed: number, samples: number[]): PermutationResult {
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
  const mean = samples.reduce((a, b) => a + b, 0) / trials;
  let varAcc = 0;
  for (const s of samples) varAcc += (s - mean) ** 2;
  const sd = Math.sqrt(varAcc / Math.max(1, trials - 1));
  const gap = Math.abs(observed - mean);
  let atLeastAsExtreme = 0;
  for (const s of samples) if (Math.abs(s - mean) >= gap - 1e-12) atLeastAsExtreme++;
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

/** Median of a numeric list. Returns null for an empty one. */
export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}
