// The golden cases: a seeded, synthetic corpus of rounds, competitions, scoring explanations,
// names and context files, and what the equivalence tests pin about them. The pinned digests in
// *.golden.test.ts are a recording: these same cases run through a reference implementation,
// whose settings store's land check and flag registry were stubs that the `hooks` below set. So
// a passing test says: the same inputs give the same scores, outcomes, standings, explanations
// and files as the recording, case for case.
//
// A digest is SHA-256 over the JSON of everything a batch of cases produced (non-finite numbers,
// -0, undefined, Maps and Sets spelled out), written with the letters a-p for the hex digits 0-f.
//
// This file imports types only, so a harness can run it against a reference implementation.

import { createHash } from 'node:crypto';
import type * as Scoring from './index';
import type {
  CompetitionFormat,
  Formula,
  HostConfig,
  HostLeaderboardRow,
  HostPlayer,
  HostRound,
  HostTeam,
  ManualElimination,
  ParsedThreadMessage,
  RoundSnapshot,
  ScoreCondition,
  ScoreTarget,
  ScoreTerm,
  ScoringRule,
  ScoringSettings,
  SubmissionEntry,
  TieSettings,
} from './types';

// ─── Digests ─────────────────────────────────────────────────────────────────────────────────

const replacer = (_key: string, value: unknown): unknown => {
  if (value === undefined) return '\u0000undefined';
  if (typeof value === 'number') {
    if (Number.isNaN(value)) return '\u0000NaN';
    if (value === Infinity) return '\u0000Infinity';
    if (value === -Infinity) return '\u0000-Infinity';
    if (Object.is(value, -0)) return '\u0000-0';
  }
  if (value instanceof Map) return { '\u0000map': [...value.entries()] };
  if (value instanceof Set) return { '\u0000set': [...value.values()] };
  return value;
};

/** The JSON a digest is taken over. */
export const canonical = (value: unknown): string => JSON.stringify(value, replacer);

export const digest = (value: unknown): string =>
  createHash('sha256')
    .update(typeof value === 'string' ? value : canonical(value))
    .digest('hex')
    .replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[Number.parseInt(c, 16)]);

// ─── What the cases call ─────────────────────────────────────────────────────────────────────

/** The package's index, or a reference implementation in the same shape. */
export type GoldenApi = Pick<
  typeof Scoring,
  | 'computeLeaderboard'
  | 'roundLeaderboard'
  | 'computeRoundOutcome'
  | 'computeStandings'
  | 'activeCompetitors'
  | 'immuneKeys'
  | 'liveRoundSummary'
  | 'formatLabel'
  | 'isFormatActive'
  | 'competitionStats'
  | 'competitorKey'
  | 'assignRanks'
  | 'evaluateFormula'
  | 'migrateRulesToFormula'
  | 'formulaErrors'
  | 'expressionError'
  | 'FORMULA_PRESETS'
  | 'makeTerm'
  | 'explainerFor'
  | 'termName'
  | 'termPoints'
  | 'sampleContext'
  | 'scoreEquation'
  | 'finePrint'
  | 'tieRule'
  | 'roundList'
  | 'fmtNum'
  | 'fmtKm'
  | 'signed'
  | 'ordinal'
  | 'MEASURE_RULE'
  | 'TARGET_RULE'
  | 'TIE_RULE'
  | 'TEAM_RULE'
  | 'BASIS_RULE'
  | 'FORMAT_RULE'
  | 'FORMAT_SHORT'
  | 'EXTRA_RULE'
  | 'normalizeName'
  | 'bestMatch'
  | 'suggestMatches'
  | 'resolvePlayer'
  | 'resolveDiscordPerson'
  | 'displayName'
  | 'matchRosterName'
  | 'applyRosterToMessages'
  | 'describeScoreAs'
  | 'scoreAsMenuMetadata'
  | 'contextToYaml'
  | 'contextFromYaml'
  | 'contextPlayersFromYaml'
  | 'toYaml'
  | 'fromYaml'
>;

export type LandCheck = (lat: number, lng: number) => boolean;

/**
 * How a case hands the app's inputs over. The package takes them as the extra argument that
 * these return. An implementation that reads them from a settings store and a flag registry has
 * those stubbed by its harness instead: its hooks set the stubs and return undefined.
 */
export interface GoldenHooks {
  /** The land check for the calls that follow (undefined: none passed). */
  land(check: LandCheck | undefined): unknown;
  /** The pairingFormats flag for the isFormatActive call that follows. */
  pairingFormats(on: boolean): unknown;
}

// The API's calls, with the extra argument the hooks return.
type Loose = (...args: unknown[]) => unknown;
const call = <T>(fn: unknown, ...args: unknown[]): T => (fn as Loose)(...args) as T;

/** Run a call, keeping a thrown error's message as its result. */
function attempt<T>(fn: () => T): T | { error: string } {
  try {
    return fn();
  } catch (e) {
    return { error: e instanceof Error ? `${e.name}: ${e.message}` : String(e) };
  }
}

// ─── A seeded stream ─────────────────────────────────────────────────────────────────────────

/** mulberry32: a small, fixed PRNG, so the corpus is the same on every machine. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Rng = () => number;
const int = (rng: Rng, lo: number, hi: number): number => lo + Math.floor(rng() * (hi - lo + 1));
const pick = <T>(rng: Rng, list: readonly T[]): T => list[Math.floor(rng() * list.length)];
const chance = (rng: Rng, p: number): boolean => rng() < p;
/**
 * A shuffle that draws the same numbers on every engine (Fisher-Yates). A random comparator handed to
 * sort() doesn't: how often sort() calls it is the engine's business, and Node 26's V8 calls it a
 * different number of times than Node 24's did, which moved every draw after it.
 */
const shuffle = <T>(rng: Rng, list: readonly T[]): T[] => {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
};
const round5 = (x: number): number => Math.round(x * 1e5) / 1e5;
const coordOf = (rng: Rng, spread = 1): { lat: number; lng: number } => ({
  lat: round5((rng() * 140 - 70) * spread),
  lng: round5((rng() * 360 - 180) * spread),
});
/** A coordinate near another (within about a degree or two). */
const near = (rng: Rng, c: { lat: number; lng: number }, deg = 2): { lat: number; lng: number } => ({
  lat: round5(Math.max(-89, Math.min(89, c.lat + (rng() - 0.5) * deg))),
  lng: round5(c.lng + (rng() - 0.5) * deg),
});

// ─── Synthetic players ───────────────────────────────────────────────────────────────────────

export const PLAYER_IDS = ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9', 'p10', 'p11'];
const NAMES: Record<string, string> = Object.fromEntries(PLAYER_IDS.map((id, i) => [id, `player-${'abcdefghijkl'[i]}`]));
export const nameOf = (id: string): string => NAMES[id] ?? id;

/** How a submission spells its player's name: as registered, or a variant of it. */
function observedName(rng: Rng, id: string): string {
  const name = nameOf(id);
  const r = rng();
  if (r < 0.75) return name;
  if (r < 0.85) return name.toUpperCase();
  if (r < 0.92) return `${name} 🔥`;
  return ` ${name}!`;
}

// ─── Land checks ─────────────────────────────────────────────────────────────────────────────

/** A few deterministic land checks the cases pass. */
export const LAND_CHECKS: Record<string, LandCheck> = {
  stripes: (lat, lng) => ((Math.floor(lat / 7) + Math.floor(lng / 11)) & 1) === 0,
  north: (lat) => lat > 10,
  east: (_lat, lng) => lng > 20,
  none: () => false,
};

// ─── Formulas ────────────────────────────────────────────────────────────────────────────────

const UNITS = ['km', 'm', 'mi', 'ft'] as const;
const SHAPES = [undefined, 'linear', 'squared', 'rooted', 'log'] as const;
const OPS = ['<', '<=', '>', '>=', '==', '!='] as const;

function condition(rng: Rng): ScoreCondition {
  const left = pick(rng, ['distance', 'distance', 'rank', 'count', 'lat', 'lng', 'isLand'] as const);
  const op = pick(rng, OPS);
  if (left === 'distance') {
    const unit = pick(rng, UNITS);
    const right = unit === 'm' || unit === 'ft' ? int(rng, 50, 900000) : int(rng, 1, 4000);
    return { left, op, right, unit };
  }
  if (left === 'rank' || left === 'count') return { left, op, right: int(rng, 1, 6) };
  if (left === 'isLand') return { left, op: pick(rng, ['==', '!='] as const), right: int(rng, 0, 1) };
  return { left, op, right: int(rng, -60, 60) };
}

const EXPRESSIONS = [
  'if(isLand, 1000, -500) + round(distance * 2)',
  'clamp(0, 5000, 5000 - distance) * (1 + isLand)',
  'max(0, 100 - rank * 10) + lat / 10 - lng / 100',
  'pow(count - rank + 1, 2)',
  'lerp(5000, 0, min(1, distance / 2000))',
  'sqrt(distance) * -1 + cbrt(count)',
  'floor(distance / 100) % 7',
  'and(isLand, rank <= 3) * 250 + or(lat > 0, lng > 0)',
  'log(distance + 1) * 100 + abs(lat) + sign(lng)',
  '2 ^ 3 ^ 2 - distance',
  'if(distance < 0.1, 5000, 0) + not(isLand) * 3',
  'distance * ',
  'mystery + 1',
];

function term(rng: Rng, id: string): ScoreTerm {
  const kind = pick(rng, ['distance', 'distance', 'rank', 'rankValue', 'meters', 'constant', 'when', 'custom', 'review'] as const);
  const base = {
    id,
    enabled: !chance(rng, 0.08),
    ...(chance(rng, 0.2) ? { label: `rule ${id}` } : {}),
    ...(chance(rng, 0.15) ? { note: `note on ${id}` } : {}),
  };
  switch (kind) {
    case 'distance': {
      const shape = pick(rng, SHAPES);
      return { ...base, kind, maxPoints: pick(rng, [1000, 5000, 10000, 2500]), zeroKm: pick(rng, [500, 2000, 20000, 1000]), ...(shape ? { shape } : {}) };
    }
    case 'rank': {
      const shape = pick(rng, SHAPES);
      return { ...base, kind, maxPoints: pick(rng, [100, 1000, 5000]), ...(shape ? { shape } : {}) };
    }
    case 'rankValue':
      return { ...base, kind };
    case 'meters':
      return { ...base, kind };
    case 'constant':
      return { ...base, kind, value: pick(rng, [10, -250, 1000, 0.5]) };
    case 'when': {
      const branches = Array.from({ length: int(rng, 1, 4) }, (_, i) => ({
        id: `${id}-b${i}`,
        conditions: Array.from({ length: int(rng, 1, 2) }, () => condition(rng)),
        value: chance(rng, 0.25) ? pick(rng, ['distance * 2', 'rank + count', '100 * isLand']) : pick(rng, [5000, 3000, 2000, 1000, -100]),
      }));
      return { ...base, kind, branches, otherwise: chance(rng, 0.2) ? 'count - rank' : pick(rng, [0, 10, -5]) };
    }
    case 'custom':
      return { ...base, kind, expr: pick(rng, EXPRESSIONS) };
    case 'review': {
      const control = pick(rng, ['mark', 'amount'] as const);
      const op = pick(rng, ['add', 'multiply'] as const);
      return { ...base, kind, control, op, ...(control === 'mark' ? { amount: op === 'add' ? pick(rng, [500, -200, 1000]) : pick(rng, [1.5, 0.5, 2]) } : {}) };
    }
  }
}

const LEGACY_RULES: ScoringRule[][] = [
  [
    { id: 'dist', enabled: true, type: 'linearDistance', maxPoints: 1000, zeroAtKm: 1000 },
    { id: 'podium', enabled: true, type: 'placementBonus', bonuses: [300, 200, 100] },
  ],
  [
    { id: 'rank', enabled: true, type: 'linearRank', maxPoints: 500 },
    { id: 'near', enabled: true, type: 'thresholdBonus', points: 250, withinKm: 50 },
    { id: 'show', enabled: false, type: 'participation', points: 10 },
  ],
  [{ id: 'golf', enabled: true, type: 'rankEquals' }],
  [
    { id: 'show', enabled: true, type: 'participation', points: 25 },
    { id: 'dist', enabled: true, type: 'linearDistance', maxPoints: 5000, zeroAtKm: 20000 },
  ],
  [],
];

/** A formula for a case: a preset, a random stack of terms, or none (the legacy rules then). */
function formulaFor(api: GoldenApi, rng: Rng): { formula?: Formula; rules?: ScoringRule[] } {
  const r = rng();
  if (r < 0.15) return { formula: structuredClone(pick(rng, api.FORMULA_PRESETS).formula) };
  if (r < 0.25) return { rules: structuredClone(pick(rng, LEGACY_RULES)) };
  if (r < 0.28) return { formula: { terms: [] } };
  return { formula: { terms: Array.from({ length: int(rng, 1, 4) }, (_, i) => term(rng, `t${i}`)) } };
}

// ─── Rounds ──────────────────────────────────────────────────────────────────────────────────

function ties(rng: Rng): TieSettings | undefined {
  if (chance(rng, 0.35)) return undefined;
  return { mode: pick(rng, ['standard', 'dense', 'none'] as const), tolerance: pick(rng, [0, 0, 0.5, 50, 1, 200]), unit: pick(rng, UNITS) };
}

function settingsFor(api: GoldenApi, rng: Rng, teamMode?: ScoringSettings['teamMode']): ScoringSettings {
  const { formula, rules } = formulaFor(api, rng);
  const t = ties(rng);
  const lowerWins = rng();
  return {
    scorer: pick(rng, ['closest', 'closest', 'furthest', 'midpoint'] as const),
    dedupe: pick(rng, ['last', 'first', 'best', 'worst'] as const),
    ...(formula ? { formula } : {}),
    ...(rules ? { rules } : {}),
    ...(t ? { ties: t } : {}),
    ...(teamMode ? { teamMode } : {}),
    ...(lowerWins < 0.2 ? { lowerWins: true } : lowerWins < 0.3 ? { lowerWins: false } : {}),
  } as ScoringSettings;
}

function targetsFor(rng: Rng): { targets: ScoreTarget[]; mode: 'point' | 'line' | 'circle'; circleRadius?: number } {
  const mode = pick(rng, ['point', 'point', 'line', 'circle'] as const);
  const count = chance(rng, 0.03) ? 0 : int(rng, 1, 3);
  const targets: ScoreTarget[] = Array.from({ length: count }, () => {
    const coord = coordOf(rng);
    if (mode !== 'line') return { coord };
    return chance(rng, 0.15) ? { coord, lineEnd: null } : { coord, lineEnd: near(rng, coord, 40) };
  });
  return { targets, mode, ...(mode === 'circle' || chance(rng, 0.3) ? { circleRadius: pick(rng, [50, 500, 2000, 0]) } : {}) };
}

interface MessageOptions {
  players: string[];
  count: number;
  center: { lat: number; lng: number };
  reviewIds: string[];
  /** Mentions a partner (midpoint play). */
  pairs: boolean;
}

/** A thread: submissions around a centre, with images, sources, exclusions, bonuses, immunity
 *  and "score as" rulings (spots, links, dangling links and loops). */
function messagesFor(rng: Rng, o: MessageOptions): ParsedThreadMessage[] {
  const out: ParsedThreadMessage[] = [];
  for (let i = 0; i < o.count; i++) {
    const author = pick(rng, o.players);
    const entries: SubmissionEntry[] = [];
    const entry = (id: string, viaMention: boolean): SubmissionEntry => {
      const coord = chance(rng, 0.85) ? near(rng, o.center, pick(rng, [0.01, 0.5, 4, 30])) : coordOf(rng);
      return {
        playerId: chance(rng, 0.05) ? '' : id,
        player: observedName(rng, id),
        coord,
        sourceLine: `${coord.lat}, ${coord.lng}`,
        viaMention,
      };
    };
    entries.push(entry(author, false));
    if (o.pairs || chance(rng, 0.25)) {
      const r = rng();
      if (r < 0.6) entries.push(entry(pick(rng, o.players), true));
      else if (r < 0.85) entries.push(entry(author, false));
      else entries.push(entry(pick(rng, o.players), true), entry(pick(rng, o.players), true));
    }
    if (chance(rng, 0.04)) entries.length = 0; // an image with no coordinates
    const image = rng();
    const source = rng();
    const message: ParsedThreadMessage = {
      id: `m${i}`,
      username: nameOf(author),
      timestamp: '',
      body: entries.map((e) => e.sourceLine).join('\n'),
      imageUrls: image < 0.2 ? [`https://example.invalid/img/${i}.png`] : [],
      hasImageIndicator: image >= 0.2 && image < 0.85,
      fingerprint: chance(rng, 0.03) && out.length > 0 ? out[out.length - 1].fingerprint : `fp-${i}`,
      entries,
      excluded: chance(rng, 0.08),
      reviewed: chance(rng, 0.3),
      ...(source < 0.12 ? { source: 'csv' as const } : source < 0.2 ? { source: 'bot' as const } : source < 0.8 ? { source: 'thread' as const } : {}),
    };
    if (o.reviewIds.length > 0 && chance(rng, 0.4)) {
      message.bonuses = Object.fromEntries(o.reviewIds.filter(() => chance(rng, 0.7)).map((id) => [id, pick(rng, [1, 2, -150, 0.5, 300])]));
    }
    if (chance(rng, 0.1)) message.immune = true;
    out.push(message);
  }
  // Rulings, once every message exists (links may point anywhere, or nowhere).
  for (const message of out) {
    for (const e of message.entries) {
      const r = rng();
      if (r < 0.08) e.scoreAs = { kind: 'spot', coord: near(rng, o.center, 1), ...(chance(rng, 0.5) ? { note: 'summit rule' } : {}) };
      else if (r < 0.16) {
        const other = pick(rng, out);
        e.scoreAs = {
          kind: 'link',
          fingerprint: chance(rng, 0.1) ? 'fp-gone' : other.fingerprint,
          entry: chance(rng, 0.85) ? 0 : 3,
          ...(chance(rng, 0.3) ? { note: 'same spot' } : {}),
        };
      }
    }
  }
  return out;
}

function teamsFor(rng: Rng, players: string[]): HostTeam[] {
  const shuffled = shuffle(rng, players);
  const teams: HostTeam[] = [];
  let i = 0;
  while (i < shuffled.length) {
    const size = int(rng, 1, 3);
    const memberIds = shuffled.slice(i, i + size);
    if (chance(rng, 0.05)) memberIds.push('');
    teams.push({ id: `team-${teams.length}`, ...(chance(rng, 0.5) ? { name: `crew ${teams.length}` } : {}), memberIds });
    i += size;
  }
  return teams;
}

const reviewIdsOf = (s: ScoringSettings): string[] => (s.formula?.terms ?? []).filter((t) => t.kind === 'review').map((t) => t.id);
const usesLand = (s: ScoringSettings): boolean => JSON.stringify(s.formula ?? {}).includes('isLand');

// ─── Leaderboards ────────────────────────────────────────────────────────────────────────────

export const LEADERBOARD_CASES = 400;
const LEADERBOARD_BATCH = 20;

function leaderboardCase(api: GoldenApi, hooks: GoldenHooks, index: number) {
  const rng = seeded(0x5c0e0000 + index);
  const players = PLAYER_IDS.slice(0, int(rng, 2, PLAYER_IDS.length));
  const teamMode = pick(rng, [undefined, undefined, 'individual', 'all', 'any'] as const);
  const settings = settingsFor(api, rng, teamMode);
  const { targets, mode, circleRadius } = targetsFor(rng);
  const center = targets[0]?.coord ?? coordOf(rng);
  const messages = messagesFor(rng, {
    players,
    count: int(rng, 1, 14),
    center,
    reviewIds: reviewIdsOf(settings),
    pairs: settings.scorer === 'midpoint' && chance(rng, 0.8),
  });
  const teams = teamMode === 'all' || teamMode === 'any' || chance(rng, 0.2) ? teamsFor(rng, players) : [];
  const landName = pick(rng, [undefined, 'stripes', 'north', 'east', 'none'] as const);
  const land = landName ? LAND_CHECKS[landName] : undefined;
  const result = attempt(() => call(api.computeLeaderboard, messages, targets, settings, mode, circleRadius, teams, nameOf, hooks.land(land)));
  // The same round through every default the caller may leave out.
  const bare = attempt(() => call(api.computeLeaderboard, messages, targets, settings, undefined, undefined, undefined, undefined, hooks.land(undefined)));
  return { result, bare, meta: { land: landName ?? null, usesLand: usesLand(settings), review: reviewIdsOf(settings).length } };
}

// ─── Competitions ────────────────────────────────────────────────────────────────────────────

export const COMPETITION_CASES = 120;
const COMPETITION_BATCH = 10;

function formatFor(rng: Rng, players: string[], api: GoldenApi): CompetitionFormat {
  const r = rng();
  if (r < 0.25) return { mode: 'standard' };
  if (r < 0.7) {
    const percent = chance(rng, 0.35);
    const basis = pick(rng, [undefined, 'round', 'rollingAvg', 'rollingSum'] as const);
    return {
      mode: 'gauntlet',
      ...(percent
        ? { eliminateMode: 'percent' as const, eliminatePercent: pick(rng, [10, 25, 50, 0]) }
        : chance(rng, 0.7)
          ? { eliminateMode: 'count' as const, eliminateCount: int(rng, 0, 3) }
          : {}),
      ...(basis ? { basis } : {}),
      ...(chance(rng, 0.6) ? { window: int(rng, 0, 4) } : {}),
    };
  }
  if (r < 0.82) {
    return {
      mode: 'tournament',
      ...(chance(rng, 0.5) ? { bracket: pick(rng, ['single', 'double'] as const) } : {}),
      ...(chance(rng, 0.5) ? { seeding: pick(rng, ['standings', 'random', 'roster'] as const) } : {}),
      ...(chance(rng, 0.4) ? { seeds: shuffle(rng, players).map((id) => api.competitorKey([id])) } : {}),
    };
  }
  if (r < 0.92) return { mode: 'swiss', ...(chance(rng, 0.6) ? { swissRounds: int(rng, 0, 4) } : {}) };
  return { mode: 'group' };
}

function competitionCase(api: GoldenApi, hooks: GoldenHooks, index: number) {
  const rng = seeded(0xc0e70000 + index);
  const players = PLAYER_IDS.slice(0, int(rng, 2, 10));
  const teamMode = pick(rng, [undefined, 'individual', 'individual', 'all', 'any'] as const);
  const teams =
    teamMode === 'all' || teamMode === 'any' || chance(rng, 0.3) ? teamsFor(rng, players) : players.map((id, i) => ({ id: `solo-${i}`, memberIds: [id] }));
  const format = formatFor(rng, players, api);
  const settings = settingsFor(api, rng, teamMode);
  const landName = pick(rng, [undefined, 'stripes', 'north'] as const);
  const land = landName ? LAND_CHECKS[landName] : undefined;
  const firstIndex = chance(rng, 0.2) ? 326 : 1;
  const rounds: HostRound[] = [];
  const steps: unknown[] = [];
  const roundCount = int(rng, 1, 5);
  for (let j = 0; j < roundCount; j++) {
    const center = coordOf(rng);
    const mode = pick(rng, ['point', 'point', 'line', 'circle'] as const);
    const end = near(rng, center, 30);
    const snapshot: RoundSnapshot = {
      generation: { area: 'world' } as RoundSnapshot['generation'],
      targets: [
        { input: `${center.lat}, ${center.lng}`, lineEndInput: mode === 'line' ? `${end.lat}, ${end.lng}` : '' },
        ...(chance(rng, 0.1) ? [{ input: 'not a coordinate', lineEndInput: '' }] : []),
      ],
      targetMode: mode,
      circleRadius: pick(rng, [100, 500, 1500]),
      scoring: settings,
      threadMessages: messagesFor(rng, {
        players: players.filter(() => chance(rng, 0.85)).concat(players[0]),
        count: int(rng, 0, 12),
        center,
        reviewIds: reviewIdsOf(settings),
        pairs: settings.scorer === 'midpoint',
      }),
      teams,
    };
    const prior = rounds.filter((r) => r.status === 'locked');
    const manual: ManualElimination[] =
      format.mode === 'gauntlet' && chance(rng, 0.3)
        ? [
            { key: api.competitorKey([pick(rng, players)]), ...(chance(rng, 0.5) ? { reason: 'no submission' } : {}) },
            ...(chance(rng, 0.2) ? [{ key: 'gone-key' }] : []),
          ]
        : [];
    const outcome = attempt(() => call<HostRound['outcome']>(api.computeRoundOutcome, snapshot, prior, format, teams, nameOf, manual, hooks.land(land)));
    const round: HostRound = {
      id: `r${j}`,
      index: firstIndex + j,
      status: 'locked',
      snapshot,
      ...(outcome && !('error' in outcome) ? { outcome } : {}),
      ...(manual.length ? { manualEliminations: manual } : {}),
    };
    steps.push({
      outcome,
      rows: attempt(() => call(api.roundLeaderboard, snapshot, nameOf, hooks.land(land))),
      active: attempt(() => call(api.activeCompetitors, prior, snapshot, teams, nameOf)),
      immune: [...api.immuneKeys(snapshot)].sort(),
      live: outcome && !('error' in outcome) ? api.liveRoundSummary(outcome.summary) : null,
    });
    rounds.push(round);
  }
  // A round still in play doesn't count towards the standings.
  if (chance(rng, 0.3)) rounds.push({ id: 'live', index: firstIndex + roundCount, status: 'active', snapshot: rounds[rounds.length - 1].snapshot });
  return {
    steps,
    standings: attempt(() => api.computeStandings(rounds, format, teams, nameOf)),
    stats: attempt(() => api.competitionStats(rounds, format, teams)),
    label: api.formatLabel(format),
    active: [false, true].map((on) => call(api.isFormatActive, format.mode, hooks.pairingFormats(on))),
  };
}

// ─── Ranks and formulas on their own ─────────────────────────────────────────────────────────

function rankingCases(api: GoldenApi) {
  const rng = seeded(0x4a4b0001);
  const out: unknown[] = [];
  for (let i = 0; i < 60; i++) {
    const n = int(rng, 0, 9);
    const distances = Array.from({ length: n }, () => round5(rng() * 50)).sort((a, b) => a - b);
    if (n > 2 && chance(rng, 0.5)) distances[2] = distances[1];
    const sameSpot = chance(rng, 0.3) ? distances.map(() => chance(rng, 0.3)) : undefined;
    out.push(api.assignRanks(distances, ties(rng), sameSpot));
  }
  for (let i = 0; i < 80; i++) {
    const formula = formulaFor(api, rng);
    const f = formula.formula ?? api.migrateRulesToFormula(formula.rules ?? []);
    const ctx = {
      distance: pick(rng, [0, 0.05, 12.5, 340, 1999, 20000]),
      rank: int(rng, 1, 8),
      count: int(rng, 1, 8),
      lat: coordOf(rng).lat,
      lng: coordOf(rng).lng,
      isLand: int(rng, 0, 1),
      furthest: chance(rng, 0.3),
      ...(chance(rng, 0.4) ? { marks: { t0: 1, t1: 2.5, t2: -1, t3: 0 } } : {}),
    };
    out.push({ f, result: api.evaluateFormula(f, ctx), errors: api.formulaErrors(f) });
  }
  for (const expr of EXPRESSIONS) out.push(api.expressionError(expr));
  return out;
}

// ─── Explanations ────────────────────────────────────────────────────────────────────────────

const ENVS = [
  { furthest: false, lowerWins: false, fieldSize: 6, exampleKm: 340 },
  { furthest: true, lowerWins: true, fieldSize: 1, exampleKm: 0.05 },
  { furthest: false, lowerWins: true, fieldSize: 12, exampleKm: 2500 },
  { furthest: true, lowerWins: false, fieldSize: 30, exampleKm: 12000 },
];

function explanationCases(api: GoldenApi) {
  const rng = seeded(0xe9a10001);
  const terms: ScoreTerm[] = [];
  for (const kind of ['distance', 'rank', 'rankValue', 'meters', 'constant', 'when', 'custom', 'review'] as const) terms.push(api.makeTerm(kind, `k-${kind}`));
  for (const preset of api.FORMULA_PRESETS) terms.push(...preset.formula.terms);
  for (let i = 0; i < 90; i++) terms.push(term(rng, `x${i}`));
  const termText = terms.map((t) => {
    const ex = api.explainerFor(t);
    return {
      name: ex.name(t),
      termName: api.termName(t),
      badge: ex.badge(t),
      visual: ex.visual,
      byHand: ex.byHand,
      perEnv: ENVS.map((env) => ({
        rule: attempt(() => ex.rule(t, env)),
        example: attempt(() => ex.example(t, env)),
        why: [
          [340, 4, 6],
          [0.02, 1, 1],
          [5000, 9, 12],
        ].map(([km, rank, count]) =>
          attempt(() => {
            const ctx = api.sampleContext(km, rank, count, env);
            const points = api.termPoints(t, ctx);
            return ex.why(t, { distanceKm: km, rank, count, points, mark: 1, before: 1234, ctx }, env);
          }),
        ),
      })),
    };
  });
  const formulas = [...api.FORMULA_PRESETS.map((p) => p.formula), ...Array.from({ length: 30 }, () => formulaFor(api, rng).formula ?? { terms: [] })];
  const equations = formulas.map((f) => api.scoreEquation(f.terms));
  const formats: CompetitionFormat[] = [
    { mode: 'standard' },
    { mode: 'gauntlet' },
    { mode: 'gauntlet', eliminateCount: 3 },
    { mode: 'gauntlet', eliminateMode: 'percent', eliminatePercent: 25, basis: 'rollingAvg', window: 3 },
    { mode: 'gauntlet', eliminateMode: 'count', eliminateCount: 1, basis: 'rollingSum', window: 0 },
    { mode: 'tournament' },
    { mode: 'swiss', swissRounds: 4 },
    { mode: 'group' },
  ];
  const formatText = formats.map((f) => [false, true].map((lw) => [api.FORMAT_RULE[f.mode](f, lw), api.FORMAT_SHORT[f.mode](f, lw)]));
  const tables = {
    measure: api.MEASURE_RULE,
    target: api.TARGET_RULE,
    tie: api.TIE_RULE,
    team: api.TEAM_RULE,
    basis: Object.fromEntries(Object.entries(api.BASIS_RULE).map(([k, fn]) => [k, [0, 1, 3, 10].map((w) => fn(w))])),
    extra: Object.fromEntries(
      Object.entries(api.EXTRA_RULE).map(([k, v]) => [k, typeof v === 'function' ? [1, 20, 100, 1500].map((m) => (v as (n: number) => string)(m)) : v]),
    ),
  };
  const tieTexts = Array.from({ length: 20 }, () => ties(rng) ?? { mode: 'standard' as const, tolerance: 0, unit: 'km' as const }).map((t) => api.tieRule(t));
  const fine = Array.from({ length: 24 }, () =>
    api.finePrint({
      scorer: pick(rng, ['closest', 'furthest', 'midpoint'] as const),
      ties: ties(rng) ?? { mode: 'standard', tolerance: 0, unit: 'km' },
      teamMode: pick(rng, ['individual', 'all', 'any'] as const),
      lowerWins: chance(rng, 0.3),
      format: pick(rng, formats),
      targetModes: [pick(rng, ['point', 'line', 'circle'] as const), ...(chance(rng, 0.3) ? ['point' as const] : [])],
      multiTarget: chance(rng, 0.4),
      manualOut: chance(rng, 0.3),
      fiveKMeters: pick(rng, [100, 20, 1500]),
    }),
  );
  const numbers = [0, 1, -1, 2.5, -0.004, 12500, 1234.567, 1e6, 0.1 + 0.2, 99999.995];
  const small = {
    fmtNum: numbers.map((n) => api.fmtNum(n)),
    signed: numbers.map((n) => api.signed(n)),
    fmtKm: [0, 0.042, 0.9999, 1, 3.4, 12.345, 999.5, 1234.5, 20000].map((n) => api.fmtKm(n)),
    ordinal: [1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111, 112, 113, 0].map((n) => api.ordinal(n)),
    roundList: [[], [1], [1, 2], [1, 2, 3], [1, 3, 4, 5, 9], [326, 327, 329]].map((r) => api.roundList(r)),
  };
  return { termText, equations, formatText, tables, tieTexts, fine, small };
}

// ─── Names ───────────────────────────────────────────────────────────────────────────────────

const NAME_VARIANTS = [
  'Tova',
  'Tоvа',
  'ＴＯＶＡ',
  'Tova 🔥',
  'tova_42',
  'Tova the Great',
  'Tovah',
  'Tovaa',
  'Pébblin!',
  '@Pebblin',
  'Pebblin 🥬',
  'Vandelio',
  'Vandelo',
  'Vosk',
  'Vask',
  'VOSK',
  'gribble0',
  'Gribble',
  'gribble_real',
  'Halvard',
  'KVLN47',
  'KV46',
  'Шема',
  'Shema',
  'Гуро',
  'Guro',
  'Ωμέγα',
  'Ελλάδα',
  'Ђорђе',
  'Їжак',
  'Ünïcødé',
  'player-a',
  'PLAYER-A',
  'player a',
  '日本語',
  '',
  '  ',
  '@',
  'Qwopper',
  'Catherine',
  'Katherine',
  'Catharine',
  'Larkspur',
  'Harbor Atlas',
  'Meadow Compass',
];

const REGISTRY: (HostPlayer & { discordUserId?: string })[] = [
  { id: 'n1', username: 'tova_42', nickname: 'Tova', aliases: ['Tova the Great'] },
  { id: 'n2', username: 'pebblin', nickname: 'Pebblin 🥬' },
  { id: 'n3', nickname: 'Vosk' },
  { id: 'n4', nickname: 'gribble0' },
  { id: 'n5', nickname: 'Gribble', username: 'gribble_real', discordUserId: '100000000000000001' },
  { id: 'n6', nickname: 'Vandelio', aliases: ['Vandelo the Second'] },
  { id: 'n7', nickname: 'Halvard' },
  { id: 'n8', nickname: 'KV46' },
  { id: 'n9', nickname: 'Larkspur' },
  { id: 'n10', nickname: 'Larkspur' },
];

function nameCases(api: GoldenApi) {
  const roster = ['Tova', 'Pebblin', 'Vosk', 'Vandelio', 'Larkspur'];
  const messages: ParsedThreadMessage[] = NAME_VARIANTS.map((name, i) => ({
    id: `nm${i}`,
    username: name,
    timestamp: '',
    body: '',
    imageUrls: [],
    hasImageIndicator: true,
    fingerprint: `nf${i}`,
    entries: [
      {
        playerId: '',
        player: name,
        coord: { lat: 1, lng: 2 },
        sourceLine: 'x',
        viaMention: false,
        ...(i % 7 === 3 ? { corrected: true } : {}),
        ...(i % 5 === 1 ? { autoMatchedFrom: 'Tovaa' } : {}),
      },
    ],
    excluded: false,
    reviewed: i % 9 === 4,
  }));
  const once = api.applyRosterToMessages(messages, roster);
  return {
    normalized: NAME_VARIANTS.map((n) => api.normalizeName(n)),
    resolved: NAME_VARIANTS.map((n) => (['username', 'nickname'] as const).map((kind) => api.resolvePlayer(n, kind, REGISTRY))),
    suggested: NAME_VARIANTS.map((n) => [api.suggestMatches(n, REGISTRY), api.suggestMatches(n, REGISTRY, 'n4', 2)]),
    best: NAME_VARIANTS.map((n) =>
      api.bestMatch(
        api.normalizeName(n),
        REGISTRY.map((p) => ({ id: p.id, norm: api.normalizeName(p.nickname ?? '') })),
      ),
    ),
    discord: [
      { discordUserId: '100000000000000001', username: 'x', displayName: 'y' },
      { discordUserId: '100000000000000002', username: 'pebblin', displayName: 'whoever' },
      { discordUserId: '100000000000000002', username: 'nobody-here', displayName: 'Halvard' },
      { discordUserId: '100000000000000002', username: 'nobody-here', displayName: 'Larkspur' },
      { discordUserId: '100000000000000002', username: '@TOVA_42', displayName: '' },
    ].map((person) => api.resolveDiscordPerson(person, REGISTRY)),
    display: [...REGISTRY, undefined].map((p) => [api.displayName(p), api.displayName(p, 'fallback')]),
    roster: NAME_VARIANTS.map((n) => [api.matchRosterName(n, roster), api.matchRosterName(n, ['Catharine', 'Katherine'])]),
    applied: [once, api.applyRosterToMessages(once, ['Halvard', 'Tovah']), api.applyRosterToMessages(once, [])].map((ms) => ms.map((m) => m.entries)),
    keys: [[], ['b', 'a'], ['p1', '', ' p2 '], ['x|y']].map((ids) => api.competitorKey(ids)),
    scoreAs: [
      {},
      { scoreAs: {} },
      { scoreAs: { note: 'rule 4' } },
      { scoredAt: { lat: 1, lng: 2 }, scoreAs: {} },
      { scoredAt: { lat: 1, lng: 2 }, scoreAs: { note: 'summit' } },
    ].flatMap((row) =>
      [[], ['player-b'], ['player-b', 'player-c', 'player-d']].map((tied) => [api.describeScoreAs(row, tied), api.scoreAsMenuMetadata(row, tied)]),
    ),
  };
}

// ─── Context files ───────────────────────────────────────────────────────────────────────────

const STRINGS = [
  'plain',
  'has: a colon',
  '"quoted"',
  "it's",
  'back\\slash',
  'new\nline',
  'tab\there',
  '# not a comment',
  '- not a list',
  '08x',
  '12',
  'true',
  'null',
  '[]',
  '{}',
  '',
  ' padded ',
  'emoji 🌍✈️',
  'Ünïcødé',
  '→ arrow',
];

/** The maximal context: every HostConfig field set. */
export function maximalContext(): HostConfig {
  const bigGeoJson = JSON.stringify({
    type: 'FeatureCollection',
    features: Array.from({ length: 12 }, (_, i) => ({
      type: 'Feature',
      properties: { name: `zone-${i}` },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [i, 0],
            [i + 1, 0],
            [i + 1, 1],
            [i, 0],
          ],
        ],
      },
    })),
  });
  const generation = {
    area: 'custom',
    countryCodes: ['FR', 'DE'],
    customGeoJson: bigGeoJson,
    customGeoJsonName: 'my zones',
    targetMode: 'line',
    targetCount: 2,
    minSeparationKm: 100,
    lineKeepWithinRegions: true,
    lineNoIntersect: true,
    exclusions: [{ id: 'z1', kind: 'circle', enabled: true, center: { lat: 1.5, lng: -2.5 }, radiusKm: 300 }],
    carryOver: { lookback: 3, radius: 'discourage', radiusKm: 750, region: 'block', minWeight: 0.15, falloff: 'squared' },
  } as unknown as HostConfig['generation'];
  const scoring: ScoringSettings = {
    scorer: 'closest',
    dedupe: 'last',
    ties: { mode: 'dense', tolerance: 5, unit: 'm' },
    teamMode: 'any',
    lowerWins: true,
    formula: {
      terms: [
        { id: 'dist', kind: 'distance', enabled: true, maxPoints: 5000, zeroKm: 20000, shape: 'log' },
        { id: 'rv', kind: 'review', enabled: true, control: 'mark', op: 'add', amount: 500, note: 'a landmark' },
      ],
    },
  };
  const snapshot: RoundSnapshot = {
    generation,
    generatorId: 'g1',
    targets: [{ input: '48.85, 2.29', lineEndInput: '50.0, 3.0' }],
    targetMode: 'line',
    circleRadius: 750,
    scoring,
    threadMessages: messagesFor(seeded(7), { players: ['p1', 'p2'], count: 3, center: { lat: 48.9, lng: 2.5 }, reviewIds: ['rv'], pairs: false }),
    teams: [
      { id: 't1', name: 'Team A', memberIds: ['p1'] },
      { id: 't2', memberIds: ['p2'] },
    ],
    fairDraw: {
      enabled: true,
      drawTimeUtc: '2026-07-01T18:00:00Z',
      seed: 'round 1 draw',
      committed: {
        code: 'code-a',
        specHash: 'deadbeef',
        url: 'https://example.invalid/verify?c=code-a',
        roundNumber: 100,
        roundCount: 2,
        drawTimeUtc: '2026-07-01T18:00:00Z',
        algo: 'v1',
      },
      result: { round: 100, roundCount: 2, beaconRandomness: 'cafe', derivedSeed: 'f00d', matchingRelays: ['relay-a'], generatedAt: 1780423200000 },
    },
  };
  return {
    id: 'ctx-original',
    name: 'Maximal season',
    generation,
    generators: [
      { id: 'g1', name: 'Zones', settings: generation },
      { id: 'g2', name: 'World', settings: { ...generation, area: 'world' } },
    ],
    selectedGeneratorId: 'g1',
    message: {
      template: '🌍 **Round {n}!**\n\n{targets}',
      targetLine: '📍 {coords}',
      coordPrecision: 5,
      announcements: [
        {
          id: 'a1',
          name: 'Round start',
          template: 'Go! {targets} {missing}',
          targetLine: '{coords}',
          resultLine: '{rank}. {name}',
          lineTemplates: { point: '{coords}' },
        },
      ],
      seededDefaults: true,
      roundEnd: '2026-07-03T18:00',
    },
    scoring,
    exportFormat: { header: 'Rank\tName', row: '{rank}\t{name}' },
    targets: [{ input: '41.9, 12.5', lineEndInput: '' }],
    targetMode: 'point',
    circleRadius: 500,
    threadMessages: messagesFor(seeded(8), { players: ['p1', 'p3'], count: 4, center: { lat: 41.9, lng: 12.5 }, reviewIds: ['rv'], pairs: true }),
    submissionNameKind: 'username',
    lockRoster: true,
    pings: { defaultOptIn: false, overrides: { p1: true, p2: false } },
    teams: snapshot.teams,
    format: { mode: 'gauntlet', eliminateMode: 'count', eliminateCount: 1, basis: 'round', seeds: ['p1', 'p2'] },
    roundDefaults: { durationHours: 48, startTimeOfDay: '18:00' },
    rounds: [
      {
        id: 'r1',
        index: 1,
        name: 'Opening',
        status: 'locked',
        startTime: '2026-07-01T18:00',
        endTime: '2026-07-03T18:00',
        snapshot,
        outcome: {
          rows: [
            {
              name: 'player-b',
              players: ['player-b'],
              playerIds: ['p1'],
              coord: { lat: 48.9, lng: 2.5 },
              sourceCoords: [{ lat: 48.9, lng: 2.5 }],
              scoredAt: { lat: 48.8, lng: 2.4 },
              scoreAs: { note: 'summit', tiedWith: ['p2'] },
              distanceKm: 12.3,
              rank: 1,
              points: 4990,
              breakdown: [{ ruleId: 'dist', label: 'Distance', points: 4990 }],
              imageUrls: ['https://example.invalid/img/1.png'],
              location: 'Paris, France',
            },
          ],
          eliminated: ['p2'],
          summary: '🏆 player-b leads. ❌ player-c eliminated.',
          matches: [{ a: 'p1', b: null, winner: 'p1', bye: true }],
        },
        lockedAt: 1780596000000,
        manualEliminations: [{ key: 'p2', reason: 'no submission' }],
        botRoundId: 'b1',
        botResultsPosted: true,
        botStartPost: 'host',
      },
      { id: 'r2', index: 2, status: 'active', startTime: '2026-07-03T18:00', snapshot: { ...snapshot, threadMessages: [] } },
    ],
    currentRoundId: 'r2',
    fairDraw: { enabled: true, drawTimeUtc: '2026-07-05T18:00:00Z', seed: 'round 2 draw' },
    fiveKMeters: 20,
    firstRoundNumber: 326,
    accentColor: '#a855f7',
    hiddenBoardTabs: ['rules', 'map'],
    season: 4,
    discordServer: 'CG',
    discordThreadUrl: 'https://discord.com/channels/1/2/3',
    rules: { mode: 'gdoc', markdown: '# Rules\n\n1. Be nice.', gdocUrl: 'https://docs.google.com/document/d/x' },
    botLink: { guildId: 'guild-1', gameId: 'g1', seasonId: 's1', threadId: 'thread-1', guildName: 'A server', gameTitle: 'A game', seasonNumber: 3 },
    published: {
      slug: 'maximal-season',
      lastUpdated: 1780596100000,
      status: 'live',
      includeImages: true,
      contentHash: 'h1',
      salt: 'c2FsdA',
      live: { keyId: 'key1', expiresAt: '2027-02-01T00:00:00.000Z', seasonId: 's1', saltTag: 'tag' },
    },
  };
}

const FILE_REGISTRY: HostPlayer[] = [
  { id: 'p1', username: 'player-b', nickname: 'Player B', aliases: ['player-b-old'], discordUserId: '100000000000000001' },
  { id: 'p2', nickname: 'Player C' },
  { id: 'p3', username: 'player-d' },
  { id: 'p-unreferenced', nickname: 'Nobody' },
];

function randomContext(api: GoldenApi, index: number): HostConfig {
  const rng = seeded(0xf11e0000 + index);
  const players = PLAYER_IDS.slice(0, int(rng, 1, 6));
  const scoring = settingsFor(api, rng, pick(rng, [undefined, 'individual', 'all'] as const));
  const center = coordOf(rng);
  const s = (): string => pick(rng, STRINGS);
  const bot = (m: ParsedThreadMessage): ParsedThreadMessage =>
    chance(rng, 0.3)
      ? {
          ...m,
          source: 'bot',
          body: `with <@100000000000000001> and <@!100000000000000002> ${s()}`,
          entries: m.entries.map((e) => ({ ...e, sourceLine: `<@100000000000000002> ${e.sourceLine}` })),
        }
      : m;
  const ctx: HostConfig = {
    id: `ctx-${index}`,
    name: s(),
    generation: {
      area: pick(rng, ['world', 'land', 'custom']),
      countryCodes: [],
      customGeoJson: '',
      customGeoJsonName: s(),
      targetMode: 'point',
      targetCount: int(rng, 1, 3),
      minSeparationKm: int(rng, 0, 900),
    } as HostConfig['generation'],
    message: { template: s(), targetLine: s(), coordPrecision: int(rng, 3, 7) },
    scoring,
  };
  if (chance(rng, 0.7))
    ctx.threadMessages = messagesFor(rng, { players, count: int(rng, 0, 5), center, reviewIds: reviewIdsOf(scoring), pairs: false }).map(bot);
  if (chance(rng, 0.7)) ctx.teams = teamsFor(rng, players);
  if (chance(rng, 0.5)) ctx.targets = [{ input: `${center.lat}, ${center.lng}`, lineEndInput: chance(rng, 0.5) ? s() : '' }];
  if (chance(rng, 0.4)) ctx.targetMode = pick(rng, ['point', 'line', 'circle'] as const);
  if (chance(rng, 0.4)) ctx.circleRadius = int(rng, 0, 3000);
  if (chance(rng, 0.3)) ctx.exportFormat = { header: s(), row: s() };
  if (chance(rng, 0.3)) ctx.submissionNameKind = pick(rng, ['username', 'nickname'] as const);
  if (chance(rng, 0.3)) ctx.lockRoster = chance(rng, 0.5);
  if (chance(rng, 0.4))
    ctx.pings = { ...(chance(rng, 0.5) ? { defaultOptIn: chance(rng, 0.5) } : {}), ...(chance(rng, 0.5) ? { overrides: { p0: chance(rng, 0.5) } } : {}) };
  if (chance(rng, 0.5)) ctx.format = { mode: pick(rng, ['standard', 'gauntlet', 'swiss'] as const), ...(chance(rng, 0.5) ? { window: int(rng, 1, 4) } : {}) };
  if (chance(rng, 0.3)) ctx.roundDefaults = chance(rng, 0.5) ? {} : { durationHours: int(rng, 1, 72) };
  if (chance(rng, 0.3)) ctx.firstRoundNumber = pick(rng, [0, 1, 2, 326, 2.5]);
  if (chance(rng, 0.5)) {
    ctx.rounds = Array.from({ length: int(rng, 1, 3) }, (_, j) => ({
      id: `r${j}`,
      index: j + 1,
      status: chance(rng, 0.6) ? ('locked' as const) : ('active' as const),
      snapshot: {
        generation: ctx.generation,
        targets: [{ input: s(), lineEndInput: '' }],
        targetMode: 'point' as const,
        circleRadius: 500,
        scoring,
        threadMessages: messagesFor(rng, { players, count: int(rng, 0, 4), center, reviewIds: [], pairs: false }).map(bot),
        teams: ctx.teams ?? [],
      },
      ...(chance(rng, 0.5) ? { outcome: { rows: [] as HostLeaderboardRow[], eliminated: [], summary: s() } } : {}),
    }));
    ctx.currentRoundId = chance(rng, 0.5) ? 'r0' : undefined;
    if (ctx.currentRoundId === undefined) delete ctx.currentRoundId;
  }
  if (chance(rng, 0.2)) ctx.fairDraw = { enabled: chance(rng, 0.5), drawTimeUtc: '2026-07-05T18:00:00Z', seed: s() };
  if (chance(rng, 0.2))
    ctx.botLink = { guildId: 'guild-1', gameId: 'g1', seasonId: 's1', threadId: 'thread-1', guildName: s(), gameTitle: s(), seasonNumber: int(rng, 1, 5) };
  if (chance(rng, 0.3)) ctx.accentColor = pick(rng, ['#22c55e', '#ABCDEF', 'red', '']);
  if (chance(rng, 0.3)) ctx.hiddenBoardTabs = pick(rng, [[], ['map'], ['rules', 'seeds']]);
  if (chance(rng, 0.3)) ctx.fiveKMeters = pick(rng, [20, 100, 5000, 1]);
  if (chance(rng, 0.3)) ctx.season = int(rng, 0, 9);
  if (chance(rng, 0.3)) ctx.discordServer = pick(rng, ['CG', '']);
  if (chance(rng, 0.3)) ctx.discordThreadUrl = s();
  if (chance(rng, 0.3))
    ctx.rules = pick(rng, [{ mode: 'markdown' as const, markdown: s() }, { mode: 'gdoc' as const, gdocUrl: s() }, { mode: 'markdown' as const }]);
  if (chance(rng, 0.3))
    ctx.published = {
      slug: s(),
      lastUpdated: 1780596100000,
      ...(chance(rng, 0.5) ? { salt: 'c2FsdA' } : {}),
      ...(chance(rng, 0.5) ? { status: 'final' as const } : {}),
    };
  return ctx;
}

/** Hand-edited and older files: what an import makes of them. */
function editedFiles(base: string): string[] {
  return [
    base,
    base.replace(/^pings:\n(?: .*\n)*/m, ''),
    base.replace(/^published:/m, 'fiveKMeters: 100\npublished:'),
    base.replace(/^published:/m, 'fiveKMeters: "lots"\npublished:'),
    base.replace(/^published:/m, 'fiveKMeters: "30"\npublished:'),
    base.replace(/^published:/m, 'firstRoundNumber: 2.7\npublished:'),
    base.replace(/^published:/m, 'firstRoundNumber: 1\npublished:'),
    base.replace(/^published:/m, 'accentColor: "#ABCDEF"\npublished:'),
    base.replace(/^published:/m, 'accentColor: "teal"\npublished:'),
    base.replace(/^published:/m, 'hiddenBoardTabs:\n  - 5\n  - "map"\npublished:'),
    base.replace(/^published:/m, 'rules:\n  mode: "pdf"\npublished:'),
    base.replace(/^published:/m, 'botLink: []\npublished:'),
    base.replace(/^published:/m, 'season: "4"\npublished:'),
    base.replace(/^published:.*$/m, 'published:\n  salt: "c2FsdA"\n  slug: "old-board"'),
    base.replace(/^published:.*$/m, 'published:\n  lastUpdated: 5'),
    base.replace(/^generators:.*$/m, 'generators: []'),
    base.replace(/^roundDefaults:.*$/m, 'roundDefaults: {}'),
    base.replace(/^submissionNameKind:.*$/m, 'submissionNameKind: "handle"'),
    `# a comment\n\n${base}\n\n# trailing`,
    base.replace(/^context:.*$/m, 'context: 5'),
    base.replace(/^scoring:/m, 'scoringX:'),
    'not: a context',
    '',
    'context: "x"\ngeneration: null\nscoring:\n  scorer: "closest"',
  ];
}

const STRUCTURES: unknown[] = [
  { a: 1, b: 'hello', c: true, d: null },
  { nested: { x: 1, y: { z: 'deep' } }, list: [1, 2, 3], strings: STRINGS, empty: [], emptyObj: {} },
  {
    items: [
      { k: 1, v: 'one' },
      { k: 2, v: 'two', sub: [{ deep: true }, [1, [2, []]]] },
    ],
  },
  { n: -0.000123, big: 1e21, neg: -5, frac: 0.1 + 0.2, str: '1e3', d: '-0' },
  Object.fromEntries(STRINGS.map((s, i) => [`k${i}`, s])),
];

function contextFileCases(api: GoldenApi) {
  const contexts: [HostConfig, readonly HostPlayer[]][] = [
    [maximalContext(), FILE_REGISTRY],
    [maximalContext(), []],
    [
      {
        id: 'min',
        name: 'Bare',
        generation: { area: 'world' } as HostConfig['generation'],
        message: { template: '', targetLine: '', coordPrecision: 5 },
        scoring: { scorer: 'closest', dedupe: 'last', formula: { terms: [] } },
      },
      [],
    ],
    ...Array.from({ length: 40 }, (_, i) => [randomContext(api, i), FILE_REGISTRY] as [HostConfig, HostPlayer[]]),
  ];
  const files = contexts.map(([ctx, registry]) => {
    const y1 = api.contextToYaml(ctx, registry);
    const back = api.contextFromYaml(y1);
    const players = api.contextPlayersFromYaml(y1);
    const y2 = back ? api.contextToYaml({ ...back, id: ctx.id }, players) : null;
    return { y1, back, players, roundTrip: y2 === y1 };
  });
  const edited = editedFiles(files[0].y1).map((text) => [api.contextFromYaml(text), api.contextPlayersFromYaml(text)]);
  const structures = STRUCTURES.map((v) => {
    const text = api.toYaml(v);
    return [text, attempt(() => api.fromYaml(text))];
  });
  return { files, edited, structures };
}

// ─── Running everything ──────────────────────────────────────────────────────────────────────

/** Every pinned digest, by name. */
export function goldenDigests(api: GoldenApi, hooks: GoldenHooks): Record<string, string> {
  const out: Record<string, string> = {};
  for (let start = 0; start < LEADERBOARD_CASES; start += LEADERBOARD_BATCH) {
    const batch = Array.from({ length: LEADERBOARD_BATCH }, (_, i) => leaderboardCase(api, hooks, start + i));
    out[`leaderboard ${start}-${start + LEADERBOARD_BATCH - 1}`] = digest(batch);
  }
  for (let start = 0; start < COMPETITION_CASES; start += COMPETITION_BATCH) {
    const batch = Array.from({ length: COMPETITION_BATCH }, (_, i) => competitionCase(api, hooks, start + i));
    out[`competition ${start}-${start + COMPETITION_BATCH - 1}`] = digest(batch);
  }
  out.ranking = digest(rankingCases(api));
  const ex = explanationCases(api);
  out['explanation terms'] = digest(ex.termText);
  out['explanation equations'] = digest(ex.equations);
  out['explanation formats'] = digest([ex.formatText, ex.tables, ex.tieTexts]);
  out['explanation fine print'] = digest(ex.fine);
  out['explanation numbers'] = digest(ex.small);
  out.names = digest(nameCases(api));
  return out;
}

/** The context-file digests, by name. */
export function contextFileDigests(api: GoldenApi): Record<string, string> {
  const { files, edited, structures } = contextFileCases(api);
  const out: Record<string, string> = {};
  out['maximal, with registry'] = digest(files[0].y1);
  out['maximal, no registry'] = digest(files[1].y1);
  out.minimal = digest(files[2].y1);
  for (let start = 3; start < files.length; start += 10) {
    out[`random ${start - 3}-${Math.min(files.length, start + 10) - 4}`] = digest(files.slice(start, start + 10).map((f) => f.y1));
  }
  out.imports = digest(files.map((f) => [f.back, f.players]));
  out['hand-edited files'] = digest(edited);
  out.structures = digest(structures);
  return out;
}

/** What the corpus exercises, so a degenerate corpus shows up (counted on whichever API runs it). */
export function goldenCoverage(api: GoldenApi, hooks: GoldenHooks): Record<string, number> {
  const c: Record<string, number> = {
    leaderboards: 0,
    rows: 0,
    warnings: 0,
    landRead: 0,
    reviewTerms: 0,
    rulings: 0,
    manualTies: 0,
    competitions: 0,
    eliminations: 0,
    matches: 0,
    errors: 0,
    roundTrips: 0,
    contextFiles: 0,
  };
  for (let i = 0; i < LEADERBOARD_CASES; i++) {
    const { result, meta } = leaderboardCase(api, hooks, i);
    c.leaderboards++;
    if ('error' in (result as object)) {
      c.errors++;
      continue;
    }
    const r = result as { rows: HostLeaderboardRow[]; warnings: string[] };
    c.rows += r.rows.length;
    c.warnings += r.warnings.length;
    if (meta.usesLand && meta.land && r.rows.length > 0) c.landRead++;
    if (meta.review > 0 && r.rows.length > 1) c.reviewTerms++;
    c.rulings += r.rows.filter((row) => row.scoredAt).length;
    c.manualTies += r.rows.filter((row) => row.scoreAs?.tiedWith?.length).length;
  }
  for (let i = 0; i < COMPETITION_CASES; i++) {
    const { steps } = competitionCase(api, hooks, i);
    c.competitions++;
    for (const s of steps as { outcome: { eliminated?: string[]; matches?: unknown[]; error?: string } }[]) {
      if (s.outcome.error) c.errors++;
      c.eliminations += s.outcome.eliminated?.length ?? 0;
      c.matches += s.outcome.matches?.length ?? 0;
    }
  }
  const { files } = contextFileCases(api);
  c.contextFiles = files.length;
  c.roundTrips = files.filter((f) => f.roundTrip).length;
  return c;
}
