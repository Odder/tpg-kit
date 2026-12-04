// Exact analytics on top of the distance matrix — no Monte Carlo involved.
//
// Strength: a full round-robin of every player against every other player,
// evaluated over the entire land-seed pool. A player's strength is their
// expected score versus the whole field (win = 1, draw = ½), like a chess
// performance rating. It's "how good is your coverage really", independent of
// the group you landed in — which lets us power-seed players and rate groups.
//
// Performance: once matches are played, compare the points a player actually
// banked against what the model expected for those exact fixtures. Upsets are
// decisive results the model gave the winner a low chance of taking.

import type { WCData, WCMatch } from './types';
import { matchOutcome } from './standings';
import { NO_DATA_DISTANCE_KM } from './simulate';

export interface PlayerPerformance {
  name: string;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  /** Match points actually earned (3/1/0 per match, all rounds). */
  points: number;
  /** Points the model expected from those same fixtures. */
  expPoints: number;
  /** points − expPoints. Positive = overperforming. */
  delta: number;
  /** Sum of the per-match point variances — the honest yardstick for delta. */
  varPoints: number;
  /** delta in standard deviations: how unlikely this run of form is. */
  zScore: number;
}

export interface UpsetInfo {
  match: WCMatch;
  winner: string;
  loser: string;
  /** Pre-match probability the model gave the winner. */
  winnerProb: number;
}

export interface GroupStrength {
  group: string;
  /** Mean strength of the members (0..1). */
  avg: number;
  members: { name: string; strength: number }[];
}

export interface WCAnalytics {
  /** Index order matches `WCData.players`. */
  names: string[];
  indexByName: Map<string, number>;
  /** n×n flattened: win[i*n+j] = P(i beats j); draw is symmetric. */
  win: Float64Array;
  draw: Float64Array;
  /** Expected score vs the field (0..1), index-aligned with `names`. */
  strength: Float64Array;
  /** 1-based power seeding by strength. */
  seedByName: Map<string, number>;
  /** All groups sorted strongest → weakest. */
  groupStrengths: GroupStrength[];
  performance: Map<string, PlayerPerformance>;
  /** Decisive played matches the winner was an underdog in, biggest shock first. */
  upsets: UpsetInfo[];
}

/**
 * The pairwise round-robin core: from each player's distance row over the seed
 * pool, compute P(i beats j) / P(draw) for every pair, and each player's
 * strength = expected score vs the whole field (win 1, draw ½), 0..1.
 *
 * Field-relative by construction — a player's strength depends on who else is
 * in `rows`. Extracted so it can be reused outside the World Cup (e.g. baking a
 * leaderboard's per-competitor strength) without dragging in WCData.
 */
export function pairwiseStrength(rows: (Float64Array | null)[], seedCount: number): { win: Float64Array; draw: Float64Array; strength: Float64Array } {
  const n = rows.length;
  const win = new Float64Array(n * n);
  const draw = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    const ri = rows[i];
    for (let j = i + 1; j < n; j++) {
      const rj = rows[j];
      let wi = 0;
      let wj = 0;
      let dr = 0;
      if (seedCount > 0) {
        for (let s = 0; s < seedCount; s++) {
          const di = ri ? ri[s] : NO_DATA_DISTANCE_KM;
          const dj = rj ? rj[s] : NO_DATA_DISTANCE_KM;
          const outcome = matchOutcome(di, dj);
          if (outcome === 'p1') wi++;
          else if (outcome === 'p2') wj++;
          else dr++;
        }
      }
      const total = Math.max(seedCount, 1);
      win[i * n + j] = wi / total;
      win[j * n + i] = wj / total;
      draw[i * n + j] = dr / total;
      draw[j * n + i] = dr / total;
    }
  }

  const strength = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let score = 0;
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      score += win[i * n + j] + 0.5 * draw[i * n + j];
    }
    strength[i] = n > 1 ? score / (n - 1) : 0;
  }

  return { win, draw, strength };
}

export function computeAnalytics(data: WCData, rowByName: Map<string, Float64Array | null>, seedCount: number): WCAnalytics {
  const names = data.players.map((p) => p.name);
  const n = names.length;
  const indexByName = new Map<string, number>();
  names.forEach((name, i) => indexByName.set(name, i));
  const rows = names.map((name) => rowByName.get(name) ?? null);

  // ── Pairwise round-robin + strength over the full seed pool ──
  const { win, draw, strength } = pairwiseStrength(rows, seedCount);

  const seedOrder = names.map((name, i) => ({ name, s: strength[i] })).sort((a, b) => b.s - a.s || a.name.localeCompare(b.name));
  const seedByName = new Map<string, number>();
  seedOrder.forEach((e, rank) => seedByName.set(e.name, rank + 1));

  // ── Group strength ──
  const groupStrengths: GroupStrength[] = [...data.groups.keys()].sort().map((group) => {
    const members = data.groups
      .get(group)!
      .map((name) => ({ name, strength: strength[indexByName.get(name)!] }))
      .sort((a, b) => b.strength - a.strength);
    const avg = members.length ? members.reduce((acc, m) => acc + m.strength, 0) / members.length : 0;
    return { group, avg, members };
  });
  groupStrengths.sort((a, b) => b.avg - a.avg);

  // ── Performance vs expectation, and upsets ──
  const performance = new Map<string, PlayerPerformance>();
  const perf = (name: string): PlayerPerformance => {
    let p = performance.get(name);
    if (!p) {
      p = {
        name,
        played: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        points: 0,
        expPoints: 0,
        delta: 0,
        varPoints: 0,
        zScore: 0,
      };
      performance.set(name, p);
    }
    return p;
  };
  for (const name of names) perf(name);

  const upsets: UpsetInfo[] = [];

  for (const m of data.matches) {
    if (m.s1 === null || m.s2 === null) continue;
    const i = indexByName.get(m.p1);
    const j = indexByName.get(m.p2);
    if (i === undefined || j === undefined) continue;

    const p1 = perf(m.p1);
    const p2 = perf(m.p2);
    // Matches can't draw — exact distance ties get replayed, so a tied seed
    // is worth half a win in expectation.
    const q1 = win[i * n + j] + 0.5 * draw[i * n + j];
    const q2 = win[j * n + i] + 0.5 * draw[i * n + j];
    p1.played++;
    p2.played++;
    p1.expPoints += 3 * q1;
    p2.expPoints += 3 * q2;
    // Var(points) per match: X ∈ {3, 0} with P(win) = q.
    p1.varPoints += 9 * q1 * (1 - q1);
    p2.varPoints += 9 * q2 * (1 - q2);

    const outcome = matchOutcome(m.s1, m.s2);
    if (outcome === 'draw') {
      // Theoretical exact tie in real data — shared point as a safe fallback.
      p1.draws++;
      p2.draws++;
      p1.points += 1;
      p2.points += 1;
    } else {
      const [w, l, prob] = outcome === 'p1' ? [p1, p2, q1] : [p2, p1, q2];
      w.wins++;
      w.points += 3;
      l.losses++;
      if (prob < 0.5) {
        upsets.push({
          match: m,
          winner: w.name,
          loser: l.name,
          winnerProb: prob,
        });
      }
    }
  }

  for (const p of performance.values()) {
    p.delta = p.points - p.expPoints;
    p.zScore = p.varPoints > 1e-9 ? p.delta / Math.sqrt(p.varPoints) : 0;
  }
  upsets.sort((a, b) => a.winnerProb - b.winnerProb);

  return {
    names,
    indexByName,
    win,
    draw,
    strength,
    seedByName,
    groupStrengths,
    performance,
    upsets,
  };
}

/** P(a beats b) / P(draw) straight from the pairwise matrices. */
export function pairOdds(analytics: WCAnalytics, a: string, b: string): { win: number; draw: number; loss: number } | null {
  const i = analytics.indexByName.get(a);
  const j = analytics.indexByName.get(b);
  if (i === undefined || j === undefined) return null;
  const n = analytics.names.length;
  return {
    win: analytics.win[i * n + j],
    draw: analytics.draw[i * n + j],
    loss: analytics.win[j * n + i],
  };
}

/**
 * Where a result lands in a player's own coverage distribution: the fraction
 * of land seeds they'd score *better* than this on. 0 = dream target,
 * 1 = nightmare target.
 */
export function distancePercentileOf(row: Float64Array, value: number): number {
  let below = 0;
  for (let s = 0; s < row.length; s++) {
    if (row[s] < value) below++;
  }
  return row.length > 0 ? below / row.length : 0;
}

// ─────────────────────────────────────────────────────────────────────────
// Normal-distribution helpers (for draw luck & the Bribe Tracker™)
// ─────────────────────────────────────────────────────────────────────────

/** Standard normal CDF Φ(z) (Abramowitz & Stegun 7.1.26, |err| < 1.5e-7). */
export function normalCdf(z: number): number {
  const sign = z < 0 ? -1 : 1;
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return 0.5 * (1 + sign * erf);
}

/** Standard normal quantile Φ⁻¹(p) (Acklam's rational approximation). */
export function normalQuantile(p: number): number {
  if (p <= 0 || p >= 1) return p <= 0 ? -Infinity : Infinity;
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const pLow = 0.02425;

  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > 1 - pLow) {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  const q = p - 0.5;
  const r = q * q;
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

// ─────────────────────────────────────────────────────────────────────────
// Bribe Tracker™
// ─────────────────────────────────────────────────────────────────────────

export interface BribeEntry {
  name: string;
  group: string;
  /** Monte Carlo draw-luck percentile (0..1). */
  drawPct: number;
  /** Form: points-vs-expectation in σ units. */
  perfZ: number;
  played: number;
  /** Combined suspicion 0..1 — Φ of the pooled z. */
  score: number;
  /** The public dial: −100 (anti-corrupt) … 0 (neutral) … +100 (fully bought). */
  meter: number;
  verdict: string;
}

// Verdict pools per suspicion tier, with tier bounds expressed on the meter
// scale (meter = (Φ(z) − 0.5) · 200): +50 / +25 / +10 / −25 / −50. Each
// player gets one picked by a salted hash of their name — different between
// neighbors, fresh every recompute. The lucky tiers read as accusations,
// because we both know what happened.
const BRIBE_VERDICTS: { min: number; labels: string[] }[] = [
  {
    min: 0.75, // meter ≥ +50
    labels: [
      'guilty. next case',
      'seize the assets — all of them',
      'we have the wire receipts and the witnesses',
      'name your accomplices',
      'the committee votes to convict',
      'caught red-handed, briefcase still open',
      'this stopped being a statistics question',
      'the evidence room needed a second shelf',
      'the draw ceremony was a transaction',
      'bought every coin flip since June',
      'their bank statement reads like a confession',
      'extradition paperwork in progress',
      'the trophy ships with handcuffs',
      'we found the second briefcase',
      'stop counting the winnings and lawyer up',
      '{organiser} is on their payroll — that is a fact',
      'we have the {organiser} group chat logs',
      'corruption so loud it has a fanbase',
      'they did it. the math says so',
      'fraud with extra steps and great results',
      'every audit ends at their door',
      'the receipts have receipts',
      'paid for the bracket, the refs, and the weather',
      'this percentile is a criminal record',
      'their luck pleads the fifth',
      'confiscate the winnings, ask questions later',
      'an arrest warrant with a leaderboard rank',
      "the fix wasn't subtle and neither are we",
      'the integrity committee resigned in protest',
      "we're past suspicion — this is bookkeeping",
      'flight risk. impound the briefcase',
    ],
  },
  {
    min: 0.625, // meter ≥ +25
    labels: [
      'explain yourself — under oath',
      'the briefcase has been spotted and photographed',
      "we've already called their bank",
      'that draw was purchased, not drawn',
      'their cousin runs the lottery — confirmed',
      'stop "winning" coin flips where we can see',
      'the envelope was thick and so is the file',
      'luck like this comes with an invoice',
      'they know a guy — we know him too',
      'their accountant called: please stop',
      'paid in cash, caught on camera',
      '{organiser} denies the relationship',
      'seen buying {organiser} dinner',
      'the second phone is ringing',
      '"gift"? in this economy?',
      'we found three of the receipts',
      'that good fortune has a sort code',
      'donations made, favors returned — noted',
      '"just lucky" is not a legal defense',
      'the committee knows their coffee order. explain',
      'this percentile gets subpoenaed',
      '"no comment" was the wrong answer',
      'the math would like a word, in private',
      'funds of conspicuously unexplained origin',
      'we saw the wink at the draw ceremony',
      'somebody owes somebody — we have names',
      "the bracket doesn't smile for free",
      'punctual fortune, suspicious calendar',
      'their lucky charm has a routing number',
      'witnesses describe a handshake and a nod',
      'probability has filed formal charges',
    ],
  },
  {
    min: 0.55, // meter ≥ +10
    labels: [
      'suspiciously comfortable',
      'a few favors were owed',
      'bought the bracket a drink',
      'friends in convenient places',
      'nothing illegal, plenty immoral',
      'karma is on retainer',
      'just vibes — expensive vibes',
      'the universe got a small tip',
      'rounding errors keep landing their way',
      'wins the toss a lot, statistically speaking',
      'knows which palms to warm',
      'their luck has a loyalty program',
      'small bribes, big smiles',
      'greased exactly one wheel',
      '{organiser} accepts Venmo, apparently',
      'laughed at the right {organiser} joke',
      'coincidences with a subscription fee',
      'petty corruption, premium results',
      'tips well, draws better',
      'the fine print favors them',
      'someone put in a good word — for a fee',
      'luck adjacent to a transaction',
      'their horseshoe came with a receipt',
      'budget bribery, honest results',
      'allegedly clean, conveniently lucky',
      'the spreadsheet raised an eyebrow',
      'one deposit away from a hearing',
      'fortunate, in a billable way',
      'the dice owe them lunch',
      'minor favors, compounding daily',
      'plausible deniability, implausible draws',
    ],
  },
  {
    min: 0.375, // meter ≥ −25: the natty middle band
    labels: [
      'fully natty',
      'clean as a whistle',
      'earns it the boring way',
      'plays the map, not the system',
      'the audit came back spotless',
      'pays full price like a sucker',
      'integrity unfortunately intact',
      'no notes — disappointingly honest',
      'grinds while others bribe',
      'too organized to need corruption',
      'the control group',
      'honest to the point of concern',
      'would not even bribe a parking meter',
      'luck and skill in lawful amounts',
      'files their taxes early, probably',
      'the model vouches for them',
      'nothing to declare',
      'boringly legitimate',
      'plays it straight, lands in the middle',
      'cleared on all counts',
      'their receipts are just groceries',
      'zero shell companies on record',
      'exactly as lucky as they deserve',
      'the statisticians nodded approvingly',
      'paid for nothing, got exactly that',
      'a beacon of mediocre fortune',
      'tragically incorruptible',
      'clean conscience, average draw',
      'no anomalies detected — sadly',
      'certified organic results',
    ],
  },
  {
    min: 0.25, // meter ≥ −50
    labels: [
      'paid the wrong guy',
      'the bribe bounced',
      'sent the briefcase to a scammer',
      'bought a curse by accident',
      'their fixer ghosted them',
      'tipped the universe, got nothing back',
      'refund request pending',
      'should ask for a receipt next time',
      'invested in the wrong official',
      'the envelope came back "return to sender"',
      'bribed a guy who quit the next day',
      'their luck is stuck in escrow',
      'wired money to a typo',
      'the favor expired before the draw',
      'paid retail for wholesale misfortune',
      'their inside guy got locked out',
      'the handshake did not take',
      'bet on the wrong conspiracy',
      'corruption rejected their application',
      'even the black market said no',
      'the fixer fixed it for someone else',
      'premium bribe, clearance draw',
      'their kickback kicked back',
      'negotiated themselves into a worse group',
      'the deal fell through — so did the floor',
      'spent the budget, kept the bad luck',
      'scammed by a fortune teller first',
      'the dice took the money and ran',
      'bribed the wrong sport entirely',
      'receipts: yes, results: no',
    ],
  },
  {
    min: -1,
    labels: [
      'getting scammed by their fixer',
      'personally owed money by the RNG',
      '{organiser} wants them gone',
      'personally blocked by {organiser}',
      'sponsored by misfortune itself',
      'someone bribed against them',
      'cursed by a disgruntled bookie',
      'the briefcase was full of homework',
      'filing a formal complaint with fate',
      'paid protection money, got a protection racket',
      'the simulation has a personal grudge',
      'a rival funded this draw',
      'the lottery balls flinch at their name',
      'somebody paid extra for this outcome',
      'clearly owed the universe money',
      'the anti-bribe: paying to suffer',
      'their voodoo doll has a sponsor',
      'sabotage — with a paper trail',
      'the committee lost their file on purpose',
      'drew the short straw twice in a row',
      "fate's least favorite customer",
      'blacklisted by luck itself',
      'the RNG skips their songs',
      'their enemies tip generously',
      'insured against luck — policy active',
      'the draw was personal',
      'banned from casinos for losing too much',
      'statistically bullied',
      'misfortune has them on retainer',
      'the universe filed a restraining order',
      'born under a paywalled star',
    ],
  },
];

/** Small string hash — spreads verdicts so neighbors get different lines. */
function nameHash(name: string): number {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function pickVerdict(name: string, score: number, salt: number, organiser: string): string {
  const tier = BRIBE_VERDICTS.find((v) => score >= v.min)!;
  // XOR yields a signed 32-bit int — force unsigned before the modulo.
  return tier.labels[((nameHash(name) ^ salt) >>> 0) % tier.labels.length].replace('{organiser}', () => organiser);
}

export interface BribeTrackerOptions {
  /**
   * Who the `{organiser}` verdicts name: the cup's organiser, whose name the app reads from the
   * cup's config with its data source. Without one they say "the organiser".
   */
  organiser?: string;
}

/**
 * Bribe Tracker™ — pools Monte Carlo draw luck with the on-pitch form
 * z-score into one suspicion percentile. The luck percentile is converted to
 * a z (clamped so a finite redraw sample can't produce ±∞), pooled with the
 * form z, and pushed back through Φ. Entirely a joke. Probably.
 */
export function computeBribeTracker(
  analytics: WCAnalytics,
  drawLuck: { name: string; group: string; pct: number }[],
  options: BribeTrackerOptions = {},
): BribeEntry[] {
  // Fresh salt per computation: every refresh deals a new round of verdicts,
  // while the name hash keeps neighbors on different lines.
  const salt = (Math.random() * 0xffffffff) >>> 0;
  return drawLuck
    .map((e) => {
      const perf = analytics.performance.get(e.name);
      const perfZ = perf?.zScore ?? 0;
      const played = perf?.played ?? 0;
      const luckZ = Math.max(-3, Math.min(3, normalQuantile(Math.min(Math.max(e.pct, 0.001), 0.999))));
      // Shrink form toward zero while the sample is tiny — a +2σ from one
      // match is much weaker evidence than +2σ over six. √(n/(n+2)) keeps
      // ~58% of the weight after 1 match, ~77% after 3, → 1 as n grows.
      const shrunkPerfZ = perfZ * Math.sqrt(played / (played + 2));
      // Two ~standard-normal components pooled; √2 keeps the scale honest.
      const combined = (luckZ + shrunkPerfZ) / Math.SQRT2;
      const score = normalCdf(combined);
      return {
        name: e.name,
        group: e.group,
        drawPct: e.pct,
        perfZ,
        played,
        score,
        meter: (score - 0.5) * 200,
        verdict: pickVerdict(e.name, score, salt, options.organiser ?? 'the organiser'),
      };
    })
    .sort((a, b) => b.score - a.score);
}
