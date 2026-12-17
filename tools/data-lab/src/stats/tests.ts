/**
 * Small, dependency-free statistics kit — the maths behind the Data Lab's
 * fairness audit (`src/pages/labs/`).
 *
 * Everything here is pure and deterministic: the Monte-Carlo helpers take an
 * explicit `rng`, so the same data always produces the same p-value. An audit
 * that reported a different number on every refresh would be worthless as
 * evidence, and "run it yourself and get my number" is the whole point.
 */

// ─── special functions ───

/** log Γ(x), Lanczos approximation (x > 0). ~15 significant digits. */
export function lnGamma(x: number): number {
  // biome-ignore lint/correctness/noPrecisionLoss: Numerical Recipes' coefficients as printed; each literal parses to the nearest double, the value that runs
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x;
  let tmp = x + 5.5;
  tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000000190015;
  for (let j = 0; j < 6; j++) ser += c[j] / ++y;
  // biome-ignore lint/correctness/noPrecisionLoss: Numerical Recipes' sqrt(2 pi) as printed; it parses to the nearest double, the value that runs
  return -tmp + Math.log((2.5066282746310005 * ser) / x);
}

/** log of the binomial coefficient C(n, k). */
export function lnChoose(n: number, k: number): number {
  return lnGamma(n + 1) - lnGamma(k + 1) - lnGamma(n - k + 1);
}

/**
 * Regularised upper incomplete gamma Q(s, x) = Γ(s, x) / Γ(s).
 * Series below the crossover, continued fraction above (Numerical Recipes).
 */
export function gammaUpperRegularised(s: number, x: number): number {
  if (!(s > 0) || x < 0) return NaN;
  if (x === 0) return 1;
  if (x < s + 1) {
    // Series for the *lower* regularised P(s, x), then complement.
    let ap = s;
    let sum = 1 / s;
    let del = sum;
    for (let n = 0; n < 1000; n++) {
      ap++;
      del *= x / ap;
      sum += del;
      if (Math.abs(del) < Math.abs(sum) * 1e-16) break;
    }
    return 1 - sum * Math.exp(-x + s * Math.log(x) - lnGamma(s));
  }
  // Continued fraction (modified Lentz).
  const tiny = 1e-300;
  let b = x + 1 - s;
  let c = 1 / tiny;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 1000; i++) {
    const an = -i * (i - s);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < tiny) d = tiny;
    c = b + an / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-16) break;
  }
  return Math.exp(-x + s * Math.log(x) - lnGamma(s)) * h;
}

/** Upper-tail probability P(χ²_df ≥ x). */
export function chiSquareUpperTail(x: number, df: number): number {
  if (!(df > 0) || x < 0) return NaN;
  if (x === 0) return 1;
  return gammaUpperRegularised(df / 2, x / 2);
}

/** Two-tailed p for a standard normal deviate, via erfc. */
export function normalTwoTailed(z: number): number {
  return erfc(Math.abs(z) / Math.SQRT2);
}

/** Complementary error function — Numerical Recipes' erfcc, ~1.2e-7 absolute. */
export function erfc(x: number): number {
  const z = Math.abs(x);
  const t = 2 / (2 + z);
  const ty = 4 * t - 2;
  const cof = [
    // biome-ignore lint/correctness/noPrecisionLoss: Numerical Recipes' coefficients as printed; each literal parses to the nearest double, the value that runs
    -1.3026537197817094, 6.4196979235649026e-1, 1.9476473204185836e-2, -9.561514786808631e-3, -9.46595344482036e-4, 3.66839497852761e-4, 4.2523324806907e-5,
    -2.0278578112534e-5, -1.624290004647e-6, 1.30365583558e-6, 1.5626441722e-8, -8.5238095915e-8, 6.529054439e-9, 5.059343495e-9, -9.91364156e-10,
    -2.27365122e-10, 9.6467911e-11, 2.394038e-12, -6.886027e-12, 8.94487e-13, 3.13092e-13, -1.12708e-13, 3.81e-16, 7.106e-15,
  ];
  let d = 0;
  let dd = 0;
  for (let j = cof.length - 1; j > 0; j--) {
    const tmp = d;
    d = ty * d - dd + cof[j];
    dd = tmp;
  }
  const ans = t * Math.exp(-z * z + 0.5 * (cof[0] + ty * d) - dd);
  return x >= 0 ? ans : 2 - ans;
}

// ─── goodness of fit ───

export interface ChiSquareResult {
  chi2: number;
  df: number;
  /** Asymptotic upper-tail p. Trust it only when every expected count ≥ 5. */
  p: number;
  /** True when some expected count is below 5 — prefer the Monte-Carlo p. */
  lowExpected: boolean;
}

/**
 * Pearson χ² goodness of fit of `observed` counts against `probabilities`
 * (which must sum to 1, one per category, same order).
 */
export function chiSquareGoodnessOfFit(observed: number[], probabilities: number[]): ChiSquareResult {
  const n = observed.reduce((a, b) => a + b, 0);
  let chi2 = 0;
  let lowExpected = false;
  for (let i = 0; i < observed.length; i++) {
    const e = n * probabilities[i];
    if (e <= 0) continue;
    if (e < 5) lowExpected = true;
    chi2 += (observed[i] - e) ** 2 / e;
  }
  const df = Math.max(1, observed.length - 1);
  return { chi2, df, p: chiSquareUpperTail(chi2, df), lowExpected };
}

/**
 * Exact two-sided binomial p for `k` successes in `n` trials at rate `p`,
 * by the method of small p-values: sum every outcome no more likely than the
 * one observed. No normal approximation — categories here get small.
 */
export function binomialTwoSided(k: number, n: number, p: number): number {
  if (n <= 0) return 1;
  if (p <= 0) return k === 0 ? 1 : 0;
  if (p >= 1) return k === n ? 1 : 0;
  const lnP = Math.log(p);
  const lnQ = Math.log1p(-p);
  const lnPmf = (i: number) => lnChoose(n, i) + i * lnP + (n - i) * lnQ;
  // Relative slack absorbs float noise on outcomes that are exactly as likely.
  const threshold = lnPmf(k) + 1e-9;
  let sum = 0;
  for (let i = 0; i <= n; i++) {
    const l = lnPmf(i);
    if (l <= threshold) sum += Math.exp(l);
  }
  return Math.min(1, sum);
}

/**
 * Holm–Bonferroni step-down adjustment. Returns adjusted p-values in the
 * caller's original order. Testing six continents at once would otherwise
 * turn one lucky continent into a "finding".
 */
export function holmAdjust(pValues: number[]): number[] {
  const order = pValues.map((p, i) => ({ p, i })).sort((a, b) => a.p - b.p);
  const out = new Array<number>(pValues.length);
  let running = 0;
  order.forEach((entry, rank) => {
    const adjusted = Math.min(1, Math.max(running, entry.p * (pValues.length - rank)));
    out[entry.i] = adjusted;
    running = adjusted;
  });
  return out;
}

// ─── deterministic RNG ───

/** mulberry32 — small, fast, good enough for resampling. */
export function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher–Yates, in place. */
export function shuffleInPlace<T>(items: T[], rng: () => number): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

/**
 * Monte-Carlo p for the χ² statistic: draw `trials` multinomial samples of the
 * same size under `probabilities` and count how often they are at least as
 * extreme. Uses the (x+1)/(m+1) estimator, so it never returns a bare 0 — the
 * honest reading of "0 out of 20 000" is "below 1 in 20 001", not "impossible".
 */
export function monteCarloChiSquareP(observed: number[], probabilities: number[], trials: number, rng: () => number): number {
  const n = observed.reduce((a, b) => a + b, 0);
  const k = probabilities.length;
  const cumulative: number[] = [];
  let acc = 0;
  for (const p of probabilities) {
    acc += p;
    cumulative.push(acc);
  }
  const expected = probabilities.map((p) => n * p);
  const statistic = (counts: number[]) => {
    let s = 0;
    for (let i = 0; i < k; i++) {
      if (expected[i] <= 0) continue;
      s += (counts[i] - expected[i]) ** 2 / expected[i];
    }
    return s;
  };

  const target = statistic(observed);
  const counts = new Array<number>(k);
  let atLeastAsExtreme = 0;
  for (let t = 0; t < trials; t++) {
    counts.fill(0);
    for (let i = 0; i < n; i++) {
      const u = rng();
      let j = 0;
      while (j < k - 1 && u > cumulative[j]) j++;
      counts[j]++;
    }
    if (statistic(counts) >= target - 1e-12) atLeastAsExtreme++;
  }
  return (atLeastAsExtreme + 1) / (trials + 1);
}

export interface PermutationResult {
  /** The statistic on the real sequence. */
  observed: number;
  /** Mean of the statistic across shuffles — what chance alone looks like. */
  expected: number;
  /** Spread of the shuffled statistic. */
  sd: number;
  /** (observed − expected) / sd. */
  z: number;
  /** Two-sided p from the shuffle distribution, (x+1)/(m+1). */
  p: number;
  /** 98% Wilson bounds on that p — it is itself an estimate from `trials`. */
  pInterval: [number, number];
  /** The middle 98% of the shuffled statistic: what chance actually produces. */
  interval: [number, number];
  trials: number;
}

/**
 * Two-sided permutation test: shuffle the sequence `trials` times, recompute
 * `statistic`, and see how unusual the real ordering is.
 *
 * This conditions on the values actually drawn, so it says nothing about *what*
 * was picked and everything about the *order* it was picked in — which makes it
 * immune to any argument about the right land model.
 */
export function permutationTest<T>(sequence: T[], statistic: (seq: T[]) => number, trials: number, rng: () => number): PermutationResult {
  const observed = statistic(sequence);
  const work = sequence.slice();
  const samples: number[] = [];
  let atLeastAsExtreme = 0;
  let sum = 0;
  for (let t = 0; t < trials; t++) {
    shuffleInPlace(work, rng);
    const s = statistic(work);
    samples.push(s);
    sum += s;
  }
  const mean = sum / Math.max(1, trials);
  let varAcc = 0;
  for (const s of samples) varAcc += (s - mean) ** 2;
  const sd = Math.sqrt(varAcc / Math.max(1, trials - 1));
  const gap = Math.abs(observed - mean);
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

// ─── intervals ───

/**
 * The level every interval on the Data Lab is quoted at.
 *
 * 98% rather than the reflexive 95%: this page exists to say whether a draw is
 * off, and a wider interval is the conservative direction — a continent only
 * gets called out when it sits outside a range chance clears 98 times in 100.
 * Note that raising the level *widens* intervals; it is not a precision knob,
 * and no amount of resampling narrows them (see `monteCarloPInterval` for the
 * quantity that does shrink with more runs).
 */
export const INTERVAL_LEVEL = 0.98;

/** 95% two-sided normal deviate. */
export const Z95 = 1.959963985;
/** 98% two-sided normal deviate. */
export const Z98 = 2.326347874;

/**
 * Wilson score interval for a proportion. Preferred over the textbook
 * `p ± z·√(p(1−p)/n)` because that one produces impossible bounds (below 0,
 * above 1) exactly where this page spends its time — continents with a handful
 * of rounds against a small expected share.
 */
export function wilsonInterval(successes: number, trials: number, z = Z98): [number, number] {
  if (trials <= 0) return [0, 0];
  const p = successes / trials;
  const z2 = z * z;
  const denominator = 1 + z2 / trials;
  const centre = (p + z2 / (2 * trials)) / denominator;
  const spread = (z * Math.sqrt((p * (1 - p)) / trials + z2 / (4 * trials * trials))) / denominator;
  return [Math.max(0, centre - spread), Math.min(1, centre + spread)];
}

/** Value at quantile `q` (0–1) of an ascending sorted array, interpolated. */
export function quantileOfSorted(sorted: ArrayLike<number>, q: number): number {
  const n = sorted.length;
  if (n === 0) return NaN;
  if (n === 1) return sorted[0];
  const position = Math.min(n - 1, Math.max(0, q * (n - 1)));
  const low = Math.floor(position);
  const high = Math.ceil(position);
  if (low === high) return sorted[low];
  return sorted[low] + (sorted[high] - sorted[low]) * (position - low);
}

/**
 * Central interval of a sample — the range the middle `level` of draws fell in.
 * This is what "a fair draw would have given between X and Y" means on the page.
 */
export function centralInterval(samples: ArrayLike<number>, level = INTERVAL_LEVEL): [number, number] {
  const n = samples.length;
  if (n === 0) return [NaN, NaN];
  const sorted = Array.from(samples).sort((a, b) => a - b);
  const tail = (1 - level) / 2;
  return [quantileOfSorted(sorted, tail), quantileOfSorted(sorted, 1 - tail)];
}

/**
 * Central interval of Binomial(n, p) as counts — the analytic twin of
 * `centralInterval`, for the nulls that don't need simulating.
 */
export function binomialInterval(n: number, p: number, level = INTERVAL_LEVEL): [number, number] {
  if (n <= 0) return [0, 0];
  if (p <= 0) return [0, 0];
  if (p >= 1) return [n, n];
  const tail = (1 - level) / 2;
  const lnP = Math.log(p);
  const lnQ = Math.log1p(-p);
  let cumulative = 0;
  let low = 0;
  let high = n;
  let haveLow = false;
  for (let k = 0; k <= n; k++) {
    cumulative += Math.exp(lnChoose(n, k) + k * lnP + (n - k) * lnQ);
    if (!haveLow && cumulative >= tail) {
      low = k;
      haveLow = true;
    }
    if (cumulative >= 1 - tail) {
      high = k;
      break;
    }
  }
  return [low, high];
}

/**
 * How precise a Monte-Carlo p-value is. With m resamples the estimate is itself
 * a proportion, and quoting it to four decimals when only 2 000 runs back it is
 * false precision — this is the honest error bar on that number.
 */
export function monteCarloPInterval(atLeastAsExtreme: number, trials: number): [number, number] {
  return wilsonInterval(atLeastAsExtreme, trials);
}

/** Format an interval of counts compactly. */
export function formatInterval([low, high]: [number, number], digits = 0): string {
  return `${low.toFixed(digits)}–${high.toFixed(digits)}`;
}

/** Format a p-value for display — small ones as "< 1 in N", never as "0". */
export function formatP(p: number): string {
  if (!Number.isFinite(p)) return '—';
  if (p >= 0.01) return p.toFixed(3);
  if (p >= 0.0001) return p.toFixed(5);
  const odds = Math.round(1 / p);
  return `1 in ${odds.toLocaleString('en-US')}`;
}
