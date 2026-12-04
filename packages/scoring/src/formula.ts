/**
 * Scoring formulas for the Host tool.
 *
 * A formula is an ordered list of terms whose point values sum. Terms are
 * friendly blocks (distance/rank curves, flat bonuses), a **When** cascade
 * (first matching branch wins — ordering encodes precedence/override), or a
 * **Custom** expression for power users. Expressions run through a small
 * sandboxed evaluator — no JS `eval`, only the variables and functions below.
 */

import type { Formula, ScoreTerm, ScoreCondition, WhenBranch, WhenTerm, ScoringRule, CurveShape, DistanceUnitInput, ReviewTerm } from './types';

// ─── Sandboxed expression evaluator ──────────────────────────

type Scope = Record<string, number>;
type EvalFn = (scope: Scope) => number;

const FUNCTIONS: Record<string, (args: number[]) => number> = {
  min: (a) => Math.min(...a),
  max: (a) => Math.max(...a),
  clamp: (a) => Math.min(Math.max(a[2], a[0]), a[1]), // clamp(lo, hi, x)
  lerp: (a) => a[0] + (a[1] - a[0]) * a[2], // lerp(a, b, t)
  sqrt: (a) => Math.sqrt(a[0]),
  cbrt: (a) => Math.cbrt(a[0]),
  pow: (a) => Math.pow(a[0], a[1]),
  abs: (a) => Math.abs(a[0]),
  round: (a) => Math.round(a[0]),
  floor: (a) => Math.floor(a[0]),
  ceil: (a) => Math.ceil(a[0]),
  sign: (a) => Math.sign(a[0]),
  log: (a) => (a.length > 1 ? Math.log(a[0]) / Math.log(a[1]) : Math.log(a[0])),
  if: (a) => (a[0] !== 0 ? a[1] : a[2]),
  and: (a) => (a.every((x) => x !== 0) ? 1 : 0),
  or: (a) => (a.some((x) => x !== 0) ? 1 : 0),
  not: (a) => (a[0] === 0 ? 1 : 0),
};

const CONSTANTS: Scope = { pi: Math.PI, e: Math.E };

function tokenize(input: string): string[] {
  const re = /\s+|(\d*\.?\d+(?:[eE][-+]?\d+)?)|([A-Za-z_]\w*)|(<=|>=|==|!=|&&|\|\||[-+*/%^()<>!?:,])/y;
  const tokens: string[] = [];
  let i = 0;
  while (i < input.length) {
    re.lastIndex = i;
    const m = re.exec(input);
    if (!m || m.index !== i) throw new Error(`unexpected character "${input[i]}"`);
    i = re.lastIndex;
    if (m[0].trim() !== '') tokens.push(m[0]);
  }
  return tokens;
}

/** Parse an expression into a reusable evaluation function (throws on syntax errors). */
function compile(expr: string): EvalFn {
  const toks = tokenize(expr);
  let pos = 0;
  const peek = () => toks[pos];
  const eat = () => toks[pos++];
  const expect = (t: string) => {
    if (toks[pos] !== t) throw new Error(`expected "${t}"`);
    pos++;
  };

  const binary = (op: string, l: EvalFn, r: EvalFn): EvalFn => {
    switch (op) {
      case '+':
        return (s) => l(s) + r(s);
      case '-':
        return (s) => l(s) - r(s);
      case '*':
        return (s) => l(s) * r(s);
      case '/':
        return (s) => l(s) / r(s);
      case '%':
        return (s) => l(s) % r(s);
      case '<':
        return (s) => (l(s) < r(s) ? 1 : 0);
      case '<=':
        return (s) => (l(s) <= r(s) ? 1 : 0);
      case '>':
        return (s) => (l(s) > r(s) ? 1 : 0);
      case '>=':
        return (s) => (l(s) >= r(s) ? 1 : 0);
      case '==':
        return (s) => (l(s) === r(s) ? 1 : 0);
      case '!=':
        return (s) => (l(s) !== r(s) ? 1 : 0);
      case '&&':
        return (s) => (l(s) !== 0 && r(s) !== 0 ? 1 : 0);
      case '||':
        return (s) => (l(s) !== 0 || r(s) !== 0 ? 1 : 0);
      default:
        throw new Error(`bad operator "${op}"`);
    }
  };

  const leftAssoc = (nextLevel: () => EvalFn, ops: string[]): EvalFn => {
    let left = nextLevel();
    while (ops.includes(peek())) {
      const op = eat();
      left = binary(op, left, nextLevel());
    }
    return left;
  };

  const parseExpr = (): EvalFn => parseTernary();
  const parseTernary = (): EvalFn => {
    const cond = parseOr();
    if (peek() === '?') {
      eat();
      const a = parseExpr();
      expect(':');
      const b = parseTernary();
      return (s) => (cond(s) !== 0 ? a(s) : b(s));
    }
    return cond;
  };
  const parseOr = () => leftAssoc(parseAnd, ['||']);
  const parseAnd = () => leftAssoc(parseEq, ['&&']);
  const parseEq = () => leftAssoc(parseCmp, ['==', '!=']);
  const parseCmp = () => leftAssoc(parseAdd, ['<', '<=', '>', '>=']);
  const parseAdd = () => leftAssoc(parseMul, ['+', '-']);
  const parseMul = () => leftAssoc(parseUnary, ['*', '/', '%']);
  const parseUnary = (): EvalFn => {
    if (peek() === '-') {
      eat();
      const v = parseUnary();
      return (s) => -v(s);
    }
    if (peek() === '!') {
      eat();
      const v = parseUnary();
      return (s) => (v(s) === 0 ? 1 : 0);
    }
    return parsePow();
  };
  const parsePow = (): EvalFn => {
    const base = parsePrimary();
    if (peek() === '^') {
      eat();
      const exp = parseUnary();
      return (s) => Math.pow(base(s), exp(s));
    }
    return base;
  };
  const parsePrimary = (): EvalFn => {
    const tok = peek();
    if (tok === undefined) throw new Error('unexpected end of expression');
    if (tok === '(') {
      eat();
      const e = parseExpr();
      expect(')');
      return e;
    }
    if (/^[A-Za-z_]/.test(tok)) {
      eat();
      if (peek() === '(') {
        const fn = FUNCTIONS[tok];
        if (!fn) throw new Error(`unknown function "${tok}"`);
        eat();
        const args: EvalFn[] = [];
        if (peek() !== ')') {
          args.push(parseExpr());
          while (peek() === ',') {
            eat();
            args.push(parseExpr());
          }
        }
        expect(')');
        return (s) => fn(args.map((a) => a(s)));
      }
      return (s) => {
        const val = s[tok];
        if (val === undefined) throw new Error(`unknown variable "${tok}"`);
        return val;
      };
    }
    if (/^[\d.]/.test(tok)) {
      eat();
      const n = parseFloat(tok);
      return () => n;
    }
    throw new Error(`unexpected token "${tok}"`);
  };

  if (toks.length === 0) throw new Error('empty expression');
  const fn = parseExpr();
  if (pos < toks.length) throw new Error(`unexpected token "${toks[pos]}"`);
  return fn;
}

const compileCache = new Map<string, EvalFn>();
function compileCached(expr: string): EvalFn {
  let fn = compileCache.get(expr);
  if (!fn) {
    fn = compile(expr);
    compileCache.set(expr, fn);
  }
  return fn;
}

/** Validate an expression; returns an error message, or null when it parses. */
export function expressionError(expr: string): string | null {
  if (!expr.trim()) return 'empty expression';
  try {
    compile(expr);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

// ─── Score variables & evaluation ────────────────────────────

export interface ScoreContext {
  distance: number; // km
  rank: number;
  count: number;
  lat: number;
  lng: number;
  isLand: number; // 1 / 0
  /** Furthest-wins measurement flips the distance curve. */
  furthest: boolean;
  /**
   * Hand-applied review bonuses for this competitor, keyed by ReviewTerm id
   * (mark controls: 1 = marked; amount controls: the typed value). Absent =
   * nothing applied in Review.
   */
  marks?: Record<string, number>;
}

const KM_PER: Record<DistanceUnitInput, number> = { km: 1, m: 0.001, mi: 1.609344, ft: 0.0003048 };

/** Convert a distance expressed in the given unit to kilometres. */
export function unitToKm(value: number, unit: DistanceUnitInput = 'km'): number {
  return value * KM_PER[unit];
}

function scopeOf(ctx: ScoreContext): Scope {
  return {
    ...CONSTANTS,
    distance: ctx.distance,
    rank: ctx.rank,
    count: ctx.count,
    lat: ctx.lat,
    lng: ctx.lng,
    isLand: ctx.isLand,
  };
}

function conditionHolds(cond: ScoreCondition, scope: Scope): boolean {
  const left = scope[cond.left];
  if (left === undefined) throw new Error(`unknown variable "${cond.left}"`);
  const right = cond.left === 'distance' ? unitToKm(cond.right, cond.unit) : cond.right;
  switch (cond.op) {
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

function resolveValue(value: number | string, scope: Scope): number {
  return typeof value === 'number' ? value : compileCached(value)(scope);
}

/** Map a 0–1 closeness/place fraction to points via the chosen curve. */
function applyShape(frac: number, shape: CurveShape = 'linear'): number {
  const f = Math.max(0, Math.min(1, frac));
  switch (shape) {
    case 'squared':
      return f * f; // rewards being very close — drops off fast
    case 'rooted':
      return Math.sqrt(f); // forgiving — stays high near the top
    case 'log':
      return Math.log1p(f * (Math.E - 1)); // 0→0, 1→1, concave
    default:
      return f;
  }
}

function evalTerm(term: ScoreTerm, ctx: ScoreContext, scope: Scope): number {
  switch (term.kind) {
    case 'distance': {
      if (term.zeroKm <= 0) return 0;
      const frac = ctx.furthest ? Math.min(1, ctx.distance / term.zeroKm) : Math.max(0, 1 - ctx.distance / term.zeroKm);
      return term.maxPoints * applyShape(frac, term.shape);
    }
    case 'rank': {
      const frac = ctx.count <= 1 ? 1 : (ctx.count - ctx.rank) / (ctx.count - 1);
      return term.maxPoints * applyShape(frac, term.shape);
    }
    case 'rankValue':
      return ctx.rank;
    case 'meters':
      // Distance to the target in metres (1 km = 1000). Pair with "lower wins".
      return Math.round(ctx.distance * 1000);
    case 'constant':
      return term.value;
    case 'when': {
      for (const branch of term.branches) {
        if (branch.conditions.every((c) => conditionHolds(c, scope))) {
          return resolveValue(branch.value, scope);
        }
      }
      return resolveValue(term.otherwise, scope);
    }
    case 'custom':
      return compileCached(term.expr)(scope);
    case 'review':
      // Additive review terms only — multipliers scale the running total and
      // are handled inline in evaluateFormula (they can't be summed).
      return term.control === 'mark' ? (ctx.marks?.[term.id] != null ? (term.amount ?? 0) : 0) : (ctx.marks?.[term.id] ?? 0);
  }
}

/**
 * Which branch of a When cascade a competitor lands in: its index, or -1 for
 * "otherwise". The same test `evaluateFormula` runs — the board's Scoring page
 * uses it to say which bonus a submission got.
 */
export function whenBranchMatched(term: WhenTerm, ctx: ScoreContext): number {
  const scope = scopeOf(ctx);
  try {
    return term.branches.findIndex((b) => b.conditions.every((c) => conditionHolds(c, scope)));
  } catch {
    return -1;
  }
}

/** A review multiplier's factor for this competitor (1 = untouched). */
function reviewFactor(term: ReviewTerm, ctx: ScoreContext): number {
  const raw = ctx.marks?.[term.id];
  const factor = term.control === 'mark' ? (raw != null ? (term.amount ?? 1) : 1) : (raw ?? 1);
  return Number.isFinite(factor) ? factor : 1;
}

export interface TermResult {
  id: string;
  label: string;
  points: number;
}
export interface FormulaResult {
  total: number;
  breakdown: TermResult[];
  errors: string[];
}

/** Score one competitor against the formula. Per-term failures contribute 0. */
export function evaluateFormula(formula: Formula, ctx: ScoreContext): FormulaResult {
  const scope = scopeOf(ctx);
  const breakdown: TermResult[] = [];
  const errors: string[] = [];
  let total = 0;
  for (const term of formula.terms) {
    if (!term.enabled) continue;
    // A review multiplier scales everything ABOVE it (term order matters, like
    // the When cascade). Its breakdown entry records the delta it caused, so
    // the breakdown still sums to the total everywhere it's displayed.
    if (term.kind === 'review' && term.op === 'multiply') {
      const scaled = Math.round(total * reviewFactor(term, ctx));
      breakdown.push({ id: term.id, label: termLabel(term), points: scaled - total });
      total = scaled;
      continue;
    }
    let points = 0;
    try {
      points = Math.round(evalTerm(term, ctx, scope));
      if (!Number.isFinite(points)) points = 0;
    } catch (e) {
      errors.push(`${termLabel(term)}: ${(e as Error).message}`);
      points = 0;
    }
    total += points;
    breakdown.push({ id: term.id, label: termLabel(term), points });
  }
  return { total, breakdown, errors };
}

// ─── Labels & summaries ──────────────────────────────────────

function shapeSuffix(shape?: CurveShape): string {
  return shape && shape !== 'linear' ? `, ${shape}` : '';
}

export function termLabel(term: ScoreTerm): string {
  if (term.label) return term.label;
  switch (term.kind) {
    case 'distance':
      return `Distance points (${term.maxPoints} → 0 at ${term.zeroKm} km${shapeSuffix(term.shape)})`;
    case 'rank':
      return `Place points (${term.maxPoints} → 0${shapeSuffix(term.shape)})`;
    case 'rankValue':
      return 'Points = finishing place';
    case 'meters':
      return 'Points = distance in metres';
    case 'constant':
      return `Flat ${term.value}`;
    case 'when':
      return 'Bonus';
    case 'custom':
      return 'Custom';
    case 'review':
      return term.control === 'mark'
        ? `Review bonus (${term.op === 'multiply' ? `×${term.amount ?? 1}` : `+${term.amount ?? 0}`} when marked)`
        : term.op === 'multiply'
          ? 'Review multiplier'
          : 'Review points';
  }
}

/** Short display name for a review term's per-submission control in Review. */
export function reviewTermName(term: ReviewTerm): string {
  return term.label?.trim() || (term.control === 'mark' ? 'Bonus' : term.op === 'multiply' ? 'Multiplier' : 'Bonus points');
}

/** A formula's enabled review terms — what Review renders per submission. */
export function reviewTermsOf(formula: Formula): ReviewTerm[] {
  return formula.terms.filter((t): t is ReviewTerm => t.kind === 'review' && t.enabled);
}

/** All variables a formula references (for warnings / batching providers). */
export function formulaErrors(formula: Formula): string[] {
  const errors: string[] = [];
  for (const term of formula.terms) {
    if (term.kind === 'custom') {
      const err = expressionError(term.expr);
      if (err) errors.push(`${termLabel(term)}: ${err}`);
    } else if (term.kind === 'when') {
      const check = (v: number | string, where: string) => {
        if (typeof v === 'string') {
          const err = expressionError(v);
          if (err) errors.push(`${termLabel(term)} (${where}): ${err}`);
        }
      };
      term.branches.forEach((b, i) => check(b.value, `branch ${i + 1}`));
      check(term.otherwise, 'otherwise');
    }
  }
  return errors;
}

// ─── Migration from the legacy rule stack ────────────────────

export function migrateRulesToFormula(rules: ScoringRule[]): Formula {
  const terms: ScoreTerm[] = [];
  for (const r of rules) {
    const base = { id: r.id, enabled: r.enabled };
    switch (r.type) {
      case 'linearDistance':
        terms.push({ ...base, kind: 'distance', maxPoints: r.maxPoints, zeroKm: r.zeroAtKm });
        break;
      case 'linearRank':
        terms.push({ ...base, kind: 'rank', maxPoints: r.maxPoints });
        break;
      case 'rankEquals':
        terms.push({ ...base, kind: 'rankValue' });
        break;
      case 'placementBonus':
        terms.push({
          ...base,
          kind: 'when',
          label: 'Podium bonus',
          otherwise: 0,
          branches: r.bonuses.map(
            (pts, i): WhenBranch => ({
              id: `${r.id}-b${i}`,
              conditions: [{ left: 'rank', op: '==', right: i + 1 }],
              value: pts,
            }),
          ),
        });
        break;
      case 'thresholdBonus':
        terms.push({
          ...base,
          kind: 'when',
          label: 'Bullseye bonus',
          otherwise: 0,
          branches: [
            {
              id: `${r.id}-b0`,
              conditions: [{ left: 'distance', op: '<=', right: r.withinKm, unit: 'km' }],
              value: r.points,
            },
          ],
        });
        break;
      case 'participation':
        terms.push({ ...base, kind: 'constant', value: r.points });
        break;
    }
  }
  return { terms };
}

// ─── Presets & UI metadata ───────────────────────────────────

export interface ScoreVariable {
  key: string;
  label: string;
  hint: string;
}
export const SCORE_VARIABLES: ScoreVariable[] = [
  { key: 'distance', label: 'distance', hint: 'Distance to target, in km.' },
  { key: 'rank', label: 'rank', hint: 'Finishing place by distance (1 = best).' },
  { key: 'count', label: 'count', hint: 'Number of scored players (with dense ties: number of distinct places).' },
  { key: 'lat', label: 'lat', hint: 'Latitude of the scored point.' },
  { key: 'lng', label: 'lng', hint: 'Longitude of the scored point.' },
  { key: 'isLand', label: 'isLand', hint: '1 if the point is on land, else 0.' },
];

export interface ScoreFunction {
  token: string;
  hint: string;
}
export const SCORE_FUNCTIONS: ScoreFunction[] = [
  { token: 'clamp(lo, hi, x)', hint: 'Constrain x to the range [lo, hi].' },
  { token: 'min(a, b, …)', hint: 'Smallest argument.' },
  { token: 'max(a, b, …)', hint: 'Largest argument.' },
  { token: 'lerp(a, b, t)', hint: 'Blend a→b by t (0–1).' },
  { token: 'sqrt(x)', hint: 'Square root.' },
  { token: 'pow(x, n)', hint: 'x to the power n (also x ^ n).' },
  { token: 'round(x)', hint: 'Round to nearest whole number.' },
  { token: 'if(cond, a, b)', hint: 'a when cond is true, else b.' },
];

/**
 * Hypothetical rounds so the editor preview works before any thread is scored.
 * Only distances are stored — places and the field size are derived live with
 * `assignRanks`, so the preview reacts to the tie and measurement settings.
 * Distances are listed best-first (closest wins).
 */
export interface SampleScenario {
  id: string;
  label: string;
  caption: string;
  distancesKm: number[];
}
export const SAMPLE_SCENARIOS: SampleScenario[] = [
  {
    id: 'big',
    label: 'Big field',
    caption: '20 players from a bullseye to the antipode.',
    distancesKm: [0.05, 3, 18, 45, 90, 140, 220, 340, 480, 650, 900, 1200, 1600, 2400, 3300, 4500, 6000, 8500, 12000, 19000],
  },
  {
    id: 'small',
    label: 'Small round',
    caption: '4 players — every place is a big share of the field.',
    distancesKm: [12, 350, 1400, 5100],
  },
  {
    id: 'tied',
    label: 'Tied podium',
    caption: 'Three share 1st, two share the next place — try the tie modes.',
    distancesKm: [25, 25, 25, 480, 480, 2000],
  },
  {
    id: 'photo',
    label: 'Photo finish',
    caption: '8 players all within 10 km — place decides, distance barely does.',
    distancesKm: [0.4, 1.1, 2, 3.4, 4.8, 6.5, 8.2, 9.9],
  },
];

export interface FormulaPreset {
  id: string;
  name: string;
  formula: Formula;
}

export const FORMULA_PRESETS: FormulaPreset[] = [
  {
    id: 'main',
    name: 'Main TPG',
    formula: {
      terms: [
        { id: 'dist', kind: 'distance', enabled: true, maxPoints: 5000, zeroKm: 20000 },
        { id: 'rank', kind: 'rank', enabled: true, maxPoints: 5000 },
        {
          id: 'bonus',
          kind: 'when',
          enabled: true,
          label: 'Bonus',
          otherwise: 0,
          branches: [
            { id: 'b0', conditions: [{ left: 'distance', op: '<=', right: 100, unit: 'm' }], value: 5000 },
            { id: 'b1', conditions: [{ left: 'rank', op: '==', right: 1 }], value: 3000 },
            { id: 'b2', conditions: [{ left: 'rank', op: '==', right: 2 }], value: 2000 },
            { id: 'b3', conditions: [{ left: 'rank', op: '==', right: 3 }], value: 1000 },
          ],
        },
      ],
    },
  },
  {
    id: 'ranking',
    name: 'Ranking',
    formula: { terms: [{ id: 'place', kind: 'rankValue', enabled: true }] },
  },
  {
    id: 'distance-only',
    name: 'Distance Only',
    formula: { terms: [{ id: 'dist', kind: 'distance', enabled: true, maxPoints: 10000, zeroKm: 20000 }] },
  },
];

export const DEFAULT_FORMULA: Formula = FORMULA_PRESETS[0].formula;

/** Curve-shape options for the distance/rank term editors. */
export const CURVE_SHAPES: { value: CurveShape; label: string }[] = [
  { value: 'linear', label: 'Linear' },
  { value: 'squared', label: 'Squared' },
  { value: 'rooted', label: 'Rooted' },
  { value: 'log', label: 'Log' },
];

/** Fresh term of a given kind (caller supplies a unique id). */
export function makeTerm(kind: ScoreTerm['kind'], id: string): ScoreTerm {
  switch (kind) {
    case 'distance':
      return { id, kind, enabled: true, maxPoints: 5000, zeroKm: 20000 };
    case 'rank':
      return { id, kind, enabled: true, maxPoints: 5000 };
    case 'rankValue':
      return { id, kind, enabled: true };
    case 'meters':
      return { id, kind, enabled: true };
    case 'constant':
      return { id, kind, enabled: true, value: 500 };
    case 'when':
      return {
        id,
        kind,
        enabled: true,
        otherwise: 0,
        branches: [{ id: `${id}-b0`, conditions: [{ left: 'rank', op: '==', right: 1 }], value: 1000 }],
      };
    case 'custom':
      return { id, kind, enabled: true, expr: 'clamp(0, 3000, 3000 * (1 - distance / 5000))' };
    case 'review':
      return { id, kind, enabled: true, control: 'mark', op: 'add', amount: 500 };
  }
}
