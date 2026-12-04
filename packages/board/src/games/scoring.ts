/**
 * Season scoring — pure, deterministic, unit-tested.
 *
 * The API carries no points (`scoring_function` is null) and only back-fills
 * `place` for old seasons, so we reproduce the game's scoring purely from each
 * guess's distance to the target. Verified against real rounds (e.g. round 299).
 *
 *   roundPoints = distancePts + rankingPts + bonus
 *     distancePts = max(0, 5000 − d / 4.003006)          (d = km to target;
 *                   hits 0 at ~20,015 km, the antipodal half-circumference)
 *     rankingPts  = 5000 · (N − rankPlace) / (N − 1)      (1st = 5000, last = 0)
 *     bonus       = one only — 5K → 5000, else bonus-tier 1/2/3 → 3000/2000/1000
 *
 * Ties: guesses whose distance-to-target are all within 40 m of each other form
 * a tie-group (a 40 m window on the distance-sorted field — NOT single-linkage,
 * which would chain players hundreds of metres apart) — except every 5K (<100 m)
 * is pooled into one top group. Each group gets:
 *   - rankPlace for the rank SCORE = the group's MEAN position (fractional
 *     ranking); a 5K is a perfect guess and scores as rank 1.
 *   - a DISPLAY place = standard competition rank (1,1,1,4,4,6,6,6,9).
 *   - a bonus tier = the group's dense rank (1,1,1,2,2,3 → 3000/2000/1000); the
 *     5K group's tier-1 bonus is superseded by the 5K's flat 5000.
 * Tied players then receive the AVERAGE of their would-be (untied) totals — e.g.
 * three players who would have scored 4100/4000/3900 each get 4000 — so every
 * member of a tie ends up with an identical score.
 *
 * Field size N is the official one (see `corrections.ts`) when known, else the
 * API submission count. A season total sums a player's round points. Nothing
 * here touches the network or the DOM, so it's trivially testable.
 */

import { officialFieldSize } from './corrections';
import type { RawSubmission, Round, RoundPoints, ScoredSubmission, SeasonStanding } from './types';

/** Distance points fall 1 per this many km — 0 at ~20,015 km (antipodal). */
export const DISTANCE_DIVISOR = 4.003006;
export const MAX_COMPONENT = 5000;
export const FIVE_K_BONUS = 5000;
/** A guess within this many km of the target is a 5K (100 m). */
export const FIVE_K_KM = 0.1;
/** Bonus by tie-group tier: the 1st/2nd/3rd distinct group earns this. */
export const TIER_BONUS: Record<number, number> = { 1: 3000, 2: 2000, 3: 1000 };
/** A tie-group spans at most this many metres of distance-to-target. */
export const TIE_THRESHOLD_M = 40;

/**
 * Earth radius for scoring — matches the points calibration (`4.003006` puts the
 * antipode at ~20,015 km = π·6371.0088). We use a dedicated f64 haversine here
 * rather than the shared `getDistance`, whose WASM path uses 6371.0 and would
 * drift the scores by a hair from the official numbers.
 */
const EARTH_RADIUS_KM = 6371.0088;
function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(s));
}

/** The antipode of a target — a guess within 100 m of it earns the 5K bonus. */
function antipodeOf(target: { lat: number; lng: number }): { lat: number; lng: number } {
  return { lat: -target.lat, lng: ((target.lng + 540) % 360) - 180 };
}

/** Distance component: 5000 at 0 km, falling linearly to 0 at ~20,015 km. */
export function distancePoints(distanceKm: number): number {
  if (!Number.isFinite(distanceKm) || distanceKm <= 0) return MAX_COMPONENT;
  return Math.max(0, MAX_COMPONENT - distanceKm / DISTANCE_DIVISOR);
}

/**
 * Ranking component: 5000 for 1st, 0 for last, linear between. A field of one
 * scores the full 5000 (no one to rank against). `rankPlace` is the 1-based
 * standard-competition place (ties share the lowest place).
 */
export function rankingPoints(rankPlace: number, fieldSize: number): number {
  if (fieldSize <= 1) return MAX_COMPONENT;
  const clamped = Math.min(Math.max(rankPlace, 1), fieldSize);
  return MAX_COMPONENT * ((fieldSize - clamped) / (fieldSize - 1));
}

/**
 * One-time bonus. A 5K (within 100 m, or on the antipode) is worth the most and
 * supersedes any tier bonus; otherwise the 1st/2nd/3rd distinct tie-group (the
 * dense `tier`) earns 3000/2000/1000.
 */
export function bonusPoints(opts: { tier: number; is5k: boolean; isAntipode5k: boolean }): number {
  if (opts.is5k || opts.isAntipode5k) return FIVE_K_BONUS;
  return TIER_BONUS[opts.tier] ?? 0;
}

export function roundPoints(opts: {
  rankPlace: number;
  tier: number;
  fieldSize: number;
  distanceKm: number;
  is5k: boolean;
  isAntipode5k: boolean;
}): RoundPoints {
  const distance = distancePoints(opts.distanceKm);
  const ranking = rankingPoints(opts.rankPlace, opts.fieldSize);
  const bonus = bonusPoints(opts);
  return { distance, ranking, bonus, total: distance + ranking + bonus };
}

interface RankInfo {
  /** Standard-competition place for display (1,1,1,4,4,…). */
  displayPlace: number;
  /** Mean position of the tie-group → the rank used for points. */
  fractionalRank: number;
  /** Dense rank of the bucket → the bonus tier. */
  tier: number;
  /** This guess shares its bucket with at least one other. */
  isTie: boolean;
}

/**
 * Score one round's raw submissions into renderable rows (distance + place +
 * points), purely from each guess's distance to the target — see the file
 * header for the model. Order is by distance; ties are 100 m buckets.
 */
export function scoreRoundSubmissions(round: Round, subs: RawSubmission[]): ScoredSubmission[] {
  const fieldSize = officialFieldSize(round.game, round.number, subs.length);
  const antipode = antipodeOf(round.target);
  const items = subs.map((s) => {
    const coord = { lat: s.latitude, lng: s.longitude };
    return {
      s,
      coord,
      distanceKm: haversineKm(coord, round.target),
      antipodeKm: haversineKm(coord, antipode),
    };
  });

  // Walk submissions in distance order, forming tie-groups: all 5Ks pool into
  // the top group; otherwise a group extends while it stays within a 40 m window
  // of its first (closest) member — so every member is within 40 m of the others.
  const ordered = [...items].sort((a, b) => a.distanceKm - b.distanceKm);
  const info = new Map<RawSubmission, RankInfo>();
  let i = 0;
  let tier = 0;
  while (i < ordered.length) {
    let j: number;
    if (ordered[i].distanceKm < FIVE_K_KM) {
      j = i;
      while (j < ordered.length && ordered[j].distanceKm < FIVE_K_KM) j++;
    } else {
      j = i + 1;
      while (j < ordered.length && (ordered[j].distanceKm - ordered[i].distanceKm) * 1000 <= TIE_THRESHOLD_M) {
        j++;
      }
    }
    const size = j - i;
    tier += 1;
    const rank: RankInfo = {
      displayPlace: i + 1, // standard competition (group's lowest position)
      fractionalRank: i + (size + 1) / 2, // mean position
      tier, // dense group rank
      isTie: size > 1,
    };
    for (let k = i; k < j; k++) info.set(ordered[k].s, rank);
    i = j;
  }

  const scored: ScoredSubmission[] = items.map(({ s, coord, distanceKm, antipodeKm }) => {
    const r = info.get(s)!;
    const is5k = distanceKm < FIVE_K_KM;
    const isAntipode5k = antipodeKm < FIVE_K_KM;
    // A 5K is a perfect guess → scored as rank 1; otherwise the group mean.
    const rankPlace = is5k ? 1 : r.fractionalRank;
    return {
      discordId: s.discord_id,
      coord,
      place: r.displayPlace,
      isTie: r.isTie,
      is5k,
      isAntipode5k,
      distanceKm,
      points: roundPoints({ rankPlace, tier: r.tier, fieldSize, distanceKm, is5k, isAntipode5k }),
    };
  });

  // Tied players receive the AVERAGE of their would-be (untied) points. Ranking
  // and bonus are already constant within a group, so this just averages the
  // distance component — every tied member ends up with an identical score.
  const groups = new Map<number, ScoredSubmission[]>();
  for (const x of scored) {
    const list = groups.get(x.place);
    if (list) list.push(x);
    else groups.set(x.place, [x]);
  }
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    const n = members.length;
    const avgDistance = members.reduce((a, m) => a + m.points.distance, 0) / n;
    const avgTotal = members.reduce((a, m) => a + m.points.total, 0) / n;
    for (const m of members) m.points = { ...m.points, distance: avgDistance, total: avgTotal };
  }

  return scored;
}

interface Accumulator {
  discordId: string;
  totalPoints: number;
  roundsPlayed: number;
  wins: number;
  podiums: number;
  fives: number;
  placeSum: number;
  bestPlace: number;
}

/**
 * Aggregate a full season into sorted standings. `subsByRound` maps a round
 * number to its raw submissions; rounds with no entry are simply skipped (so a
 * partially-loaded season still produces meaningful — if incomplete — standings).
 */
export function computeSeasonStandings(rounds: Round[], subsByRound: Map<number, RawSubmission[]>, playerNames: Map<string, string>): SeasonStanding[] {
  const acc = new Map<string, Accumulator>();

  for (const round of rounds) {
    const subs = subsByRound.get(round.number);
    if (!subs || subs.length === 0) continue;
    const scored = scoreRoundSubmissions(round, subs);
    for (const s of scored) {
      let a = acc.get(s.discordId);
      if (!a) {
        a = {
          discordId: s.discordId,
          totalPoints: 0,
          roundsPlayed: 0,
          wins: 0,
          podiums: 0,
          fives: 0,
          placeSum: 0,
          bestPlace: Infinity,
        };
        acc.set(s.discordId, a);
      }
      a.totalPoints += s.points.total;
      a.roundsPlayed += 1;
      a.placeSum += s.place;
      if (s.place === 1) a.wins += 1;
      if (s.place <= 3) a.podiums += 1;
      if (s.is5k || s.isAntipode5k) a.fives += 1;
      if (s.place < a.bestPlace) a.bestPlace = s.place;
    }
  }

  const standings: SeasonStanding[] = Array.from(acc.values()).map((a) => ({
    discordId: a.discordId,
    name: playerNames.get(a.discordId) || a.discordId,
    rank: 0,
    totalPoints: a.totalPoints,
    roundsPlayed: a.roundsPlayed,
    wins: a.wins,
    podiums: a.podiums,
    fives: a.fives,
    avgPlace: a.roundsPlayed > 0 ? a.placeSum / a.roundsPlayed : 0,
    bestPlace: Number.isFinite(a.bestPlace) ? a.bestPlace : 0,
  }));

  // Sort by total points desc; ties broken by wins, then avg place (lower better).
  standings.sort((x, y) => y.totalPoints - x.totalPoints || y.wins - x.wins || x.avgPlace - y.avgPlace);
  standings.forEach((s, i) => (s.rank = i + 1));
  return standings;
}
