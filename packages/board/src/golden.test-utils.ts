// The golden cases: a seeded, synthetic corpus of competitions, the boards baked from them, the
// live round folded over them, their replays, breakdowns and links, and what the equivalence
// tests pin about them. The pinned digests in board.golden.test.ts are these same cases' recorded
// outputs, with the land check, the analysisLinks flag and the origin set by the `hooks` below. So
// a passing test says: the same inputs give the same boards, folds, replays, breakdowns and links
// as the recording, case for case.
//
// A digest is SHA-256 over the JSON of everything a batch of cases produced (non-finite numbers,
// -0, undefined, Maps and Sets spelled out), written with the letters a-p for the hex digits 0-f.
//
// This file imports types only (and node:crypto), so a harness can run it against a reference
// implementation.

import { createHash } from 'node:crypto';
import type * as Geo from '@tpg-kit/geo';
import type { ParsedThreadMessage, SubmissionEntry } from '@tpg-kit/import';
import type * as Scoring from '@tpg-kit/scoring';
import type {
  CompetitionFormat,
  ContextRules,
  Formula,
  HostPlayer,
  HostRound,
  HostTeam,
  ManualElimination,
  RoundSnapshot,
  ScoreCondition,
  ScoreTerm,
  ScoringSettings,
  TieSettings,
} from '@tpg-kit/scoring';
import type { GenerationSettings } from '@tpg-kit/targets';
import type * as Board from './index';
import type { LeaderboardSnapshot, LiveFeed, LivePost, LiveTarget, PublicIds, SnapshotRound } from './index';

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

/** The package's index (plus the engine calls that build the corpus), or a reference implementation in the same shape. */
export type GoldenApi = Pick<
  typeof Board,
  | 'buildSnapshot'
  | 'snapshotToKML'
  | 'roundTargetsKML'
  | 'hasComplexTargets'
  | 'rowKey'
  | 'colorMapOf'
  | 'handGivenIn'
  | 'publishedScoring'
  | 'scoringIdentity'
  | 'resolveSnapshotRules'
  | 'isTargetOnly'
  | 'competitorColor'
  | 'LEADERBOARD_PALETTE'
  | 'LEADERBOARD_SCHEMA_VERSION'
  | 'bakePublicIds'
  | 'toPublicInputs'
  | 'assertNoDiscordIds'
  | 'livePlayerId'
  | 'foldLiveRound'
  | 'isDistanceOnly'
  | 'scoreSandbox'
  | 'sandboxDistance'
  | 'placeAtDistance'
  | 'bearingOf'
  | 'sandboxRoundOf'
  | 'entriesFromRound'
  | 'exampleEntries'
  | 'nextExampleName'
  | 'roundBreakdowns'
  | 'breakdownFor'
  | 'seasonBreakdown'
  | 'termColors'
  | 'explainSandboxRow'
  | 'rulesForRound'
  | 'analyseRoundUrl'
  | 'openRoundUrl'
  | 'predictRoundUrl'
  | 'coverageMatchupUrl'
  | 'canPredict'
  | 'discordAppUrl'
  | 'memberNames'
  | 'roundField'
  | 'rosterText'
  | 'romanize'
  | 'searchKey'
  | 'compareNames'
  | 'nameMatches'
  | 'BOARD_TABS'
  | 'boardTabLabel'
  | 'parseBoardPath'
  | 'boardPageTitle'
  | 'boardPageDescription'
  | 'encodePoolSeeds'
  | 'decodePoolSeeds'
  | 'poolGenerationOf'
  | 'POOL_SEED_COUNT'
  | 'BOT_DECISION'
  | 'targetsFromBot'
  | 'latestRound'
  | 'fieldStandings'
  | 'isGauntlet'
  | 'survivalLabel'
  | 'liveRoundOrdinal'
  | 'gauntletLive'
  | 'survivalOf'
  | 'ladderPlaces'
  | 'SURVIVAL_LABEL'
  | 'TARGET_ONLY_NOTE'
> &
  Pick<typeof Scoring, 'computeRoundOutcome' | 'competitorKey' | 'FORMULA_PRESETS'> &
  Pick<typeof Geo, 'getDestination'>;

export type LandCheck = (lat: number, lng: number) => boolean;

/** Where a generated link goes: Analysis or the classic pages, and the site it starts on. */
export interface LinkChoice {
  analysisLinks: boolean;
  origin: string;
}

/**
 * How a case hands the app's inputs over. The package takes them as the extra argument that
 * these return; an implementation that reads them from elsewhere (a settings store, a flag
 * registry, window.location) gets them through hooks that set its stubs and return undefined.
 */
export interface GoldenHooks {
  /** The land check for the call that follows (undefined: none passed). */
  land(check: LandCheck | undefined): unknown;
  /** The analysisLinks choice and the origin for the link call that follows. */
  links(choice: LinkChoice): unknown;
}

// The API's calls, with the extra argument the hooks return. An implementation that reads its
// inputs elsewhere ignores it.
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
const failed = (v: unknown): v is { error: string } => !!v && typeof v === 'object' && 'error' in v;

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
const coordOf = (rng: Rng): { lat: number; lng: number } => ({ lat: round5(rng() * 140 - 70), lng: round5(rng() * 360 - 180) });
/** A coordinate near another (within about `deg` degrees). */
const near = (rng: Rng, c: { lat: number; lng: number }, deg = 2): { lat: number; lng: number } => ({
  lat: round5(Math.max(-89, Math.min(89, c.lat + (rng() - 0.5) * deg))),
  lng: round5(c.lng + (rng() - 0.5) * deg),
});

// ─── Synthetic players ───────────────────────────────────────────────────────────────────────

/** A Discord-length id (an allowlisted synthetic one), as a numeric username. */
export const NUMERIC_NAME = '100000000000000006';
const BASE_IDS = ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9'];
/** Players an older TPG bot minted, whose ids spell out the account (`p-d-<digits>`). */
const BOT_IDS = ['p-d-41', 'p-d-7'];
const NAMES: Record<string, string> = Object.fromEntries([...BASE_IDS, ...BOT_IDS].map((id, i) => [id, `player-${'abcdefghijkl'[i]}`]));
/** p9 is known only by a numeric username, as some registries have them. */
export const nameOf = (id: string): string => (id === 'p9' ? NUMERIC_NAME : (NAMES[id] ?? id));

/** The registry public ids are worked out from: an account on every third player, the bot players by their ids. */
export const REGISTRY: HostPlayer[] = [
  ...BASE_IDS.map(
    (id, i): HostPlayer => ({
      id,
      ...(id === 'p9' ? { username: NUMERIC_NAME } : { username: `${NAMES[id]}_name`, nickname: NAMES[id] }),
      ...(i % 3 === 0 ? { discordUserId: `acct-${i}` } : {}),
    }),
  ),
  ...BOT_IDS.map((id): HostPlayer => ({ id, username: NAMES[id] })),
];

/** A board's salt: 32 bytes, base64url (fixed, so the public ids are). */
export const SALTS = ['AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8', '_-_-zzyyxxwwvvuuttssrrqqppoonnmmllkkjjiihhg'];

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
  const left = pick(rng, ['distance', 'distance', 'rank', 'count', 'lat', 'lng', 'isLand', 'isLand'] as const);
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
  'lerp(5000, 0, min(1, distance / 2000))',
  'and(isLand, rank <= 3) * 250 + or(lat > 0, lng > 0)',
  'if(distance < 0.1, 5000, 0) + not(isLand) * 3',
  'pow(count - rank + 1, 2)',
];

function term(rng: Rng, id: string): ScoreTerm {
  const kind = pick(rng, ['distance', 'distance', 'rank', 'rankValue', 'meters', 'constant', 'when', 'custom', 'custom', 'review', 'review'] as const);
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
    case 'meters':
      return { ...base, kind };
    case 'constant':
      return { ...base, kind, value: pick(rng, [10, -250, 1000, 0.5]) };
    case 'when': {
      const branches = Array.from({ length: int(rng, 1, 3) }, (_, i) => ({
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

function formulaFor(api: GoldenApi, rng: Rng): Formula {
  if (chance(rng, 0.15)) return structuredClone(pick(rng, api.FORMULA_PRESETS).formula);
  if (chance(rng, 0.03)) return { terms: [] };
  return { terms: Array.from({ length: int(rng, 1, 4) }, (_, i) => term(rng, `t${i}`)) };
}

function ties(rng: Rng): TieSettings | undefined {
  if (chance(rng, 0.35)) return undefined;
  return { mode: pick(rng, ['standard', 'dense', 'none'] as const), tolerance: pick(rng, [0, 0, 0.5, 50, 1]), unit: pick(rng, UNITS) };
}

function settingsFor(api: GoldenApi, rng: Rng, teamMode: ScoringSettings['teamMode']): ScoringSettings {
  const t = ties(rng);
  const lowerWins = rng();
  return {
    scorer: pick(rng, ['closest', 'closest', 'closest', 'furthest', 'midpoint'] as const),
    dedupe: pick(rng, ['last', 'first', 'best', 'worst'] as const),
    formula: formulaFor(api, rng),
    ...(t ? { ties: t } : {}),
    ...(teamMode ? { teamMode } : {}),
    ...(lowerWins < 0.15 ? { lowerWins: true } : lowerWins < 0.25 ? { lowerWins: false } : {}),
  };
}

const reviewIdsOf = (s: ScoringSettings): string[] => (s.formula?.terms ?? []).filter((t) => t.kind === 'review').map((t) => t.id);
export const usesLand = (s: { formula?: Formula }): boolean => JSON.stringify(s.formula ?? {}).includes('isLand');

// ─── Rounds and competitions ─────────────────────────────────────────────────────────────────

/** A thread: submissions around a centre, with images, bonuses, immunity and "score as" spots. */
function messagesFor(
  rng: Rng,
  players: string[],
  count: number,
  center: { lat: number; lng: number },
  reviewIds: string[],
  pairs: boolean,
  roundId: string,
): ParsedThreadMessage[] {
  const out: ParsedThreadMessage[] = [];
  for (let i = 0; i < count; i++) {
    const author = pick(rng, players);
    const entry = (id: string, viaMention: boolean): SubmissionEntry => {
      const coord = chance(rng, 0.9) ? near(rng, center, pick(rng, [0.001, 0.02, 0.5, 4, 30])) : coordOf(rng);
      return { playerId: id, player: observedName(rng, id), coord, sourceLine: `${coord.lat}, ${coord.lng}`, viaMention };
    };
    const entries: SubmissionEntry[] = [entry(author, false)];
    if (pairs || chance(rng, 0.15)) entries.push(entry(pick(rng, players), pairs || chance(rng, 0.6)));
    const image = rng();
    const message: ParsedThreadMessage = {
      id: `${roundId}-m${i}`,
      username: nameOf(author),
      timestamp: '',
      body: '',
      imageUrls: image < 0.25 ? [`https://example.invalid/img/${roundId}-${i}.png`] : [],
      hasImageIndicator: image < 0.85,
      fingerprint: `${roundId}-fp-${i}`,
      entries,
      excluded: chance(rng, 0.05),
      reviewed: chance(rng, 0.7),
      ...(chance(rng, 0.3) ? { source: pick(rng, ['bot', 'thread', 'csv'] as const) } : {}),
    };
    if (reviewIds.length > 0 && chance(rng, 0.4)) {
      message.bonuses = Object.fromEntries(reviewIds.filter(() => chance(rng, 0.7)).map((id) => [id, pick(rng, [1, 2, -150, 0.5, 300])]));
    }
    if (chance(rng, 0.1)) message.immune = true;
    out.push(message);
  }
  for (const message of out) {
    for (const e of message.entries) {
      if (chance(rng, 0.06)) e.scoreAs = { kind: 'spot', coord: near(rng, center, 1), ...(chance(rng, 0.5) ? { note: 'summit rule' } : {}) };
      else if (chance(rng, 0.04))
        e.scoreAs = { kind: 'link', fingerprint: pick(rng, out).fingerprint, entry: 0, ...(chance(rng, 0.3) ? { note: 'same spot' } : {}) };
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
    teams.push({ id: `team-${teams.length}`, ...(chance(rng, 0.5) ? { name: `crew ${teams.length}` } : {}), memberIds: shuffled.slice(i, i + size) });
    i += size;
  }
  return teams;
}

function formatFor(api: GoldenApi, rng: Rng, players: string[]): CompetitionFormat {
  const r = rng();
  if (r < 0.35) return { mode: 'standard' };
  if (r < 0.85) {
    const percent = chance(rng, 0.3);
    const basis = pick(rng, [undefined, 'round', 'round', 'rollingAvg', 'rollingSum'] as const);
    return {
      mode: 'gauntlet',
      ...(percent
        ? { eliminateMode: 'percent' as const, eliminatePercent: pick(rng, [10, 25, 50]) }
        : { eliminateMode: 'count' as const, eliminateCount: int(rng, 1, 2) }),
      ...(basis ? { basis } : {}),
      ...(basis && basis !== 'round' ? { window: int(rng, 1, 3) } : {}),
    };
  }
  if (r < 0.92) return { mode: 'tournament', seeds: shuffle(rng, players).map((id) => api.competitorKey([id])) };
  if (r < 0.97) return { mode: 'swiss' };
  return { mode: 'group' };
}

/** A round's targets, as a host stores them. */
function roundSnapshot(rng: Rng, settings: ScoringSettings, teams: HostTeam[], players: string[], roundId: string): RoundSnapshot {
  const center = coordOf(rng);
  const mode = pick(rng, ['point', 'point', 'point', 'line', 'circle'] as const);
  const second = near(rng, center, 6);
  const end = near(rng, center, 20);
  const snapshot: RoundSnapshot = {
    generation: { area: 'world', countryCodes: [], targetMode: mode, targetCount: 1, minSeparationKm: 0 } as unknown as GenerationSettings,
    targets: [
      { input: `${center.lat}, ${center.lng}`, lineEndInput: mode === 'line' ? `${end.lat}, ${end.lng}` : '' },
      ...(chance(rng, 0.2) ? [{ input: `${second.lat}, ${second.lng}`, lineEndInput: mode === 'line' ? `${center.lat}, ${center.lng}` : '' }] : []),
      ...(chance(rng, 0.05) ? [{ input: 'not a coordinate', lineEndInput: '' }] : []),
    ],
    targetMode: mode,
    circleRadius: pick(rng, [100, 500, 1500]),
    scoring: settings,
    threadMessages: messagesFor(
      rng,
      players.filter(() => chance(rng, 0.85)).concat(players[0]),
      int(rng, 0, 12),
      center,
      reviewIdsOf(settings),
      settings.scorer === 'midpoint',
      roundId,
    ),
    teams,
  };
  if (chance(rng, 0.15)) {
    snapshot.fairDraw = {
      enabled: true,
      drawTimeUtc: '2030-01-01T00:00',
      seed: roundId,
      committed: {
        code: `code-${roundId}`,
        specHash: `hash-${roundId}`,
        url: `https://example.invalid/verify?c=code-${roundId}`,
        roundNumber: 1,
        roundCount: 1,
        drawTimeUtc: '2030-01-01T00:00:00.000Z',
        algo: 'tpg-gen.v1',
      },
      ...(chance(rng, 0.7)
        ? { result: { round: 1, roundCount: 1, beaconRandomness: 'ff', derivedSeed: 'ee', matchingRelays: ['relay-a'], generatedAt: 1 } }
        : {}),
    } as RoundSnapshot['fairDraw'];
  }
  return snapshot;
}

export interface Competition {
  index: number;
  title: string;
  format: CompetitionFormat;
  teams: HostTeam[];
  players: string[];
  /** The rules in force now. */
  settings: ScoringSettings;
  /** The scored rounds. */
  rounds: HostRound[];
  /** The round in play: scored as the host's tool scores it, on the bot. */
  inPlay: HostRound;
  land: LandCheck | undefined;
  landName: string;
  bots: boolean;
}

/** A competition, scored round by round against the ones before it, as the host's tool does. */
export function competition(api: GoldenApi, hooks: GoldenHooks, index: number): Competition {
  const rng = seeded(0xb0a20000 + index);
  const bots = chance(rng, 0.3);
  const players = [...BASE_IDS.slice(0, int(rng, 3, BASE_IDS.length)), ...(bots ? BOT_IDS : [])];
  const teamMode = pick(rng, [undefined, 'individual', 'individual', 'individual', 'all', 'any'] as const);
  const teams =
    teamMode === 'all' || teamMode === 'any' || chance(rng, 0.2) ? teamsFor(rng, players) : players.map((id, i) => ({ id: `solo-${i}`, memberIds: [id] }));
  const format = formatFor(api, rng, players);
  const settings = settingsFor(api, rng, teamMode);
  const older = chance(rng, 0.3) ? settingsFor(api, rng, teamMode) : settings;
  const olderRounds = chance(rng, 0.5) ? 1 : 2;
  const landName = pick(rng, ['default', 'stripes', 'north', 'east', 'none'] as const);
  const land = landName === 'default' ? undefined : LAND_CHECKS[landName];
  const firstIndex = chance(rng, 0.2) ? 326 : 1;
  const rounds: HostRound[] = [];
  const roundCount = int(rng, 1, 4);
  const play = (j: number, botRoundId?: string): HostRound => {
    const roundId = `c${index}r${j}`;
    const snapshot = roundSnapshot(rng, j < olderRounds ? older : settings, teams, players, roundId);
    const prior = rounds.filter((r) => r.status === 'locked');
    const manual: ManualElimination[] =
      format.mode === 'gauntlet' && chance(rng, 0.25)
        ? [{ key: api.competitorKey([pick(rng, players)]), ...(chance(rng, 0.5) ? { reason: 'no submission' } : {}) }]
        : [];
    const outcome = attempt(() => call<HostRound['outcome']>(api.computeRoundOutcome, snapshot, prior, format, teams, nameOf, manual, hooks.land(land)));
    const bot = botRoundId ?? (chance(rng, 0.3) ? `bot-${roundId}` : undefined);
    return {
      id: roundId,
      index: firstIndex + j,
      ...(chance(rng, 0.3) ? { name: pick(rng, ['Opening', 'Round of the deep', `Round ${firstIndex + j}`]) } : {}),
      status: 'locked',
      snapshot,
      ...(outcome && !failed(outcome) ? { outcome } : {}),
      ...(manual.length ? { manualEliminations: manual } : {}),
      ...(bot ? { botRoundId: bot } : {}),
    };
  };
  for (let j = 0; j < roundCount; j++) rounds.push(play(j));
  const inPlay = play(roundCount, `bot-live-${index}`);
  return { index, title: `Cup ${index}`, format, teams, players, settings, rounds, inPlay, land, landName, bots };
}

const generatedAt = (c: Competition): number => 1000 + c.index;

/** The arguments a publish passes, one of several kinds of board. */
function snapshotArgs(c: Competition, kind: 'plain' | 'full' | 'final', rng: Rng): Parameters<GoldenApi['buildSnapshot']>[0] {
  const base = {
    title: c.title,
    rounds: c.rounds,
    format: c.format,
    teams: c.teams,
    nameOf,
    scorer: c.settings.scorer,
    lowerWins: !!c.settings.lowerWins,
    status: kind === 'final' ? ('final' as const) : ('live' as const),
    includeImages: false,
    generatedAt: generatedAt(c),
    scoring: c.settings,
  };
  if (kind === 'plain') return base;
  const rules: (ContextRules | undefined)[] = [
    undefined,
    { mode: 'markdown', markdown: '  # Rules\nBe kind.  ' },
    { mode: 'markdown', markdown: '   ' },
    { mode: 'gdoc', gdocUrl: 'https://docs.google.com/document/d/example-doc/edit' },
    { mode: 'gdoc', gdocUrl: 'https://example.invalid/doc' },
  ];
  return {
    ...base,
    includeImages: chance(rng, 0.5),
    ...(chance(rng, 0.5) ? { liveRoundIndex: c.rounds[c.rounds.length - 1].index } : {}),
    ...(chance(rng, 0.5) ? { season: int(rng, 1, 9) } : {}),
    ...(chance(rng, 0.5) ? { discordServer: pick(rng, ['TEST', '  TEST  ', '']) } : {}),
    ...(chance(rng, 0.4) ? { discordThreadUrl: pick(rng, ['https://discord.com/channels/1/2', '  ']) } : {}),
    rules: pick(rng, rules),
    ...(chance(rng, 0.5) ? { accent: pick(rng, ['#22c55e', '#ABCDEF', 'green', '#abc']) } : {}),
    ...(chance(rng, 0.4) ? { hiddenTabs: pick(rng, [['scoring'], ['rules'], ['map', 'h2h'], []]) } : {}),
    ...(chance(rng, 0.4) ? { fiveKMeters: pick(rng, [50, 100, 5000, -3, 1e9]) } : {}),
    ...(chance(rng, 0.3) ? { upcoming: { drawTimeUtc: '2030-01-01T00:00:00.000Z', ...(chance(rng, 0.5) ? { code: 'code-next' } : {}) } } : {}),
    ...(chance(rng, 0.3) ? { poolSeeds: [10.1234, 20.5678, -5.4321, 100.9876] } : {}),
    ...(chance(rng, 0.6)
      ? { locateTarget: (coord: { lat: number; lng: number }) => (coord.lat > 0 ? 'North' : coord.lng > 0 ? undefined : 'South-west') }
      : {}),
  };
}

/** The bake a publish with the live round on makes: held back, public ids worked out first. */
async function liveArgs(api: GoldenApi, c: Competition, rng: Rng, salt: string): Promise<{ args: Parameters<GoldenApi['buildSnapshot']>[0]; ids: PublicIds }> {
  const ids = await api.bakePublicIds(REGISTRY, [...c.rounds, c.inPlay], c.teams, c.format, salt);
  const hidden = chance(rng, 0.25);
  return {
    ids,
    args: {
      ...snapshotArgs(c, 'plain', rng),
      publicIds: ids,
      liveFeed: true,
      inPlay: c.inPlay,
      ...(chance(rng, 0.8) ? { heldRound: c.inPlay } : {}),
      ...(hidden ? { hiddenTabs: ['scoring'] } : {}),
    },
  };
}

// ─── The live round's feed ───────────────────────────────────────────────────────────────────

const minute = (i: number): string => new Date(Date.UTC(2030, 0, 1, 12, i)).toISOString();

function liveTargetsOf(round: HostRound): LiveTarget[] {
  const snap = round.snapshot;
  const parse = (s: string) => {
    const [lat, lng] = s.split(',').map(Number);
    return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lon: lng } : null;
  };
  const out: LiveTarget[] = [];
  for (const t of snap.targets) {
    const at = parse(t.input);
    if (!at) continue;
    const end = t.lineEndInput ? parse(t.lineEndInput) : null;
    if (snap.targetMode === 'line' && end) out.push({ type: 'line', path: [at, end] });
    else if (snap.targetMode === 'circle') out.push({ type: 'point', at, ext: { shape: 'circle', radiusKm: snap.circleRadius } });
    else out.push({ type: 'point', at });
  }
  return out;
}

/** The round in play as the Worker hands it over: posts with board ids, typed names, waiting, late. */
function feedOf(rng: Rng, round: HostRound, ids: PublicIds | undefined, variant: number): LiveFeed {
  const posts: LivePost[] = [];
  round.snapshot.threadMessages.forEach((m, i) => {
    m.entries.forEach((e, j) => {
      const typed = chance(rng, 0.1);
      posts.push({
        id: `${m.id}#${j}`,
        player: typed ? null : (ids?.live.get(e.playerId) ?? e.playerId),
        name: typed ? e.player.toLowerCase() : e.player,
        lat: e.coord.lat,
        lon: e.coord.lng,
        at: minute(m.entries.length > 1 && j > 0 ? i : i + (chance(rng, 0.1) ? 30 : 0)),
        verified: chance(rng, 0.75),
        late: chance(rng, 0.1),
      });
    });
  });
  if (chance(rng, 0.3)) posts.push({ id: 'newcomer', player: null, name: 'Newcomer Nine', lat: 1, lon: 2, at: minute(5), verified: true, late: false });
  const id = round.botRoundId ?? 'bot-none';
  const targets = liveTargetsOf(round);
  switch (variant) {
    case 0:
      return { asOf: 1, round: { id, title: round.name ?? '', status: 'open', closesAt: null, targets, posts } };
    case 1:
      return { asOf: 1, round: { id: 'bot-next', title: 'Next one', status: 'open', closesAt: null, targets, posts } };
    case 2:
      return { asOf: 1, round: { id, title: 'Round', status: 'closed', closesAt: minute(59), targets: [], posts } };
    case 3:
      return { asOf: 1, round: { id, title: '', status: 'open', closesAt: null, targets, posts: [] } };
    case 4:
      return { asOf: 1, round: null, paused: 'bot' };
    default:
      return { asOf: 1, round: null };
  }
}

// ─── The cases ───────────────────────────────────────────────────────────────────────────────

export const COMPETITION_CASES = 200;
const BATCH = 10;

const ENVS = [
  { furthest: false, lowerWins: false, fieldSize: 6, exampleKm: 340 },
  { furthest: true, lowerWins: true, fieldSize: 1, exampleKm: 0.05 },
];

/** What the coverage counts say ran: the same counts here mean the same paths ran there. */
export interface GoldenCoverage {
  [key: string]: number;
}

/** Everything one competition gives, by section. */
async function competitionCase(api: GoldenApi, hooks: GoldenHooks, index: number, cov: GoldenCoverage) {
  const bump = (key: string, n = 1) => {
    cov[key] = (cov[key] ?? 0) + n;
  };
  const c = competition(api, hooks, index);
  const rng = seeded(0x5a170000 + index);
  bump('competitions');
  if (c.bots) bump('botCompetitions');
  if (usesLand(c.settings)) bump('landFormulas');

  // ── Snapshots ──
  const plain = attempt(() => api.buildSnapshot(snapshotArgs(c, 'plain', rng)));
  const full = attempt(() => api.buildSnapshot(snapshotArgs(c, 'full', rng)));
  const final = attempt(() => api.buildSnapshot({ ...snapshotArgs(c, 'final', rng), heldRound: c.inPlay }));
  const salt = SALTS[index % SALTS.length];
  const live = await liveArgs(api, c, rng, salt);
  const held = attempt(() => api.buildSnapshot(live.args));
  for (const s of [plain, full, final, held]) bump(failed(s) ? 'bakesRefused' : 'bakes');
  const board = !failed(plain) ? plain : !failed(held) ? held : null;
  const snapshots = {
    plain,
    full,
    final,
    held,
    ids: { byId: live.ids.byId, live: live.ids.live, accounts: live.ids.accounts },
    publicInputs: attempt(() => api.toPublicInputs({ rounds: c.rounds, teams: c.teams, format: c.format, nameOf, inPlay: c.inPlay }, live.ids)),
    assertion: [plain, held].map((s) =>
      attempt(() => {
        api.assertNoDiscordIds(s, live.ids);
        return 'clean';
      }),
    ),
    derived: board
      ? {
          kml: api.snapshotToKML(board),
          targetsKml: board.rounds.map((r) => api.roundTargetsKML(board, r)),
          complex: board.rounds.map((r) => api.hasComplexTargets(r)),
          rowKeys: board.rounds.map((r) => r.rows.map((row) => api.rowKey(row))),
          targetOnly: board.rounds.map((r) => api.isTargetOnly(r)),
          colors: api.colorMapOf(board),
          members: api.memberNames(board),
          fields: board.rounds.map((r) => api.roundField(board, r)),
          roster: api.rosterText(
            board,
            board.competitors.map((x) => x.key),
          ),
        }
      : null,
    handGiven: [true, false].map((shown) => attempt(() => api.handGivenIn(c.inPlay, c.format, shown))),
    published: api.publishedScoring(c.settings),
    identity: api.scoringIdentity(api.publishedScoring(c.settings)),
    rules: [
      undefined,
      { mode: 'markdown' as const, markdown: ' text ' },
      { mode: 'gdoc' as const, gdocUrl: ' https://docs.google.com/document/d/x/edit ' },
      { mode: 'gdoc' as const },
    ].map((r) => api.resolveSnapshotRules(r)),
  };

  // ── Replays: the Scoring page's sandbox over every published round ──
  const sandbox: unknown[] = [];
  const replayBoard = !failed(plain) ? plain : !failed(held) ? held : null;
  if (replayBoard?.scoring) {
    for (const round of replayBoard.rounds) {
      const rules = api.rulesForRound(replayBoard, round.index);
      if (!rules || round.rows.length === 0) continue;
      const result = attempt(() =>
        call<ReturnType<GoldenApi['scoreSandbox']>>(
          api.scoreSandbox,
          rules,
          replayBoard.scoring!.format,
          api.sandboxRoundOf(round),
          api.entriesFromRound(round),
          hooks.land(c.land),
        ),
      );
      const plainResult = attempt(() =>
        call<ReturnType<GoldenApi['scoreSandbox']>>(
          api.scoreSandbox,
          rules,
          undefined,
          api.sandboxRoundOf(round),
          api.entriesFromRound(round),
          hooks.land(c.land),
        ),
      );
      if (!failed(plainResult)) {
        const byId = new Map(plainResult.rows.map((r) => [r.id, r]));
        round.rows.forEach((row, i) => bump(byId.get(`r${i + 1}`)?.points === row.points ? 'replayMatches' : 'replayDiffers'));
        bump('replayRows', plainResult.rows.length);
      }
      const sr = api.sandboxRoundOf(round);
      const examples = sr.targets.length ? api.exampleEntries(sr) : [];
      sandbox.push({
        result,
        plainResult,
        examples,
        distances: examples.map((e) => api.sandboxDistance(sr, e.coord)),
        bearings: examples.map((e) => api.bearingOf(sr, e.coord)),
        placed: sr.targets.length ? [0.05, 12, 340, 2500].map((km) => api.placeAtDistance(sr, km, 75)) : [],
        next: api.nextExampleName(round.rows.map((r) => r.name).concat(['Player 1', 'player 2'])),
      });
    }
  }

  // ── Breakdowns: a fresh bake, so the caches start empty for this land check ──
  const breakdowns: unknown[] = [];
  const fresh = attempt(() => api.buildSnapshot(failed(plain) ? live.args : snapshotArgs(c, 'plain', seeded(0x5a170000 + index))));
  if (!failed(fresh)) {
    for (const round of fresh.rounds) {
      const map = call<Map<string, unknown> | null>(api.roundBreakdowns, fresh, round, hooks.land(c.land));
      if (map) bump('breakdownRows', map.size);
      const rules = api.rulesForRound(fresh, round.index);
      breakdowns.push({
        index: round.index,
        map,
        one: round.rows[0] ? call(api.breakdownFor, fresh, round.index, api.rowKey(round.rows[0]), hooks.land(c.land)) : null,
        colors: rules ? api.termColors(rules.formula.terms) : null,
        explained:
          rules && round.rows.length
            ? (() => {
                const result = call<ReturnType<GoldenApi['scoreSandbox']>>(
                  api.scoreSandbox,
                  rules,
                  undefined,
                  api.sandboxRoundOf(round),
                  api.entriesFromRound(round),
                  hooks.land(c.land),
                );
                return result.rows
                  .slice(0, 2)
                  .map((row) => ENVS.map((env) => api.explainSandboxRow(rules, row, result.fieldSize, round.rows[0].marks ?? {}, env)));
              })()
            : null,
      });
    }
    breakdowns.push(fresh.competitors.map((x) => call(api.seasonBreakdown, fresh, x.key, hooks.land(c.land))));
  }

  // ── The live round, folded over the held board, and how the board reads it ──
  const folds: unknown[] = [];
  const survival: unknown[] = [];
  if (!failed(held)) {
    for (let variant = 0; variant < 6; variant++) {
      const feed = feedOf(rng, c.inPlay, c.bots ? live.ids : undefined, variant);
      const folded = attempt(() => call<LeaderboardSnapshot>(api.foldLiveRound, held, feed, hooks.land(c.land)));
      if (failed(folded)) {
        folds.push(folded);
        bump('foldErrors');
        continue;
      }
      const changed = folded !== held;
      bump(changed ? 'folds' : 'foldsUnchanged');
      const last = folded.rounds[folded.rounds.length - 1] as SnapshotRound | undefined;
      if (last && api.isDistanceOnly(last)) bump('distanceOnly');
      folds.push(changed ? folded : 'unchanged');
      const st = api.fieldStandings(folded);
      const gl = st ? api.gauntletLive(folded, st) : null;
      if (gl) bump('gauntletLive');
      const rankOf = new Map((last?.rows ?? []).map((r) => [api.rowKey(r), r.rank]));
      survival.push({
        latest: api.latestRound(folded)?.index ?? null,
        gauntlet: api.isGauntlet(folded),
        ordinal: api.liveRoundOrdinal(folded),
        live: gl,
        states:
          st?.rows.map((r) => {
            const s = api.survivalOf(r, gl);
            return [r.key, s, api.survivalLabel(folded, s)];
          }) ?? null,
        ladder: st ? (['standard', 'dense'] as const).map((mode) => api.ladderPlaces(st.rows, gl, (key) => rankOf.get(key), mode)) : null,
      });
    }
  }
  return { snapshots, sandbox, breakdowns, folds, survival, board, c };
}

/** Links for every round of a published board, both ways and from two origins. */
function linkCase(api: GoldenApi, hooks: GoldenHooks, board: LeaderboardSnapshot, cov: GoldenCoverage) {
  const out: unknown[] = [];
  const choices: LinkChoice[] = [
    { analysisLinks: false, origin: 'https://example.invalid' },
    { analysisLinks: true, origin: 'https://tools.example.invalid' },
  ];
  const names = board.competitors.map((x) => x.name);
  for (const choice of choices) {
    for (const round of board.rounds) {
      out.push([
        call(api.analyseRoundUrl, board, round, hooks.links(choice)),
        call(api.openRoundUrl, board, round, hooks.links(choice)),
        call(api.predictRoundUrl, board, round, hooks.links(choice)),
      ]);
      cov.links = (cov.links ?? 0) + 3;
    }
    out.push(call(api.coverageMatchupUrl, names[0] ?? 'player-a', names[1] ?? 'player-b', hooks.links(choice)));
  }
  out.push(api.canPredict(board));
  return out;
}

// ─── The small pure parts ────────────────────────────────────────────────────────────────────

function pageMetaCases(api: GoldenApi) {
  const titles = [undefined, null, '', '   ', 'Spring Cup', ' Ünïcode — Cup '];
  const tabs = [...api.BOARD_TABS.map((t) => t.id), 'nope', undefined, null, ''];
  const paths = [
    '/leaderboard/spring-cup',
    '/leaderboard/spring-cup/map/full',
    '/leaderboard/ab/h2h',
    '/leaderboard/a',
    '/leaderboard/-x',
    '/leaderboard/Spring',
    '/leaderboard/spring%2Dcup/rules',
    '/games/spring-cup',
    '/',
    '',
    '/leaderboard/',
    `/leaderboard/${'x'.repeat(49)}`,
    `/leaderboard/${'y'.repeat(50)}/map`,
  ];
  return {
    tabs: api.BOARD_TABS,
    labels: tabs.map((t) => api.boardTabLabel(t)),
    titles: titles.flatMap((title) => tabs.map((t) => [api.boardPageTitle(title, t), api.boardPageDescription(title, t)])),
    paths: paths.map((p) => api.parseBoardPath(p)),
  };
}

const WORDS = [
  'Шоплер',
  'Вина',
  'Андрей',
  'Яна',
  'Щука',
  'Їжак',
  'Ґанок',
  'Џеп',
  'Љубав',
  'Ђак',
  'Θάλασσα',
  'Ψάρι',
  'Ώρα',
  'ΐ',
  'Café',
  'Ñandú',
  'Øresund',
  'Zeb',
  'Sam',
  'Abe',
  'shopler',
  'ёлка',
  'Ёж',
  'player-a',
  '',
  '  ',
  'Mixed Шо name',
];

function translitCases(api: GoldenApi) {
  const queries = ['', ' ', 'sh', 'sho', 'шо', 'vin', 'ZEB', 'ka', 'ps', 'a-', 'x'];
  return {
    romanized: WORDS.map((w) => [api.romanize(w), api.searchKey(w)]),
    sorted: [...WORDS].sort(api.compareNames),
    matches: WORDS.map((w) => queries.map((q) => api.nameMatches(w, q))),
  };
}

function discordCases(api: GoldenApi) {
  return [
    'https://discord.com/channels/1/2',
    'https://ptb.discord.com/channels/1/2?jump=3',
    'https://discordapp.com/channels/1/2/3',
    'https://discord.com/invite/abc',
    'https://evil-discord.com/channels/1/2',
    'https://discord.com.example.invalid/channels/1/2',
    'https://example.invalid/channels/1',
    'not a url',
    '',
  ].map((u) => api.discordAppUrl(u));
}

function poolSeedCases(api: GoldenApi, comps: Competition[]) {
  const rng = seeded(0x9001);
  const points = Array.from({ length: 50 }, () => ({ lat: rng() * 180 - 90, lng: rng() * 360 - 180 }));
  const flat = api.encodePoolSeeds(points);
  return {
    count: api.POOL_SEED_COUNT,
    flat,
    back: api.decodePoolSeeds(flat),
    odd: api.decodePoolSeeds([1, 2, 3]),
    generations: comps.map((c) => api.poolGenerationOf(c.rounds)),
  };
}

function botReadCases(api: GoldenApi) {
  const rng = seeded(0xb07);
  const geometry = (): unknown => {
    const at = () => ({ lat: round5(rng() * 180 - 90), lon: round5(rng() * 360 - 180) });
    const r = rng();
    if (r < 0.35) return { type: 'point', at: at() };
    if (r < 0.55) return { type: 'line', path: [at(), at()] };
    if (r < 0.62) return { type: 'line', path: [at(), at(), at()] };
    if (r < 0.7) return { type: 'area', ring: [at(), at(), at()] };
    if (r < 0.78) return { type: 'point', at: { lat: 95, lon: 0 } };
    if (r < 0.86) return JSON.stringify({ type: 'point', at: at() });
    if (r < 0.9) return '{not json';
    return null;
  };
  const ext = (): unknown => {
    const r = rng();
    if (r < 0.6) return undefined;
    if (r < 0.75) return { shape: 'circle', radiusKm: pick(rng, [50, 100, 0, -5]) };
    if (r < 0.85) return JSON.stringify({ shape: 'circle', radiusKm: 250 });
    return { shape: 'square' };
  };
  const lists = Array.from({ length: 80 }, () =>
    Array.from({ length: int(rng, 0, 4) }, (_, i) => ({
      id: `t${i}`,
      position: int(rng, 0, 5),
      geometry: geometry(),
      ...(chance(rng, 0.5) ? { ext: ext() } : {}),
    })),
  );
  return { decision: api.BOT_DECISION, read: lists.map((l) => api.targetsFromBot(l)) };
}

/** Accounts and salts through livePlayerId (pinned, and checked against node:crypto by the test). */
export const LIVE_ID_ACCOUNTS = ['acct-0', 'acct-3', '41', '7', NUMERIC_NAME, '', 'ünïcode'];

async function livePlayerIdCases(api: GoldenApi) {
  const out: string[] = [];
  for (const salt of SALTS) for (const account of LIVE_ID_ACCOUNTS) out.push(await api.livePlayerId(account, salt));
  return out;
}

// ─── Running them ────────────────────────────────────────────────────────────────────────────

/** Every batch's digest, and the coverage counts. */
export async function goldenDigests(api: GoldenApi, hooks: GoldenHooks): Promise<{ digests: Record<string, string>; coverage: GoldenCoverage }> {
  const cov: GoldenCoverage = {};
  const batches: Record<string, unknown[]> = {};
  const add = (key: string, value: unknown) => {
    (batches[key] ??= []).push(value);
  };
  const comps: Competition[] = [];
  const boards: LeaderboardSnapshot[] = [];
  for (let i = 0; i < COMPETITION_CASES; i++) {
    const r = await competitionCase(api, hooks, i, cov);
    const span = `${Math.floor(i / BATCH) * BATCH}-${Math.floor(i / BATCH) * BATCH + BATCH - 1}`;
    add(`snapshots ${span}`, r.snapshots);
    add(`sandbox ${span}`, r.sandbox);
    add(`breakdowns ${span}`, r.breakdowns);
    add(`live ${span}`, r.folds);
    add(`survival ${span}`, r.survival);
    comps.push(r.c);
    if (r.board) boards.push(r.board);
  }
  add('page meta', pageMetaCases(api));
  add('translit', translitCases(api));
  add('discord', discordCases(api));
  add('pool seeds', poolSeedCases(api, comps));
  add('bot read', botReadCases(api));
  add('live player ids', await livePlayerIdCases(api));
  add('palette', [
    api.LEADERBOARD_SCHEMA_VERSION,
    api.LEADERBOARD_PALETTE,
    [0, 5, 16, 33].map((i) => api.competitorColor(i)),
    api.SURVIVAL_LABEL,
    api.TARGET_ONLY_NOTE,
  ]);
  // Links last: a harness's window stub then stays out of every other case.
  boards.forEach((b, i) => add(`links ${Math.floor(i / 20) * 20}`, linkCase(api, hooks, b, cov)));
  const digests: Record<string, string> = {};
  for (const [key, value] of Object.entries(batches)) digests[key] = digest(value);
  return { digests, coverage: cov };
}
