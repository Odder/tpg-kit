// Everything that isn't the forecast: how good the seeding was, how balanced
// the draw is, and — once matches start landing — who's beating the model and
// who's being beaten by it.
//
// All of it reads off two things: the pairwise win matrix (exact, over the
// whole land-seed pool) and the results Challonge reports. Nothing here
// samples anything.

import type { Bracket } from './bracket';
import type { TMatch, TParticipant } from './types';

/** P(i beats j), draws split, straight out of the pairwise matrix. */
export function winProbOf(winProb: Float64Array, n: number, i: number, j: number): number {
  return winProb[i * n + j];
}

/**
 * Build the "who beats whom" matrix the whole page runs on, from the raw
 * win/draw matrices the coverage model produces. A real match can't end level
 * — an exact distance tie just gets replayed — so a tie is worth half a win.
 */
export function splitDraws(win: Float64Array, draw: Float64Array): Float64Array {
  const out = new Float64Array(win.length);
  for (let k = 0; k < win.length; k++) out[k] = win[k] + 0.5 * draw[k];
  return out;
}

// ─────────────────────────────────────────────────────────────────────────
// Seeding
// ─────────────────────────────────────────────────────────────────────────

export interface SeedCheck {
  index: number;
  participant: TParticipant;
  /** The seed the organisers gave them. */
  officialSeed: number;
  /** Where the coverage model would have seeded them. */
  powerRank: number;
  /** officialSeed − powerRank. Positive = seeded lower than they deserve. */
  delta: number;
  strength: number;
}

/** 1-based power ranking by field-relative strength, strongest first. */
export function powerRanks(strength: Float64Array): Int32Array {
  const order = Array.from({ length: strength.length }, (_, i) => i).sort((a, b) => strength[b] - strength[a]);
  const rank = new Int32Array(strength.length);
  order.forEach((idx, r) => (rank[idx] = r + 1));
  return rank;
}

export function seedCheck(bracket: Bracket, strength: Float64Array): SeedCheck[] {
  const rank = powerRanks(strength);
  return bracket.participants.map((p, i) => ({
    index: i,
    participant: p,
    officialSeed: p.seed,
    powerRank: rank[i],
    delta: p.seed - rank[i],
    strength: strength[i],
  }));
}

/**
 * Spearman correlation between the official seeding and the model's ranking —
 * one number for "did the seeding get it right?". Both are dense 1..n
 * rankings, so the shortcut formula is exact.
 */
export function seedAgreement(checks: SeedCheck[]): number {
  const n = checks.length;
  if (n < 2) return 0;
  let sumD2 = 0;
  for (const c of checks) sumD2 += c.delta * c.delta;
  return 1 - (6 * sumD2) / (n * (n * n - 1));
}

// ─────────────────────────────────────────────────────────────────────────
// Draw balance
// ─────────────────────────────────────────────────────────────────────────

export interface SectionStrength {
  name: string;
  rootMatchId: number;
  /** Mean strength of everyone in the section. */
  avgStrength: number;
  /** Combined title odds of the section — how much of the trophy lives here. */
  titleShare: number;
  /** Members, strongest first. */
  members: { index: number; participant: TParticipant; strength: number; champion: number }[];
}

export function sectionStrengths(bracket: Bracket, strength: Float64Array, champion: Float64Array): SectionStrength[] {
  return bracket.quadrants.map((q) => {
    const members = q.participants
      .map((p) => {
        const index = bracket.indexById.get(p.id)!;
        return { index, participant: p, strength: strength[index], champion: champion[index] };
      })
      .sort((a, b) => b.strength - a.strength);
    const avgStrength = members.length ? members.reduce((acc, m) => acc + m.strength, 0) / members.length : 0;
    return {
      name: q.name,
      rootMatchId: q.rootMatchId,
      avgStrength,
      titleShare: members.reduce((acc, m) => acc + m.champion, 0),
      members,
    };
  });
}

// ─────────────────────────────────────────────────────────────────────────
// Results
// ─────────────────────────────────────────────────────────────────────────

export interface PlayedMatch {
  match: TMatch;
  winnerIndex: number;
  loserIndex: number;
  /** What the model gave the winner going in. Below 0.5 makes it an upset. */
  winnerProb: number;
  /** Official seeds, for the "did the bracket hold?" read. */
  winnerSeed: number;
  loserSeed: number;
}

export function playedMatches(bracket: Bracket, winProb: Float64Array): PlayedMatch[] {
  const n = bracket.participants.length;
  const out: PlayedMatch[] = [];
  for (const round of bracket.rounds) {
    for (const match of round.matches) {
      if (match.state !== 'complete' || match.winnerId === null) continue;
      const ids = match.sides.map((s) => (s.kind === 'player' ? s.participantId : null)).map((id, i) => id ?? feederWinner(bracket, match, i as 0 | 1));
      const [a, b] = ids;
      if (a === null || b === null) continue;
      const winnerId = match.winnerId;
      const loserId = winnerId === a ? b : a;
      const wi = bracket.indexById.get(winnerId);
      const li = bracket.indexById.get(loserId);
      if (wi === undefined || li === undefined) continue;
      out.push({
        match,
        winnerIndex: wi,
        loserIndex: li,
        winnerProb: winProb[wi * n + li],
        winnerSeed: bracket.participants[wi].seed,
        loserSeed: bracket.participants[li].seed,
      });
    }
  }
  return out;
}

function feederWinner(bracket: Bracket, match: TMatch, side: 0 | 1): number | null {
  const s = match.sides[side];
  if (s.kind !== 'winner') return null;
  const feeder = bracket.matchById.get(s.matchId);
  return feeder?.winnerId ?? null;
}

export interface PlayerForm {
  index: number;
  played: number;
  wins: number;
  /** Wins the model expected from those exact fixtures. */
  expWins: number;
  /** wins − expWins. Positive = beating the model. */
  delta: number;
  /** delta in standard deviations — the honest yardstick for a short run. */
  z: number;
}

export function playerForm(bracket: Bracket, played: PlayedMatch[]): Map<number, PlayerForm> {
  const n = bracket.participants.length;
  const form = new Map<number, PlayerForm>();
  const get = (index: number): PlayerForm => {
    let f = form.get(index);
    if (!f) {
      f = { index, played: 0, wins: 0, expWins: 0, delta: 0, z: 0 };
      form.set(index, f);
    }
    return f;
  };
  bracket.participants.forEach((_, i) => get(i));

  const variance = new Float64Array(n);
  for (const p of played) {
    const w = get(p.winnerIndex);
    const l = get(p.loserIndex);
    const pw = p.winnerProb;
    w.played++;
    l.played++;
    w.wins++;
    w.expWins += pw;
    l.expWins += 1 - pw;
    variance[p.winnerIndex] += pw * (1 - pw);
    variance[p.loserIndex] += pw * (1 - pw);
  }
  for (const f of form.values()) {
    f.delta = f.wins - f.expWins;
    f.z = variance[f.index] > 1e-9 ? f.delta / Math.sqrt(variance[f.index]) : 0;
  }
  return form;
}

export interface ChalkReport {
  played: number;
  /** Matches the model's favourite won. */
  favouriteWins: number;
  /** Matches the better official seed won. */
  seedWins: number;
  /** Results the model gave under 25% — the ones worth retelling. */
  shocks: PlayedMatch[];
}

export function chalkReport(played: PlayedMatch[]): ChalkReport {
  let favouriteWins = 0;
  let seedWins = 0;
  for (const p of played) {
    if (p.winnerProb > 0.5) favouriteWins++;
    if (p.winnerSeed < p.loserSeed) seedWins++;
  }
  return {
    played: played.length,
    favouriteWins,
    seedWins,
    shocks: played.filter((p) => p.winnerProb < 0.25).sort((a, b) => a.winnerProb - b.winnerProb),
  };
}
