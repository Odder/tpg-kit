// The Scoring page's sandbox: example submissions, scored by the host tool's own
// engine (computeRoundOutcome → computeLeaderboard) rather than a copy of its
// maths. Ties, bonuses re-ranking the board, hand-given bonuses and gauntlet
// cuts all behave exactly as they do in a real round — and a real round loaded
// in (with the bonuses its rows got) scores to exactly what the board shows.
//
// One sandbox row is one competitor at its scored spot. Pairs and roster teams
// are scored at one spot too (their midpoint / centre / best member), so the
// sandbox scores every row on its own; the page explains how teams combine.

import { computeRoundOutcome } from '@tpg-kit/scoring';
import { assignRanks } from '@tpg-kit/scoring';
import { getBearing, getDestination, getDistanceToTargets, getMidpoint } from '@tpg-kit/geo';
import type { ScoringOptions } from '@tpg-kit/scoring';
import type { ScoreContext } from '@tpg-kit/scoring';
import type { Coordinate, TargetMode } from '@tpg-kit/geo';
import type { CompetitionFormat, RoundSnapshot, ScoringSettings } from '@tpg-kit/scoring';
import type { GenerationSettings } from '@tpg-kit/targets';
import type { ParsedThreadMessage } from '@tpg-kit/import';
import type { SnapshotFormatRules, SnapshotRound, SnapshotScoring, SnapshotTarget } from './snapshot';

/** The geometry a sandbox round is scored against. */
export interface SandboxRound {
  targets: SnapshotTarget[];
  targetMode: TargetMode;
}

export interface SandboxEntry {
  /** Stable row id (it doubles as the player id). */
  id: string;
  name: string;
  /** Where it's scored from. */
  coord: Coordinate;
  /** Hand-given values per review term id (a ticked mark = 1). */
  marks: Record<string, number>;
  /** Immune from this round's gauntlet cut. */
  immune?: boolean;
}

export interface SandboxRow {
  id: string;
  name: string;
  coord: Coordinate;
  distanceKm: number;
  /** Place on the board (after any bonus re-ranking). */
  rank: number;
  /** Place by distance alone — what place-based rules read. */
  distanceRank: number;
  points: number;
  /** Points per term, in formula order. */
  breakdown: { id: string; label: string; points: number }[];
  /** Eliminated by this round's gauntlet cut. */
  out: boolean;
  /** The scoring context the formula saw (for "why" lines). */
  ctx: ScoreContext;
}

export interface SandboxResult {
  rows: SandboxRow[];
  /** What place-based rules count as the field (distinct places with dense ties). */
  fieldSize: number;
}

function targetRadius(round: SandboxRound): number | undefined {
  return round.targets.find((t) => t.radius != null)?.radius;
}

/** Distance from a spot to the round's target(s), exactly as scoring measures it. */
export function sandboxDistance(round: SandboxRound, coord: Coordinate): number {
  if (round.targets.length === 0) return Infinity;
  return getDistanceToTargets(
    coord,
    round.targets.map((t) => ({ coord: t.coord, lineEnd: t.lineEnd ?? null })),
    round.targetMode,
    targetRadius(round),
  ).distance;
}

/** The point distances are walked out from: the target, the ring's centre, or the line's middle. */
function baseOf(round: SandboxRound): Coordinate {
  const t = round.targets[0];
  return round.targetMode === 'line' && t.lineEnd ? getMidpoint(t.coord, t.lineEnd) : t.coord;
}

/** Compass bearing of a spot, seen from the round's target. */
export function bearingOf(round: SandboxRound, coord: Coordinate): number {
  return getBearing(baseOf(round), coord);
}

/**
 * A spot `km` from the round's target, out along `bearing`. Exact for a single
 * point target; for lines, rings and several targets it walks the ray until
 * scoring's own distance reads `km`.
 */
export function placeAtDistance(round: SandboxRound, km: number, bearing: number): Coordinate {
  const base = baseOf(round);
  if (round.targetMode === 'point' && round.targets.length === 1) return getDestination(base, km, bearing);
  const along = (r: number) => getDestination(base, r, bearing);
  let lo = round.targetMode === 'circle' ? (targetRadius(round) ?? 0) : 0;
  let hi = 20015;
  if (sandboxDistance(round, along(hi)) <= km) return along(hi);
  for (let i = 0; i < 48; i++) {
    const mid = (lo + hi) / 2;
    if (sandboxDistance(round, along(mid)) < km) lo = mid;
    else hi = mid;
  }
  return along((lo + hi) / 2);
}

/** "41.9, 12.49" — what a stored target input looks like. */
const input = (c: Coordinate) => `${c.lat}, ${c.lng}`;

/**
 * Score example submissions with the real engine. `options.isLand` is the land check, for a
 * formula that reads isLand (the app passes its own); without one, every point counts as land.
 */
export function scoreSandbox(
  rules: SnapshotScoring,
  format: SnapshotFormatRules | undefined,
  round: SandboxRound,
  entries: SandboxEntry[],
  options: ScoringOptions = {},
): SandboxResult {
  if (entries.length === 0 || round.targets.length === 0) return { rows: [], fieldSize: 0 };

  // One row = one competitor at its scored spot, so pairs and teams score solo
  // (a midpoint IS closest-to-target from the pair's middle).
  const scoring: ScoringSettings = {
    scorer: rules.scorer === 'midpoint' ? 'closest' : rules.scorer,
    formula: rules.formula,
    dedupe: 'last',
    ties: rules.ties,
    teamMode: 'individual',
    lowerWins: rules.lowerWins,
  };

  const messages: ParsedThreadMessage[] = entries.map((e) => ({
    id: e.id,
    fingerprint: e.id,
    username: e.name,
    timestamp: '',
    body: '',
    imageUrls: [],
    hasImageIndicator: true,
    source: 'csv',
    excluded: false,
    reviewed: true,
    entries: [{ playerId: e.id, player: e.name, coord: e.coord, sourceLine: '', viaMention: false }],
    ...(Object.keys(e.marks).length > 0 ? { bonuses: { ...e.marks } } : {}),
    ...(e.immune ? { immune: true } : {}),
  }));

  const snap: RoundSnapshot = {
    generation: {} as GenerationSettings,
    targets: round.targets.map((t) => ({ input: input(t.coord), lineEndInput: t.lineEnd ? input(t.lineEnd) : '' })),
    targetMode: round.targetMode,
    circleRadius: targetRadius(round) ?? 0,
    scoring,
    threadMessages: messages,
    teams: [],
  };
  // The sandbox is one round: only a gauntlet's cut applies to it.
  const outcomeFormat: CompetitionFormat = format?.mode === 'gauntlet' ? { ...format } : { mode: 'standard' };
  const names = new Map(entries.map((e) => [e.id, e.name]));
  const outcome = computeRoundOutcome(snap, [], outcomeFormat, [], (id) => names.get(id) ?? id, [], options);
  const out = new Set(outcome.eliminated);

  // Places by distance and the field size, as the engine fed them to the
  // formula (same order, same tie rules).
  const furthest = scoring.scorer === 'furthest';
  const measured = entries.map((e) => ({ id: e.id, d: sandboxDistance(round, e.coord) }));
  measured.sort((a, b) => (furthest ? b.d - a.d : a.d - b.d));
  const { ranks, fieldSize } = assignRanks(
    measured.map((m) => m.d),
    rules.ties,
  );
  const distanceRank = new Map(measured.map((m, i) => [m.id, ranks[i]]));
  const usesLand = JSON.stringify(rules.formula).includes('isLand');
  const isPointOnLand = options.isLand ?? (() => true);

  const byId = new Map(entries.map((e) => [e.id, e]));
  const rows: SandboxRow[] = outcome.rows.map((row) => {
    const id = row.playerIds?.[0] ?? row.name;
    const entry = byId.get(id)!;
    const at = row.scoredAt ?? row.coord;
    return {
      id,
      name: entry.name,
      coord: entry.coord,
      distanceKm: row.distanceKm,
      rank: row.rank,
      distanceRank: distanceRank.get(id) ?? row.rank,
      points: row.points,
      breakdown: row.breakdown.map((b) => ({ id: b.ruleId, label: b.label, points: b.points })),
      out: out.has(id),
      ctx: {
        distance: row.distanceKm,
        rank: distanceRank.get(id) ?? row.rank,
        count: fieldSize,
        lat: at.lat,
        lng: at.lng,
        isLand: usesLand ? (isPointOnLand(at.lat, at.lng) ? 1 : 0) : 1,
        furthest,
        ...(Object.keys(entry.marks).length > 0 ? { marks: entry.marks } : {}),
      },
    };
  });
  return { rows, fieldSize };
}

// ─── Starting points ─────────────────────────────────────────

export function sandboxRoundOf(round: SnapshotRound): SandboxRound {
  return { targets: round.targets, targetMode: round.targetMode };
}

/** A real round's submissions, with the bonuses and immunity they got. */
export function entriesFromRound(round: SnapshotRound): SandboxEntry[] {
  return round.rows.map((row, i) => ({
    id: `r${i + 1}`,
    name: row.name,
    coord: row.scoredAt ?? row.coord,
    marks: { ...(row.marks ?? {}) },
    ...(row.immune ? { immune: true } : {}),
  }));
}

const EXAMPLE_KM = [0.04, 12, 85, 340, 1250, 4800];
const EXAMPLE_BEARINGS = [35, 110, 200, 300, 20, 250];
const EXAMPLE_NAMES = ['Alex', 'Sam', 'Robin', 'Kai', 'Jo', 'Max'];

/** Six example submissions spread from a near-perfect hit to 4,800 km out. */
export function exampleEntries(round: SandboxRound): SandboxEntry[] {
  return EXAMPLE_KM.map((km, i) => ({
    id: `e${i + 1}`,
    name: EXAMPLE_NAMES[i],
    coord: placeAtDistance(round, km, EXAMPLE_BEARINGS[i]),
    marks: {},
  }));
}

/** A name for the next added row. */
export function nextExampleName(taken: string[]): string {
  const used = new Set(taken.map((n) => n.toLowerCase()));
  for (let i = 1; ; i++) {
    const name = `Player ${i}`;
    if (!used.has(name.toLowerCase())) return name;
  }
}
