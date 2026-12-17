/**
 * Rounds & competition formats for the Host tool.
 *
 * A context is a competition: an ordered list of rounds, each with its own
 * targets, submissions, scoring and results. This module is the pure engine —
 * no store imports — so it unit-tests like `scoring.ts`. It computes a round's
 * outcome (leaderboard + eliminations + a human recap) and the cumulative
 * standings across a competition. (`isFormatActive` at the bottom answers a UI
 * question: the app passes the `pairingFormats` flag in.)
 *
 * Two score-based formats are what a host can actually run: `standard`
 * (cumulative points) and `gauntlet` (eliminate the worst N / N% each round, by
 * this round's result or a rolling average/sum). The pairing formats
 * (tournament / swiss / group) are implemented in `formats.ts` and computed
 * here, but parked behind the `pairingFormats` flag — see lib/flags.ts.
 */

import { parseCoordinate } from '@tpg-kit/geo';
import { computeLeaderboard, type ScoringOptions } from './scoring';
import {
  pairingsForNextRound,
  resolvePairings,
  matchLosers,
  roundMatchSummary,
  bracketChampion,
  effectiveSeeds,
  formatCompetitors,
  nameMap,
  bracketStandings,
  swissStandings,
  groupStandings,
  lowerIsBetter,
  type BracketStandings,
  type SwissStandings,
  type GroupStandings,
} from './formats';
import { competitorKey, type NameOf } from './identity';
import type {
  CompetitionFormat,
  FormatMode,
  HostLeaderboardRow,
  HostRound,
  HostTeam,
  ManualElimination,
  RoundScheduleDefaults,
  RoundOutcome,
  RoundSnapshot,
  ScoreTarget,
  TeamMode,
  TieMode,
} from './types';

/** Pairing (1v1) formats vs the score-based ones. */
const PAIRING_MODES: FormatMode[] = ['tournament', 'swiss', 'group'];
export function isPairingMode(mode: FormatMode): boolean {
  return PAIRING_MODES.includes(mode);
}
/** Formats where competitors are knocked out (roster trims to survivors). */
export function formatEliminates(mode: FormatMode): boolean {
  return mode === 'gauntlet' || mode === 'tournament';
}

// ─── Competitor identity ─────────────────────────────────────
// `competitorKey` (keyed on stable player ids) lives in identity.ts; re-export
// it here so the many consumers that import it from rounds keep working.
export { competitorKey };

function rowKey(row: HostLeaderboardRow): string {
  return competitorKey(row.playerIds ?? []);
}

// ─── Reproducing a round's leaderboard from its snapshot ─────

/** Parse a snapshot's stored target inputs into the scorer's ScoreTarget shape. */
function snapshotTargets(snap: RoundSnapshot): ScoreTarget[] {
  const targets: ScoreTarget[] = [];
  for (const t of snap.targets) {
    const coord = parseCoordinate(t.input);
    if (!coord) continue;
    const lineEnd = t.lineEndInput ? parseCoordinate(t.lineEndInput) : null;
    targets.push({ coord, lineEnd });
  }
  return targets;
}

/** Recompute a round's leaderboard purely from its snapshot. */
export function roundLeaderboard(snap: RoundSnapshot, nameOf: NameOf = (id) => id, options: ScoringOptions = {}): HostLeaderboardRow[] {
  return computeLeaderboard(snap.threadMessages, snapshotTargets(snap), snap.scoring, snap.targetMode, snap.circleRadius, snap.teams, nameOf, options).rows;
}

// ─── Competitor universe ─────────────────────────────────────

interface Competitor {
  key: string;
  name: string;
}

/** The roster the host set up, as competitors (per-player or per-team). */
function expectedCompetitors(snap: RoundSnapshot | undefined, teams: HostTeam[], nameOf: NameOf = (id) => id): Competitor[] {
  const teamMode = snap?.scoring.teamMode ?? 'individual';
  if (teamMode === 'individual') {
    return teams
      .flatMap((t) => t.memberIds)
      .filter(Boolean)
      .map((id) => ({ key: competitorKey([id]), name: nameOf(id) }));
  }
  return teams
    .filter((t) => t.memberIds.some(Boolean))
    .map((t) => ({ key: competitorKey(t.memberIds), name: t.name?.trim() || t.memberIds.map(nameOf).join(' + ') }));
}

/**
 * Every competitor in play: anyone on the roster, plus anyone who has appeared
 * in a leaderboard across the given rounds. Deduped by key, preferring the
 * display name seen in a leaderboard.
 */
function buildUniverse(rounds: { rows: HostLeaderboardRow[] }[], expected: Competitor[]): Competitor[] {
  const byKey = new Map<string, string>();
  for (const c of expected) if (!byKey.has(c.key)) byKey.set(c.key, c.name);
  for (const r of rounds) {
    for (const row of r.rows) {
      byKey.set(rowKey(row), row.name); // a leaderboard name wins (freshest spelling)
    }
  }
  return [...byKey].map(([key, name]) => ({ key, name }));
}

function pointsByKey(rows: HostLeaderboardRow[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const row of rows) m.set(rowKey(row), row.points);
  return m;
}

/** Keys eliminated in any of the given (prior) locked rounds. */
function eliminatedSoFar(priorLocked: HostRound[]): Set<string> {
  const out = new Set<string>();
  for (const r of priorLocked) for (const k of r.outcome?.eliminated ?? []) out.add(k);
  return out;
}

/** Competitors still standing after the given prior locked rounds. */
export function activeCompetitors(priorLocked: HostRound[], snap: RoundSnapshot | undefined, teams: HostTeam[], nameOf: NameOf = (id) => id): Competitor[] {
  const out = eliminatedSoFar(priorLocked);
  const universe = buildUniverse(
    priorLocked.map((r) => ({ rows: r.outcome?.rows ?? [] })),
    expectedCompetitors(snap, teams, nameOf),
  );
  return universe.filter((c) => !out.has(c.key));
}

// ─── Immunity ────────────────────────────────────────────────

/**
 * Competitor keys granted immunity this round — awarded per-submission in
 * review (`ParsedThreadMessage.immune`). In team modes the whole team of the
 * credited player is shielded. Excluded messages grant nothing.
 */
export function immuneKeys(snap: RoundSnapshot): Set<string> {
  const teamMode = snap.scoring.teamMode ?? 'individual';
  // Player id → their team's competitor key (team modes only).
  const teamOf = new Map<string, string>();
  if (teamMode !== 'individual') {
    for (const t of snap.teams) {
      const key = competitorKey(t.memberIds);
      for (const id of t.memberIds) if (id) teamOf.set(id, key);
    }
  }
  const out = new Set<string>();
  for (const m of snap.threadMessages) {
    if (!m.immune || m.excluded) continue;
    for (const e of m.entries) {
      if (!e.playerId) continue;
      out.add(teamMode === 'individual' ? competitorKey([e.playerId]) : (teamOf.get(e.playerId) ?? competitorKey([e.playerId])));
    }
  }
  return out;
}

// ─── Elimination sizing ──────────────────────────────────────

function eliminationCount(format: CompetitionFormat, activeCount: number): number {
  if (activeCount <= 1) return 0; // never eliminate the last one standing
  const raw =
    format.eliminateMode === 'percent'
      ? Math.ceil((activeCount * Math.max(0, format.eliminatePercent ?? 0)) / 100)
      : Math.max(0, Math.floor(format.eliminateCount ?? 1));
  return Math.min(raw, activeCount - 1);
}

// ─── Summaries ───────────────────────────────────────────────

/** Thousands-separated integer, locale-independent (stable across machines). */
function fmt(n: number): string {
  return Math.round(n)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function leaderText(rows: HostLeaderboardRow[]): string {
  if (rows.length === 0) return 'No submissions yet.';
  const top = rows[0];
  return `🏆 ${top.name} leads with ${fmt(top.points)} pts.`;
}

function standardSummary(rows: HostLeaderboardRow[], lowerWins: boolean): string {
  // A golf (lower-wins) board leads with the closest hit, not a points total.
  return lowerWins ? gauntletLeadText(rows) : leaderText(rows);
}

/** Compact distance label — metres under 1 km, else km. */
function distLabel(km: number): string {
  if (km < 1) return `${Math.round(km * 1000).toLocaleString('en-US')} m`;
  return `${km.toFixed(km < 10 ? 2 : 1)} km`;
}

/** Gauntlet leads with the closest hit, not points — cumulative points are
 *  meaningless under elimination, so distance is what the round turns on.
 *  Found by distance, not row order: review bonuses can put a farther
 *  submission at rows[0]. */
function gauntletLeadText(rows: HostLeaderboardRow[]): string {
  if (rows.length === 0) return 'No submissions yet.';
  const top = rows.reduce((best, r) => (r.distanceKm < best.distanceKm ? r : best));
  return `🏆 ${top.name} closest at ${distLabel(top.distanceKm)}.`;
}

function gauntletSummary(
  rows: HostLeaderboardRow[],
  eliminatedKeys: string[],
  immuneKeysList: string[],
  manual: ManualElimination[],
  nameOf: (key: string) => string,
): string {
  const lead = gauntletLeadText(rows);
  const shield = immuneKeysList.length > 0 ? ` 🛡️ Immune: ${immuneKeysList.map(nameOf).join(', ')}.` : '';
  // One list, whichever way a competitor left: out is out. A hand-picked one
  // carries the host's reason in brackets — that's the only thing that marks
  // them apart, and it's an explanation, not a different kind of exit.
  const names = [
    ...eliminatedKeys.map(nameOf),
    ...manual.map((m) => {
      const reason = m.reason?.trim();
      return reason ? `${nameOf(m.key)} (${reason})` : nameOf(m.key);
    }),
  ];
  if (names.length === 0) return `${lead}${shield} Nobody eliminated this round.`;
  return `${lead}${shield} ❌ Eliminated: ${names.join(', ')}.`;
}

/**
 * Recast a gauntlet summary for a round that's still in progress: nobody is
 * eliminated yet — those players are just in the hot seat as it stands. Keeps
 * the wording in sync with `gauntletSummary` above.
 */
export function liveRoundSummary(summary: string): string {
  return summary.replace('❌ Eliminated:', '⚠️ In the hot seat:').replace('Nobody eliminated this round.', 'Nobody facing the cut so far.');
}

// ─── Pairing-format outcome (tournament / swiss / group) ─────

function pairingOutcome(
  rows: HostLeaderboardRow[],
  priorLocked: HostRound[],
  format: CompetitionFormat,
  teams: HostTeam[],
  teamMode: TeamMode,
  nameOf: NameOf = (id) => id,
): RoundOutcome {
  const pairings = pairingsForNextRound(priorLocked, format, teams, teamMode, nameOf);
  const matches = resolvePairings(pairings, rows);
  const competitors = formatCompetitors(format, teams, teamMode, nameOf);
  const names = nameMap(competitors);
  const keyName = (k: string) => names.get(k) ?? k;

  const eliminated = format.mode === 'tournament' ? matchLosers(matches) : [];
  let summary = roundMatchSummary(matches, keyName) || 'No matches this round.';

  if (format.mode === 'tournament') {
    const priorPairing = priorLocked.filter((r) => (r.outcome?.matches?.length ?? 0) > 0);
    const champ = bracketChampion(effectiveSeeds(format, competitors), [...priorPairing, { outcome: { matches } } as HostRound]);
    if (champ) summary = `🏆 Champion: ${keyName(champ)}! ${summary}`;
  }

  return { rows, eliminated, summary, matches };
}

// ─── Round outcome ───────────────────────────────────────────

/**
 * Compute a round's outcome from its snapshot and the prior locked rounds.
 * `standard` never eliminates; `gauntlet` drops the worst N/N% of those still
 * active, ranked by this round's points or a rolling window. A competitor with
 * no submission this round scores 0 (so a no-show sinks to the bottom).
 * Submissions marked immune in review shield their competitor from the cut —
 * it passes down to the next-worst instead (see `immuneKeys`).
 *
 * `manual` are the host's own picks for this round (`HostRound.manualEliminations`).
 * They go out ON TOP of the rules' cut: they're pulled out of the field first,
 * then the format's full-size cut runs over whoever is left. Gauntlet only —
 * a pairing format's bracket is derived from its matches, so an elimination
 * outside a match would desync it.
 */
export function computeRoundOutcome(
  snap: RoundSnapshot,
  priorLocked: HostRound[],
  format: CompetitionFormat,
  teams: HostTeam[],
  nameOf: NameOf = (id) => id,
  manual: readonly ManualElimination[] = [],
  options: ScoringOptions = {},
): RoundOutcome {
  const rows = roundLeaderboard(snap, nameOf, options);

  if (isPairingMode(format.mode)) {
    return pairingOutcome(rows, priorLocked, format, teams, snap.scoring.teamMode ?? 'individual', nameOf);
  }

  const lowerWins = lowerIsBetter(snap.scoring);

  if (format.mode !== 'gauntlet') {
    return { rows, eliminated: [], summary: standardSummary(rows, lowerWins) };
  }

  // Points per competitor for this round and each prior round, oldest → newest.
  const history = [...priorLocked.map((r) => pointsByKey(r.outcome?.rows ?? [])), pointsByKey(rows)];

  const universe = buildUniverse([...priorLocked.map((r) => ({ rows: r.outcome?.rows ?? [] })), { rows }], expectedCompetitors(snap, teams, nameOf));
  const nameByKey = new Map(universe.map((c) => [c.key, c.name]));
  const out = eliminatedSoFar(priorLocked);
  const active = universe.filter((c) => !out.has(c.key));

  // The host's picks, deduped and narrowed to competitors actually still in —
  // a stale key (someone already out, or gone from the field after an unlock)
  // must never re-enter `eliminated` or inflate the recap.
  const activeKeys = new Set(active.map((c) => c.key));
  const seenManual = new Set<string>();
  const manualOut = manual.filter((m) => {
    if (!activeKeys.has(m.key) || seenManual.has(m.key)) return false;
    seenManual.add(m.key);
    return true;
  });
  const manualKeys = new Set(manualOut.map((m) => m.key));

  const basis = format.basis ?? 'round';
  const window = Math.max(1, format.window ?? 3);
  // A no-show this round = the worst possible result: 0 points when higher wins,
  // but a huge distance (never near the target) when lower wins — otherwise a
  // missing 0 would read as a perfect hit and survive.
  const miss = lowerWins ? Infinity : 0;
  const metric = (key: string): number => {
    if (basis === 'round') return history[history.length - 1].get(key) ?? miss;
    const slice = history.slice(Math.max(0, history.length - window));
    const sum = slice.reduce((s, m) => s + (m.get(key) ?? miss), 0);
    return basis === 'rollingAvg' ? sum / slice.length : sum;
  };

  // Worst-first: the weakest metric is eliminated. "Weakest" is the lowest
  // metric normally, but the highest when lower-is-better (golf), so flip the
  // comparison. Tie-break by this round's score in the same direction.
  const dir = lowerWins ? -1 : 1;
  const thisRound = history[history.length - 1];
  const ranked = [...active].sort((a, b) => {
    const d = dir * (metric(a.key) - metric(b.key));
    if (d !== 0) return d;
    return dir * ((thisRound.get(a.key) ?? 0) - (thisRound.get(b.key) ?? 0));
  });

  // Immunity (awarded per-submission in review) pulls a competitor out of the
  // cut entirely — the cut is still full-size, so it passes to the next-worst.
  // If everyone at risk is immune, fewer (or zero) are eliminated.
  // A hand-picked competitor is already gone, so they're out of the running too.
  const immune = immuneKeys(snap);
  const candidates = ranked.filter((c) => !immune.has(c.key) && !manualKeys.has(c.key));
  // The cut is sized against the field as the round started (so a percentage
  // means what the rules say), then capped so it can't take the last survivor
  // the host's own picks left behind.
  const quota = Math.min(eliminationCount(format, active.length), Math.max(0, active.length - manualKeys.size - 1));
  const cut = candidates.slice(0, quota).map((c) => c.key);
  const eliminated = [...cut, ...manualKeys];
  const immuneActive = active.filter((c) => immune.has(c.key)).map((c) => c.key);
  return {
    rows,
    eliminated,
    summary: gauntletSummary(rows, cut, immuneActive, manualOut, (k) => nameByKey.get(k) ?? k),
  };
}

// ─── Cumulative standings ────────────────────────────────────

/**
 * Places over rows already in standing order: a row equal to the one above
 * shares its place — standard 1·2·2·4, dense 1·2·2·3, none 1·2·3·4.
 */
export function rankStandings<T extends { rank: number }>(rows: T[], same: (a: T, b: T) => boolean, mode: TieMode): void {
  let dense = 0;
  rows.forEach((row, i) => {
    if (i > 0 && mode !== 'none' && same(rows[i - 1], row)) {
      row.rank = rows[i - 1].rank;
      return;
    }
    dense++;
    row.rank = mode === 'dense' ? dense : i + 1;
  });
}

export interface StandingsRow {
  key: string;
  name: string;
  total: number;
  /** Points in each locked round, in order (0 when the competitor didn't score). */
  perRound: number[];
  /** Display number (round index) of the round the competitor was eliminated
   *  in, if any. Monotonic along the timeline, so later-out still sorts higher. */
  eliminatedRound?: number;
  rank: number;
}

export interface Standings {
  kind: 'standard' | 'gauntlet';
  rows: StandingsRow[];
  /** Number of locked rounds the standings cover. */
  roundCount: number;
  /** How equal standings share places (absent = standard). */
  ties?: TieMode;
}

/** Anything `computeStandings` can return, across all formats. */
export type AnyStandings = Standings | BracketStandings | SwissStandings | GroupStandings;

/** Cumulative standings across the locked rounds of a competition. */
export function computeStandings(rounds: HostRound[], format: CompetitionFormat, teams: HostTeam[], nameOf: NameOf = (id) => id): AnyStandings {
  const locked = rounds.filter((r) => r.status === 'locked' && r.outcome);
  const lastSnap = locked.length ? locked[locked.length - 1].snapshot : rounds[rounds.length - 1]?.snapshot;
  const teamMode = lastSnap?.scoring.teamMode ?? 'individual';

  if (format.mode === 'tournament') return bracketStandings(format, locked, teams, teamMode, nameOf);
  if (format.mode === 'swiss') return swissStandings(format, locked, teams, teamMode, nameOf);
  if (format.mode === 'group') return groupStandings(locked, teams, nameOf);

  // Everyone eliminated along the way belongs on the board even when they left
  // no trace anywhere else: a no-show who was cut (by the rules or by the
  // host's own hand) has no leaderboard row AND is long gone from the live
  // roster, yet "out R3" is still their result. Names come from the roster the
  // round was played with, which still had them.
  const goneNames = new Map<string, string>();
  for (const r of locked) {
    const roundRoster = new Map(expectedCompetitors(r.snapshot, r.snapshot.teams ?? [], nameOf).map((c) => [c.key, c.name]));
    for (const k of r.outcome!.eliminated) {
      if (!goneNames.has(k)) goneNames.set(k, roundRoster.get(k) ?? k.split('|').map(nameOf).join(' + '));
    }
  }

  const universe = buildUniverse(
    locked.map((r) => ({ rows: r.outcome!.rows })),
    [...expectedCompetitors(lastSnap, teams, nameOf), ...[...goneNames].map(([key, name]) => ({ key, name }))],
  );

  const eliminatedAt = new Map<string, number>();
  // Keyed by the round's NUMBER (its index), not its position — a season
  // continuing a community count shows "out R327", matching every round label.
  locked.forEach((r) => {
    for (const k of r.outcome!.eliminated) if (!eliminatedAt.has(k)) eliminatedAt.set(k, r.index);
  });

  // Golf (lower-wins) flips the total comparison so the smallest score ranks #1.
  const lowerWins = lastSnap ? lowerIsBetter(lastSnap.scoring) : false;

  const roundPts = locked.map((r) => pointsByKey(r.outcome!.rows));
  // Anyone who submitted at least once, anywhere. A competitor with NO score is
  // ranked dead last (both directions) — otherwise a 0 total would top a
  // lower-wins board, and even on a higher-wins board a no-show should sit below
  // anyone who actually played (incl. someone who genuinely scored 0).
  const scored = new Set<string>();
  for (const m of roundPts) for (const k of m.keys()) scored.add(k);

  const rows: StandingsRow[] = universe.map((c) => {
    const perRound = roundPts.map((m) => m.get(c.key) ?? 0);
    return {
      key: c.key,
      name: c.name,
      total: perRound.reduce((s, p) => s + p, 0),
      perRound,
      eliminatedRound: eliminatedAt.get(c.key),
      rank: 0,
    };
  });
  const order = (a: StandingsRow, b: StandingsRow): number => {
    if (format.mode === 'gauntlet') {
      // Survivors above the eliminated; among the eliminated, last out ranks higher.
      const aOut = a.eliminatedRound ?? Infinity;
      const bOut = b.eliminatedRound ?? Infinity;
      if (aOut !== bOut) return bOut - aOut;
    }
    // No-score competitors sink to the bottom regardless of direction.
    const aScored = scored.has(a.key),
      bScored = scored.has(b.key);
    if (aScored !== bScored) return aScored ? -1 : 1;
    const diff = lowerWins ? a.total - b.total : b.total - a.total;
    // Totals are sums of per-round floats — a hair's difference is no difference.
    return Math.abs(diff) < 1e-9 ? 0 : diff;
  };
  rows.sort(order);
  // Equal standing shares a place, shown the way the competition's tie setting
  // says (the same Standard / Dense / No ties choice a round's board uses).
  const ties = lastSnap?.scoring.ties?.mode ?? 'standard';
  rankStandings(rows, (a, b) => order(a, b) === 0, ties);

  return {
    kind: format.mode === 'gauntlet' ? 'gauntlet' : 'standard',
    rows,
    roundCount: locked.length,
    // Carried to the board, which numbers a gauntlet's ladder itself.
    ...(ties !== 'standard' ? { ties } : {}),
  };
}

// ─── Labels ──────────────────────────────────────────────────

const MODE_LABEL: Record<FormatMode, string> = {
  standard: 'Standard',
  gauntlet: 'Gauntlet',
  tournament: 'Tournament',
  group: 'Group stage',
  swiss: 'Swiss',
};

/** Short badge text describing the format (e.g. "Gauntlet · worst 2/round"). */
export function formatLabel(format: CompetitionFormat): string {
  if (format.mode === 'tournament') return `Tournament · ${format.bracket === 'double' ? 'double' : 'single'} elim`;
  if (format.mode === 'swiss') return format.swissRounds ? `Swiss · ${format.swissRounds} rounds` : 'Swiss';
  if (format.mode === 'group') return 'Group · round-robin';
  if (format.mode !== 'gauntlet') return MODE_LABEL[format.mode];
  const cut = format.eliminateMode === 'percent' ? `worst ${format.eliminatePercent ?? 0}%` : `worst ${format.eliminateCount ?? 1}`;
  const basis = format.basis ?? 'round';
  const suffix =
    basis === 'round' ? '/round' : basis === 'rollingAvg' ? ` · avg of ${Math.max(1, format.window ?? 3)}` : ` · sum of ${Math.max(1, format.window ?? 3)}`;
  return `${MODE_LABEL.gauntlet} · ${cut}${suffix}`;
}

/**
 * Can a host CHOOSE this format for a competition? Standard and Gauntlet are
 * the two supported ways to run one; the pairing formats are built but parked
 * behind the `pairingFormats` flag (see lib/flags.ts) because the hosting
 * experience around them isn't finished. This gates the picker only — a context
 * already running as a tournament keeps playing out exactly as before. The app
 * passes the flag as `pairingFormats`; without it they stay off, as the flag ships.
 */
export function isFormatActive(mode: FormatMode, options: { pairingFormats?: boolean } = {}): boolean {
  if (!isPairingMode(mode)) return true;
  return options.pairingFormats === true;
}

// ─── Round scheduling guesses ────────────────────────────────

/** Effective round length when the host hasn't configured one: two days. */
export const DEFAULT_ROUND_DURATION_HOURS = 48;

/** A datetime-local string ("YYYY-MM-DDTHH:MM") in the host's timezone. */
export function toDatetimeLocal(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => n.toString().padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/**
 * Educated guess for a new round's start/end times, from the Setup defaults
 * and the previous round:
 * - duration: the configured round length, else the previous round's own span;
 * - start: when the previous round ends (rounds run back-to-back), else the
 *   previous start + duration; with a configured start-of-day, snapped forward
 *   to the next occurrence of that time. With no previous timing at all, the
 *   next occurrence of the start-of-day from `now`.
 * - end: start + duration.
 * Anything that can't be justified stays unset.
 */
export function guessRoundTimes(
  defaults: RoundScheduleDefaults | undefined,
  prev: HostRound | null | undefined,
  nowMs: number,
): { startTime?: string; endTime?: string } {
  const parse = (s?: string) => {
    const ms = s ? Date.parse(s) : NaN;
    return Number.isFinite(ms) ? ms : undefined;
  };
  const prevStart = parse(prev?.startTime);
  const prevEnd = parse(prev?.endTime);

  let durationMs = defaults?.durationHours && defaults.durationHours > 0 ? defaults.durationHours * 3_600_000 : undefined;
  if (durationMs === undefined && prevStart !== undefined && prevEnd !== undefined && prevEnd > prevStart) {
    durationMs = prevEnd - prevStart;
  }

  let startMs = prevEnd ?? (prevStart !== undefined && durationMs !== undefined ? prevStart + durationMs : undefined);
  if (startMs === undefined && defaults?.startTimeOfDay) startMs = nowMs;

  // Snap forward to the configured time of day (same day if still ahead).
  const tod = /^(\d{1,2}):(\d{2})$/.exec(defaults?.startTimeOfDay ?? '');
  if (startMs !== undefined && tod) {
    const snapped = new Date(startMs);
    snapped.setHours(Number(tod[1]), Number(tod[2]), 0, 0);
    if (snapped.getTime() < startMs) snapped.setDate(snapped.getDate() + 1);
    startMs = snapped.getTime();
  }

  return {
    ...(startMs !== undefined ? { startTime: toDatetimeLocal(startMs) } : {}),
    ...(startMs !== undefined && durationMs !== undefined ? { endTime: toDatetimeLocal(startMs + durationMs) } : {}),
  };
}
