// Score breakdowns for the public board: where one score came from, rule by
// rule.
//
// Nothing extra is published for this. Each round is replayed once in the
// viewer's browser through the real engine (the Scoring page's sandbox), from
// the rules and hand-given bonuses the board already carries — the same replay
// `sandbox.test.ts` pins to reproduce the board exactly. A row whose replayed
// total doesn't match its published points gets no breakdown: never a wrong one.
// Boards without published scoring (the host hid the Scoring page, or an old
// board) have no breakdowns at all.

import type { DistanceUnit } from '@tpg-kit/base';
import { explainerFor, termName, type ExplainEnv } from '@tpg-kit/scoring';
import type { ScoringOptions } from '@tpg-kit/scoring';
import { entriesFromRound, sandboxRoundOf, scoreSandbox, type SandboxRow } from './sandbox';
import { rowKey, type LeaderboardSnapshot, type SnapshotRound, type SnapshotScoring } from './snapshot';

// ─── Rule colours ────────────────────────────────────────────

/**
 * One colour per rule, shared by the Scoring page and every breakdown.
 * Hand-given rules take the pink "host" family, so what the host awards by hand
 * reads apart from what the formula works out.
 */
const AUTO_COLORS = ['#38bdf8', '#a78bfa', '#fbbf24', '#34d399', '#60a5fa', '#2dd4bf', '#facc15'];
const HAND_COLORS = ['#f472b6', '#fb923c', '#e879f9'];

export function termColors(terms: SnapshotScoring['formula']['terms']): string[] {
  let auto = 0;
  let hand = 0;
  return terms.map((t) => (explainerFor(t).byHand ? HAND_COLORS[hand++ % HAND_COLORS.length] : AUTO_COLORS[auto++ % AUTO_COLORS.length]));
}

// ─── Shapes ──────────────────────────────────────────────────

export interface BreakdownLine {
  name: string;
  color: string;
  points: number;
  /** Why this row got it ("679 km away"), or '' (season totals). */
  why: string;
  byHand: boolean;
}

export interface Breakdown {
  /** "Calder · R6 · Atlantic edge" / "Calder · season". */
  title: string;
  total: number;
  /** Only the rules that gave (or took) points — a rule that gave nothing isn't part of this score. */
  lines: BreakdownLine[];
}

// ─── One row, explained ──────────────────────────────────────

/**
 * A scored sandbox row, rule by rule, in the registry's words. Shared by the
 * Scoring page's sandbox and every breakdown, so both always say the same.
 * Every rule is listed, zeros included — callers drop the zeros to show.
 */
export function explainSandboxRow(
  rules: SnapshotScoring,
  row: SandboxRow,
  fieldSize: number,
  marks: Record<string, number>,
  env: ExplainEnv,
  colors: string[] = termColors(rules.formula.terms),
): BreakdownLine[] {
  let running = 0;
  return rules.formula.terms.map((t, i) => {
    const points = row.breakdown[i]?.points ?? 0;
    const before = running;
    running += points;
    const ex = explainerFor(t);
    return {
      name: termName(t),
      color: colors[i],
      points,
      byHand: ex.byHand,
      why: ex.why(
        t,
        {
          distanceKm: row.distanceKm,
          rank: row.distanceRank,
          count: fieldSize,
          points,
          mark: marks[t.id],
          before,
          ctx: row.ctx,
        },
        env,
      ),
    };
  });
}

// ─── Rounds ──────────────────────────────────────────────────

/** The rules a published round was scored with, or null when the board publishes none. */
export function rulesForRound(snapshot: LeaderboardSnapshot, roundIndex: number): SnapshotScoring | null {
  const s = snapshot.scoring;
  if (!s) return null;
  return s.earlier?.find((e) => e.rounds.includes(roundIndex))?.rules ?? s.current;
}

/** What the breakdowns take: the land check the replay scores with (see scoreSandbox), and the reader's unit, for the distances in their words (without it: km, and a rule's as the host typed it). */
export interface BreakdownOptions extends ScoringOptions {
  unit?: DistanceUnit;
}

/** A round's breakdowns, one set for each unit they've been asked in. */
const roundCache = new WeakMap<SnapshotRound, Map<DistanceUnit | undefined, Map<string, Breakdown> | null>>();

/** Every row's breakdown in a round, keyed by competitor (rowKey); null without scoring. */
export function roundBreakdowns(snapshot: LeaderboardSnapshot, round: SnapshotRound, options: BreakdownOptions = {}): Map<string, Breakdown> | null {
  const { unit } = options;
  let byUnit = roundCache.get(round);
  if (!byUnit) roundCache.set(round, (byUnit = new Map()));
  if (byUnit.has(unit)) return byUnit.get(unit)!;
  const rules = rulesForRound(snapshot, round.index);
  let out: Map<string, Breakdown> | null = null;
  if (rules && round.rows.length > 0) {
    out = new Map();
    const result = scoreSandbox(rules, undefined, sandboxRoundOf(round), entriesFromRound(round), options);
    const colors = termColors(rules.formula.terms);
    const env: ExplainEnv = { furthest: rules.scorer === 'furthest', lowerWins: rules.lowerWins, fieldSize: result.fieldSize, exampleKm: 0, unit };
    // entriesFromRound numbers rows r1, r2… in board order.
    const replayed = new Map(result.rows.map((r) => [Number(r.id.slice(1)) - 1, r]));
    round.rows.forEach((row, i) => {
      const r = replayed.get(i);
      if (!r || r.points !== row.points) return;
      out!.set(rowKey(row), {
        title: `${row.name} · ${round.name ? `R${round.index} · ${round.name}` : `Round ${round.index}`}`,
        total: row.points,
        lines: explainSandboxRow(rules, r, result.fieldSize, row.marks ?? {}, env, colors).filter((l) => l.points !== 0),
      });
    });
  }
  byUnit.set(unit, out);
  return out;
}

/** One competitor's breakdown in one round (by round number), or null. */
export function breakdownFor(snapshot: LeaderboardSnapshot, roundIndex: number, key: string, options: BreakdownOptions = {}): Breakdown | null {
  const round = snapshot.rounds.find((r) => r.index === roundIndex);
  return round ? (roundBreakdowns(snapshot, round, options)?.get(key) ?? null) : null;
}

// ─── Seasons ─────────────────────────────────────────────────

const seasonCache = new WeakMap<LeaderboardSnapshot, Map<string, Breakdown | null>>();

/**
 * A season total, split by rule (rules matched by name across rule versions).
 * Standard (points-total) competitions only — a gauntlet's season isn't a sum
 * of points — and only when every round explains and the parts add up to the
 * published total.
 */
export function seasonBreakdown(snapshot: LeaderboardSnapshot, key: string, options: BreakdownOptions = {}): Breakdown | null {
  let cache = seasonCache.get(snapshot);
  if (!cache) seasonCache.set(snapshot, (cache = new Map()));
  if (cache.has(key)) return cache.get(key)!;

  let out: Breakdown | null = null;
  const st = snapshot.standings;
  const row = st.kind === 'standard' ? st.rows.find((r) => r.key === key) : undefined;
  if (snapshot.scoring && row) {
    const sums = new Map<string, BreakdownLine>();
    let total = 0;
    let complete = true;
    for (const round of snapshot.rounds) {
      if (!round.rows.some((r) => rowKey(r) === key)) continue; // missed a round: nothing to add
      const b = breakdownFor(snapshot, round.index, key, options);
      if (!b) {
        complete = false;
        break;
      }
      total += b.total;
      for (const l of b.lines) {
        const s = sums.get(l.name);
        if (s) s.points += l.points;
        else sums.set(l.name, { ...l, why: '' });
      }
    }
    if (complete && Math.abs(total - row.total) < 0.5) {
      out = {
        title: `${row.name} · season`,
        total: row.total,
        lines: [...sums.values()].filter((l) => l.points !== 0),
      };
    }
  }
  cache.set(key, out);
  return out;
}
