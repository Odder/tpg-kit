/**
 * Scoring for the Host → Submissions tool: turns parsed thread messages into
 * a leaderboard. A "scorer" decides what gets measured (each player's own
 * coordinate, or a team midpoint); a stack of composable rules decides how
 * distance and rank convert into points.
 *
 * A message only counts as a submission when it has BOTH coordinates and an
 * image (real attachment URLs from an HTML paste, or the "Image" placeholder
 * from a plain-text paste).
 */

import type { Coordinate, TargetMode } from '@tpg-kit/geo';
import type { HostLeaderboardRow, ParsedThreadMessage, ReviewTerm, ScoreTarget, ScoringSettings, SubmissionEntry, HostTeam, TieSettings } from './types';
import { getDistanceToTargets, getMidpoint } from '@tpg-kit/geo';
import { evaluateFormula, migrateRulesToFormula, reviewTermsOf, unitToKm } from './formula';
import { lowerIsBetter } from './formats';
import { competitorKey, normalizeName, type NameOf } from './identity';

// ─── Submission gating ───────────────────────────────────────

export function messageHasImage(message: ParsedThreadMessage): boolean {
  return message.imageUrls.length > 0 || message.hasImageIndicator;
}

/**
 * A valid submission has coordinates and an image. Structured CSV rows are the
 * exception — they're trusted data with no screenshot, so coordinates suffice.
 * So are posts from the TPG bot, which already decided if a photo was required.
 */
export function isSubmission(message: ParsedThreadMessage): boolean {
  return message.entries.length > 0 && (messageHasImage(message) || message.source === 'csv' || message.source === 'bot');
}

function messageUsable(message: ParsedThreadMessage): boolean {
  return !message.excluded && isSubmission(message);
}

// ─── Distance to the round's targets ─────────────────────────

/** Min distance to any round target, honoring the target mode (point/line/circle). */
export function distanceToRoundTargets(coord: Coordinate, targets: ScoreTarget[], mode: TargetMode = 'point', circleRadius?: number): number {
  if (targets.length === 0) return Infinity;
  return getDistanceToTargets(coord, targets, mode, circleRadius).distance;
}

// ─── Score as (host rulings) ─────────────────────────────────

/**
 * An entry as scoring sees it: submitted at `coord`, scored from `at`. The two
 * differ only when the host ruled a "score as" (see `ScoreAs`).
 */
export interface ScoredEntry extends SubmissionEntry {
  /** Where this entry is scored from — `coord` unless a score-as resolved. */
  at: Coordinate;
  /**
   * Identity of the spot it scores at: its own, or (through links) the entry
   * it was linked to. Two competitors sharing a spot are a manual tie.
   */
  spot: string;
  /** True when a score-as moved it. */
  ruled: boolean;
}

export type ScoredMessage = Omit<ParsedThreadMessage, 'entries'> & { entries: ScoredEntry[] };

/** Why a score-as couldn't be honoured. */
type RulingFailure = 'gone' | 'loop';

/**
 * Resolve every entry's score-as into the location scoring measures from.
 * Links are live — a link lands wherever its target scores, following chains —
 * and a link that points nowhere (message gone or edited on Discord) or loops
 * falls back to where it was submitted. Failures on counted submissions are
 * reported in `warnings`.
 */
export function withScoringSpots(messages: ParsedThreadMessage[], warnings?: string[]): ScoredMessage[] {
  const byFingerprint = new Map<string, ParsedThreadMessage>();
  for (const m of messages) if (!byFingerprint.has(m.fingerprint)) byFingerprint.set(m.fingerprint, m);

  // Spot identities are per entry OBJECT, so two messages that happen to share
  // a fingerprint never read as one spot.
  const spotIds = new Map<SubmissionEntry, string>();
  const spotOf = (e: SubmissionEntry) => {
    let id = spotIds.get(e);
    if (!id) spotIds.set(e, (id = `spot${spotIds.size}`));
    return id;
  };

  type Resolved = { at: Coordinate; spot: string; ruled: boolean; failed?: RulingFailure };
  const memo = new Map<SubmissionEntry, Resolved>();
  const resolving = new Set<SubmissionEntry>();

  function resolve(entry: SubmissionEntry): Resolved | RulingFailure {
    const known = memo.get(entry);
    if (known) return known;
    if (resolving.has(entry)) return 'loop';
    const own: Resolved = { at: entry.coord, spot: spotOf(entry), ruled: false };
    const rule = entry.scoreAs;
    let out: Resolved;
    if (!rule) out = own;
    else if (rule.kind === 'spot') out = { at: rule.coord, spot: own.spot, ruled: true };
    else {
      const target = byFingerprint.get(rule.fingerprint)?.entries[rule.entry];
      resolving.add(entry);
      const hit = target ? resolve(target) : 'gone';
      resolving.delete(entry);
      out = typeof hit === 'string' ? { ...own, failed: hit } : { at: hit.at, spot: hit.spot, ruled: true };
    }
    memo.set(entry, out);
    return out;
  }

  return messages.map((m) => ({
    ...m,
    entries: m.entries.map((entry) => {
      const r = resolve(entry) as Resolved;
      if (r.failed && warnings && messageUsable(m)) {
        warnings.push(
          r.failed === 'loop'
            ? `${entry.player}: “score as” links loop back on themselves — scored where they submitted.`
            : `${entry.player}: “score as” points at a submission that's no longer in this round — scored where they submitted.`,
        );
      }
      return { ...entry, at: r.at, spot: r.spot, ruled: r.ruled };
    }),
  }));
}

/** The ruling a competitor's scored point carries, folded over its entries. */
function rulingOf(basis: ScoredEntry[]): { ruled: boolean; note?: string; spot: string } {
  const notes = [
    ...new Set(
      basis
        .filter((e) => e.ruled)
        .map((e) => e.scoreAs?.note?.trim())
        .filter(Boolean),
    ),
  ];
  return {
    ruled: basis.some((e) => e.ruled),
    ...(notes.length ? { note: notes.join(' · ') } : {}),
    // Order-free: a midpoint/centroid of the same spots is the same point.
    spot: [...new Set(basis.map((e) => e.spot))].sort().join('+'),
  };
}

// ─── Competitors ─────────────────────────────────────────────

interface Competitor {
  name: string;
  players: string[];
  /** Stable player ids behind this competitor — the cross-round identity key. */
  playerIds: string[];
  /** Where it's scored from. */
  coord: Coordinate;
  /** Where it stands on the map — as submitted. */
  shown: Coordinate;
  sourceCoords: Coordinate[];
  imageUrls: string[];
  /** The entries behind the scored point (they carry any score-as ruling). */
  basis: ScoredEntry[];
}

type DistFn = (coord: Coordinate) => number;

/**
 * Collect each player's candidate entries, applying the dedupe mode.
 * - first/last: only the entries from that one contributing message count.
 * - best/worst: entries from ALL messages pool together; the pick happens later.
 * A player can appear via their own messages or via @mentions in someone
 * else's — both count as "their" submission.
 */
interface PlayerEntries {
  /** Stable player id this bucket belongs to (the grouping key). */
  playerId: string;
  /** Observed display name (what they submitted as). */
  player: string;
  entries: ScoredEntry[];
  imageUrls: string[];
}

/**
 * A submission's identity key: its resolved stable player id, or — for entries
 * not yet resolved to the registry — a fold of the observed name, so scoring
 * still groups the same person before ingest attaches ids.
 */
function entryKey(entry: SubmissionEntry): string {
  return entry.playerId || normalizeName(entry.player) || entry.player.trim().toLowerCase();
}

function entriesByPlayer(messages: ScoredMessage[], settings: ScoringSettings): Map<string, PlayerEntries> {
  const byPlayer = new Map<string, PlayerEntries>();
  for (const message of messages) {
    if (!messageUsable(message)) continue;
    const grouped = new Map<string, ScoredEntry[]>();
    for (const entry of message.entries) {
      const key = entryKey(entry);
      const list = grouped.get(key) ?? [];
      list.push(entry);
      grouped.set(key, list);
    }
    for (const [key, entries] of grouped) {
      const existing = byPlayer.get(key);
      const seed = (): PlayerEntries => ({
        playerId: entries[0].playerId || key,
        player: entries[0].player,
        entries: [...entries],
        imageUrls: [...message.imageUrls],
      });
      if (!existing) {
        byPlayer.set(key, seed());
      } else if (settings.dedupe === 'last') {
        byPlayer.set(key, { ...seed(), player: existing.player });
      } else if (settings.dedupe === 'first') {
        // keep existing
      } else {
        // best/worst: pool everything
        existing.entries.push(...entries);
        existing.imageUrls.push(...message.imageUrls);
      }
    }
  }
  return byPlayer;
}

/**
 * Whether the pick within a player's candidate set should favor the larger
 * distance. "Best" aligns with the scorer (furthest wins → far is good);
 * "worst" inverts it.
 */
function pickFurthest(settings: ScoringSettings): boolean {
  const scorerWantsFar = settings.scorer === 'furthest';
  return settings.dedupe === 'worst' ? !scorerWantsFar : scorerWantsFar;
}

/** The entry a player's candidate set is represented by, judged where each scores. */
function pickEntry(entries: ScoredEntry[], dist: DistFn, wantFar: boolean): ScoredEntry {
  let best = entries[0];
  let bestDist = dist(best.at);
  for (let i = 1; i < entries.length; i++) {
    const d = dist(entries[i].at);
    if (wantFar ? d > bestDist : d < bestDist) {
      best = entries[i];
      bestDist = d;
    }
  }
  return best;
}

function soloCompetitors(messages: ScoredMessage[], settings: ScoringSettings, dist: DistFn): Competitor[] {
  const wantFar = pickFurthest(settings);
  const competitors: Competitor[] = [];
  for (const { playerId, player, entries, imageUrls } of entriesByPlayer(messages, settings).values()) {
    const pick = pickEntry(entries, dist, wantFar);
    competitors.push({
      name: player,
      players: [player],
      playerIds: [playerId],
      coord: pick.at,
      shown: pick.coord,
      sourceCoords: entries.map((e) => e.coord),
      imageUrls: [...new Set(imageUrls)],
      basis: [pick],
    });
  }
  return competitors;
}

export interface TeamPair<E extends SubmissionEntry = SubmissionEntry> {
  players: string[];
  playerIds: string[];
  coords: [Coordinate, Coordinate];
  /** The two entries the pair was formed from. */
  pair: [E, E];
}

/**
 * Midpoint pairing rule: the author's first own coordinate pairs with the
 * first @mentioned coordinate; two mentioned coordinates pair with each
 * other; two un-attributed coordinates pair as a solo team. One coordinate
 * and no partner → no team.
 */
export function teamFromEntries<E extends SubmissionEntry>(entries: E[]): TeamPair<E> | null {
  const own = entries.filter((e) => !e.viaMention);
  const mentioned = entries.filter((e) => e.viaMention);
  const idOf = (e: SubmissionEntry) => e.playerId || normalizeName(e.player) || e.player.trim().toLowerCase();
  if (own.length >= 1 && mentioned.length >= 1) {
    return {
      players: [own[0].player, mentioned[0].player],
      playerIds: [idOf(own[0]), idOf(mentioned[0])],
      coords: [own[0].coord, mentioned[0].coord],
      pair: [own[0], mentioned[0]],
    };
  }
  if (mentioned.length >= 2) {
    return {
      players: [mentioned[0].player, mentioned[1].player],
      playerIds: [idOf(mentioned[0]), idOf(mentioned[1])],
      coords: [mentioned[0].coord, mentioned[1].coord],
      pair: [mentioned[0], mentioned[1]],
    };
  }
  if (own.length >= 2) {
    return { players: [own[0].player], playerIds: [idOf(own[0])], coords: [own[0].coord, own[1].coord], pair: [own[0], own[1]] };
  }
  return null;
}

function midpointCompetitors(messages: ScoredMessage[], settings: ScoringSettings, dist: DistFn, warnings: string[]): Competitor[] {
  interface Team {
    key: string;
    name: string;
    players: string[];
    playerIds: string[];
    coords: [Coordinate, Coordinate];
    /** Scored midpoint (of where each partner scores). */
    midpoint: Coordinate;
    /** Midpoint as submitted. */
    shown: Coordinate;
    pair: [ScoredEntry, ScoredEntry];
    imageUrls: string[];
  }

  const instances = new Map<string, Team[]>();
  for (const message of messages) {
    if (!messageUsable(message)) continue;
    const pair = teamFromEntries(message.entries);
    if (!pair) {
      warnings.push(`${message.username}: only one coordinate and no partner tag — can't form a midpoint team.`);
      continue;
    }
    const { players, playerIds, coords } = pair;

    const team: Team = {
      key: competitorKey(playerIds),
      name: players.join(' + '),
      players,
      playerIds,
      coords,
      midpoint: getMidpoint(pair.pair[0].at, pair.pair[1].at),
      shown: getMidpoint(coords[0], coords[1]),
      pair: pair.pair,
      imageUrls: [...message.imageUrls],
    };
    const list = instances.get(team.key) ?? [];
    list.push(team);
    instances.set(team.key, list);
  }

  const wantFar = pickFurthest(settings);
  const result: Competitor[] = [];
  for (const list of instances.values()) {
    let chosen = list[0];
    if (settings.dedupe === 'last') {
      chosen = list[list.length - 1];
    } else if (settings.dedupe === 'best' || settings.dedupe === 'worst') {
      for (const team of list) {
        if (wantFar ? dist(team.midpoint) > dist(chosen.midpoint) : dist(team.midpoint) < dist(chosen.midpoint)) {
          chosen = team;
        }
      }
    }
    result.push({
      name: chosen.name,
      players: chosen.players,
      playerIds: chosen.playerIds,
      coord: chosen.midpoint,
      shown: chosen.shown,
      sourceCoords: chosen.coords,
      imageUrls: [...new Set(chosen.imageUrls)],
      basis: chosen.pair,
    });
  }
  return result;
}

// ─── Teams ───────────────────────────────────────────────────

/** Spherical centroid of N coordinates (the midpoint, generalized). */
export function centroid(coords: Coordinate[]): Coordinate {
  if (coords.length === 1) return coords[0];
  let x = 0,
    y = 0,
    z = 0;
  for (const c of coords) {
    const lat = (c.lat * Math.PI) / 180;
    const lng = (c.lng * Math.PI) / 180;
    x += Math.cos(lat) * Math.cos(lng);
    y += Math.cos(lat) * Math.sin(lng);
    z += Math.sin(lat);
  }
  const lng = Math.atan2(y, x);
  const lat = Math.atan2(z, Math.sqrt(x * x + y * y));
  return { lat: (lat * 180) / Math.PI, lng: (lng * 180) / Math.PI };
}

/**
 * Build one competitor per roster team. Members may submit in one message
 * (via @mentions) or in separate messages — either way each member's entry is
 * collected by name. `all` requires every member and scores the centroid;
 * `any` requires ≥1 and is represented by the best-placed submitting member.
 */
function teamCompetitors(
  messages: ScoredMessage[],
  teams: HostTeam[],
  settings: ScoringSettings,
  dist: DistFn,
  warnings: string[],
  mode: 'all' | 'any',
  nameOf: NameOf,
): Competitor[] {
  // Submissions are grouped by the player id resolved at ingest, so a team's
  // members are looked up by their ids — not by string-matching a name.
  const byId = new Map<string, PlayerEntries>();
  for (const pe of entriesByPlayer(messages, settings).values()) byId.set(pe.playerId, pe);
  const wantFar = pickFurthest(settings);
  const result: Competitor[] = [];

  for (const team of teams) {
    const memberIds = team.memberIds.filter(Boolean);
    if (memberIds.length === 0) continue;
    const label = team.name?.trim() || memberIds.map(nameOf).join(' + ');
    const memberNames = memberIds.map(nameOf);

    const submitted: { entry: ScoredEntry; images: string[] }[] = [];
    for (const memberId of memberIds) {
      const pe = byId.get(memberId);
      if (pe && pe.entries.length > 0) {
        submitted.push({ entry: pickEntry(pe.entries, dist, wantFar), images: pe.imageUrls });
      }
    }
    if (submitted.length === 0) continue;

    if (mode === 'all' && submitted.length < memberIds.length) {
      warnings.push(`Team "${label}" is missing ${memberIds.length - submitted.length} of ${memberIds.length} submissions.`);
      continue;
    }

    if (mode === 'all') {
      const coords = submitted.map((s) => s.entry.coord);
      result.push({
        name: label,
        players: memberNames,
        playerIds: memberIds,
        coord: centroid(submitted.map((s) => s.entry.at)),
        shown: centroid(coords),
        sourceCoords: coords,
        imageUrls: [...new Set(submitted.flatMap((s) => s.images))],
        basis: submitted.map((s) => s.entry),
      });
    } else {
      // `any`: the best-placed member represents the team.
      let best = submitted[0];
      for (const s of submitted) {
        if (wantFar ? dist(s.entry.at) > dist(best.entry.at) : dist(s.entry.at) < dist(best.entry.at)) best = s;
      }
      result.push({
        name: label,
        players: memberNames,
        playerIds: memberIds,
        coord: best.entry.at,
        shown: best.entry.coord,
        sourceCoords: [best.entry.coord],
        imageUrls: [...new Set(best.images)],
        basis: [best.entry],
      });
    }
  }
  return result;
}

// ─── Leaderboard ─────────────────────────────────────────────

/**
 * Places for a list of distances already sorted best-first, honoring the tie
 * settings. `fieldSize` is what rank-based scoring should treat as the field:
 * with dense ranking, tied places compress, so ranks span the number of
 * distinct places rather than the number of entrants (ranks 1,1,2 → field 2).
 *
 * `sameSpot[i]` marks entry i as scored at the very same spot as entry i-1
 * through a "score as" link — a manual tie the host ruled, which shares the
 * place whatever the tie mode (even "no ties").
 */
export function assignRanks(sortedDistancesKm: number[], tieSettings?: TieSettings, sameSpot?: boolean[]): { ranks: number[]; fieldSize: number } {
  const ties = tieSettings ?? { mode: 'standard' as const, tolerance: 0, unit: 'km' as const };
  const tolKm = unitToKm(ties.tolerance, ties.unit);
  const ranks: number[] = new Array(sortedDistancesKm.length);
  let denseRank = 0;
  for (let i = 0; i < sortedDistancesKm.length; i++) {
    const tied = i > 0 && (!!sameSpot?.[i] || (ties.mode !== 'none' && Math.abs(sortedDistancesKm[i] - sortedDistancesKm[i - 1]) <= tolKm));
    if (tied) {
      ranks[i] = ranks[i - 1];
    } else {
      denseRank++;
      ranks[i] = ties.mode === 'dense' ? denseRank : i + 1;
    }
  }
  return { ranks, fieldSize: ties.mode === 'dense' ? denseRank : sortedDistancesKm.length };
}

/**
 * Fold hand-applied review bonuses onto one competitor. A message's marks
 * apply to a competitor when any of its entries belong to them (so a midpoint
 * team's single message marks the whole team, once). Multiple counted
 * messages fold naturally: a mark holds if ANY message is marked; typed
 * amounts sum for additive terms and multiply for scalar ones.
 */
export function marksFor(messages: ParsedThreadMessage[], playerIds: string[], reviewTerms: ReviewTerm[]): Record<string, number> | undefined {
  const ids = new Set(playerIds);
  let out: Record<string, number> | undefined;
  for (const message of messages) {
    if (!message.bonuses || !messageUsable(message)) continue;
    if (!message.entries.some((e) => ids.has(entryKey(e)))) continue;
    for (const term of reviewTerms) {
      const raw = message.bonuses[term.id];
      if (raw == null || !Number.isFinite(raw)) continue;
      out ??= {};
      if (term.control === 'mark') out[term.id] = 1;
      else if (term.op === 'multiply') out[term.id] = (out[term.id] ?? 1) * raw;
      else out[term.id] = (out[term.id] ?? 0) + raw;
    }
  }
  return out;
}

/** What scoring takes from the app. */
export interface ScoringOptions {
  /**
   * Is a point on land? Asked only when the formula reads `isLand`. The app passes its own
   * check (its geocoding source decides which). Without one, every point counts as land,
   * which is what the app's check answers while land isn't known yet.
   */
  isLand?: (lat: number, lng: number) => boolean;
}

export interface LeaderboardResult {
  rows: HostLeaderboardRow[];
  warnings: string[];
}

export function computeLeaderboard(
  messages: ParsedThreadMessage[],
  targets: ScoreTarget[],
  settings: ScoringSettings,
  mode: TargetMode = 'point',
  circleRadius?: number,
  teams: HostTeam[] = [],
  nameOf: NameOf = (id) => id,
  options: ScoringOptions = {},
): LeaderboardResult {
  const warnings: string[] = [];
  if (targets.length === 0) {
    return { rows: [], warnings: ["No targets set — generate or enter the round's target first."] };
  }

  const skippedNoCoords = messages.filter((m) => !m.excluded && m.entries.length === 0 && messageHasImage(m)).length;
  if (skippedNoCoords > 0) {
    warnings.push(`${skippedNoCoords} message(s) had an image but no parseable coordinates — fix them in Review.`);
  }
  const skippedNoImage = messages.filter((m) => !m.excluded && m.entries.length > 0 && !messageHasImage(m)).length;
  if (skippedNoImage > 0) {
    warnings.push(`${skippedNoImage} message(s) had coordinates but no image and don't count as submissions.`);
  }

  const dist: DistFn = (coord) => distanceToRoundTargets(coord, targets, mode, circleRadius);

  // Host "score as" rulings: every entry learns the spot it's scored from.
  // From here on scoring reads `at`; `coord` only travels along for display.
  const scored = withScoringSpots(messages, warnings);

  const teamMode = settings.teamMode ?? 'individual';
  const competitors =
    teamMode !== 'individual' && teams.length > 0
      ? teamCompetitors(scored, teams, settings, dist, warnings, teamMode, nameOf)
      : // Legacy fallback: midpoint scorer without a team roster pairs by @mention.
        teamMode === 'all' || settings.scorer === 'midpoint'
        ? midpointCompetitors(scored, settings, dist, warnings)
        : soloCompetitors(scored, settings, dist);

  const furthest = settings.scorer === 'furthest';
  const measured = competitors.map((c) => ({ ...c, distanceKm: dist(c.coord), ruling: rulingOf(c.basis) }));
  measured.sort((a, b) => (furthest ? b.distanceKm - a.distanceKm : a.distanceKm - b.distanceKm));
  groupSharedSpots(measured);

  const formula = settings.formula ?? migrateRulesToFormula(settings.rules ?? []);
  // Only pay for the (WASM) land check when the formula actually references it.
  const usesLand = JSON.stringify(formula).includes('isLand');
  const isPointOnLand = options.isLand ?? (() => true);

  // Places, honoring the tie settings. `measured` is already sorted by distance;
  // competitors linked onto one spot sit together and always share the place.
  const sameSpot = measured.map((c, i) => i > 0 && c.ruling.spot === measured[i - 1].ruling.spot);
  const { ranks, fieldSize } = assignRanks(
    measured.map((c) => c.distanceKm),
    settings.ties,
    sameSpot,
  );

  // Manual ties: everyone scored at one spot names the others.
  const bySpot = new Map<string, typeof measured>();
  for (const c of measured) bySpot.set(c.ruling.spot, [...(bySpot.get(c.ruling.spot) ?? []), c]);

  const spotOfRow = new Map<HostLeaderboardRow, string>();
  const rows: HostLeaderboardRow[] = measured.map((c, index) => {
    const mates = bySpot.get(c.ruling.spot)!.filter((o) => o !== c);
    const { note } = c.ruling;
    const row: HostLeaderboardRow = {
      name: c.name,
      players: c.players,
      playerIds: c.playerIds,
      coord: c.shown,
      sourceCoords: c.sourceCoords,
      ...(c.ruling.ruled ? { scoredAt: c.coord } : {}),
      ...(c.ruling.ruled || mates.length > 0
        ? {
            scoreAs: {
              ...(note ? { note } : {}),
              ...(mates.length > 0 ? { tiedWith: mates.map((o) => competitorKey(o.playerIds)) } : {}),
            },
          }
        : {}),
      distanceKm: c.distanceKm,
      rank: ranks[index],
      points: 0,
      breakdown: [],
      imageUrls: c.imageUrls,
    };
    spotOfRow.set(row, c.ruling.spot);
    return row;
  });

  // Hand-applied review bonuses, folded per competitor from their messages.
  const reviewTerms = reviewTermsOf(formula);

  const formulaErrors = new Set<string>();
  for (const row of rows) {
    const at = row.scoredAt ?? row.coord;
    const result = evaluateFormula(formula, {
      distance: row.distanceKm,
      rank: row.rank,
      count: fieldSize,
      lat: at.lat,
      lng: at.lng,
      isLand: usesLand ? (isPointOnLand(at.lat, at.lng) ? 1 : 0) : 1,
      furthest,
      ...(reviewTerms.length > 0 ? { marks: marksFor(messages, row.playerIds, reviewTerms) } : {}),
    });
    row.points = result.total;
    row.breakdown = result.breakdown.map((b) => ({ ruleId: b.id, label: b.label, points: b.points }));
    result.errors.forEach((e) => formulaErrors.add(e));
  }
  for (const error of formulaErrors) warnings.push(`Formula — ${error}`);

  // ─── Final places when the formula has hand-applied terms ───
  // Rows arrive distance-sorted and ranked (that ordering fed the rank terms
  // above, and stays the board for ordinary formulas — where points follow
  // distance by construction). A review bonus breaks that monotonicity on
  // purpose: a marked submission must OUT-RANK a closer one. So with review
  // terms present, the board re-sorts by points (flipped for golf) and places
  // are re-assigned over the points order.
  if (reviewTerms.length > 0 && rows.length > 1) {
    reorderByPoints(rows, settings, furthest, new Set(reviewTerms.map((t) => t.id)), spotOfRow);
  }

  return { rows, warnings };
}

/**
 * Competitors linked onto one spot have exactly equal distances, but a third
 * competitor at the same distance by coincidence could sort between them.
 * Pull each shared-spot group together inside its equal-distance run (keeping
 * first-appearance order), so a manual tie can be read off neighbours.
 */
function groupSharedSpots<T extends { distanceKm: number; ruling: { spot: string } }>(sorted: T[]): void {
  let start = 0;
  while (start < sorted.length) {
    let end = start + 1;
    while (end < sorted.length && sorted[end].distanceKm === sorted[start].distanceKm) end++;
    if (end - start > 2) {
      const run = sorted.slice(start, end);
      const firstSeen = new Map<string, number>();
      run.forEach((c, i) => {
        if (!firstSeen.has(c.ruling.spot)) firstSeen.set(c.ruling.spot, i);
      });
      run.sort((a, b) => firstSeen.get(a.ruling.spot)! - firstSeen.get(b.ruling.spot)!);
      sorted.splice(start, run.length, ...run);
    }
    start = end;
  }
}

/**
 * Sort rows into points order and re-assign places. Sharing rules:
 *   - exactly equal points share a place (subject to the tie mode),
 *   - a distance-tie group (the ties tolerance) STAYS a shared place unless a
 *     review mark split it — inside a tolerance tie the distance term still
 *     scores each row's raw distance, and that hair-thin difference must not
 *     fracture a place the host declared tied, and
 *   - a manual tie (rows linked onto one spot) holds in every tie mode, unless
 *     a review mark split it.
 */
function reorderByPoints(
  rows: HostLeaderboardRow[],
  settings: ScoringSettings,
  furthest: boolean,
  reviewIds: Set<string>,
  spotOfRow: Map<HostLeaderboardRow, string>,
): void {
  const meta = new Map(
    rows.map((r) => [
      r,
      {
        distanceRank: r.rank,
        reviewDelta: r.breakdown.reduce((s, b) => s + (reviewIds.has(b.ruleId) ? b.points : 0), 0),
        spot: spotOfRow.get(r),
      },
    ]),
  );
  const dir = lowerIsBetter(settings) ? 1 : -1;
  rows.sort((a, b) => dir * (a.points - b.points) || (furthest ? b.distanceKm - a.distanceKm : a.distanceKm - b.distanceKm));

  const mode = settings.ties?.mode ?? 'standard';
  let place = 0;
  let dense = 0;
  rows.forEach((row, i) => {
    const prev = rows[i - 1];
    const a = i > 0 ? meta.get(prev)! : null;
    const b = meta.get(row)!;
    const sameDelta = !!a && a.reviewDelta === b.reviewDelta;
    const tied =
      !!a &&
      ((mode !== 'none' && (prev.points === row.points || (a.distanceRank === b.distanceRank && sameDelta))) ||
        (a.spot !== undefined && a.spot === b.spot && sameDelta));
    if (!tied) {
      dense++;
      place = mode === 'dense' ? dense : i + 1;
    }
    row.rank = place;
  });
}
