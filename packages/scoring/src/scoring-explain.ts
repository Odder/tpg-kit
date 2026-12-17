/**
 * Scoring in plain English — the words the public board's Scoring page uses
 * for every rule a host can build.
 *
 * Each vocabulary is ONE registry typed as a Record over its union (term kinds,
 * scorers, tie modes, team modes, formats, gauntlet bases, target modes). Adding a member to any of those unions therefore doesn't
 * compile until it's explained here, so the Scoring page can't silently fall
 * behind the scoring engine. `scoring-explain.test.ts` checks the wording.
 */

import type {
  CurveShape,
  DistanceUnitInput,
  FormatMode,
  GauntletBasis,
  ScoreCondition,
  ScorerKind,
  ScoreTerm,
  ScoreTermKind,
  TeamMode,
  TieMode,
  TieSettings,
  WhenBranch,
} from './types';
import { convertDistance, type DistanceUnit, getDistanceUnitLabel, getSmallDistanceUnit } from '@tpg-kit/base';
import type { TargetMode } from '@tpg-kit/geo';
import { evaluateFormula, SCORE_VARIABLES, unitToKm, whenBranchMatched, type ScoreContext } from './formula';

// ─── Formatting (locale-stable) ──────────────────────────────

/** 12,500 · 2.5 · −300 — thousands separators, at most two decimals. */
export function fmtNum(n: number): string {
  const s = Math.abs(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
  return n < 0 ? `−${s}` : s;
}

/** +5,000 · −500 · 0 */
export function signed(n: number): string {
  return n > 0 ? `+${fmtNum(n)}` : fmtNum(n);
}

/** Below one of the unit, its sub-unit, whole: 42 m · 328 ft. */
function fmtSmall(km: number, unit: DistanceUnit): string {
  const small = getSmallDistanceUnit({ unit });
  return `${fmtNum(Math.round(km * small.perKm))} ${small.label}`;
}

/** A distance in km, in the reader's unit: 42 m · 3.4 km · 1,250 km, or 138 ft · 2.1 mi · 777 mi. */
export function fmtKm(km: number, unit: DistanceUnit = 'km'): string {
  const value = convertDistance(km, { unit });
  if (value < 1) return fmtSmall(km, unit);
  return `${fmtNum(value < 10 ? Math.round(value * 10) / 10 : Math.round(value))} ${getDistanceUnitLabel({ unit })}`;
}

/** The reader's unit that each unit a rule can be typed in belongs to. */
const READS_AS: Record<DistanceUnitInput, DistanceUnit> = { km: 'km', m: 'km', mi: 'miles', ft: 'miles' };

/**
 * A distance the host typed into a rule. As they typed it, unless the reader's unit is another one:
 * then converted, to two decimals, as it's a limit.
 */
function fmtTyped(value: number, typedIn: DistanceUnitInput = 'km', unit: DistanceUnit = READS_AS[typedIn]): string {
  if (READS_AS[typedIn] === unit) return `${fmtNum(value)} ${typedIn}`;
  const km = unitToKm(value, typedIn);
  const converted = convertDistance(km, { unit });
  return converted < 1 ? fmtSmall(km, unit) : `${fmtNum(converted)} ${getDistanceUnitLabel({ unit })}`;
}

export function ordinal(n: number): string {
  const v = n % 100;
  if (v >= 11 && v <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// ─── Context the explanations read ───────────────────────────

export interface ExplainEnv {
  /** Furthest-wins measurement (flips the distance curve). */
  furthest: boolean;
  /** A lower total wins. */
  lowerWins: boolean;
  /** Field size to talk about ("in a round of 12"). */
  fieldSize: number;
  /** A representative distance for worked examples (the board's median). */
  exampleKm: number;
  /** The reader's distance unit, for every distance in the words (default km). */
  unit?: DistanceUnit;
}

/** One submission's numbers, for "why it got this" under a rule. */
export interface TermWhy {
  distanceKm: number;
  /** Place by distance — what place-based rules read. */
  rank: number;
  count: number;
  /** What this rule gave it. */
  points: number;
  /** The host's hand-given value for a review rule (a ticked mark = 1). */
  mark?: number;
  /** The total before a multiplier rule applied. */
  before?: number;
  /** The full scoring context (When conditions read it). */
  ctx: ScoreContext;
}

/** The picture the page draws for a rule. */
export type TermVisual = 'distanceCurve' | 'placeLadder' | 'cascade' | 'byHand' | 'expression' | 'flat' | 'none';

export interface TermExplainer<T extends ScoreTerm> {
  /** The rule's name when the host didn't give one. */
  name: (t: T) => string;
  /** The rule in plain English. */
  rule: (t: T, env: ExplainEnv) => string;
  /** A short corner label for the rule's card ("up to 5,000", "+500", "×1.5"), or null. */
  badge: (t: T) => string | null;
  visual: TermVisual;
  /** A worked example, or null. */
  example: (t: T, env: ExplainEnv) => string | null;
  /**
   * Why one submission got what it got from this rule, as a short reason
   * ("679 km away", "7th of 16 by distance") — the points sit beside it.
   */
  why: (t: T, w: TermWhy, env: ExplainEnv) => string;
  /** Applied by the host per submission, in review — the sandbox gives each row a control. */
  byHand: boolean;
}

/** Points a single term gives in a context (the real evaluator, one term). */
export function termPoints(term: ScoreTerm, ctx: ScoreContext): number {
  return evaluateFormula({ terms: [{ ...term, enabled: true }] }, ctx).total;
}

/** A scoring context for a distance/place, for examples and charts. */
export function sampleContext(distanceKm: number, rank: number, count: number, env: Pick<ExplainEnv, 'furthest'>): ScoreContext {
  return { distance: distanceKm, rank, count, lat: 0, lng: 0, isLand: 1, furthest: env.furthest };
}

// ─── Distance & place curves ─────────────────────────────────

/** A round power-of-ten step, in the reader's unit, that fits at least ten times into the curve (1,000 km for 20,000). */
function distanceStep(maxPoints: number, zeroKm: number, unit?: DistanceUnit): { step: string; cost: number } {
  const perKm = convertDistance(1, { unit });
  const stepKm = Math.max(0.01, 10 ** Math.floor(Math.log10((zeroKm * perKm) / 10)) / perKm);
  return { step: fmtKm(stepKm, unit), cost: (maxPoints / zeroKm) * stepKm };
}

const CLOSE_SHAPE: Record<Exclude<CurveShape, 'linear'>, string> = {
  squared: 'Points drop fastest close to the target and level off further out.',
  rooted: 'The curve is forgiving close to the target and falls away fast near the end.',
  log: 'Points fall gently close to the target and faster further out.',
};
const FAR_SHAPE: Record<Exclude<CurveShape, 'linear'>, string> = {
  squared: 'Points rise slowly at first and fastest near the end.',
  rooted: 'Points rise fast at first and level off near the end.',
  log: 'Points rise faster at first and more gently further out.',
};
const PLACE_SHAPE: Record<Exclude<CurveShape, 'linear'>, string> = {
  squared: 'The gaps are biggest at the top, so places near the front are worth the most.',
  rooted: 'The gaps are biggest at the back, so places near the front sit close together.',
  log: 'The gaps grow towards the back, so places near the front sit close together.',
};

// ─── When conditions ─────────────────────────────────────────

const NUM_OP: Record<ScoreCondition['op'], string> = {
  '<': 'below',
  '<=': 'at or below',
  '>': 'above',
  '>=': 'at or above',
  '==': 'exactly',
  '!=': 'not',
};

function holds(op: ScoreCondition['op'], left: number, right: number): boolean {
  switch (op) {
    case '<':
      return left < right;
    case '<=':
      return left <= right;
    case '>':
      return left > right;
    case '>=':
      return left >= right;
    case '==':
      return left === right;
    case '!=':
      return left !== right;
  }
}

/** One When condition in words: "within 100 m of the target", "1st place". In `unit`, else as the host typed it. */
export function conditionPhrase(c: ScoreCondition, unit?: DistanceUnit): string {
  const n = c.right;
  switch (c.left) {
    case 'distance': {
      const d = fmtTyped(n, c.unit, unit);
      switch (c.op) {
        case '<=':
          return `within ${d} of the target`;
        case '<':
          return `closer than ${d} to the target`;
        case '>=':
          return `${d} or more from the target`;
        case '>':
          return `more than ${d} from the target`;
        case '==':
          return `exactly ${d} from the target`;
        case '!=':
          return `anything but exactly ${d} from the target`;
      }
      break;
    }
    case 'rank':
      switch (c.op) {
        case '==':
          return `${ordinal(n)} place`;
        case '<=':
          return n <= 1 ? '1st place' : `a top-${fmtNum(n)} place`;
        case '<':
          return n <= 2 ? '1st place' : `a top-${fmtNum(n - 1)} place`;
        case '>=':
          return `${ordinal(n)} place or lower`;
        case '>':
          return `below ${ordinal(n)} place`;
        case '!=':
          return `any place but ${ordinal(n)}`;
      }
      break;
    case 'count':
      switch (c.op) {
        case '>=':
          return `a round of ${fmtNum(n)} or more submissions`;
        case '>':
          return `a round of more than ${fmtNum(n)} submissions`;
        case '<=':
          return `a round of ${fmtNum(n)} or fewer submissions`;
        case '<':
          return `a round of fewer than ${fmtNum(n)} submissions`;
        case '==':
          return `a round of exactly ${fmtNum(n)} submissions`;
        case '!=':
          return `a round of any size but ${fmtNum(n)}`;
      }
      break;
    case 'isLand': {
      const land = holds(c.op, 1, n);
      const sea = holds(c.op, 0, n);
      return land && sea ? 'anywhere' : land ? 'on land' : sea ? 'at sea' : 'never';
    }
    case 'lat':
      return `a latitude ${NUM_OP[c.op]} ${fmtNum(n)}`;
    case 'lng':
      return `a longitude ${NUM_OP[c.op]} ${fmtNum(n)}`;
  }
  return `${c.left} ${c.op} ${fmtNum(n)}`;
}

/** A When branch's conditions in words ("within 100 m of the target and 1st place"). */
export function branchPhrase(b: WhenBranch, unit?: DistanceUnit): string {
  return b.conditions.length === 0 ? 'everyone' : b.conditions.map((c) => conditionPhrase(c, unit)).join(' and ');
}

/** A When value in words: "+5,000", or a formula. */
export function valuePhrase(v: number | string): string {
  return typeof v === 'number' ? signed(v) : `points from ${v}`;
}

// ─── Custom expressions ──────────────────────────────────────

/** What each score variable means, for a custom formula's glossary. */
export const VARIABLE_MEANING: Record<string, string> = {
  distance: 'your distance to the target, in km',
  rank: 'your place by distance (1 = best)',
  count: 'how many submissions the round has',
  lat: 'the latitude of your submission',
  lng: 'the longitude of your submission',
  isLand: '1 when your submission is on land, 0 at sea',
};

/** The score variables an expression uses, in glossary order. */
export function variablesIn(expr: string): string[] {
  const words = new Set(expr.match(/[A-Za-z_]\w*/g) ?? []);
  return SCORE_VARIABLES.map((v) => v.key).filter((k) => words.has(k));
}

// ─── The term registry ───────────────────────────────────────

type ExplainerMap = { [K in ScoreTermKind]: TermExplainer<Extract<ScoreTerm, { kind: K }>> };

export const TERM_EXPLAINERS: ExplainerMap = {
  distance: {
    name: () => 'Distance points',
    badge: (t) => `up to ${fmtNum(t.maxPoints)}`,
    visual: 'distanceCurve',
    rule: (t, env) => {
      if (t.zeroKm <= 0) return 'This rule has no distance to count down from, so it gives nothing.';
      const M = fmtNum(t.maxPoints);
      const Z = fmtKm(t.zeroKm, env.unit);
      const world = t.zeroKm >= 19000 ? ', about the other side of the world' : '';
      const shape = t.shape && t.shape !== 'linear' ? t.shape : null;
      if (env.furthest) {
        const base = `A submission on the target gets 0, rising to ${M} at ${Z} away or more${world}.`;
        if (shape) return `${base} ${FAR_SHAPE[shape]}`;
        const { step, cost } = distanceStep(t.maxPoints, t.zeroKm, env.unit);
        return `${base} Every ${step} further earns ${fmtNum(cost)}.`;
      }
      if (shape) return `A perfect hit gets ${M}, falling to 0 at ${Z} away${world}. ${CLOSE_SHAPE[shape]}`;
      const { step, cost } = distanceStep(t.maxPoints, t.zeroKm, env.unit);
      return `A perfect hit gets ${M}. Every ${step} away costs ${fmtNum(cost)}, down to 0 at ${Z}${world}.`;
    },
    example: (t, env) => {
      if (t.zeroKm <= 0) return null;
      const km = Math.min(env.exampleKm, t.zeroKm);
      return `${fmtKm(km, env.unit)} away → ${fmtNum(termPoints(t, sampleContext(km, 1, 1, env)))}`;
    },
    why: (_t, w, env) => `${fmtKm(w.distanceKm, env.unit)} away`,
    byHand: false,
  },

  rank: {
    name: () => 'Place points',
    badge: (t) => `up to ${fmtNum(t.maxPoints)}`,
    visual: 'placeLadder',
    rule: (t) => {
      const M = fmtNum(t.maxPoints);
      const shape = t.shape && t.shape !== 'linear' ? t.shape : null;
      if (shape) return `1st place gets ${M} and last place gets 0. ${PLACE_SHAPE[shape]}`;
      return `1st place gets ${M} and last place gets 0, with everyone in between spaced evenly, so each place is worth more in a small round.`;
    },
    example: (t, env) => {
      if (env.fieldSize < 2) return null;
      const place = Math.max(2, Math.round(env.fieldSize * 0.6));
      return `${ordinal(place)} of ${env.fieldSize} → ${fmtNum(termPoints(t, sampleContext(0, place, env.fieldSize, env)))}`;
    },
    why: (_t, w) => `${ordinal(w.rank)} of ${w.count} by distance`,
    byHand: false,
  },

  rankValue: {
    name: () => 'Your place',
    badge: () => null,
    visual: 'none',
    rule: (_t, env) =>
      `Your points for the round are your finishing place: 1st gets 1, 2nd gets 2, and so on${env.lowerWins ? ', so the lowest total wins' : ''}.`,
    example: () => null,
    why: (_t, w) => `${ordinal(w.rank)} place`,
    byHand: false,
  },

  meters: {
    name: () => 'Distance in metres',
    badge: () => null,
    visual: 'none',
    rule: (_t, env) =>
      `Your points are your distance from the target in metres, so 1 km away is 1,000 points${env.lowerWins ? ' and the lowest total wins' : ''}.`,
    example: (t, env) => `${fmtKm(env.exampleKm, env.unit)} away → ${fmtNum(termPoints(t, sampleContext(env.exampleKm, 1, 1, env)))}`,
    why: (_t, w, env) => `${fmtKm(w.distanceKm, env.unit)} away`,
    byHand: false,
  },

  constant: {
    name: (t) => (t.value >= 0 ? 'Taking part' : 'Flat penalty'),
    badge: (t) => `${signed(t.value)} each`,
    visual: 'flat',
    rule: (t) =>
      t.value >= 0
        ? `Every submission gets ${fmtNum(t.value)} points, wherever it lands.`
        : `Every submission loses ${fmtNum(-t.value)} points, wherever it lands.`,
    example: () => null,
    why: () => 'every submission',
    byHand: false,
  },

  when: {
    name: () => 'Bonus',
    badge: (t) => {
      const values = [...t.branches.map((b) => b.value), t.otherwise];
      return values.every((v) => typeof v === 'number') ? `up to ${fmtNum(Math.max(...(values as number[])))}` : null;
    },
    visual: 'cascade',
    rule: (t, env) => {
      if (t.branches.length === 1) {
        const b = t.branches[0];
        const other = t.otherwise === 0 ? '' : ` Everyone else gets ${valuePhrase(t.otherwise)}.`;
        return `${cap(branchPhrase(b, env.unit))}: ${valuePhrase(b.value)}.${other}`;
      }
      return 'You get one of these a round: the first you qualify for, checked from the top.';
    },
    example: () => null,
    why: (t, w, env) => {
      const i = whenBranchMatched(t, w.ctx);
      return i >= 0 ? cap(branchPhrase(t.branches[i], env.unit)) : 'None of these';
    },
    byHand: false,
  },

  custom: {
    name: () => 'Custom formula',
    badge: () => null,
    visual: 'expression',
    rule: () => 'Points come from a formula the host wrote. Here it is, with what each part means.',
    example: (t, env) => {
      const vars = variablesIn(t.expr);
      if (vars.some((v) => v !== 'distance')) return null;
      return `${fmtKm(env.exampleKm, env.unit)} away → ${fmtNum(termPoints(t, sampleContext(env.exampleKm, 1, 1, env)))}`;
    },
    why: () => 'from the formula',
    byHand: false,
  },

  review: {
    name: (t) => (t.op === 'multiply' ? 'Host multiplier' : t.control === 'mark' ? 'Host bonus' : 'Host points'),
    badge: (t) =>
      t.control === 'amount'
        ? t.op === 'multiply'
          ? '× set by the host'
          : 'set by the host'
        : t.op === 'multiply'
          ? `×${fmtNum(t.amount ?? 1)}`
          : signed(t.amount ?? 0),
    visual: 'byHand',
    rule: (t) => {
      if (t.control === 'mark' && t.op === 'add') {
        const a = t.amount ?? 0;
        return a >= 0
          ? `The host ticks this on submissions that earn it when they check the round. It adds ${fmtNum(a)} points.`
          : `The host ticks this on submissions that break a rule when they check the round. It takes away ${fmtNum(-a)} points.`;
      }
      if (t.control === 'mark') {
        return `The host ticks this on submissions that earn it when they check the round. A ticked submission's points so far are multiplied by ${fmtNum(t.amount ?? 1)}.`;
      }
      return t.op === 'add'
        ? 'The host types in points for each submission by hand when they check the round. A negative number is a penalty.'
        : 'The host types in a multiplier for each submission when they check the round. Its points so far are multiplied by it.';
    },
    example: () => null,
    why: (t, w) => {
      const given = w.mark != null;
      if (t.op === 'multiply') {
        if (!given) return t.control === 'mark' ? 'not ticked' : 'nothing given';
        const factor = t.control === 'mark' ? (t.amount ?? 1) : w.mark!;
        return `×${fmtNum(factor)} on ${fmtNum(w.before ?? 0)}`;
      }
      if (t.control === 'mark') return given ? 'ticked by the host' : 'not ticked';
      return given ? 'given by the host' : 'nothing given';
    },
    byHand: true,
  },
};

export function explainerFor<T extends ScoreTerm>(t: T): TermExplainer<T> {
  return TERM_EXPLAINERS[t.kind] as unknown as TermExplainer<T>;
}

/** A term's display name: the host's label, else the registry's. */
export function termName(t: ScoreTerm): string {
  return t.label?.trim() || explainerFor(t).name(t);
}

// ─── Round & season settings ─────────────────────────────────

export const MEASURE_RULE: Record<ScorerKind, { chip: string; text: string }> = {
  closest: { chip: 'Closest wins', text: 'The submission closest to the target wins the round.' },
  furthest: { chip: 'Furthest wins', text: 'The submission furthest from the target wins the round.' },
  midpoint: {
    chip: 'Scored in pairs',
    text: 'Players submit in pairs, and each pair is scored at the midpoint between their two spots.',
  },
};

export const TARGET_RULE: Record<TargetMode, string> = {
  point: 'Distance is measured straight to the target.',
  line: 'On a line round, distance is measured to the nearest point of the line.',
  circle: 'On a ring round, distance is measured to the ring itself, from inside or outside it.',
};

export const TIE_RULE: Record<TieMode, { chip: string; text: string }> = {
  standard: { chip: 'Ties share a place', text: 'Equal distances share a place, and the next place is skipped: 1, 2, 2, 4.' },
  dense: { chip: 'Ties share a place', text: 'Equal distances share a place, and the next place follows on: 1, 2, 2, 3.' },
  none: { chip: 'No ties', text: 'There are no ties: every submission gets a place of its own.' },
};

/** The ties rule, with its tolerance when there is one. */
export function tieRule(ties: TieSettings, unit?: DistanceUnit): string {
  const base = TIE_RULE[ties.mode].text;
  return ties.mode !== 'none' && ties.tolerance > 0
    ? `${base} Distances within ${fmtTyped(ties.tolerance, ties.unit, unit)} of each other count as equal.`
    : base;
}

export const TEAM_RULE: Record<TeamMode, string | null> = {
  individual: null,
  all: 'Teams play together: every member has to submit, and the team is scored at the centre point of all their submissions.',
  any: "Teams play together: the best-placed member's submission counts for the whole team.",
};

export const BASIS_RULE: Record<GauntletBasis, (window: number) => string> = {
  round: () => "judged on that round's points",
  rollingAvg: (w) => `judged on their average points over the last ${w} rounds`,
  rollingSum: (w) => `judged on their total points over the last ${w} rounds`,
};

/** The format settings the season rule reads. */
export interface FormatRuleInput {
  mode: FormatMode;
  eliminateMode?: 'count' | 'percent';
  eliminateCount?: number;
  eliminatePercent?: number;
  basis?: GauntletBasis;
  window?: number;
}

export const FORMAT_RULE: Record<FormatMode, (f: FormatRuleInput, lowerWins: boolean) => string> = {
  standard: (_f, lowerWins) => `Every round's points add up, and the ${lowerWins ? 'lowest' : 'highest'} total wins.`,
  gauntlet: (f) => {
    const cut =
      f.eliminateMode === 'percent'
        ? `the worst ${fmtNum(f.eliminatePercent ?? 0)}% of those still in are eliminated (rounded up)`
        : (f.eliminateCount ?? 1) === 1
          ? 'the worst one is eliminated'
          : `the worst ${fmtNum(f.eliminateCount ?? 1)} are eliminated`;
    const basis = BASIS_RULE[f.basis ?? 'round'](Math.max(1, f.window ?? 3));
    return `After each round ${cut}, ${basis}. Not submitting counts as the worst result, and the last one standing wins.`;
  },
  tournament: () => 'Players meet head to head in a knockout bracket, and the better score in each round goes through.',
  swiss: () => 'Each round pairs players with similar records, and the better score wins the match.',
  group: () => 'Everyone meets everyone else in their group once, and the better score wins each match.',
};

/** Extra lines that only apply to some competitions. */
export const EXTRA_RULE = {
  multiTarget: 'When a round has more than one target, your distance is to the nearest one.',
  immunity: "The host can make a submission immune: that player can't be eliminated that round, and the cut passes to the next-worst.",
  manualOut: 'The host can also eliminate someone by hand, for example for breaking a rule, and the round says why.',
  fiveK: (meters: number, unit?: DistanceUnit) => `A 5K is a submission within ${fmtTyped(meters, 'm', unit)} of the target.`,
} as const;

// ─── The round score, as an equation ─────────────────────────

/** One piece of the score equation: a rule (by its index in the formula), an operator, or a bracket. */
export type EquationToken = { kind: 'term'; index: number } | { kind: 'op'; text: '+' | '−' | '×' } | { kind: 'paren'; text: '(' | ')' };

/**
 * The round score as a line of rules joined by operators — Distance points +
 * Place points + Bonus. A multiplier scales everything above it, so what came
 * before it is bracketed. Never claims a maximum: the rules themselves are the
 * summary, and the cards below explain each one.
 */
export function scoreEquation(terms: ScoreTerm[]): EquationToken[] {
  let out: EquationToken[] = [];
  let count = 0;
  terms.forEach((t, index) => {
    const multiply = t.kind === 'review' && t.op === 'multiply';
    if (count > 0) {
      if (multiply) {
        if (count > 1) out = [{ kind: 'paren', text: '(' }, ...out, { kind: 'paren', text: ')' }];
        out.push({ kind: 'op', text: '×' });
      } else {
        out.push({ kind: 'op', text: t.kind === 'constant' && t.value < 0 ? '−' : '+' });
      }
    }
    out.push({ kind: 'term', index });
    count++;
  });
  return out;
}

/** The season in a few words: "Highest season total wins", "Worst 3 out each round". */
export const FORMAT_SHORT: Record<FormatMode, (f: FormatRuleInput, lowerWins: boolean) => string> = {
  standard: (_f, lowerWins) => (lowerWins ? 'Lowest season total wins' : 'Highest season total wins'),
  gauntlet: (f) =>
    f.eliminateMode === 'percent'
      ? `Worst ${fmtNum(f.eliminatePercent ?? 0)}% out each round`
      : (f.eliminateCount ?? 1) === 1
        ? 'Worst one out each round'
        : `Worst ${fmtNum(f.eliminateCount ?? 1)} out each round`,
  tournament: () => 'Knockout bracket',
  swiss: () => 'Swiss pairings',
  group: () => 'Group matches',
};

// ─── The fine print ──────────────────────────────────────────

/** A one-liner people scan, and the detail behind it for when they need it. */
export interface FinePrintItem {
  key: string;
  short: string;
  text: string;
}

export interface FinePrintInput {
  scorer: ScorerKind;
  ties: TieSettings;
  teamMode: TeamMode;
  lowerWins: boolean;
  format: FormatRuleInput;
  /** The target modes this board's rounds used. */
  targetModes: TargetMode[];
  /** Some round has more than one target. */
  multiTarget: boolean;
  /** Some round had someone eliminated by hand. */
  manualOut: boolean;
  fiveKMeters: number;
  /** The reader's distance unit. Without it, each distance is as the host typed it. */
  unit?: DistanceUnit;
}

/** How a round is ranked and how the season adds up, as scannable one-liners. */
export function finePrint(i: FinePrintInput): FinePrintItem[] {
  const modes = i.targetModes.length ? i.targetModes : (['point'] as TargetMode[]);
  const out: FinePrintItem[] = [
    { key: 'measure', short: MEASURE_RULE[i.scorer].chip, text: MEASURE_RULE[i.scorer].text },
    {
      key: 'target',
      short: modes.every((m) => m === 'point') ? 'Measured straight to the target' : 'Measured to the nearest point of the target',
      text: [...modes.map((m) => TARGET_RULE[m]), ...(i.multiTarget ? [EXTRA_RULE.multiTarget] : [])].join(' '),
    },
    { key: 'ties', short: TIE_RULE[i.ties.mode].chip, text: tieRule(i.ties, i.unit) },
  ];
  const team = TEAM_RULE[i.teamMode];
  if (team) out.push({ key: 'team', short: 'Team play', text: team });
  out.push({ key: 'season', short: FORMAT_SHORT[i.format.mode](i.format, i.lowerWins), text: FORMAT_RULE[i.format.mode](i.format, i.lowerWins) });
  if (i.format.mode === 'gauntlet') out.push({ key: 'immunity', short: 'Immunity can save a player', text: EXTRA_RULE.immunity });
  if (i.manualOut) out.push({ key: 'manualOut', short: 'Hosts can eliminate by hand', text: EXTRA_RULE.manualOut });
  out.push({ key: 'fiveK', short: `5K = within ${fmtTyped(i.fiveKMeters, 'm', i.unit)}`, text: EXTRA_RULE.fiveK(i.fiveKMeters, i.unit) });
  return out;
}

/** "Rounds 1–3, 5" */
export function roundList(rounds: number[]): string {
  const sorted = [...new Set(rounds)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
    parts.push(j > i ? `${sorted[i]}–${sorted[j]}` : `${sorted[i]}`);
    i = j;
  }
  return `${sorted.length === 1 ? 'Round' : 'Rounds'} ${parts.join(', ')}`;
}
