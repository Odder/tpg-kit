// The forecast — exact, not simulated.
//
// A knockout bracket is a tree of independent subtrees: who comes out of the
// top half of a match tells you nothing about who comes out of the bottom half.
// That independence means the whole thing solves in closed form, bottom-up:
//
//   arrive[m][side] = the winner distribution of the feeding match (or a
//                     certainty, when a player is seeded straight into the slot)
//   winner[m][i]    = arrive[m][0][i] · Σⱼ arrive[m][1][j] · P(i beats j)
//                   + arrive[m][1][i] · Σⱼ arrive[m][0][j] · P(i beats j)
//
// One pass gives every player's odds of reaching every round, of winning it
// all, and of meeting anyone else — with no Monte Carlo noise to explain away,
// and fast enough (~1 ms for 80 players) that we can re-run the whole thing
// per match to ask "what would this result do to the title race?".
//
// Pairwise P(i beats j) comes from the coverage model in @/lib/worldcup: every
// land seed in the pool is scored for both players, closest point wins. Ties
// are split — a real match can't draw, it just gets replayed.

import { sideInMatch, type Bracket } from './bracket';
import type { TMatch } from './types';

export interface ForecastOptions {
  /**
   * Honour finished matches. On by default — the forecast should always be
   * conditioned on what actually happened. Turned off for the draw-luck null,
   * which is a question about the bracket, not about the results.
   */
  pinResults?: boolean;
  /** Extra "suppose this player wins match m" conditions, for leverage. */
  pins?: Map<number, number>;
  /** Skip the per-match bookkeeping when only totals are needed. */
  lite?: boolean;
  /**
   * Leaf assignment override: participant index per leaf slot, in
   * `leafSlots(bracket)` order. Used to re-seed the draw.
   */
  assignment?: Int32Array;
}

export interface Forecast {
  n: number;
  /** P(player i is entrant `side` of match m). Empty in lite mode. */
  arrive: Map<number, [Float64Array, Float64Array]>;
  /** P(player i wins match m). Empty in lite mode. */
  winner: Map<number, Float64Array>;
  /** P(player i plays in round r). Empty in lite mode. */
  reachByRound: Map<number, Float64Array>;
  /** P(player i is knocked out in round r). Empty in lite mode. */
  exitByRound: Map<number, Float64Array>;
  /** P(player i wins the tournament). */
  champion: Float64Array;
  /** Expected number of matches won — the cleanest one-number "how far do they go". */
  expWins: Float64Array;
}

/** A bracket position that a player is seeded straight into. */
export interface LeafSlot {
  matchId: number;
  side: 0 | 1;
  participantIndex: number;
}

/**
 * Every seeded-in position, in a stable order (round, then top-to-bottom,
 * then top side before bottom). Re-seeding the draw is a permutation of the
 * participant indices over exactly this list.
 */
export function leafSlots(bracket: Bracket): LeafSlot[] {
  const out: LeafSlot[] = [];
  for (const node of bracket.nodeById.values()) {
    node.match.sides.forEach((side, i) => {
      if (side.kind !== 'player') return;
      const idx = bracket.indexById.get(side.participantId);
      if (idx !== undefined) out.push({ matchId: node.match.id, side: i as 0 | 1, participantIndex: idx });
    });
  }
  return out.sort(
    (a, b) =>
      bracket.matchById.get(a.matchId)!.round - bracket.matchById.get(b.matchId)!.round ||
      bracket.nodeById.get(a.matchId)!.order - bracket.nodeById.get(b.matchId)!.order ||
      a.side - b.side,
  );
}

/**
 * Solve the bracket. `winProb[i * n + j]` must be P(i beats j) with ties
 * already split, and P(i beats j) + P(j beats i) = 1.
 */
export function forecastBracket(bracket: Bracket, winProb: Float64Array, opts: ForecastOptions = {}): Forecast {
  const n = bracket.participants.length;
  const pinResults = opts.pinResults ?? true;
  const lite = opts.lite ?? false;

  // Which player (if any) is seeded into each slot, keyed "matchId:side".
  const seededAt = new Map<string, number>();
  const slots = leafSlots(bracket);
  slots.forEach((slot, i) => {
    const idx = opts.assignment ? opts.assignment[i] : slot.participantIndex;
    if (idx >= 0) seededAt.set(`${slot.matchId}:${slot.side}`, idx);
  });

  const arrive = new Map<number, [Float64Array, Float64Array]>();
  const winner = new Map<number, Float64Array>();
  const expWins = new Float64Array(n);

  /** Winner distribution of one match, computed after both its feeders. */
  const solve = (matchId: number): Float64Array => {
    const node = bracket.nodeById.get(matchId)!;
    const match = node.match;

    const sideVec = (side: 0 | 1): Float64Array => {
      const child = node.children[side];
      if (child) return solve(child.match.id);
      const vec = new Float64Array(n);
      const idx = seededAt.get(`${matchId}:${side}`);
      if (idx !== undefined) vec[idx] = 1;
      return vec;
    };

    const a = sideVec(0);
    const b = sideVec(1);
    const out = new Float64Array(n);

    const pinned = resolvePin(match, bracket, pinResults, opts.pins);
    if (pinned !== null) {
      out[pinned] = 1;
    } else {
      let massA = 0;
      let massB = 0;
      for (let i = 0; i < n; i++) {
        massA += a[i];
        massB += b[i];
      }
      if (massB < 1e-12) {
        // Nobody on the other side — a walkover, straight through.
        out.set(a);
      } else if (massA < 1e-12) {
        out.set(b);
      } else {
        for (let i = 0; i < n; i++) {
          const ai = a[i];
          const bi = b[i];
          if (ai === 0 && bi === 0) continue;
          const base = i * n;
          let beatsB = 0;
          let beatsA = 0;
          for (let j = 0; j < n; j++) {
            const p = winProb[base + j];
            if (ai !== 0 && b[j] !== 0) beatsB += b[j] * p;
            if (bi !== 0 && a[j] !== 0) beatsA += a[j] * p;
          }
          out[i] = ai * beatsB + bi * beatsA;
        }
      }
    }

    for (let i = 0; i < n; i++) expWins[i] += out[i];
    if (!lite) {
      arrive.set(matchId, [a, b]);
      winner.set(matchId, out);
    }
    return out;
  };

  const champion = solve(bracket.root.match.id);

  const reachByRound = new Map<number, Float64Array>();
  const exitByRound = new Map<number, Float64Array>();
  if (!lite) {
    for (const round of bracket.rounds) {
      const reach = new Float64Array(n);
      const exit = new Float64Array(n);
      for (const m of round.matches) {
        const sides = arrive.get(m.id)!;
        const won = winner.get(m.id)!;
        for (let i = 0; i < n; i++) {
          reach[i] += sides[0][i] + sides[1][i];
          exit[i] += sides[0][i] + sides[1][i] - won[i];
        }
      }
      reachByRound.set(round.round, reach);
      exitByRound.set(round.round, exit);
    }
  }

  return { n, arrive, winner, reachByRound, exitByRound, champion, expWins };
}

function resolvePin(match: TMatch, bracket: Bracket, pinResults: boolean, pins?: Map<number, number>): number | null {
  const supposed = pins?.get(match.id);
  if (supposed !== undefined) {
    const idx = bracket.indexById.get(supposed);
    if (idx !== undefined) return idx;
  }
  if (pinResults && match.state === 'complete' && match.winnerId !== null) {
    const idx = bracket.indexById.get(match.winnerId);
    if (idx !== undefined) return idx;
  }
  return null;
}

// ─────────────────────────────────────────────────────────────────────────
// Reading the forecast
// ─────────────────────────────────────────────────────────────────────────

/** Who a player would face in a given match, and how likely each is. */
export function opponentsAt(forecast: Forecast, bracket: Bracket, participantIndex: number, matchId: number): { index: number; p: number }[] {
  const sides = forecast.arrive.get(matchId);
  const pid = bracket.participants[participantIndex]?.id;
  if (!sides || pid === undefined) return [];
  // A player only ever enters a match from one side, so the *other* side is
  // the opponent distribution — and it's independent of them getting there.
  const mine = sideInMatch(bracket, pid, matchId);
  if (mine === null) return [];
  const theirs = sides[mine === 0 ? 1 : 0];
  const out: { index: number; p: number }[] = [];
  for (let i = 0; i < forecast.n; i++) {
    if (theirs[i] > 1e-9) out.push({ index: i, p: theirs[i] });
  }
  return out.sort((x, y) => y.p - x.p);
}

/** P(two players actually meet) — they can only ever cross in one place. */
export function meetProbability(forecast: Forecast, match: TMatch | null, a: number, b: number): number {
  if (!match) return 0;
  const sides = forecast.arrive.get(match.id);
  if (!sides) return 0;
  return sides[0][a] * sides[1][b] + sides[1][a] * sides[0][b];
}

/**
 * Who is most likely to be the one who ends a player's tournament. For each
 * match on their route: P(they get there) × P(this opponent is waiting) ×
 * P(the opponent wins). Summed over the route, it's a proper distribution
 * over "who knocks me out", and the leftover is the chance nobody does.
 */
export function eliminators(forecast: Forecast, bracket: Bracket, winProb: Float64Array, participantIndex: number): { index: number; p: number }[] {
  const n = forecast.n;
  const pid = bracket.participants[participantIndex]?.id;
  if (pid === undefined) return [];
  const risk = new Float64Array(n);
  for (const matchId of bracket.pathOf.get(pid) ?? []) {
    const sides = forecast.arrive.get(matchId);
    const mine = sideInMatch(bracket, pid, matchId);
    if (!sides || mine === null) continue;
    const reach = sides[mine][participantIndex];
    if (reach <= 0) continue;
    const theirs = sides[mine === 0 ? 1 : 0];
    for (let j = 0; j < n; j++) {
      if (theirs[j] > 0) risk[j] += reach * theirs[j] * winProb[j * n + participantIndex];
    }
  }
  const out: { index: number; p: number }[] = [];
  for (let i = 0; i < n; i++) if (risk[i] > 1e-6) out.push({ index: i, p: risk[i] });
  return out.sort((a, b) => b.p - a.p);
}

/** Expected strength of everyone a player has to get through, weighted by how likely each obstacle is. */
export function pathDifficulty(
  forecast: Forecast,
  bracket: Bracket,
  strength: Float64Array,
  participantIndex: number,
): { round: number; matchId: number; reach: number; oppStrength: number; survive: number }[] {
  const pid = bracket.participants[participantIndex]?.id;
  if (pid === undefined) return [];
  const path = bracket.pathOf.get(pid) ?? [];
  return path.map((matchId) => {
    const match = bracket.matchById.get(matchId)!;
    const sides = forecast.arrive.get(matchId)!;
    const won = forecast.winner.get(matchId)!;
    const reach = sides[0][participantIndex] + sides[1][participantIndex];
    const opponents = opponentsAt(forecast, bracket, participantIndex, matchId);
    const mass = opponents.reduce((acc, o) => acc + o.p, 0);
    const oppStrength = mass > 0 ? opponents.reduce((acc, o) => acc + o.p * strength[o.index], 0) / mass : 0;
    return {
      round: match.round,
      matchId,
      reach,
      oppStrength,
      survive: reach > 1e-9 ? won[participantIndex] / reach : 0,
    };
  });
}
