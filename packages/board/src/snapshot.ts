// The public Leaderboard snapshot — a self-contained, versioned, privacy-safe
// document baked from a Host competition. The Host produces it (buildSnapshot);
// the standalone /leaderboard/:slug page renders it verbatim and never touches
// the host stores or the scoring engine.
//
// Privacy: we bake coordinates, names, distances, points, standings and stats —
// never the raw Discord thread bodies. Submission screenshots (expiring Discord
// attachment URLs) are opt-in: imageUrls are included per row ONLY when the host
// ticks "include screenshots" at publish time.

import { type DistanceUnit, isDistanceUnit } from '@tpg-kit/base';
import { parseCoordinate } from '@tpg-kit/geo';
import { competitionKML, type RoundKML } from '@tpg-kit/kml';
import { computeStandings, formatLabel, immuneKeys, liveRoundSummary, type AnyStandings } from '@tpg-kit/scoring';
import { competitionStats, type StatItem } from '@tpg-kit/scoring';
import { competitorKey } from '@tpg-kit/scoring';
import { migrateRulesToFormula, reviewTermsOf } from '@tpg-kit/scoring';
import { marksFor } from '@tpg-kit/scoring';
import { isGoogleDocsUrl, normalizeHexColor } from '@tpg-kit/scoring';
import { normalizeFiveKMeters } from '@tpg-kit/scoring';
import { SCORING_ENGINE, type ScoringEngine } from '@tpg-kit/scoring';
import type { Coordinate, TargetMode } from '@tpg-kit/geo';
import type {
  CompetitionFormat,
  ContextRules,
  DedupeMode,
  FormatMode,
  Formula,
  HostLeaderboardRow,
  HostRound,
  HostTeam,
  RoundMatch,
  RoundSnapshot,
  ScorerKind,
  ScoreTarget,
  ScoringSettings,
  TeamMode,
  TieSettings,
} from '@tpg-kit/scoring';
import type { GenerationSettings } from '@tpg-kit/targets';
import type { LiveBoardInfo, LiveHandGiven } from './live-feed';
import { assertNoDiscordIds, toPublicInputs, type PublicIds } from './public-ids';

/** Bump when the snapshot shape changes incompatibly. */
export const LEADERBOARD_SCHEMA_VERSION = 1;

// ─── Stable competitor colors ────────────────────────────────
// Distinct, dark-theme-friendly palette. Indexed by standings position so the
// winner's color is stable across re-publishes.
export const LEADERBOARD_PALETTE = [
  '#3b82f6',
  '#a855f7',
  '#22c55e',
  '#f97316',
  '#ef4444',
  '#14b8a6',
  '#eab308',
  '#ec4899',
  '#8b5cf6',
  '#06b6d4',
  '#84cc16',
  '#f43f5e',
  '#0ea5e9',
  '#d946ef',
  '#10b981',
  '#fb923c',
];

export function competitorColor(index: number): string {
  return LEADERBOARD_PALETTE[index % LEADERBOARD_PALETTE.length];
}

// ─── Board tabs ──────────────────────────────────────────────
// The registry lives in ./page-meta (an import-free module the Pages Function
// that writes link previews can also bundle) and is re-exported here, where the
// app has always imported it from.

export { BOARD_TABS, type BoardTabId } from './page-meta';

// ─── Snapshot shape ──────────────────────────────────────────

export interface SnapshotTarget {
  coord: Coordinate;
  /** Second endpoint in line mode. */
  lineEnd?: Coordinate;
  /** Radius (km) in circle mode. */
  radius?: number;
  location?: string;
}

export interface SnapshotRow {
  rank: number;
  /** Player name, or "A + B" for a team. */
  name: string;
  players: string[];
  /** Opaque stable player ids (the competitor identity key; not PII). */
  playerIds: string[];
  /** Live rounds only: at least one of this row's posts is still waiting for a host's check. */
  unverified?: boolean;
  /** Where it stands on the map (the submission, or team centroid). */
  coord: Coordinate;
  /** Coordinates that produced it (the pair, for midpoint teams). */
  sourceCoords: Coordinate[];
  /**
   * Where distance was measured from, when a host "score as" ruling moved it.
   * Absent = from `coord`. The submission itself never moves.
   */
  scoredAt?: Coordinate;
  /**
   * The ruling behind `scoredAt` (or a tie others were linked into): the
   * host's note and the names it ties with. Absent on ordinary rows.
   */
  scoreAs?: { note?: string; tiedWith?: string[] };
  distanceKm: number;
  points: number;
  location?: string;
  /** Only present when the host opted into screenshots. */
  imageUrls?: string[];
  /**
   * Hand-applied review bonuses this row got, keyed by the round's review term
   * id (a ticked mark = 1, a typed amount = its value) — what lets the Scoring
   * page replay a real round exactly. Only baked with the Scoring page shown.
   */
  marks?: Record<string, number>;
  /** The host made this competitor immune from this round's gauntlet cut. */
  immune?: true;
}

export interface SnapshotRound {
  index: number;
  name?: string;
  summary: string;
  targetMode: TargetMode;
  targets: SnapshotTarget[];
  rows: SnapshotRow[];
  /** Pairing results (tournament / swiss / group). */
  matches?: RoundMatch[];
  /**
   * Competitor keys the HOST knocked out by hand this round (a no-show, a rule
   * breach) rather than the format's cut. Unlike the cut, these stay final even
   * while the round is live — a decision already taken isn't a projection — so
   * the board shows them as out instead of "at risk".
   */
  manualEliminated?: string[];
  /** This round is still in progress (published from the host's active round). */
  live?: boolean;
  /** The TPG bot's id for this round, when it ran there. Opaque: it lets the board tell which round a live feed is about. */
  botRoundId?: string;
  /**
   * The round was drawn provably-fairly: a pointer to its committed contract so
   * the board can offer a quiet "verify draw" link. Public by design (the
   * contract is just draw rules + a hash) — no privacy concern.
   */
  fairDraw?: { code: string; specHash: string };
  /**
   * The scoring engine that scored this round's rows (D50): the round's `scoredBy`, stamped when
   * the host locked it (or, for a live round, when it was scored for the bake). Absent when it isn't
   * known: a round locked before rounds recorded it, or a board baked before then. An absent engine
   * is unknown, never the snapshot's `engine`, which names the engine that baked the board.
   */
  engine?: { name: string; version: string };
}

/**
 * A committed-but-not-yet-drawn Fair Draw round. Lets the public board show a
 * live countdown to the next draw — computed client-side from the clock, so the
 * board "updates in real time" without any polling.
 */
export interface UpcomingDraw {
  /** ISO 8601 UTC instant the draw fires. */
  drawTimeUtc: string;
  /** Contract code, so the curious can open the commitment. */
  code?: string;
}

export interface SnapshotCompetitor {
  key: string;
  name: string;
  color: string;
}

/**
 * Published rules, resolved to the one active form: inline markdown (the board
 * renders it to sanitized HTML) or an external link (a Google Doc, opened in a
 * new tab). The union keeps the render side from having to know about drafts.
 */
export type SnapshotRules = { kind: 'markdown'; markdown: string } | { kind: 'link'; url: string };

/** Resolve a context's rules to the single publishable form, or nothing. */
export function resolveSnapshotRules(rules: ContextRules | undefined): SnapshotRules | undefined {
  if (!rules) return undefined;
  if (rules.mode === 'gdoc') {
    const url = rules.gdocUrl?.trim();
    // Defensive: only ever publish a Google-Doc link (the input enforces this too).
    return url && isGoogleDocsUrl(url) ? { kind: 'link', url } : undefined;
  }
  const md = rules.markdown?.trim();
  return md ? { kind: 'markdown', markdown: md } : undefined;
}

/**
 * A scoring rule set as a board publishes it — the round-relevant part of the
 * host's `ScoringSettings`, defaults resolved, disabled terms dropped. Its
 * fields keep ScoringSettings' names, so it scores as-is.
 */
export interface SnapshotScoring {
  scorer: ScorerKind;
  /** The enabled terms, in order. */
  formula: Formula;
  dedupe: DedupeMode;
  ties: TieSettings;
  teamMode: TeamMode;
  lowerWins: boolean;
}

/** How the competition is decided: the format's settings, minus the seed list. */
export type SnapshotFormatRules = Omit<CompetitionFormat, 'seeds'>;

/** Everything the Scoring page explains and lets people try. */
export interface SnapshotScoringRules {
  /** The rules in force now — what the next round is scored with. */
  current: SnapshotScoring;
  format: SnapshotFormatRules;
  /**
   * Rule sets some published rounds were scored with instead (the host changed
   * the formula mid-season), each with the round numbers that used it. Wording
   * (labels, notes) never makes a set count as different.
   */
  earlier?: { rules: SnapshotScoring; rounds: number[] }[];
}

export interface LeaderboardSnapshot {
  /** Present when the host has the live round switched on: see live-feed.ts. */
  liveFeed?: LiveBoardInfo;
  schemaVersion: number;
  title: string;
  format: { mode: FormatMode; label: string };
  /** 'live' = the competition is ongoing; 'final' = it's concluded. */
  status: 'live' | 'final';
  scorer: ScorerKind;
  /** Golf scoring: a lower total wins (inverts ranking + the board's bars). */
  lowerWins: boolean;
  /** Epoch ms when this snapshot was baked. */
  generatedAt: number;
  /**
   * The scoring engine that baked this snapshot (D48): `@tpg-kit/scoring` and its version. The
   * board doesn't read it: it names the engine at bake time, and a locked round's rows were scored
   * when the host locked it, so each round names its own (`SnapshotRound.engine`, D50), and that is
   * the one that explains a replayed total that differs (`engineDiffers` over a round); the replay
   * check itself never looks at either. Absent on boards baked before snapshots recorded it.
   */
  engine?: { name: string; version: string };
  includeImages: boolean;
  /** Season number, when the host set one — shown as a masthead chip. */
  season?: number;
  /** The Discord community this belongs to (e.g. "CG"). Absent = none — the
   *  board isn't listed under any community. Never defaulted. */
  discordServer?: string;
  /** Signup/submissions Discord thread link — a "join here" CTA on Overview. */
  discordThreadUrl?: string;
  /** Competition rules, published as a Rules tab (markdown or a doc link). */
  rules?: SnapshotRules;
  /**
   * The game's colour (#rrggbb) — tints its card on the Games overview.
   * Absent = the overview's default accent.
   */
  accent?: string;
  /**
   * Board pages the host chose to hide (ids from BOARD_TABS). Absent = show
   * everything — the default, and what every pre-existing board means.
   */
  hiddenTabs?: string[];
  /**
   * How close counts as a 5K, in metres. Absent = 100 m — TPG's own rule, and
   * what every board published before the setting existed means.
   */
  fiveKMeters?: number;
  /**
   * The unit this TPG counts in: what the board shows distances in to anyone
   * who hasn't picked a unit of their own. Absent = km. Every distance in the
   * snapshot itself is in km.
   */
  distanceUnit?: DistanceUnit;
  /**
   * The scoring rules, for the Scoring page. Absent when the host hid that page
   * (the formula then stays off the board entirely) and on boards published
   * before it existed.
   */
  scoring?: SnapshotScoringRules;
  competitors: SnapshotCompetitor[];
  standings: AnyStandings;
  rounds: SnapshotRound[];
  stats: StatItem[];
  /** The next round's committed Fair Draw, when one is pending (drives the countdown). */
  upcoming?: UpcomingDraw;
  /**
   * The competition's seed pool, pre-sampled from round 1's draw at publish
   * time — a flat [lat, lng, …] array (see lib/leaderboard/pool-seeds). Lets
   * the board rate players against the real target distribution (a Japan-only
   * game rates Japan coverage) WITHOUT shipping the generator's raw settings:
   * a big custom GeoJSON used to blow the publish size cap and make every
   * viewer redo the constrained sampling. No PII: sample coords reveal the
   * draw area, the same thing a Fair Draw contract publishes.
   */
  poolSeeds?: number[];
  /**
   * LEGACY (pre-poolSeeds boards): round 1's raw generation settings. Never
   * written by new publishes — read-only support so already-published boards
   * keep their area-rated seeds until their next update.
   */
  generation?: GenerationSettings;
}

// ─── Builder (Host side) ─────────────────────────────────────

export interface BuildSnapshotArgs {
  title: string;
  rounds: HostRound[];
  format: CompetitionFormat;
  teams: HostTeam[];
  /** Resolve a player id to a display name (from the global registry). */
  nameOf: (id: string) => string;
  scorer: ScorerKind;
  /** Golf scoring: lower total wins. */
  lowerWins: boolean;
  status: 'live' | 'final';
  includeImages: boolean;
  /** Pass an explicit timestamp (Date.now()) so the function stays testable. */
  generatedAt: number;
  /** Season number, if the host set one. */
  season?: number;
  /** Discord community running it — only a server the publisher is in. */
  discordServer?: string;
  /** Signup/submissions Discord thread link. */
  discordThreadUrl?: string;
  /** The context's rules — resolved to the active form at bake time. */
  rules?: ContextRules;
  /** The game's colour (#rrggbb) for the Games overview card. */
  accent?: string;
  /** Board pages the host hides (BOARD_TABS ids). Empty/undefined = show all. */
  hiddenTabs?: string[];
  /** The host's 5K distance in metres; absent/100 = TPG's default. */
  fiveKMeters?: number;
  /** The unit the TPG counts in; absent = km. */
  distanceUnit?: DistanceUnit;
  /**
   * The scoring rules in force now (the context's `scoring`). Published for
   * the Scoring page unless the host hides it; each round's own rules come
   * from its snapshot.
   */
  scoring?: ScoringSettings;
  /**
   * Index of the round that is still live (the host's active round, folded in
   * with on-the-fly results). Marks that round `live` in the snapshot. Omit when
   * publishing only finalized rounds.
   */
  liveRoundIndex?: number;
  /** The pending (committed, not yet drawn) Fair Draw, if any. */
  upcoming?: UpcomingDraw;
  /**
   * The pre-sampled seed pool (encoded — see lib/leaderboard/pool-seeds).
   * Callers sample it with `bakePoolSeeds(rounds)` before building; this stays
   * a plain argument so buildSnapshot itself remains pure and synchronous.
   */
  poolSeeds?: number[];
  /**
   * Synchronous coord → "🇯🇵 Japan" lookup, pre-resolved by the publish paths
   * (`bakeTargetLocator` — see lib/leaderboard/target-locations). Labels each
   * baked target so the board and the Games card can show where a round is
   * without re-geocoding. Optional: omitted (or unresolvable coords) just
   * leaves targets unlabelled.
   */
  locateTarget?: (coord: Coordinate) => string | undefined;
  /**
   * What players with a Discord account go by on this board, worked out first
   * by the publish paths (`bakePublicIds`) as hashing is async. Every id in the
   * inputs is remapped through it, so this stays pure and synchronous.
   */
  publicIds?: PublicIds;
  /** The current round is switched on live: bake what the board needs to read its feed. */
  liveFeed?: boolean;
  /**
   * The round in play, held back from the board because it runs on the bot and
   * the live round is on (see `roundHeldBack`): none of its rows and nothing in
   * the standings. What the host gave it by hand goes to the board's feed info.
   */
  inPlay?: HostRound;
  /**
   * That same round once it has opened on the bot, so its target is public in
   * the thread: the board shows its targets and nothing else (`isTargetOnly`),
   * and nothing is ever scored from it. Never pass a round that hasn't opened.
   */
  heldRound?: HostRound;
  /** Worked out on a visitor's screen and sent nowhere (the live fold), so the last check has nothing to guard. */
  unpublished?: boolean;
}

/** Ordered (key, name) competitors as a standings variant ranks them. */
function standingsOrder(st: AnyStandings): { key: string; name: string }[] {
  switch (st.kind) {
    case 'standard':
    case 'gauntlet':
    case 'swiss':
      return st.rows.map((r) => ({ key: r.key, name: r.name }));
    case 'group':
      return st.groups.flatMap((g) => g.rows.map((r) => ({ key: r.key, name: r.name })));
    case 'bracket': {
      const out: { key: string; name: string }[] = [];
      for (const round of st.rounds) {
        for (const m of round.matches) {
          out.push({ key: m.a, name: m.aName });
          if (m.b && m.bName) out.push({ key: m.b, name: m.bName });
        }
      }
      return out;
    }
    default:
      return [];
  }
}

/**
 * A row's display names, resolved to the canonical registry nickname via its
 * stable ids (falling back to the name it submitted under when a player isn't in
 * the registry). This is what the public field analysis matches against the
 * tracker — so a decorated/misspelled submission still resolves to the player.
 */
function displayNames(row: HostLeaderboardRow, nameOf: (id: string) => string): string[] {
  if (!row.playerIds?.length) return row.players;
  return row.playerIds.map((id, i) => {
    const n = nameOf(id);
    return n && n !== id ? n : (row.players[i] ?? n);
  });
}

/**
 * Carry each row's "score as" ruling onto its baked row. A manual tie names
 * the competitors it ties with — resolved from competitor keys to the baked
 * names of this round's rows (the board never sees keys for this).
 */
function bakeScoreAs(source: HostLeaderboardRow[], baked: SnapshotRow[]): void {
  const nameByKey = new Map(source.map((row, i) => [competitorKey(row.playerIds ?? []), baked[i].name]));
  source.forEach((row, i) => {
    if (!row.scoreAs) return;
    const tiedWith = (row.scoreAs.tiedWith ?? []).map((k) => nameByKey.get(k)).filter((n): n is string => !!n);
    baked[i].scoreAs = {
      ...(row.scoreAs.note ? { note: row.scoreAs.note } : {}),
      ...(tiedWith.length ? { tiedWith } : {}),
    };
  });
}

/** What a host gave a round by hand, read the one way a board ever reads it. */
function handGivenReader(r: HostRound, scoringShown: boolean, gauntlet: boolean) {
  const snap = r.snapshot;
  // With the Scoring page shown, each row carries the hand-given bonuses (and
  // gauntlet immunity) it got, so the page can replay the round exactly.
  const reviewTerms = scoringShown ? reviewTermsOf(snap.scoring.formula ?? migrateRulesToFormula(snap.scoring.rules ?? [])) : [];
  const immune = scoringShown && gauntlet ? immuneKeys(snap) : null;
  return {
    marks: (row: HostLeaderboardRow) => (reviewTerms.length > 0 ? marksFor(snap.threadMessages, row.playerIds ?? [], reviewTerms) : undefined),
    immune: (row: HostLeaderboardRow) => !!immune?.has(competitorKey(row.playerIds ?? [])),
    // Narrowed to the ones the engine actually applied (a stale pick — someone
    // already out — never reaches the board).
    manualEliminated: (r.manualEliminations ?? []).map((m) => m.key).filter((k) => r.outcome?.eliminated.includes(k)),
  };
}

/**
 * What the board may know about the round in play: its number and the host's
 * own decisions, by competitor. No rows and no coordinates, so a "score as"
 * ruling (a spot on the map) waits until the round is scored. A board with no
 * Scoring page can't act on any of it, so it gets none of it.
 */
export function handGivenIn(r: HostRound, format: CompetitionFormat, scoringShown: boolean): LiveHandGiven | undefined {
  if (!r.botRoundId) return undefined;
  const read = handGivenReader(r, scoringShown, format.mode === 'gauntlet');
  const marks: LiveHandGiven['marks'] = {};
  const immune: string[] = [];
  for (const row of r.outcome?.rows ?? []) {
    const key = competitorKey(row.playerIds ?? []);
    const given = read.marks(row);
    if (given) marks[key] = given;
    if (read.immune(row)) immune.push(key);
  }
  return { botRoundId: r.botRoundId, index: r.index, marks, immune, manualEliminated: scoringShown ? read.manualEliminated : [] };
}

function bakeTargets(snap: RoundSnapshot, locateTarget?: (coord: Coordinate) => string | undefined): SnapshotTarget[] {
  const targets: SnapshotTarget[] = [];
  for (const t of snap.targets) {
    const coord = parseCoordinate(t.input);
    if (!coord) continue;
    const target: SnapshotTarget = { coord };
    const lineEnd = t.lineEndInput ? parseCoordinate(t.lineEndInput) : null;
    if (lineEnd) target.lineEnd = lineEnd;
    if (snap.targetMode === 'circle') target.radius = snap.circleRadius;
    const location = locateTarget?.(coord);
    if (location) target.location = location;
    targets.push(target);
  }
  return targets;
}

/** The engine that scored a round, as its own copy, when the round names one that is a name and a version (D50). */
function engineOf(r: HostRound): SnapshotRound['engine'] {
  const engine: unknown = r.scoredBy;
  if (!engine || typeof engine !== 'object') return undefined;
  const { name, version } = engine as Record<string, unknown>;
  return typeof name === 'string' && typeof version === 'string' ? { name, version } : undefined;
}

/** A round drawn provably-fairly carries its proof pointer, for a quiet "verify draw" link. */
function fairDrawOf(snap: RoundSnapshot): SnapshotRound['fairDraw'] {
  const fd = snap.fairDraw;
  return fd?.committed && fd.result ? { code: fd.committed.code, specHash: fd.committed.specHash } : undefined;
}

/**
 * The round in play as the stored board has it while the feed carries its posts:
 * the targets, which are public in the thread already, and no sign of who's
 * played. Null when it has no target to show.
 */
function bakeHeldRound(r: HostRound, locateTarget?: (coord: Coordinate) => string | undefined): SnapshotRound | null {
  const targets = bakeTargets(r.snapshot, locateTarget);
  if (targets.length === 0) return null;
  const fairDraw = fairDrawOf(r.snapshot);
  return {
    index: r.index,
    ...(r.name ? { name: r.name } : {}),
    summary: '',
    targetMode: r.snapshot.targetMode,
    targets,
    rows: [],
    live: true,
    ...(r.botRoundId ? { botRoundId: r.botRoundId } : {}),
    ...(fairDraw ? { fairDraw } : {}),
  };
}

function bakeRound(
  r: HostRound,
  includeImages: boolean,
  live: boolean,
  nameOf: (id: string) => string,
  locateTarget?: (coord: Coordinate) => string | undefined,
  scoringShown = false,
  gauntlet = false,
): SnapshotRound {
  const snap = r.snapshot;
  const given = handGivenReader(r, scoringShown, gauntlet);
  const targets = bakeTargets(snap, locateTarget);

  const rows: SnapshotRow[] = (r.outcome?.rows ?? []).map((row) => {
    // Canonical nicknames (for display + tracker matching). Solo rows adopt the
    // nickname as their name too; team names keep their composed label.
    const names = displayNames(row, nameOf);
    const out: SnapshotRow = {
      rank: row.rank,
      name: names.length === 1 ? names[0] : row.name,
      players: names,
      playerIds: row.playerIds ?? [],
      coord: row.coord,
      sourceCoords: row.sourceCoords,
      distanceKm: row.distanceKm,
      points: row.points,
    };
    if (row.scoredAt) out.scoredAt = row.scoredAt;
    if (row.location) out.location = row.location;
    if (includeImages && row.imageUrls.length > 0) out.imageUrls = row.imageUrls;
    const marks = given.marks(row);
    if (marks) out.marks = marks;
    if (given.immune(row)) out.immune = true;
    return out;
  });
  bakeScoreAs(r.outcome?.rows ?? [], rows);

  const summary = r.outcome?.summary ?? '';
  const { manualEliminated } = given;
  const fairDraw = fairDrawOf(snap);
  const engine = engineOf(r);
  return {
    index: r.index,
    ...(r.name ? { name: r.name } : {}),
    // A live round hasn't decided eliminations yet — soften "eliminated" copy.
    summary: live ? liveRoundSummary(summary) : summary,
    targetMode: snap.targetMode,
    targets,
    rows,
    ...(r.outcome?.matches && r.outcome.matches.length > 0 ? { matches: r.outcome.matches } : {}),
    ...(manualEliminated.length > 0 ? { manualEliminated } : {}),
    ...(live ? { live: true } : {}),
    ...(r.botRoundId ? { botRoundId: r.botRoundId } : {}),
    ...(fairDraw ? { fairDraw } : {}),
    ...(engine ? { engine } : {}),
  };
}

// ─── Scoring rules (the Scoring page) ────────────────────────

/** A context's (or round's) scoring as the board publishes it. */
export function publishedScoring(s: ScoringSettings): SnapshotScoring {
  const formula = s.formula ?? migrateRulesToFormula(s.rules ?? []);
  return {
    scorer: s.scorer,
    formula: { terms: formula.terms.filter((t) => t.enabled).map((t) => JSON.parse(JSON.stringify(t))) },
    dedupe: s.dedupe,
    ties: s.ties ?? { mode: 'standard', tolerance: 0, unit: 'km' },
    teamMode: s.teamMode ?? 'individual',
    lowerWins: s.lowerWins ?? false,
  };
}

/** JSON with sorted keys, so two copies of the same rules compare equal. */
function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const keys = Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

/** What a rule set scores — wording (labels, the host's notes) left out. */
export function scoringIdentity(s: SnapshotScoring): string {
  const terms = s.formula.terms.map((t) => {
    const { label: _label, note: _note, ...rest } = t;
    return rest;
  });
  return stableJson({ ...s, formula: { terms } });
}

function bakeScoring(rounds: HostRound[], current: ScoringSettings, format: CompetitionFormat): SnapshotScoringRules {
  const cur = publishedScoring(current);
  const curId = scoringIdentity(cur);
  const earlier = new Map<string, { rules: SnapshotScoring; rounds: number[] }>();
  for (const r of rounds) {
    const rules = publishedScoring(r.snapshot.scoring);
    const id = scoringIdentity(rules);
    if (id === curId) continue;
    const group = earlier.get(id) ?? { rules, rounds: [] };
    group.rounds.push(r.index);
    earlier.set(id, group);
  }
  const { seeds: _seeds, ...rules } = format;
  return {
    current: cur,
    format: JSON.parse(JSON.stringify(rules)),
    ...(earlier.size > 0 ? { earlier: [...earlier.values()] } : {}),
  };
}

/**
 * Bake a competition into a public snapshot. Pure: pass `generatedAt` in so the
 * output is deterministic for a given input (and unit-testable).
 */
export function buildSnapshot(input: BuildSnapshotArgs): LeaderboardSnapshot {
  const args: BuildSnapshotArgs = input.publicIds ? { ...input, ...toPublicInputs(input, input.publicIds) } : input;
  const locked = args.rounds.filter((r) => r.status === 'locked' && r.outcome);

  // The round in play doesn't count here. It only says whether the roster plays
  // as teams while nothing has been scored yet, as it did when it was baked.
  const standings = computeStandings(
    args.inPlay ? [...args.rounds, { ...args.inPlay, status: 'active', outcome: undefined }] : args.rounds,
    args.format,
    args.teams,
    args.nameOf,
  );
  const stats = competitionStats(args.rounds, args.format, args.teams);

  // Assign stable colors: standings order first (winners first), then anyone
  // only ever seen in a round leaderboard.
  const competitors: SnapshotCompetitor[] = [];
  const seen = new Set<string>();
  const push = (key: string, name: string) => {
    if (!key || seen.has(key)) return;
    seen.add(key);
    competitors.push({ key, name, color: competitorColor(competitors.length) });
  };
  for (const c of standingsOrder(standings)) push(c.key, c.name);
  for (const r of locked) {
    for (const row of r.outcome!.rows) {
      push(competitorKey(row.playerIds ?? []), row.name);
    }
  }
  // Prefer the canonical nickname for solo competitors (a single-id key), so the
  // analysis tabs / colors read the same name the round rows do.
  for (const c of competitors) {
    if (c.key.includes('|')) continue;
    const n = args.nameOf(c.key);
    if (n && n !== c.key) c.name = n;
  }

  // A hidden Rules tab means the rules content shouldn't ship at all — truly
  // hidden, not just unlisted (and the payload stays lean).
  const rules = args.hiddenTabs?.includes('rules') ? undefined : resolveSnapshotRules(args.rules);
  const threadUrl = args.discordThreadUrl?.trim();
  // Defensive: only a well-formed #rrggbb ever reaches a published board.
  const accent = normalizeHexColor(args.accent);
  const fiveKMeters = normalizeFiveKMeters(args.fiveKMeters);
  // A hidden Scoring page keeps the formula off the board, like Rules.
  const scoringShown = !!args.scoring && !args.hiddenTabs?.includes('scoring');
  const scoring = scoringShown ? bakeScoring(locked, args.scoring!, args.format) : undefined;
  // A finished board has no round in play, so it never carries one with no results.
  const held = args.heldRound && args.status !== 'final' ? bakeHeldRound(args.heldRound, args.locateTarget) : null;

  const snapshot: LeaderboardSnapshot = {
    schemaVersion: LEADERBOARD_SCHEMA_VERSION,
    title: args.title,
    format: { mode: args.format.mode, label: formatLabel(args.format) },
    status: args.status,
    scorer: args.scorer,
    lowerWins: args.lowerWins,
    generatedAt: args.generatedAt,
    // A copy, so nothing that edits a board can change the constant.
    engine: { ...SCORING_ENGINE },
    includeImages: args.includeImages,
    // The Discord community, when it has one. No default: a board only goes
    // where its host is a member (the publish flows gate it).
    ...(args.discordServer?.trim() ? { discordServer: args.discordServer.trim() } : {}),
    ...(args.season != null && Number.isFinite(args.season) ? { season: args.season } : {}),
    ...(threadUrl ? { discordThreadUrl: threadUrl } : {}),
    ...(rules ? { rules } : {}),
    ...(accent ? { accent } : {}),
    ...(args.hiddenTabs?.length ? { hiddenTabs: args.hiddenTabs } : {}),
    ...(fiveKMeters ? { fiveKMeters } : {}),
    ...(isDistanceUnit(args.distanceUnit) && args.distanceUnit !== 'km' ? { distanceUnit: args.distanceUnit } : {}),
    ...(scoring ? { scoring } : {}),
    competitors,
    standings,
    rounds: [
      ...locked.map((r) =>
        bakeRound(r, args.includeImages, r.index === args.liveRoundIndex, args.nameOf, args.locateTarget, scoringShown, args.format.mode === 'gauntlet'),
      ),
      ...(held ? [held] : []),
    ],
    stats,
    ...(args.upcoming ? { upcoming: args.upcoming } : {}),
    ...(args.poolSeeds?.length ? { poolSeeds: args.poolSeeds } : {}),
    ...(args.liveFeed
      ? { liveFeed: bakeLiveFeed(input.teams, args.teams, input.publicIds, args.inPlay && handGivenIn(args.inPlay, args.format, scoringShown)) }
      : {}),
  };
  if (!args.unpublished) assertNoDiscordIds(snapshot, input.publicIds);
  return snapshot;
}

/**
 * What the board needs to make sense of a live feed. `roster` is the host's,
 * `shown` the same teams in board ids. `players` only has anyone whose board id
 * isn't the id their posts carry; for now that's nobody, as a Discord-linked
 * player's board id IS that id.
 */
function bakeLiveFeed(roster: HostTeam[], shown: HostTeam[], ids: PublicIds | undefined, handGiven: LiveHandGiven | undefined): LiveBoardInfo {
  const players: Record<string, string> = {};
  for (const team of roster) {
    for (const id of team.memberIds) {
      const postedAs = ids?.live.get(id);
      const boardId = ids?.byId.get(id) ?? id;
      if (postedAs && postedAs !== boardId) players[postedAs] = boardId;
    }
  }
  return {
    players,
    teams: shown.map((team) => ({ ...(team.name?.trim() ? { name: team.name.trim() } : {}), memberIds: [...team.memberIds] })),
    ...(handGiven ? { handGiven } : {}),
  };
}

// ─── Combined-rounds KML ─────────────────────────────────────

/** Adapt a baked snapshot row back to the shape the host KML formatter reads. */
function kmlRow(row: SnapshotRow): HostLeaderboardRow {
  return {
    name: row.name,
    players: row.players,
    playerIds: row.playerIds ?? [],
    coord: row.coord,
    sourceCoords: row.sourceCoords,
    distanceKm: row.distanceKm,
    rank: row.rank,
    points: row.points,
    breakdown: [],
    imageUrls: row.imageUrls ?? [],
    ...(row.location ? { location: row.location } : {}),
  };
}

/**
 * A round's targets carry structure a copy-paste can't when there are several
 * of them, or when one is a line (two endpoints + the geodesic between them).
 * That's when the board offers a targets-only KML download — a single point
 * target is easier grabbed with "Copy".
 */
export function hasComplexTargets(round: SnapshotRound): boolean {
  return round.targets.length > 1 || round.targets.some((t) => !!t.lineEnd);
}

/**
 * Targets-only KML for one round — no submissions — for players who want the
 * round in Google My Maps. One folder (→ one My Maps layer), styled exactly
 * like the host exports (black pin per point, black geodesic per line).
 */
export function roundTargetsKML(snapshot: LeaderboardSnapshot, round: SnapshotRound): string {
  const label = round.name ? `Round ${round.index} — ${round.name}` : `Round ${round.index}`;
  const targets = round.targets.map((t): ScoreTarget => ({ coord: t.coord, lineEnd: t.lineEnd ?? null }));
  return competitionKML(`${snapshot.title} — ${label} targets`, [{ label, rows: [], targets, mode: round.targetMode }]);
}

/**
 * Build the combined-rounds KML for a published board: one top-level folder per
 * round ("Round 1", "Round 2", …), each styled exactly like the host tool's own
 * KML export. Derived from the same snapshot the board serves, so the `.kml`
 * endpoint can never drift from the board. Screenshots are never embedded —
 * this mirrors the host's whole-competition export (privacy-safe, machine-facing).
 */
export function snapshotToKML(snapshot: LeaderboardSnapshot): string {
  const rounds: RoundKML[] = snapshot.rounds.map((r) => ({
    label: `Round ${r.index}${r.name ? ` — ${r.name}` : ''}`,
    rows: r.rows.map(kmlRow),
    targets: r.targets.map((t): ScoreTarget => ({ coord: t.coord, lineEnd: t.lineEnd ?? null })),
    mode: r.targetMode,
  }));
  return competitionKML(snapshot.title, rounds);
}

// ─── Render-side helpers (page) ──────────────────────────────

/**
 * The round in play as it was published to be read through the feed, with no feed
 * folded over it: the board knows its targets and nothing about who has played,
 * so it can't say anyone is safe, cut or missing. A live round the engine scored
 * always has a summary, even with no submissions, which is what tells them apart.
 */
export function isTargetOnly(round: SnapshotRound): boolean {
  return !!round.live && round.rows.length === 0 && !round.summary;
}

/**
 * The board (D48), or one of its rounds (D50), names a scoring engine other than `current`, the one
 * replaying it: what lets a board explain a replayed total that differs from the published one. Any
 * difference in the name or the version counts. One that names no engine (baked or locked before
 * they recorded it, or with a field that isn't a name and a version) gives false: its engine is
 * unknown, so there's nothing to explain it with. A round's own engine is the one that scored its
 * rows; a round that names none is unknown even on a board that names one.
 */
export function engineDiffers(named: { readonly engine?: unknown }, current: ScoringEngine = SCORING_ENGINE): boolean {
  const engine: unknown = named.engine;
  if (!engine || typeof engine !== 'object') return false;
  const { name, version } = engine as Record<string, unknown>;
  if (typeof name !== 'string' || typeof version !== 'string') return false;
  return name !== current.name || version !== current.version;
}

/** Map a competitor key → its assigned color (falls back to neutral). */
export function colorMapOf(snapshot: LeaderboardSnapshot): Map<string, string> {
  const m = new Map<string, string>();
  for (const c of snapshot.competitors) m.set(c.key, c.color);
  return m;
}

/**
 * A row's competitor key. New snapshots key by stable player ids; snapshots
 * baked before the player-identity model have no `playerIds`, so fall back to
 * the original lowercased-name key they were baked with — keeping every already
 * published board working (colors, head-to-head, selection all key off this).
 */
export function rowKey(row: { playerIds?: string[]; players?: string[]; name?: string }): string {
  if (row.playerIds?.length) return competitorKey(row.playerIds);
  const names = row.players?.length ? row.players : row.name ? [row.name] : [];
  return names
    .map((n) => n.trim().toLowerCase())
    .filter(Boolean)
    .sort()
    .join('|');
}
