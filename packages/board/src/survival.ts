// Who's safe, at risk, not submitted or out on a gauntlet board while a round is live, and
// where each sits on its survival ladder: how the board reads its standings, shared by its pages.

import type { Standings, StandingsRow, TieMode } from '@tpg-kit/scoring';
import { isDistanceOnly } from './live';
import { isTargetOnly, rowKey, type LeaderboardSnapshot, type SnapshotRound } from './snapshot';

/** The latest locked round — the "current" round in a live competition. */
export function latestRound(s: LeaderboardSnapshot): SnapshotRound | null {
  return s.rounds.length ? s.rounds[s.rounds.length - 1] : null;
}

/** Phase-1 standings are standard/gauntlet only; null for bracket/swiss/group. */
export function fieldStandings(snapshot: LeaderboardSnapshot): Standings | null {
  const st = snapshot.standings;
  return st.kind === 'standard' || st.kind === 'gauntlet' ? st : null;
}

/**
 * Gauntlet = elimination per round. Cumulative points are meaningless here (you
 * either survive the round or you're out), so these boards lead with distance —
 * the metric that actually decided each round — and hide points entirely.
 */
export function isGauntlet(snapshot: LeaderboardSnapshot): boolean {
  return snapshot.standings.kind === 'gauntlet';
}

export type Survival = 'safe' | 'at-risk' | 'not-submitted' | 'eliminated';

/** Tag copy for the survival states, shared by every board tab. */
export const SURVIVAL_LABEL: Record<Survival, string> = {
  safe: 'safe',
  'at-risk': 'at risk',
  'not-submitted': 'not submitted',
  eliminated: 'out',
};

/**
 * The tag for a survival state. While the round in play can't be scored (the
 * host keeps the rules private, or the board only has its target) nobody can be
 * called safe from a cut the board can't see, so those still in just read as in.
 */
export function survivalLabel(snapshot: LeaderboardSnapshot, status: Survival): string {
  const latest = latestRound(snapshot);
  return status === 'safe' && latest && (isDistanceOnly(latest) || isTargetOnly(latest)) ? 'in' : SURVIVAL_LABEL[status];
}

/** Where a round's submissions would be, when the board only has its target. */
export const TARGET_ONLY_NOTE = "I can't show this round's submissions right now. They'll be here when the host finishes it.";

/**
 * Standings ordinal of the round currently in progress, or null when none is
 * live. The eliminations recorded for this round are provisional — those players
 * are in the hot seat, not out — so callers treat them as at-risk, never gone,
 * until the host locks the round. A round the board can only order by distance
 * (the host keeps the rules private) has no cut to project, and neither does one
 * it only has the target of (no feed), so those don't count.
 */
export function liveRoundOrdinal(snapshot: LeaderboardSnapshot): number | null {
  if (snapshot.status !== 'live') return null;
  const last = snapshot.rounds[snapshot.rounds.length - 1];
  if (!last?.live || isDistanceOnly(last) || isTargetOnly(last)) return null;
  const st = snapshot.standings;
  // eliminatedRound carries the round's display NUMBER, and the live round is
  // always the last one folded in — so match on its index (which keeps working
  // for seasons whose numbering continues a previous season's count).
  return st.kind === 'standard' || st.kind === 'gauntlet' ? last.index : null;
}

/** The live round's provisional survival picture for a gauntlet. */
export interface GauntletLive {
  /**
   * How many the cut takes this round, resolved to a number. For percent cuts
   * this is already ceil'ed over the whole active field when the live round was
   * folded in, so it's stable no matter how few have submitted so far.
   */
  cutCount: number;
  /** Submitters currently among the bottom `cutCount` — facing the cut as it stands. */
  atRisk: Set<string>;
  /** Still-active competitors who haven't submitted to the live round yet. */
  notSubmitted: Set<string>;
  /**
   * The engine's own provisional cut — who is OUT if the round locked right now
   * (no-shows score worst, so they fill it first). Drives the hard elimination
   * line; `atRisk` + `notSubmitted` together frame the soft one.
   */
  provisionalCut: Set<string>;
  /**
   * Competitors the host removed by hand this round. Genuinely out even though
   * the round is live — a host's decision isn't a projection — so they sit
   * outside the field the cut is measured against.
   */
  manualOut: Set<string>;
}

/**
 * Provisional survival for the in-progress round, or null when none is live
 * (statuses then derive from eliminatedRound alone). Nobody here is "out" —
 * the round isn't decided yet:
 *   - notSubmitted: active players missing from the live round's submitters;
 *     their fate is genuinely undecided until an entry lands.
 *   - atRisk: the bottom `cutCount` of those who HAVE submitted, seeded with
 *     the engine's own provisional cut (faithful to rolling-window bases) and
 *     filled from the worst-placed submitters. With fewer submitters than the
 *     cut takes, every submitter is at risk — nobody is safe until enough
 *     entries sit below them.
 */
export function gauntletLive(snapshot: LeaderboardSnapshot, st: Standings): GauntletLive | null {
  const live = liveRoundOrdinal(snapshot);
  if (st.kind !== 'gauntlet' || live == null) return null;
  // liveRoundOrdinal already guaranteed the last round exists and is live.
  const liveRound = snapshot.rounds[snapshot.rounds.length - 1];
  const submitted = new Set(liveRound.rows.map(rowKey));
  // The host's own picks are already out — never at risk, never a no-show, and
  // never part of the field the cut is measured against.
  const manualOut = new Set(liveRound.manualEliminated ?? []);
  const active = st.rows.filter((r) => (r.eliminatedRound == null || r.eliminatedRound === live) && !manualOut.has(r.key));
  const activeKeys = new Set(active.map((r) => r.key));
  const notSubmitted = new Set(active.filter((r) => !submitted.has(r.key)).map((r) => r.key));
  // The engine's provisional cut (no-shows scored worst, so they fill it first).
  // Its size IS the resolved cut count for this round.
  const provisional = st.rows.filter((r) => r.eliminatedRound === live && !manualOut.has(r.key)).map((r) => r.key);
  const cutCount = provisional.length;
  const atRisk = new Set(provisional.filter((k) => submitted.has(k)));
  const worstFirst = [...liveRound.rows].sort((a, b) => b.rank - a.rank);
  for (const row of worstFirst) {
    if (atRisk.size >= cutCount) break;
    const k = rowKey(row);
    if (activeKeys.has(k)) atRisk.add(k);
  }
  return { cutCount, atRisk, notSubmitted, provisionalCut: new Set(provisional), manualOut };
}

export function survivalOf(row: StandingsRow, live: GauntletLive | null): Survival {
  // A host's hand-picked removal is final even mid-round — it outranks every
  // provisional state below.
  if (live?.manualOut.has(row.key)) return 'eliminated';
  // Live-round states win over eliminated: a player cut only in the live round
  // is a no-show or in the hot seat, not out yet. Genuine (prior-round)
  // eliminations fall through — every eliminatedRound === live row is covered
  // by one of the two live sets.
  if (live?.notSubmitted.has(row.key)) return 'not-submitted';
  if (live?.atRisk.has(row.key)) return 'at-risk';
  if (row.eliminatedRound) return 'eliminated';
  return 'safe';
}

/**
 * Places down a gauntlet's survival ladder, for rows in ladder order. The
 * ladder is numbered by position, except that two competitors still in who
 * placed equal in the round share a place; the tie setting decides the number
 * after them (standard skips it, dense doesn't).
 */
export function ladderPlaces(rows: StandingsRow[], live: GauntletLive | null, roundRank: (key: string) => number | undefined, mode: TieMode): number[] {
  const places: number[] = [];
  let dense = 0;
  rows.forEach((row, i) => {
    const prev = rows[i - 1];
    const rank = roundRank(row.key);
    const tied = !!prev && rank != null && rank === roundRank(prev.key) && survivalOf(row, live) !== 'eliminated' && survivalOf(prev, live) !== 'eliminated';
    if (tied) {
      places.push(places[i - 1]);
      return;
    }
    dense++;
    places.push(mode === 'dense' ? dense : i + 1);
  });
  return places;
}
