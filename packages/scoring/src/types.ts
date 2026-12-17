import type { Coordinate, DistanceUnit } from '@tpg-kit/base';
import type { TargetMode } from '@tpg-kit/geo';
import type { ParsedThreadMessage } from '@tpg-kit/import';
import type { CurveShape, GenerationSettings, NamedGenerator } from '@tpg-kit/targets';
import type { ScoringEngine } from './engine';

// Owned by @tpg-kit/targets and @tpg-kit/import, re-exported for the files that took these
// from src/types/host.ts.
export type {
  CarryOverSettings,
  CarryOverStrength,
  CurveShape,
  ExclusionZone,
  GeneratedTarget,
  GenerationSettings,
} from '@tpg-kit/targets';
export type { ParsedThreadMessage, ScoreAs, SubmissionEntry } from '@tpg-kit/import';

// ========== Discord message ==========

/** One named Discord announcement a host can render and copy for a round. */
export interface AnnouncementTemplate {
  id: string;
  /** Tab label, e.g. "New round", "Winner shoutout". */
  name: string;
  /**
   * Message body. Placeholders include:
   * {targets} — one rendered targetLine per target, {count} — number of targets,
   * {maplink} — shareable map link, {verify} — Fair Draw verify link, and the
   * results family drawn from the round's leaderboard: {winner} (with a fact
   * chosen by :arg), {podium} (top 3), {results} (all/filtered), {resultCount}.
   */
  template: string;
  /**
   * Per-target line rendered into {targets}. Placeholders:
   * {i} — 1-based index, {lat} {lng} {coords} {gmaps} {pluscode} {pluscodeurl}
   * Line mode additionally: {lat2} {lng2} {coords2} {gmaps2} {pluscode2} {pluscodeurl2}
   */
  targetLine: string;
  /**
   * Per-result line rendered for each player inside {results}/{podium}, using
   * the leaderboard export vocabulary ({rank} {medal} {name} {distance} {points}
   * {coords} …). Optional — legacy announcements predate results and get the
   * stock line lazily. See the results tokens on `template`.
   *
   * @deprecated Superseded by `lineTemplates` (per-list-variable lines); still
   * the fallback for {podium}/{results} when no override is set.
   */
  resultLine?: string;
  /**
   * Per-list-variable line overrides, keyed by the list token's base name
   * ("targets", "podium", "results"). Each list variable styles its own line —
   * edited in that variable's format panel. Falls back to `targetLine`/
   * `resultLine`, then the stock default, when a key is absent.
   */
  lineTemplates?: Record<string, string>;
}

export interface MessageSettings {
  /**
   * @deprecated Legacy single-message body — migrated into `announcements[0]`
   * on first read. Kept so stored contexts/configs keep parsing.
   */
  template: string;
  /** @deprecated See `template` — lives on each announcement now. */
  targetLine: string;
  /**
   * @deprecated No longer used — coordinates always render at 6 decimals
   * (the app-wide precision). Kept so stored contexts/configs keep parsing.
   */
  coordPrecision: number;
  /** The context's announcements (≥1 once migrated). */
  announcements?: AnnouncementTemplate[];
  /** Set once the default template set (New round / Reminder / Results) has been
   *  seeded, so the one-time backfill never fights a later deletion. */
  seededDefaults?: boolean;
  /**
   * When the round ends (datetime-local string, host's timezone) — feeds the
   * {end} announcement variable as a Discord timestamp.
   */
  roundEnd?: string;
}

// ========== Scoring ==========

export type ScorerKind = 'closest' | 'furthest' | 'midpoint';

/** Display label for each scoring mode — the single source for this wording. */
export const SCORER_LABELS: Record<ScorerKind, string> = {
  closest: 'Closest',
  furthest: 'Furthest',
  midpoint: 'Midpoint',
};

interface RuleBase {
  id: string;
  enabled: boolean;
}

/** maxPoints at 0 km, linearly down to 0 at zeroAtKm. */
export interface LinearDistanceRule extends RuleBase {
  type: 'linearDistance';
  maxPoints: number;
  zeroAtKm: number;
}

/** maxPoints for 1st place, linearly down to 0 for last place. */
export interface LinearRankRule extends RuleBase {
  type: 'linearRank';
  maxPoints: number;
}

/** Flat bonus per podium spot: bonuses[0] → 1st, bonuses[1] → 2nd, ... */
export interface PlacementBonusRule extends RuleBase {
  type: 'placementBonus';
  bonuses: number[];
}

/** Flat bonus when the (best) distance is within withinKm. */
export interface ThresholdBonusRule extends RuleBase {
  type: 'thresholdBonus';
  points: number;
  withinKm: number;
}

/** Flat points for showing up at all. */
export interface ParticipationRule extends RuleBase {
  type: 'participation';
  points: number;
}

/** Points equal the placement (1st = 1, 2nd = 2, …) — golf-style, lower season total wins. */
export interface RankEqualsRule extends RuleBase {
  type: 'rankEquals';
}

export type ScoringRule = LinearDistanceRule | LinearRankRule | PlacementBonusRule | ThresholdBonusRule | ParticipationRule | RankEqualsRule;

export type ScoringRuleType = ScoringRule['type'];

/** Which submission counts when a player posts more than once. */
export type DedupeMode = 'last' | 'first' | 'best' | 'worst';

// ========== Scoring formula ==========
// A formula is an ordered list of terms whose point values sum. Each term is a
// friendly building block (distance/rank curve, flat bonus) or a When cascade /
// custom expression for power users. See lib/host/formula.ts for evaluation.

export type Comparator = '<' | '<=' | '>' | '>=' | '==' | '!=';
export type DistanceUnitInput = 'km' | 'm' | 'mi' | 'ft';

/** One predicate inside a When branch, e.g. `distance <= 100 m` or `rank == 1`. */
export interface ScoreCondition {
  /** Variable key (distance, rank, count, lat, lng, isLand). */
  left: string;
  op: Comparator;
  right: number;
  /** Unit the `right` value is expressed in — only meaningful for distance. */
  unit?: DistanceUnitInput;
}

/** A branch of a When cascade: all conditions must hold (AND); first match wins. */
export interface WhenBranch {
  id: string;
  conditions: ScoreCondition[];
  /** Points awarded when matched — a number, or an expression string. */
  value: number | string;
}

interface ScoreTermBase {
  id: string;
  enabled: boolean;
  /** Optional custom label; falls back to a generated one. */
  label?: string;
  /**
   * The host's own words for players ("Explain it for players"), shown under
   * this rule on the public board's Scoring page. Presentation only: it never
   * changes a score, so editing it stays open after scoring locks.
   */
  note?: string;
}

/** maxPoints at 0 distance, curving to 0 at zeroKm (direction flips for furthest). */
export interface DistanceTerm extends ScoreTermBase {
  kind: 'distance';
  maxPoints: number;
  zeroKm: number;
  shape?: CurveShape;
}
/** maxPoints for 1st place, curving to 0 for last. */
export interface RankTerm extends ScoreTermBase {
  kind: 'rank';
  maxPoints: number;
  shape?: CurveShape;
}
/** Points equal the finishing position (golf-style: 1st = 1, 2nd = 2…). */
export interface RankValueTerm extends ScoreTermBase {
  kind: 'rankValue';
}
/** Points equal the distance to the target in metres (1 km = 1000). Pair with
 *  "lower wins" for a raw golf board — no fictional points to convert. */
export interface MetersTerm extends ScoreTermBase {
  kind: 'meters';
}
/** A flat number of points for everyone the formula reaches. */
export interface ConstantTerm extends ScoreTermBase {
  kind: 'constant';
  value: number;
}
/** First matching branch wins; ordering encodes precedence/override. */
export interface WhenTerm extends ScoreTermBase {
  kind: 'when';
  branches: WhenBranch[];
  otherwise: number | string;
}
/** Arbitrary sandboxed expression over the score variables. */
export interface CustomTerm extends ScoreTermBase {
  kind: 'custom';
  expr: string;
}
/**
 * Applied BY HAND in Review, per submission — the judgment calls a formula
 * can't compute (landmark bonus, quality penalty, a judge's adjustment).
 * Review shows one control per submission: a checkbox (`mark`) applying this
 * term's `amount`, or a typed amount (`amount`). Either lands as added points
 * or as a multiplier scaling everything above this term. Unmarked/empty
 * submissions are untouched (+0 / ×1).
 */
export interface ReviewTerm extends ScoreTermBase {
  kind: 'review';
  control: 'mark' | 'amount';
  op: 'add' | 'multiply';
  /** What a checked mark applies (mark control only). */
  amount?: number;
}

export type ScoreTerm = DistanceTerm | RankTerm | RankValueTerm | MetersTerm | ConstantTerm | WhenTerm | CustomTerm | ReviewTerm;

export type ScoreTermKind = ScoreTerm['kind'];

export interface Formula {
  terms: ScoreTerm[];
}

/**
 * How equal distances share a place:
 * - standard: 1, 2, 2, 4 (ties share, next rank skips)
 * - dense:    1, 2, 2, 3 (ties share, next rank continues)
 * - none:     1, 2, 3, 4 (no ties — every player gets a distinct place)
 */
export type TieMode = 'standard' | 'dense' | 'none';

export interface TieSettings {
  mode: TieMode;
  /** Distances within this count as tied (0 = exact match only). */
  tolerance: number;
  unit: DistanceUnitInput;
}

/**
 * How submissions group into competitors:
 * - individual: every player is scored alone.
 * - all: roster teams; ALL members must submit; scored at the team centroid
 *        (the N-player generalization of a midpoint).
 * - any: roster teams; ANY member(s) may submit; the team is represented by its
 *        best submitting member (relay / "one of us posts" play).
 */
export type TeamMode = 'individual' | 'all' | 'any';

export interface ScoringSettings {
  scorer: ScorerKind;
  /** Legacy rule stack — migrated to `formula` on load; kept for old configs. */
  rules?: ScoringRule[];
  /** The active scoring formula. */
  formula: Formula;
  dedupe: DedupeMode;
  /** How tied distances share a place (defaults to standard 1·2·2·4). */
  ties?: TieSettings;
  /** How players group into teams (defaults to individual). */
  teamMode?: TeamMode;
  /** Ranking direction. When true, a LOWER total wins (golf) — flips ranking,
   *  standings, gauntlet elimination and the leaderboard. Defaults to false. */
  lowerWins?: boolean;
}

// ========== Rounds & competition format ==========

/**
 * How a competition plays out across its rounds:
 * - 'standard':  everyone submits every round; cumulative points decide the winner.
 * - 'gauntlet':  the worst N (or N%) are eliminated each round (by this round's
 *                result, or a rolling average/sum over a window).
 * - 'tournament' | 'group' | 'swiss': pairing formats (Phase 2 — not yet active).
 */
export type FormatMode = 'standard' | 'gauntlet' | 'tournament' | 'group' | 'swiss';

/** What ranks a competitor for gauntlet elimination. */
export type GauntletBasis = 'round' | 'rollingAvg' | 'rollingSum';

/** Tournament bracket style. */
export type BracketKind = 'single' | 'double';

/** How the initial bracket / Swiss order is decided. */
export type SeedingMode = 'standings' | 'random' | 'roster';

export interface CompetitionFormat {
  mode: FormatMode;
  // ─── gauntlet ───
  /** Eliminate a fixed count of competitors, or a percentage of those still in. */
  eliminateMode?: 'count' | 'percent';
  /** Worst N eliminated each round (eliminateMode === 'count'). */
  eliminateCount?: number;
  /** Worst N% eliminated each round (eliminateMode === 'percent'). */
  eliminatePercent?: number;
  /** Which metric ranks competitors for elimination. */
  basis?: GauntletBasis;
  /** Number of rounds in the rolling window (basis rollingAvg/rollingSum). */
  window?: number;
  // ─── pairing formats (tournament / swiss / group) ───
  /** Tournament bracket style ('single' active; 'double' deferred). */
  bracket?: BracketKind;
  /** Number of Swiss rounds (0/undefined = auto = ceil(log2(N))). */
  swissRounds?: number;
  /** How to order competitors into the bracket / first Swiss round. */
  seeding?: SeedingMode;
  /** Frozen competitor-key seed order, set once when the competition starts. */
  seeds?: string[];
}

/** Everything `computeLeaderboard` needs to reproduce a round's results. */
export interface RoundSnapshot {
  generation: GenerationSettings;
  /** Which library generator produced this round's targets (if any still exists). */
  generatorId?: string;
  targets: StoredTargetInput[];
  targetMode: TargetMode;
  circleRadius: number;
  scoring: ScoringSettings;
  threadMessages: ParsedThreadMessage[];
  teams: HostTeam[];
  /** Fair Draw proof for this round, if it was drawn provably-fairly. */
  fairDraw?: FairDrawState;
}

/** One head-to-head pairing within a round (pairing formats). */
export interface RoundMatch {
  /** Competitor key (see `competitorKey`). */
  a: string;
  /** Opponent key, or null for a bye. */
  b: string | null;
  /** Winner key once the round is resolved, or null (unresolved / draw). */
  winner: string | null;
  aPoints?: number;
  bPoints?: number;
  /** Group label for group-stage matches (the team name). */
  group?: string;
  /** True when this is a bye (a auto-advances). */
  bye?: boolean;
}

/** The computed result of a locked round. */
export interface RoundOutcome {
  /** This round's leaderboard. */
  rows: HostLeaderboardRow[];
  /** Competitor keys knocked out at the end of this round. */
  eliminated: string[];
  /** Human-readable recap ("🏆 Alice leads. ❌ Bob, Cara eliminated."). */
  summary: string;
  /** Pairing results (Phase 2). */
  matches?: RoundMatch[];
}

/**
 * A competitor the host knocked out by hand in one round — a no-show, a rule
 * breach, a forfeit. It goes out ON TOP of the format's own cut (gauntlet's
 * "worst N"), which is the whole point: some rounds need more people gone than
 * the rules take.
 */
export interface ManualElimination {
  /** Competitor key (see `competitorKey`) — a player id, or a team's members. */
  key: string;
  /** The host's short reason ("no submission") — shown in the round's recap. */
  reason?: string;
}

/**
 * One round of a competition — a single timeline of past, current and future
 * rounds, all equally native. Every round owns its inputs in its snapshot
 * (targets, submissions, Fair Draw) and edits address it by id — nothing is
 * swapped into a shared workspace. Which round a TAB shows is per tab; which
 * round is being *played* is the context's `currentRoundId` pointer, set
 * explicitly from the Round page. Locked rounds, and rounds before the current
 * one, score with the settings frozen into their snapshot; the current and
 * upcoming rounds use the context's live settings (stores/host-model).
 *
 * `locked` means exactly one thing: results are frozen and the round is
 * read-only so nothing changes by accident. Any round can be unlocked to fix a
 * clerk error and re-locked (outcome recomputes).
 */
export interface HostRound {
  id: string;
  /**
   * 1-based display number. Locked rounds keep the number they were locked
   * with (it's in exports and published boards); unlocked rounds follow their
   * position in the timeline (see reindexRounds).
   */
  index: number;
  name?: string;
  status: 'active' | 'locked';
  /** When the round starts / draws (datetime-local, host's timezone). */
  startTime?: string;
  /** When the round ends — feeds the {end} announcement token. */
  endTime?: string;
  snapshot: RoundSnapshot;
  outcome?: RoundOutcome;
  lockedAt?: number;
  /**
   * The scoring engine that worked out `outcome` (D50): `@tpg-kit/scoring` and its version, stamped
   * by the lock and cleared by an unlock. A published board carries it as the round's own engine,
   * which is what lets it say who scored a row a replay disagrees with. A round locked before rounds
   * recorded it has none: its engine is unknown, never the one that baked the board.
   */
  scoredBy?: ScoringEngine;
  /**
   * Competitors the host eliminated by hand in THIS round (gauntlet only).
   * Deliberately on the round rather than in its snapshot: it isn't a scoring
   * input — the leaderboard is identical either way, only who walks away from
   * it changes — and living here is what pins it to one round, so it can never
   * leak into the next one. Unlocking keeps
   * the list; the outcome just recomputes around it.
   */
  manualEliminations?: ManualElimination[];
  /**
   * The round on the TPG bot this one takes its posts from (see `BotLink`).
   * On the round rather than its snapshot: it's where posts come from, not
   * something a result is computed from.
   */
  botRoundId?: string;
  /**
   * Its results went to the thread through the bot. A round gets one results post
   * there, so this is what says the next one is a fix, not a post. Bot bookkeeping,
   * like `botRoundId`: it goes when the bot link does (a copy, an import).
   */
  botResultsPosted?: true;
  /**
   * Whose words its start post went out in, when it was started on the bot from here: the host's
   * start message, or the bot's own. Absent when none went from here (it opened quietly, or on
   * Discord). It says what a fix to the post can be once its targets change. Bot bookkeeping, like
   * `botResultsPosted`.
   */
  botStartPost?: 'host' | 'bot';
}

// ========== Fair Draw (provably-fair generation) ==========

/**
 * Opt-in provably-fair generation state for one round. When enabled, the
 * round's coordinates are committed *before* the draw (a contract hash) and
 * generated deterministically from a public drand round at `drawTimeUtc`, so
 * anyone can independently verify the draw was untampered. Lives in the
 * round's snapshot (saved like any edit, so a refresh mid-wait loses nothing),
 * so the proof stays with that round's history.
 */
export interface FairDrawState {
  enabled: boolean;
  /** ISO 8601 UTC instant the draw fires (the committed drand round time). */
  drawTimeUtc: string;
  /** Host's note — makes the draw unique and human-recognisable. */
  seed: string;
  /** Set once the contract is committed (stored + shareable). */
  committed?: FairDrawCommitment;
  /** Filled after the draw fires — the beacon proof behind the targets. */
  result?: FairDrawResult;
}

/** A committed contract: the shareable pointer + the commitment hash. */
export interface FairDrawCommitment {
  /** Short code addressing the stored contract. */
  code: string;
  /** SHA-256 of the canonical contract — the tamper-proof commitment. */
  specHash: string;
  /** Fully-qualified verify URL. */
  url: string;
  /** The first drand round the draw resolves to. */
  roundNumber: number;
  /** How many consecutive rounds are mixed (entropy sizing; ≥1). */
  roundCount: number;
  /** Draw time captured at commit (to detect later edits). */
  drawTimeUtc: string;
  /** algo version the contract pinned. */
  algo: string;
}

/** The beacon proof captured when the draw fires. */
export interface FairDrawResult {
  /** First drand round used. */
  round: number;
  /** How many consecutive rounds were mixed. */
  roundCount: number;
  /** Hex randomness of the first drand round (for display). */
  beaconRandomness: string;
  /** Hex of the derived seed (32 bytes × roundCount). */
  derivedSeed: string;
  /** Relays that agreed on the randomness. */
  matchingRelays: string[];
  /** Epoch ms the draw was generated. */
  generatedAt: number;
}

// ========== Context (a full hosting setup) ==========

/** A target as stored in a context (just the raw inputs; coords re-parse on load). */
export interface StoredTargetInput {
  /**
   * Stable id, so an edit addresses THIS target however the list has shifted
   * (the host database replays edits by id). Present in stored rounds; the
   * YAML export leaves it out, and imports mint fresh ones.
   */
  id?: string;
  input: string;
  lineEndInput: string;
}

/**
 * A group of players scored together (a solo player is a team of one).
 * Members are referenced by stable player id (see `HostPlayer`), never by the
 * mutable display string — so a member changing their nickname mid-season
 * doesn't fork the team's identity.
 */
export interface HostTeam {
  id: string;
  /** Explicit team name; when unset the UI falls back to members' nicknames. */
  name?: string;
  /** Player ids (→ `HostPlayer.id`). */
  memberIds: string[];
}

/**
 * A player — the single, stable identity the host tool keys on. Kept in a
 * GLOBAL registry (a person's Discord identity is the same across every
 * competition), referenced everywhere by `id`.
 *
 * Identity is anchored on `username` (immutable) when known; `nickname`
 * (mutable) and `aliases` (past spellings) only feed fuzzy matching. A player
 * we've only ever seen by nickname — the Discord-paste reality — still has a
 * stable `id`, so attaching a username later re-keys nothing. See
 * `lib/host/identity.ts`.
 */
export interface HostPlayer {
  /** Stable internal key — what teams/submissions reference. Never changes. */
  id: string;
  /**
   * Immutable Discord username / handle — the identity anchor AND the @mention
   * target (a Discord username IS the handle). A numeric user id pings for real
   * (`<@id>`); a plain handle is inserted as `@text`.
   */
  username?: string;
  /** Current display name (mutable). */
  nickname?: string;
  /** Past nicknames / spellings seen — grows when the host confirms a match. */
  aliases?: string[];
  /**
   * Their Discord account's id, once the TPG bot has told us. Identity for a bot
   * post, and what makes a reminder ping for real. Not in the context YAML: it
   * isn't needed to read a file, and comes back with the next bot post.
   */
  discordUserId?: string;
}

/** What kind of name an ingestion source (a paste, a bot) is handing us. */
export type SubmissionNameKind = 'username' | 'nickname';

/**
 * Per-competition reminder-ping consent. A player's effective state is their
 * explicit choice when they've made one, else the default. The {missing}
 * reminder token only ever lists players whose effective state is opted in.
 */
export interface PingSettings {
  /** What a player with no explicit choice counts as. Defaults to true (opted in). */
  defaultOptIn?: boolean;
  /** Explicit per-player choices, by player id — these win over the default. */
  overrides?: Record<string, boolean>;
}

/**
 * A Context is one self-contained TPG: how rounds are generated, scored and
 * exported, plus its rounds, submissions and roster. Each context is one
 * record in the host database (lib/host-db) and each tab shows one of them, so
 * you can host several TPGs in parallel, in as many tabs as you like.
 *
 * This is the shape the YAML export, the cloud backup and readers see. The
 * database stores it slightly differently — no `generation` buffer, the
 * current round's inputs on the round — see `StoredConfig` / `legacyView` in
 * stores/host-model.
 */
/**
 * Round scheduling defaults (Setup page) — used to make educated guesses for a
 * new round's start/end times from the previous round. All optional; unset
 * pieces fall back to inference from the previous round, or stay blank.
 */
export interface RoundScheduleDefaults {
  /** Typical round length in hours (e.g. 48 for a two-day round). */
  durationHours?: number;
  /** Time of day rounds usually start, as "HH:MM" (24h, host's timezone). */
  startTimeOfDay?: string;
}

/**
 * The competition's rules, surfaced as a tab on the public board. Two forms —
 * inline Markdown (published rendered to sanitized HTML) or a link to a Google
 * Doc (opens in a new tab). Both drafts are kept so flipping `mode` never loses
 * what was typed; only the active one is published.
 */
export interface ContextRules {
  /** Which form gets published. */
  mode: 'markdown' | 'gdoc';
  /** Inline rules in Markdown. */
  markdown?: string;
  /** A Google Docs URL (docs.google.com only). */
  gdocUrl?: string;
}

export interface HostConfig {
  id: string;
  name: string;
  /**
   * The SELECTED generator's settings. In the YAML export and older stored
   * data this was a live editing buffer; the host database stores the library
   * only (`generators`, edited by id — see `StoredConfig` in
   * stores/host-model) and fills this in for readers.
   */
  generation: GenerationSettings;
  /**
   * The context's generator library, edited by id. `selectedGeneratorId` is the
   * one the Generators page edits and draws use. Absent only on pre-library
   * configs — normalizeConfig materializes it.
   */
  generators?: NamedGenerator[];
  selectedGeneratorId?: string;
  message: MessageSettings;
  scoring: ScoringSettings;
  // ─── Context bundle (the rest of the hosting state) ───
  exportFormat?: { header: string; row: string };
  /**
   * The CURRENT round's inputs, in the YAML export and older stored data. The
   * host database keeps them on the round itself (`rounds[i].snapshot`) and
   * fills these in for readers (see `legacyView` in stores/host-model).
   */
  targets?: StoredTargetInput[];
  targetMode?: TargetMode;
  circleRadius?: number;
  threadMessages?: ParsedThreadMessage[];
  /** The live roster (the current and upcoming rounds score with it). */
  teams?: HostTeam[];
  /**
   * How pasted/imported submissions declare player identity: 'nickname' (the
   * Discord-client reality — fuzzy-matched) or 'username' (a bot / a source
   * with stable handles — exact-matched). Defaults to 'nickname'. Remembered
   * per context. See `lib/host/identity.ts`.
   */
  submissionNameKind?: SubmissionNameKind;
  /**
   * Freeze the roster: when true, submissions and migrations NEVER mint a new
   * player or auto-roster one — only manual edits on the Setup page add players.
   * For a gauntlet after round 1, this stops a stray/mistagged submission from
   * quietly creating a competitor. Defaults to false (auto-roster as before).
   */
  lockRoster?: boolean;
  /**
   * Reminder-ping consent: who the {missing} reminder may list/@mention.
   * Absent = everyone opted in (the behaviour before this existed).
   */
  pings?: PingSettings;
  // ─── Context metadata (identity + public board) ───
  /** Which season of this game — a bare number (e.g. 3). Shown on the board. */
  season?: number;
  /** The Discord community running this competition. Unset = none chosen; there
   *  is no default, and only a server the host is in is ever offered. */
  discordServer?: string;
  /** URL of the Discord thread where players sign up / submit (for the board). */
  discordThreadUrl?: string;
  /** Competition rules — published as a tab on the public board. */
  rules?: ContextRules;
  /**
   * The game's colour (#rrggbb) — tints its card on the Games overview.
   * Unset = the overview's default accent.
   */
  accentColor?: string;
  /**
   * Public-board pages the host hides (ids from BOARD_TABS, in registry order).
   * Empty/undefined = show everything. Applied at (re)publish time.
   */
  hiddenBoardTabs?: string[];
  /**
   * How close counts as a 5K on the public board, in whole metres. Unset =
   * 100 m (TPG's own rule). Display only — points come from the formula.
   */
  fiveKMeters?: number;
  /**
   * The unit this TPG counts in: its public board shows distances in it to
   * anyone who hasn't picked a unit of their own. Unset = km. Display only.
   */
  distanceUnit?: DistanceUnit;
  // ─── Competition / rounds ───
  /** How the competition plays out across rounds (defaults to standard). */
  format?: CompetitionFormat;
  /** Round scheduling defaults — prefill new rounds' start/end times. */
  roundDefaults?: RoundScheduleDefaults;
  /**
   * The number the competition's first round gets (default 1). Lets a season
   * continue a running community count — e.g. season 6 opening with round 326.
   * Later rounds chain from the previous round's number as always; locked
   * rounds keep the number they were locked with.
   */
  firstRoundNumber?: number;
  /** Ordered round history; the last one is usually the active round. */
  rounds?: HostRound[];
  /** Id of the round being played (the current round). */
  currentRoundId?: string;
  /** Where this competition is published as a public leaderboard, if at all. */
  published?: PublishedLeaderboard;
  /** Opt-in provably-fair generation state (drand-committed round). */
  fairDraw?: FairDrawState;
  /** The game on the TPG bot this competition takes its submissions from. */
  botLink?: BotLink;
}

/** Which game and season on the TPG bot a competition takes its submissions from. */
export interface BotLink {
  guildId: string;
  gameId: string;
  seasonId: string;
  threadId: string;
  /** Only shown to the host. The ids are what's used. */
  guildName: string;
  gameTitle: string;
  seasonNumber: number;
}

/** A pointer to this context's published public board (see /leaderboard/:slug). */
export interface PublishedLeaderboard {
  slug: string;
  /** Epoch ms of the last successful publish. */
  lastUpdated: number;
  status?: 'live' | 'final';
  /** Whether the board bakes submission screenshots — reused by quick updates. */
  includeImages?: boolean;
  /**
   * Hash of the board-relevant context state at publish time (see
   * `currentBoardContentHash`). Reactively compared against the live state to
   * detect drift — "you have changes that affect the leaderboard". Absent on
   * boards published before drift detection existed (no drift shown until the
   * next publish restamps it).
   */
  contentHash?: string;
  /**
   * Keys the hashed id a Discord-linked player goes by on this board (see
   * `livePlayerId` in lib/leaderboard/live-feed): 32 random bytes, base64url.
   * Minted once, the first time the board publishes, so players keep the same
   * id across publishes and live reads. Never leaves the browser: it stays out
   * of YAML files and backups, so a restored context mints a new one.
   */
  salt?: string;
  /** The current round shows live on the board. Absent: it doesn't. */
  live?: BoardLive;
}

/**
 * The read-only key the board's server reads a live round with, by id only: the
 * key itself goes straight to the Worker and is never kept in the tool.
 */
export interface BoardLive {
  /** The key's id on the TPG bot, to revoke it with. */
  keyId: string;
  /** When it runs out (ISO 8601). Renewed with under 30 days to go. */
  expiresAt: string;
  /** The season it was set up for. A new season on the bot needs setting up again. */
  seasonId: string;
  /**
   * Which salt the board's server was handed with it, as a one-way tag (never the salt). A
   * different one, as a restored context can end up with, needs setting up again.
   */
  saltTag?: string;
}

/** What scoring measures against — a validated target with optional line end. */
export interface ScoreTarget {
  coord: Coordinate;
  lineEnd?: Coordinate | null;
}

// ========== Leaderboard ==========

export interface HostLeaderboardRow {
  /** Player name, or "A + B" for midpoint teams. */
  name: string;
  /** Player display names involved (1 for closest/furthest, 2+ for teams). */
  players: string[];
  /**
   * Stable player ids behind this row (→ `HostPlayer.id`), parallel to
   * `players`. This is what cross-round competitor identity keys on
   * (`competitorKey`), so nickname changes never fork a competitor. Frozen into
   * locked-round outcomes.
   */
  playerIds: string[];
  /**
   * Where the competitor stands on the map: the submission itself, or the team
   * midpoint. Distance is measured from here unless `scoredAt` says otherwise.
   */
  coord: Coordinate;
  /** Coordinates that produced it (the pair, for midpoint) — as submitted. */
  sourceCoords: Coordinate[];
  /**
   * Where distance was actually measured from, when a host "score as" ruling
   * moved it (see `ScoreAs`). Absent = scored at `coord`.
   */
  scoredAt?: Coordinate;
  /**
   * The ruling behind `scoredAt`, for display. Also set on a competitor others
   * were linked to (a manual tie), which keeps its own spot.
   */
  scoreAs?: RowScoreAs;
  /** Distance to the target — from `scoredAt` when set. */
  distanceKm: number;
  /** Final place on the board. Distance-based normally; when the formula has
   *  hand-applied Review terms, rows re-rank by points (a marked submission
   *  can out-place a closer one). */
  rank: number;
  points: number;
  /** Per-rule contribution, keyed by rule id — lets the UI explain the total. */
  breakdown: { ruleId: string; label: string; points: number }[];
  /** Attachment URLs from the scored message(s) — only present from HTML pastes. */
  imageUrls: string[];
  location?: string;
}

/** A "score as" ruling as it shows on a leaderboard row. */
export interface RowScoreAs {
  /** The host's note(s) on the ruling. */
  note?: string;
  /**
   * Competitors scored at the very same spot through a link — a manual tie.
   * Competitor keys (see `competitorKey`) of rows in the same round.
   */
  tiedWith?: string[];
}
