/**
 * Pairing engine for the 1v1 competition formats — single-elimination
 * tournament, Swiss, and intra-team group stage. Pure (no Solid/store imports),
 * so it unit-tests like `scoring.ts`/`rounds.ts`.
 *
 * Shared model: every round has ONE target and everyone still in submits; the
 * per-round leaderboard gives each competitor `points`+`rank`. A format decides
 * the round's PAIRINGS; a match is won by whoever has more points that round
 * (tie → better rank → smaller distance; no submission = loss; a bye advances).
 * Format state is derived from the locked rounds' stored `matches` plus a frozen
 * seed order, so almost nothing extra is persisted.
 */

import type { CompetitionFormat, HostLeaderboardRow, HostRound, HostTeam, RoundMatch, ScoringSettings, TeamMode } from './types';
import { competitorKey, type NameOf } from './identity';

// ─── Scoring direction ───────────────────────────────────────

/**
 * True when a LOWER score ranks better (golf-style), set by the `lowerWins`
 * toggle. Every ranking/standings/elimination sort and the leaderboard display
 * branch on this instead of assuming higher-is-better.
 */
export function lowerIsBetter(scoring: Pick<ScoringSettings, 'lowerWins'>): boolean {
  return !!scoring.lowerWins;
}

// ─── Competitor identity ─────────────────────────────────────
// `competitorKey` (id-keyed) lives in identity.ts; re-exported for consumers.
export { competitorKey };

/** Identity → key from a leaderboard row (its frozen player ids). */
function rowKey(row: HostLeaderboardRow): string {
  return competitorKey(row.playerIds ?? []);
}

/** A team's display label: its explicit name, else its members' nicknames. */
function teamLabel(team: HostTeam, nameOf: NameOf): string {
  return team.name?.trim() || team.memberIds.map(nameOf).join(' + ');
}

export function pointsByKey(rows: HostLeaderboardRow[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const r of rows) m.set(rowKey(r), r.points);
  return m;
}

function rankByKey(rows: HostLeaderboardRow[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const r of rows) m.set(rowKey(r), r.rank);
  return m;
}

export interface Competitor {
  key: string;
  name: string;
  /** Group label (team name) for group-stage competitors. */
  group?: string;
}

/** Competitors for tournament/swiss: roster teams, or individuals. */
export function rosterCompetitors(teams: HostTeam[], teamMode: TeamMode, nameOf: NameOf = (id) => id): Competitor[] {
  if (teamMode === 'individual') {
    return teams
      .flatMap((t) => t.memberIds)
      .filter(Boolean)
      .map((id) => ({ key: competitorKey([id]), name: nameOf(id) }));
  }
  return teams.filter((t) => t.memberIds.some(Boolean)).map((t) => ({ key: competitorKey(t.memberIds), name: teamLabel(t, nameOf) }));
}

/** Competitors for group stage: every player, tagged with their team (= group). */
export function groupCompetitors(teams: HostTeam[], nameOf: NameOf = (id) => id): Competitor[] {
  return teams.flatMap((t) => t.memberIds.filter(Boolean).map((id) => ({ key: competitorKey([id]), name: nameOf(id), group: teamLabel(t, nameOf) })));
}

/** The competitor set a format pairs over. */
export function formatCompetitors(format: CompetitionFormat, teams: HostTeam[], teamMode: TeamMode, nameOf: NameOf = (id) => id): Competitor[] {
  return format.mode === 'group' ? groupCompetitors(teams, nameOf) : rosterCompetitors(teams, teamMode, nameOf);
}

/** Map competitor key → display name, for rendering matches/standings. */
export function nameMap(competitors: Competitor[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const c of competitors) if (!m.has(c.key)) m.set(c.key, c.name);
  return m;
}

// ─── Match resolution ────────────────────────────────────────

/** Decide a match by leaderboard points → rank → first. Bye (b=null) ⇒ a. */
export function resolveMatch(a: string, b: string | null, points: Map<string, number>, ranks: Map<string, number>): string | null {
  if (b === null) return a; // bye
  const hasA = points.has(a),
    hasB = points.has(b);
  if (!hasA && !hasB) return null; // neither submitted → no contest
  if (!hasA) return b;
  if (!hasB) return a;
  const pa = points.get(a)!,
    pb = points.get(b)!;
  if (pa !== pb) return pa > pb ? a : b;
  const ra = ranks.get(a) ?? Infinity,
    rb = ranks.get(b) ?? Infinity;
  if (ra !== rb) return ra < rb ? a : b;
  return a;
}

/** Fill winners + points onto a round's pairings from its leaderboard. */
export function resolvePairings(pairings: RoundMatch[], rows: HostLeaderboardRow[]): RoundMatch[] {
  const pts = pointsByKey(rows),
    rks = rankByKey(rows);
  return pairings.map((m) => ({
    ...m,
    winner: resolveMatch(m.a, m.b, pts, rks),
    aPoints: pts.get(m.a) ?? 0,
    bPoints: m.b ? (pts.get(m.b) ?? 0) : undefined,
  }));
}

/** Loser keys of resolved matches (for elimination formats). */
export function matchLosers(matches: RoundMatch[]): string[] {
  const out: string[] = [];
  for (const m of matches) {
    if (m.b === null || !m.winner) continue;
    out.push(m.winner === m.a ? m.b : m.a);
  }
  return out;
}

// ─── Seeding ─────────────────────────────────────────────────

/** Order competitors strongest-first by cumulative points across locked rounds. */
export function seedByStandings(competitors: Competitor[], priorLocked: HostRound[]): string[] {
  const totals = new Map<string, number>();
  for (const r of priorLocked) {
    for (const [k, p] of pointsByKey(r.outcome?.rows ?? [])) totals.set(k, (totals.get(k) ?? 0) + p);
  }
  return [...competitors].sort((a, b) => (totals.get(b.key) ?? 0) - (totals.get(a.key) ?? 0)).map((c) => c.key);
}

/**
 * Effective seed order. Once frozen (`format.seeds`), it's used as-is so the
 * bracket structure stays stable even as eliminated competitors leave — plus
 * any competitors not in the frozen list appended in roster order. With no
 * frozen seeds, falls back to roster order.
 */
export function effectiveSeeds(format: CompetitionFormat, competitors: Competitor[]): string[] {
  const frozen = format.seeds ?? [];
  if (frozen.length === 0) return competitors.map((c) => c.key);
  const have = new Set(frozen);
  return [...frozen, ...competitors.filter((c) => !have.has(c.key)).map((c) => c.key)];
}

// ─── Single-elimination bracket ──────────────────────────────

/** Standard bracket seed order for a power-of-two size (1 vs N, 2 vs N-1, …). */
function seedSlotOrder(size: number): number[] {
  let order = [1, 2];
  while (order.length < size) {
    const sum = order.length * 2 + 1;
    const next: number[] = [];
    for (const s of order) {
      next.push(s);
      next.push(sum - s);
    }
    order = next;
  }
  return order;
}

/** Seeds laid into bracket slots, padded to a power of two with null byes. */
export function bracketSlots(seeds: string[]): (string | null)[] {
  const n = seeds.length;
  if (n === 0) return [];
  let size = 1;
  while (size < n) size *= 2;
  return seedSlotOrder(size).map((s) => (s - 1 < n ? seeds[s - 1] : null));
}

function pairId(a: string, b: string): string {
  return [a, b].sort().join('::');
}

/** Fold locked tournament rounds up the bracket → the still-alive slots. */
function advanceBracket(seeds: string[], lockedTournamentRounds: HostRound[]): (string | null)[] {
  let slots = bracketSlots(seeds);
  for (const round of lockedTournamentRounds) {
    const winnerOf = new Map<string, string>();
    for (const m of round.outcome?.matches ?? []) {
      if (m.b !== null) winnerOf.set(pairId(m.a, m.b), m.winner ?? m.a);
    }
    const next: (string | null)[] = [];
    for (let i = 0; i < slots.length; i += 2) {
      const a = slots[i],
        b = slots[i + 1] ?? null;
      if (a === null && b === null) next.push(null);
      else if (a === null) next.push(b);
      else if (b === null) next.push(a);
      else next.push(winnerOf.get(pairId(a, b)) ?? a);
    }
    slots = next;
  }
  return slots;
}

/** Number of bracket rounds for N competitors (log2, rounded up). */
export function bracketTotalRounds(n: number): number {
  let size = 1,
    rounds = 0;
  while (size < Math.max(1, n)) {
    size *= 2;
    rounds++;
  }
  return rounds;
}

function bracketPairings(seeds: string[], lockedTournamentRounds: HostRound[]): RoundMatch[] {
  const slots = advanceBracket(seeds, lockedTournamentRounds);
  if (slots.filter((s) => s !== null).length <= 1) return []; // champion decided
  const pairs: RoundMatch[] = [];
  for (let i = 0; i < slots.length; i += 2) {
    const a = slots[i],
      b = slots[i + 1] ?? null;
    if (a === null && b === null) continue;
    if (a === null) {
      pairs.push({ a: b!, b: null, winner: null, bye: true });
      continue;
    }
    if (b === null) {
      pairs.push({ a, b: null, winner: null, bye: true });
      continue;
    }
    pairs.push({ a, b, winner: null });
  }
  return pairs;
}

/** The champion key once the bracket has resolved to one, else null. */
export function bracketChampion(seeds: string[], lockedTournamentRounds: HostRound[]): string | null {
  const alive = advanceBracket(seeds, lockedTournamentRounds).filter((s) => s !== null);
  return alive.length === 1 ? alive[0] : null;
}

// ─── Swiss ───────────────────────────────────────────────────

interface SwissRecord {
  key: string;
  name: string;
  seed: number;
  wins: number;
  losses: number;
  byes: number;
  opponents: Set<string>;
}

function swissRecords(competitors: Competitor[], seeds: string[], lockedRounds: HostRound[]): Map<string, SwissRecord> {
  const recs = new Map<string, SwissRecord>();
  competitors.forEach((c) =>
    recs.set(c.key, {
      key: c.key,
      name: c.name,
      seed: seeds.indexOf(c.key),
      wins: 0,
      losses: 0,
      byes: 0,
      opponents: new Set(),
    }),
  );
  for (const round of lockedRounds) {
    for (const m of round.outcome?.matches ?? []) {
      const ra = recs.get(m.a);
      if (m.b === null) {
        if (ra) {
          ra.wins++;
          ra.byes++;
        }
        continue;
      }
      const rb = recs.get(m.b);
      if (ra && rb) {
        ra.opponents.add(m.b);
        rb.opponents.add(m.a);
      }
      if (!m.winner) continue;
      const loser = m.winner === m.a ? m.b : m.a;
      recs.get(m.winner)!.wins++;
      recs.get(loser)!.losses++;
    }
  }
  return recs;
}

/** Buchholz-style tiebreak: sum of opponents' wins. */
function buchholz(rec: SwissRecord, recs: Map<string, SwissRecord>): number {
  let sum = 0;
  for (const o of rec.opponents) sum += recs.get(o)?.wins ?? 0;
  return sum;
}

function sortedSwiss(recs: Map<string, SwissRecord>): SwissRecord[] {
  return [...recs.values()].sort((a, b) => b.wins - a.wins || buchholz(b, recs) - buchholz(a, recs) || a.seed - b.seed);
}

function swissPairings(competitors: Competitor[], seeds: string[], lockedRounds: HostRound[]): RoundMatch[] {
  const recs = swissRecords(competitors, seeds, lockedRounds);
  const ranked = sortedSwiss(recs);
  const unpaired = ranked.map((r) => r.key);
  const matches: RoundMatch[] = [];

  // Odd one out → bye: lowest-ranked competitor who hasn't had one yet.
  if (unpaired.length % 2 === 1) {
    let idx = unpaired.length - 1;
    for (let i = unpaired.length - 1; i >= 0; i--) {
      if (recs.get(unpaired[i])!.byes === 0) {
        idx = i;
        break;
      }
    }
    const [byeKey] = unpaired.splice(idx, 1);
    matches.push({ a: byeKey, b: null, winner: null, bye: true });
  }

  while (unpaired.length > 0) {
    const a = unpaired.shift()!;
    // Prefer the nearest-ranked opponent not yet played; fall back to nearest.
    let pick = unpaired.findIndex((k) => !recs.get(a)!.opponents.has(k));
    if (pick === -1) pick = 0;
    const [b] = unpaired.splice(pick, 1);
    matches.push({ a, b, winner: null });
  }
  return matches;
}

export function swissTotalRounds(format: CompetitionFormat, n: number): number {
  if (format.swissRounds && format.swissRounds > 0) return format.swissRounds;
  return Math.max(1, Math.ceil(Math.log2(Math.max(2, n))));
}

// ─── Group stage (intra-team round-robin) ────────────────────

/** Circle-method schedule: rounds of [a, b|null] pairings covering every pair once. */
function roundRobin(members: string[]): [string, string | null][][] {
  const arr: (string | null)[] = [...members];
  if (arr.length % 2 === 1) arr.push(null);
  const n = arr.length;
  const rounds: [string, string | null][][] = [];
  if (n < 2) return rounds;
  for (let r = 0; r < n - 1; r++) {
    const pairs: [string, string | null][] = [];
    for (let i = 0; i < n / 2; i++) {
      const a = arr[i],
        b = arr[n - 1 - i];
      if (a !== null)
        pairs.push([a, b]); // skip the bye slot's empty pairing
      else if (b !== null) pairs.push([b, null]);
    }
    rounds.push(pairs);
    arr.splice(1, 0, arr.pop()!); // rotate, first fixed
  }
  return rounds;
}

function groupSchedules(teams: HostTeam[], nameOf: NameOf = (id) => id): { group: string; rounds: [string, string | null][][] }[] {
  return teams
    .map((t) => ({ group: teamLabel(t, nameOf), members: t.memberIds.filter(Boolean).map((id) => competitorKey([id])) }))
    .filter((g) => g.members.length >= 2)
    .map((g) => ({ group: g.group, rounds: roundRobin(g.members) }));
}

export function groupTotalRounds(teams: HostTeam[]): number {
  return groupSchedules(teams).reduce((m, g) => Math.max(m, g.rounds.length), 0);
}

function groupPairings(teams: HostTeam[], roundIndex: number, nameOf: NameOf = (id) => id): RoundMatch[] {
  const matches: RoundMatch[] = [];
  for (const g of groupSchedules(teams, nameOf)) {
    const pairs = g.rounds[roundIndex];
    if (!pairs) continue;
    for (const [a, b] of pairs) {
      matches.push({ a, b, winner: null, group: g.group, bye: b === null });
    }
  }
  return matches;
}

// ─── Public: pairings for the round being played ─────────────

/** Count of prior locked rounds that belong to a pairing format (have matches). */
function pairingRounds(priorLocked: HostRound[]): HostRound[] {
  return priorLocked.filter((r) => (r.outcome?.matches?.length ?? 0) > 0);
}

/**
 * The matchups for the round about to be played, derived from prior results.
 * Returns [] when the format has concluded (champion decided / rounds done).
 */
export function pairingsForNextRound(
  priorLocked: HostRound[],
  format: CompetitionFormat,
  teams: HostTeam[],
  teamMode: TeamMode,
  nameOf: NameOf = (id) => id,
): RoundMatch[] {
  const competitors = formatCompetitors(format, teams, teamMode, nameOf);
  if (competitors.length < 2) return [];
  const played = pairingRounds(priorLocked);

  if (format.mode === 'tournament') {
    const seeds = effectiveSeeds(format, competitors);
    return bracketPairings(seeds, played);
  }
  if (format.mode === 'swiss') {
    if (played.length >= swissTotalRounds(format, competitors.length)) return [];
    const seeds = effectiveSeeds(format, competitors);
    return swissPairings(competitors, seeds, played);
  }
  if (format.mode === 'group') {
    if (played.length >= groupTotalRounds(teams)) return [];
    return groupPairings(teams, played.length, nameOf);
  }
  return [];
}

/** "Alice def. Bob · Cara def. Dee · Eve (bye)" for a resolved round. */
export function roundMatchSummary(matches: RoundMatch[], nameOf: (key: string) => string): string {
  return matches
    .map((m) => {
      if (m.b === null) return `${nameOf(m.a)} (bye)`;
      if (!m.winner) return `${nameOf(m.a)} vs ${nameOf(m.b)} (tied)`;
      const loser = m.winner === m.a ? m.b : m.a;
      return `${nameOf(m.winner)} def. ${nameOf(loser)}`;
    })
    .join(' · ');
}

// ─── Standings shapes ────────────────────────────────────────

export interface BracketMatchView {
  a: string;
  b: string | null;
  winner: string | null;
  aName: string;
  bName: string | null;
}
export interface BracketRound {
  index: number;
  label: string;
  matches: BracketMatchView[];
}
export interface BracketStandings {
  kind: 'bracket';
  rounds: BracketRound[];
  champion: string | null;
  championName: string | null;
  totalRounds: number;
}

export interface SwissStandingRow {
  key: string;
  name: string;
  wins: number;
  losses: number;
  byes: number;
  buchholz: number;
  rank: number;
}
export interface SwissStandings {
  kind: 'swiss';
  rows: SwissStandingRow[];
  roundsPlayed: number;
  totalRounds: number;
}

export interface GroupStandingRow {
  key: string;
  name: string;
  wins: number;
  losses: number;
  rank: number;
}
export interface GroupTable {
  group: string;
  rows: GroupStandingRow[];
}
export interface GroupStandings {
  kind: 'group';
  groups: GroupTable[];
  roundsPlayed: number;
  totalRounds: number;
}

function roundLabel(roundIndex: number, totalRounds: number): string {
  const fromEnd = totalRounds - roundIndex; // 1 = final
  if (fromEnd === 1) return 'Final';
  if (fromEnd === 2) return 'Semifinals';
  if (fromEnd === 3) return 'Quarterfinals';
  return `Round ${roundIndex + 1}`;
}

export function bracketStandings(
  format: CompetitionFormat,
  priorLockedAll: HostRound[],
  teams: HostTeam[],
  teamMode: TeamMode,
  nameOf: NameOf = (id) => id,
): BracketStandings {
  const competitors = formatCompetitors(format, teams, teamMode, nameOf);
  const names = nameMap(competitors);
  const keyName = (k: string) => names.get(k) ?? k;
  const seeds = effectiveSeeds(format, competitors);
  const totalRounds = bracketTotalRounds(competitors.length);
  const played = pairingRounds(priorLockedAll);

  const rounds: BracketRound[] = played.map((r, i) => ({
    index: i,
    label: roundLabel(i, totalRounds),
    matches: (r.outcome?.matches ?? []).map((m) => ({
      a: m.a,
      b: m.b,
      winner: m.winner,
      aName: keyName(m.a),
      bName: m.b ? keyName(m.b) : null,
    })),
  }));
  const champion = bracketChampion(seeds, played);
  return { kind: 'bracket', rounds, champion, championName: champion ? keyName(champion) : null, totalRounds };
}

export function swissStandings(
  format: CompetitionFormat,
  priorLockedAll: HostRound[],
  teams: HostTeam[],
  teamMode: TeamMode,
  nameOf: NameOf = (id) => id,
): SwissStandings {
  const competitors = formatCompetitors(format, teams, teamMode, nameOf);
  const seeds = effectiveSeeds(format, competitors);
  const played = pairingRounds(priorLockedAll);
  const recs = swissRecords(competitors, seeds, played);
  const ranked = sortedSwiss(recs);
  const rows: SwissStandingRow[] = ranked.map((r, i) => ({
    key: r.key,
    name: r.name,
    wins: r.wins,
    losses: r.losses,
    byes: r.byes,
    buchholz: buchholz(r, recs),
    rank: i + 1,
  }));
  return { kind: 'swiss', rows, roundsPlayed: played.length, totalRounds: swissTotalRounds(format, competitors.length) };
}

export function groupStandings(priorLockedAll: HostRound[], teams: HostTeam[], nameOf: NameOf = (id) => id): GroupStandings {
  const competitors = groupCompetitors(teams, nameOf);
  const names = nameMap(competitors);
  const played = pairingRounds(priorLockedAll);

  // Tally wins/losses per competitor from group-tagged matches.
  const wins = new Map<string, number>(),
    losses = new Map<string, number>();
  for (const r of played) {
    for (const m of r.outcome?.matches ?? []) {
      if (m.b === null || !m.winner) continue;
      const loser = m.winner === m.a ? m.b : m.a;
      wins.set(m.winner, (wins.get(m.winner) ?? 0) + 1);
      losses.set(loser, (losses.get(loser) ?? 0) + 1);
    }
  }

  const groups: GroupTable[] = teams
    .filter((t) => t.memberIds.filter(Boolean).length >= 2)
    .map((t) => {
      const rows: GroupStandingRow[] = t.memberIds.filter(Boolean).map((id) => {
        const key = competitorKey([id]);
        return { key, name: names.get(key) ?? nameOf(id), wins: wins.get(key) ?? 0, losses: losses.get(key) ?? 0, rank: 0 };
      });
      rows.sort((a, b) => b.wins - a.wins || a.losses - b.losses || a.name.localeCompare(b.name));
      rows.forEach((row, i) => (row.rank = i + 1));
      return { group: teamLabel(t, nameOf), rows };
    });
  return { kind: 'group', groups, roundsPlayed: played.length, totalRounds: groupTotalRounds(teams) };
}

/** Total rounds a pairing format will run (for "Round N of M"). */
export function pairingTotalRounds(format: CompetitionFormat, teams: HostTeam[], teamMode: TeamMode): number {
  const competitors = formatCompetitors(format, teams, teamMode);
  if (format.mode === 'tournament') return bracketTotalRounds(competitors.length);
  if (format.mode === 'swiss') return swissTotalRounds(format, competitors.length);
  if (format.mode === 'group') return groupTotalRounds(teams);
  return 0;
}
