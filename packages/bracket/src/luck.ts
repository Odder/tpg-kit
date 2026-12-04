// Two questions the bracket itself answers, once the forecast is cheap enough
// to run thousands of times.
//
// 1. Draw luck. A seeded bracket isn't random, so "was the draw kind to you?"
//    means: compared to what? We re-seed the whole field into the same bracket
//    shape at random, thousands of times, and place each player's real draw
//    inside their own distribution. A bottom seed with a brutal route reads
//    near 50% — that's just what being a bottom seed *is* — while someone who
//    genuinely dodged the sharks shows up in the tail. No normality assumed.
//
// 2. Leverage. For any match where we already know both players, we re-solve
//    the bracket twice — once supposing each of them wins — and compare the
//    two title pictures. The gap is how much the match matters, and the
//    per-player difference is exactly who should be rooting for whom.

import type { Bracket } from './bracket';
import { forecastBracket, leafSlots, type Forecast } from './forecast';
import type { TMatch } from './types';

/** mulberry32 — small deterministic PRNG, same one the rest of the app uses. */
export function createRng(seed: number): () => number {
  let t = seed >>> 0;
  return function () {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

export interface DrawLuck {
  /** Index into `bracket.participants`. */
  index: number;
  /** Expected matches won under the real bracket, results-blind. */
  actual: number;
  /** Mean expected wins across random re-seedings — what a neutral draw owes them. */
  neutral: number;
  /** Share of random draws that treated them worse. 0.5 = the draw was fair. */
  pct: number;
}

export interface DrawLuckOptions {
  redraws?: number;
  rngSeed?: number;
  onProgress?: (done: number, total: number) => void;
  signal?: { cancelled: boolean };
}

/**
 * Where each player's real draw sits inside the distribution of draws they
 * could have had. Deliberately results-blind: draw luck is a question about
 * the bracket, and folding in results would just re-measure form.
 */
export async function computeDrawLuck(bracket: Bracket, winProb: Float64Array, opts: DrawLuckOptions = {}): Promise<DrawLuck[]> {
  const n = bracket.participants.length;
  const redraws = opts.redraws ?? 2000;
  const rng = createRng(opts.rngSeed ?? (Math.random() * 0xffffffff) >>> 0);
  const slots = leafSlots(bracket);

  const actual = forecastBracket(bracket, winProb, { pinResults: false, lite: true }).expWins;

  const worse = new Float64Array(n);
  const ties = new Float64Array(n);
  const sum = new Float64Array(n);
  let sampled = 0;

  const order = new Int32Array(slots.length);
  for (let i = 0; i < slots.length; i++) order[i] = slots[i].participantIndex;

  const CHUNK = 50;
  for (let r = 0; r < redraws; r++) {
    if (opts.signal?.cancelled) break;
    // Fisher–Yates over the seeded-in positions.
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = order[i];
      order[i] = order[j];
      order[j] = tmp;
    }
    const { expWins } = forecastBracket(bracket, winProb, {
      pinResults: false,
      lite: true,
      assignment: order,
    });
    for (let i = 0; i < n; i++) {
      sum[i] += expWins[i];
      if (expWins[i] < actual[i]) worse[i]++;
      else if (expWins[i] === actual[i]) ties[i]++;
    }
    sampled++;
    if ((r + 1) % CHUNK === 0 || r === redraws - 1) {
      opts.onProgress?.(r + 1, redraws);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  const denom = Math.max(sampled, 1);
  return bracket.participants.map((_, i) => ({
    index: i,
    actual: actual[i],
    neutral: sum[i] / denom,
    pct: (worse[i] + 0.5 * ties[i]) / denom,
  }));
}

// ─────────────────────────────────────────────────────────────────────────
// Leverage
// ─────────────────────────────────────────────────────────────────────────

/**
 * Both players in a match, when both are already known — either seeded
 * straight in, or the winner of a match that's already been played.
 */
export function knownEntrants(bracket: Bracket, match: TMatch): [number | null, number | null] {
  const resolve = (side: 0 | 1): number | null => {
    const s = match.sides[side];
    if (s.kind === 'player') return s.participantId;
    if (s.kind === 'empty') return null;
    const feeder = bracket.matchById.get(s.matchId);
    if (feeder && feeder.state === 'complete' && feeder.winnerId !== null) return feeder.winnerId;
    return null;
  };
  return [resolve(0), resolve(1)];
}

export interface MatchLeverage {
  matchId: number;
  /** The two participant ids on the line. */
  contenders: [number, number];
  /** How far apart the two title pictures are (total variation, 0..1). */
  swing: number;
  /** Title odds for the whole field if side 0 / side 1 wins. */
  championIf: [Float64Array, Float64Array];
}

/**
 * Leverage for every match that's ready to play. Two extra bracket solves per
 * match — a few milliseconds all told, so it's recomputed alongside everything
 * else rather than cached.
 */
export function computeLeverage(bracket: Bracket, winProb: Float64Array): MatchLeverage[] {
  const out: MatchLeverage[] = [];
  for (const round of bracket.rounds) {
    for (const match of round.matches) {
      if (match.state === 'complete') continue;
      const [a, b] = knownEntrants(bracket, match);
      if (a === null || b === null) continue;

      const withA = forecastBracket(bracket, winProb, {
        lite: true,
        pins: new Map([[match.id, a]]),
      }).champion;
      const withB = forecastBracket(bracket, winProb, {
        lite: true,
        pins: new Map([[match.id, b]]),
      }).champion;

      let swing = 0;
      for (let i = 0; i < withA.length; i++) swing += Math.abs(withA[i] - withB[i]);
      out.push({ matchId: match.id, contenders: [a, b], swing: swing / 2, championIf: [withA, withB] });
    }
  }
  return out.sort((x, y) => y.swing - x.swing);
}

/**
 * For one player: which pending results help them, and by how much. Positive
 * means "root for the first name". Sorted by how much is at stake for them.
 *
 * Their own match is left out — that's not something you root for, it's
 * something you play.
 */
export function rootingInterest(
  leverage: MatchLeverage[],
  participantIndex: number,
  participantId?: number,
): { matchId: number; contenders: [number, number]; delta: number }[] {
  return leverage
    .filter((l) => participantId === undefined || !l.contenders.includes(participantId))
    .map((l) => ({
      matchId: l.matchId,
      contenders: l.contenders,
      delta: l.championIf[0][participantIndex] - l.championIf[1][participantIndex],
    }))
    .filter((r) => Math.abs(r.delta) > 1e-6)
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
}

/** Title odds ordered high→low, for the "who's favourite" lists. */
export function rankedChampions(forecast: Forecast, bracket: Bracket): { index: number; p: number }[] {
  return bracket.participants
    .map((_, i) => ({ index: i, p: forecast.champion[i] }))
    .filter((e) => e.p > 0)
    .sort((a, b) => b.p - a.p);
}
