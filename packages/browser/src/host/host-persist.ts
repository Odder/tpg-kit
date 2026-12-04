/**
 * Host state persistence: defaults, validation, and the storage layer.
 *
 * Competitions used to live in localStorage, where a long season (every round
 * snapshot carries its full generation settings, custom GeoJSON and parsed
 * Discord thread) could fill the shared ~5 MB quota by itself and silently
 * starve every other feature's saves. They now live in IndexedDB via the
 * fail-soft KV layer (lib/storage/kv), one record per competition, with a
 * one-time migration off the legacy `tpg_host_*` localStorage keys.
 *
 * This module is deliberately free of Solid signals so the migration and the
 * readers/writers are unit-testable; stores/host.ts owns the live state and
 * calls into it.
 */

import { kvGetAll, kvSet, kvRemove } from '../storage/kv';
import { DEFAULT_EXPORT_FORMAT, type ExportFormat } from '@tpg-kit/format';
import { migrateRulesToFormula, DEFAULT_FORMULA } from '@tpg-kit/scoring';
import { migrateIdentity } from '@tpg-kit/scoring';
import type { Formula, HostRound, TieSettings } from '@tpg-kit/scoring';
import type { AnnouncementTemplate, HostConfig, MessageSettings, ScoringSettings, HostTeam, HostPlayer } from '@tpg-kit/scoring';
import type { GeneratedTarget, GenerationSettings, NamedGenerator } from '@tpg-kit/targets';
import type { ParsedThreadMessage, SubmissionEntry } from '@tpg-kit/import';

export function uid(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

// ─── Defaults ────────────────────────────────────────────────

export const DEFAULT_TEMPLATE = ['🌍 **New TPG round!**', '', '{targets}', '', 'Post your photo + coordinates below 👇'].join('\n');

export const DEFAULT_TARGET_LINE = '📍 **Target {i}:** `{coords}` — <{gmaps}>';
export const DEFAULT_LINE_TARGET_LINE = '📍 **Line {i}:** `{coords}` → `{coords2}` — <{gmaps}> | <{gmaps2}>';

/** Per-result line for {results}/{podium} — leaderboard export vocabulary. */
export const DEFAULT_RESULT_LINE = '{medal} **{name}** — {distance} {unit}';

export const DEFAULT_RESULTS_TEMPLATE = ['🏆 **Round {round} podium**', '', '{results:top:3}', '', 'Well played, everyone!'].join('\n');

export function defaultGeneration(overrides: Partial<GenerationSettings> = {}): GenerationSettings {
  return {
    area: 'world',
    countryCodes: [],
    customGeoJson: '',
    customGeoJsonName: '',
    targetMode: 'point',
    targetCount: 1,
    minSeparationKm: 0,
    maxSeparationKm: 0,
    samplingMode: 'area',
    excludedRegions: [],
    regionWeights: [],
    exclusions: [],
    minRegionsTouched: 0,
    maxRegionsTouched: 0,
    sampleOutside: false,
    datasetScope: 'inside',
    circleRadiusKm: 500,
    minLineLengthKm: 0,
    maxLineLengthKm: 0,
    minLineLandKm: 0,
    lineKeepWithinRegions: false,
    lineNoIntersect: false,
    lineAnchor: 'endpoints',
    lineAnchorPoints: [],
    lineIntersectCount: 1,
    biasMode: 'none',
    biasProperty: '',
    biasStrength: 1,
    biasScale: 'linear',
    biasFloor: 0.05,
    biasClamp: false,
    biasInvert: false,
    ...overrides,
  };
}

export function defaultMessage(overrides: Partial<MessageSettings> = {}): MessageSettings {
  return {
    template: DEFAULT_TEMPLATE,
    targetLine: DEFAULT_TARGET_LINE,
    coordPrecision: 6,
    announcements: defaultAnnouncements(),
    seededDefaults: true,
    ...overrides,
  };
}

/** A fresh announcement seeded with the stock "new round" message. */
export function defaultAnnouncement(name = 'New round'): AnnouncementTemplate {
  return { id: uid(), name, template: DEFAULT_TEMPLATE, targetLine: DEFAULT_TARGET_LINE, resultLine: DEFAULT_RESULT_LINE };
}

/** A fresh results announcement — {podium} renders the round's top finishers. */
export function resultsAnnouncement(name = 'Results'): AnnouncementTemplate {
  return { id: uid(), name, template: DEFAULT_RESULTS_TEMPLATE, targetLine: DEFAULT_TARGET_LINE, resultLine: DEFAULT_RESULT_LINE };
}

/** A blank announcement — an empty canvas for a custom message. */
export function blankAnnouncement(name = 'Message'): AnnouncementTemplate {
  return { id: uid(), name, template: '', targetLine: DEFAULT_TARGET_LINE, resultLine: DEFAULT_RESULT_LINE };
}

/** The default set every context ships with — the three named templates. */
export function defaultAnnouncements(): AnnouncementTemplate[] {
  return [defaultAnnouncement(), reminderAnnouncement(), resultsAnnouncement()];
}

export const DEFAULT_REMINDER_TEMPLATE = ['⏰ **Round {round} ends {end:relative}!**', '', 'Still waiting on: {missing}'].join('\n');

/** A fresh submission-reminder announcement ({missing} fills from the roster). */
export function reminderAnnouncement(name = 'Reminder'): AnnouncementTemplate {
  return { id: uid(), name, template: DEFAULT_REMINDER_TEMPLATE, targetLine: DEFAULT_TARGET_LINE, resultLine: DEFAULT_RESULT_LINE };
}

function defaultTies(): TieSettings {
  return { mode: 'standard', tolerance: 0, unit: 'km' };
}

export function defaultScoring(overrides: Partial<ScoringSettings> = {}): ScoringSettings {
  const { rules, formula, ...rest } = overrides;
  const f = formula ?? (rules ? migrateRulesToFormula(rules) : DEFAULT_FORMULA);
  return {
    scorer: 'closest',
    dedupe: 'last',
    formula: JSON.parse(JSON.stringify(f)) as Formula, // clone so presets aren't shared
    ties: defaultTies(),
    ...rest,
  };
}

/** Ensure a scoring config has a formula + tie settings (older configs lack them). */
function ensureFormula(scoring: ScoringSettings): ScoringSettings {
  const next = { ...scoring };
  if (!next.formula || !Array.isArray(next.formula.terms)) {
    next.formula = migrateRulesToFormula(next.rules ?? []);
  }
  if (!next.ties) next.ties = defaultTies();
  return next;
}

const cloneJson = <T>(v: T): T => JSON.parse(JSON.stringify(v));

/**
 * Ensure the named-generator library exists. Pre-library configs carried a
 * single `generation` blob — wrap it as "Generator 1" with a STABLE id, so
 * re-normalizing before the first persist can't mint a different id (follower
 * tabs and round `generatorId` tags stay consistent). The `generation` buffer
 * is what the user last edited, so it wins over the selected entry's copy.
 */
function ensureGenerators(config: HostConfig): HostConfig {
  const valid = (config.generators ?? []).filter((g) => g && typeof g.id === 'string' && typeof g.name === 'string' && !!g.settings);
  if (valid.length === 0) {
    const generation = config.generation ?? defaultGeneration();
    const gen: NamedGenerator = { id: 'legacy', name: 'Generator 1', settings: cloneJson(generation) };
    return { ...config, generation, generators: [gen], selectedGeneratorId: gen.id };
  }
  const selected = valid.find((g) => g.id === config.selectedGeneratorId) ?? valid[0];
  const generation = config.generation ?? cloneJson(selected.settings);
  const generators = valid.map((g) => (g.id === selected.id ? { ...g, settings: cloneJson(generation) } : g));
  return { ...config, generation, generators, selectedGeneratorId: selected.id };
}

/** Locked rounds keep the number they were locked with; unlocked rounds follow
 *  their position in the timeline (so "round 5 / 3" can't happen). Numbering
 *  starts at `firstRoundNumber` — a season continuing a community-wide count
 *  can open with, say, round 326. */
export function reindexRounds(list: HostRound[], firstRoundNumber = 1): HostRound[] {
  let prev = sanitizeFirstRoundNumber(firstRoundNumber) - 1;
  return list.map((r) => {
    const index = r.status === 'locked' ? r.index : prev + 1;
    prev = index;
    return index === r.index ? r : { ...r, index };
  });
}

/** A usable first-round number: a positive integer, else the default 1. */
export function sanitizeFirstRoundNumber(n: unknown): number {
  return typeof n === 'number' && Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
}

/**
 * Guarantee every round has a UNIQUE, non-empty id, and that `currentRoundId`
 * resolves to exactly one round.
 *
 * A round is identified everywhere by its id: `currentRound`/`selectRound` find
 * by id, and every edit to a round addresses it as `{ id }` in the host
 * database. A duplicate or empty id therefore makes two
 * rounds indistinguishable — reviewing one round's submission overwrites its
 * twin's snapshot ("reviewing round 2 deletes everything"), the round can't be
 * addressed ("round 2 doesn't exist") or published, and NO amount of editing
 * submissions fixes it because the defect is the id, not the data. This repairs
 * it: keep the first occurrence of each id, mint a fresh id for any empty or
 * duplicate one, and re-point `currentRoundId` at the round it meant (the
 * unique old match, else the last unlocked round, else the last round).
 * Idempotent — a healthy timeline passes through untouched.
 */
function ensureUniqueRoundIds(rounds: HostRound[], currentRoundId: string | undefined): { rounds: HostRound[]; currentRoundId: string | undefined } {
  const old = typeof currentRoundId === 'string' ? currentRoundId : '';
  const matches = old ? rounds.filter((r) => r.id === old) : [];
  const currentRef = matches.length === 1 ? matches[0] : ([...rounds].reverse().find((r) => r.status !== 'locked') ?? rounds[rounds.length - 1]);
  const currentIdx = currentRef ? rounds.indexOf(currentRef) : -1;

  const seen = new Set<string>();
  const out = rounds.map((r) => {
    let id = typeof r.id === 'string' ? r.id.trim() : '';
    if (!id || seen.has(id)) id = uid();
    seen.add(id);
    return id === r.id ? r : { ...r, id };
  });

  const nextCurrent = currentIdx >= 0 ? out[currentIdx].id : out[out.length - 1]?.id;
  return { rounds: out, currentRoundId: nextCurrent };
}

/**
 * Normalize the round timeline:
 * - the short-lived 'planned' status collapses into 'active' (a future round is
 *   just a round), and its `roundEnd` field becomes `endTime`;
 * - every round is given a unique, non-empty id and `currentRoundId` is repaired
 *   (see ensureUniqueRoundIds) — the guard against the id-collision corruption;
 * - the context-level message.roundEnd migrates into the current round's
 *   endTime (kept in message too, as the legacy mirror old builds read);
 * - unlocked rounds are renumbered by timeline position.
 */
function normalizeRounds(config: HostConfig): HostConfig {
  if (!config.rounds || config.rounds.length === 0) return config;
  type LegacyRound = Omit<HostRound, 'status'> & { status: HostRound['status'] | 'planned'; roundEnd?: string };
  let rounds = config.rounds.map((r) => {
    const legacy = r as unknown as LegacyRound;
    if (legacy.status !== 'planned' && legacy.roundEnd === undefined) return r;
    const { roundEnd, ...rest } = legacy;
    return {
      ...rest,
      status: legacy.status === 'planned' ? ('active' as const) : legacy.status,
      endTime: r.endTime ?? roundEnd,
    };
  });

  const fixed = ensureUniqueRoundIds(rounds, config.currentRoundId);
  rounds = fixed.rounds;
  const currentRoundId = fixed.currentRoundId;

  if (config.message?.roundEnd && currentRoundId) {
    rounds = rounds.map((r) => (r.id === currentRoundId && !r.endTime ? { ...r, endTime: config.message.roundEnd } : r));
  }
  return { ...config, currentRoundId, rounds: reindexRounds(rounds, config.firstRoundNumber) };
}

/**
 * Backfill the default template set (New round / Reminder / Results) into
 * contexts created before they all shipped — once. The `seededDefaults` flag
 * then stops it fighting a later deletion. Missing templates are detected by the
 * tokens they own, so a customized message still counts.
 */
function ensureAnnouncementDefaults(config: HostConfig): HostConfig {
  const msg = config.message;
  if (!msg || msg.seededDefaults) return config;
  const list: AnnouncementTemplate[] =
    msg.announcements && msg.announcements.length > 0
      ? [...msg.announcements]
      : [{ id: uid(), name: 'New round', template: msg.template, targetLine: msg.targetLine, resultLine: DEFAULT_RESULT_LINE }];
  const has = (re: RegExp) => list.some((a) => re.test(a.template));
  if (!has(/\{missing/)) list.push(reminderAnnouncement());
  if (!has(/\{podium|\{results|\{winner/)) list.push(resultsAnnouncement());
  return { ...config, message: { ...msg, announcements: list, seededDefaults: true } };
}

export function normalizeConfig(config: HostConfig): HostConfig {
  return normalizeRounds(ensureAnnouncementDefaults(ensureGenerators({ ...config, scoring: ensureFormula(config.scoring) })));
}

/** A fresh, empty context with sensible defaults. */
export function defaultContext(name: string): HostConfig {
  const generation = defaultGeneration({ area: 'land' });
  const generator: NamedGenerator = { id: uid(), name: 'Generator 1', settings: cloneJson(generation) };
  return {
    id: uid(),
    name,
    generation,
    generators: [generator],
    selectedGeneratorId: generator.id,
    message: defaultMessage(),
    scoring: defaultScoring(),
    exportFormat: { ...DEFAULT_EXPORT_FORMAT },
    targets: [{ input: '', lineEndInput: '' }],
    targetMode: 'point',
    circleRadius: 500,
    threadMessages: [],
    teams: [],
  };
}

export function cloneConfig(config: HostConfig): HostConfig {
  return JSON.parse(JSON.stringify(config));
}

// ─── Review records ──────────────────────────────────────────

export interface ReviewRecord {
  reviewed: boolean;
  excluded: boolean;
  /** Entry snapshot at review time — re-applied on re-import (covers manual corrections). */
  entries: SubmissionEntry[] | null;
  /** Hand-applied review bonuses (ReviewTerm id → mark/amount), re-applied on re-import. */
  bonuses?: Record<string, number>;
  /** Immunity from elimination awarded on this submission, re-applied on re-import. */
  immune?: boolean;
  at: number;
}

// ─── Storage keys ────────────────────────────────────────────

/** KV (IndexedDB) keys. One record per competition, plus small meta records. */
export const HK = {
  prefix: 'tpg_host:',
  ctxOrder: 'tpg_host:ctx-order',
  ctx: (id: string) => `tpg_host:ctx:${id}`,
  ctxPrefix: 'tpg_host:ctx:',
  active: 'tpg_host:active',
  working: 'tpg_host:working',
  roundTargets: 'tpg_host:round-targets',
  thread: 'tpg_host:thread',
  roster: 'tpg_host:roster',
  teams: 'tpg_host:teams',
  players: 'tpg_host:players',
  viewing: 'tpg_host:viewing',
  reviews: 'tpg_host:reviews',
  exportFormat: 'tpg_host:export-format',
  exportSaved: 'tpg_host:export-saved',
  formulas: 'tpg_host:formulas',
  /** Id of the auto-seeded placeholder context a brand-new user hasn't
   *  replaced yet — while set (and still matching), the Host section shows
   *  the onboarding splash instead of dropping them into "Main TPG". */
  fresh: 'tpg_host:fresh',
} as const;

/** The legacy localStorage keys (pre-IndexedDB), read once for migration. */
const LEGACY = {
  configs: 'tpg_host_configs',
  active: 'tpg_host_active_config',
  working: 'tpg_host_working',
  roundTargets: 'tpg_host_round_targets',
  thread: 'tpg_host_thread',
  roster: 'tpg_host_roster',
  teams: 'tpg_host_teams',
  viewing: 'tpg_host_viewing',
  reviews: 'tpg_host_reviews',
  exportFormat: 'tpg_host_export_format',
  exportSaved: 'tpg_host_export_saved',
  formulas: 'tpg_host_formulas',
} as const;

/** Set once the legacy localStorage state has landed in the KV store. */
const MIGRATED_KEY = 'tpg_host_idb_migrated';

// ─── Persisted state shape ───────────────────────────────────

export interface SavedExportFormat {
  id: string;
  name: string;
  format: ExportFormat;
}

export interface SavedFormula {
  id: string;
  name: string;
  formula: Formula;
}

/** Everything the host store persists, fully validated and defaulted. */
export interface PersistedHostState {
  configs: HostConfig[];
  activeId: string;
  working: HostConfig;
  roundTargets: GeneratedTarget[];
  thread: ParsedThreadMessage[];
  /** Live teams (memberIds → the global registry). Roster derives from these. */
  teams: HostTeam[];
  /** Global player registry (id-keyed identity: username/nickname/aliases/discord). */
  players: HostPlayer[];
  viewing: string | null;
  reviews: Record<string, ReviewRecord>;
  exportFormat: ExportFormat;
  exportSaved: SavedExportFormat[];
  formulas: SavedFormula[];
  /** The auto-seeded placeholder context's id while the user is brand-new
   *  (drives the Host onboarding splash), or null once they have a real one. */
  freshPlaceholderId: string | null;
  /**
   * True when the stored `working` blob belonged to a DIFFERENT context than
   * the active one and had to be rejected. The live workspace records (thread,
   * teams, targets, export format) carry no context id of their own, so they
   * belonged to that other context too — the loader hands this flag to
   * stores/host so it can rebuild the whole workspace from the active
   * context's own saved copy. See `assembleState`.
   */
  liveMismatch: boolean;
}

// ─── Validation (shared by the legacy and KV readers) ────────

/** Raw, untrusted values per slot — whatever the storage layer coughed up. */
interface RawSlots {
  configs: unknown;
  active: unknown;
  working: unknown;
  roundTargets: unknown;
  thread: unknown;
  roster: unknown;
  teams: unknown;
  players: unknown;
  viewing: unknown;
  reviews: unknown;
  exportFormat: unknown;
  exportSaved: unknown;
  formulas: unknown;
  fresh: unknown;
}

const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

export function assembleState(raw: RawSlots): PersistedHostState {
  const parsedConfigs = asArray(raw.configs) as HostConfig[];
  const seededDefault = parsedConfigs.length === 0;
  const configs = seededDefault ? [defaultContext('Main TPG')] : parsedConfigs.map(normalizeConfig);

  // The placeholder marker survives only while the seeded context is still
  // the ONLY one — any real context (wizard, import, restore) retires it.
  const freshPlaceholderId = seededDefault
    ? configs[0].id
    : typeof raw.fresh === 'string' && configs.length === 1 && configs[0].id === raw.fresh
      ? raw.fresh
      : null;

  const activeId = typeof raw.active === 'string' && configs.some((c) => c.id === raw.active) ? raw.active : configs[0].id;

  // Guard against a working blob left by another tab editing a DIFFERENT
  // context: only trust it when it has no id (legacy) or matches the active
  // context. Otherwise fall back to the saved context for activeId.
  const activeConfig = configs.find((c) => c.id === activeId) ?? configs[0];
  const w = raw.working as HostConfig | null;
  const workingOk = !!w && !!w.generation && !!w.message && !!w.scoring && (!w.id || w.id === activeId);
  const working = workingOk ? normalizeConfig(w!) : cloneConfig(activeConfig);
  // …and when it IS rejected, reject the rest of the live workspace with it.
  // `thread`, `teams`, `round-targets` and `export-format` are singleton
  // records with no context id: they describe whatever context `working`
  // described. Loading them next to a different context is how one
  // competition's submissions and roster end up folded into another on the
  // first save. stores/host rebuilds them from `activeConfig` on this flag.
  const liveMismatch = !workingOk;

  const legacyRoster = asArray(raw.roster) as string[];
  // Pre-migration teams: the stored teams (old `members` or new `memberIds`
  // shape), or solo teams synthesized from a legacy flat roster.
  const rawTeams: unknown[] = liveMismatch
    ? (activeConfig.teams ?? [])
    : Array.isArray(raw.teams)
      ? (raw.teams as unknown[])
      : legacyRoster.map((name) => ({ id: uid(), members: [name] }));

  const rawThread = liveMismatch ? (activeConfig.threadMessages ?? []) : (asArray(raw.thread) as ParsedThreadMessage[]);

  // The last Generate run. It has no home on a context (the context stores the
  // target CARD's inputs), so a mismatch simply clears it rather than showing
  // another competition's draw.
  const roundTargets = liveMismatch ? [] : (asArray(raw.roundTargets) as GeneratedTarget[]);

  const ef = (liveMismatch ? activeConfig.exportFormat : raw.exportFormat) as ExportFormat | null;
  const exportFormat = ef && typeof ef.row === 'string' && typeof ef.header === 'string' ? ef : { ...DEFAULT_EXPORT_FORMAT };

  const exportSaved = (asArray(raw.exportSaved) as SavedExportFormat[]).filter(
    (f) => f && typeof f.id === 'string' && typeof f.name === 'string' && f.format && typeof f.format.row === 'string' && typeof f.format.header === 'string',
  );

  const formulas = (asArray(raw.formulas) as SavedFormula[]).filter(
    (f) => f && typeof f.id === 'string' && typeof f.name === 'string' && f.formula && Array.isArray(f.formula.terms),
  );

  const reviews = raw.reviews && typeof raw.reviews === 'object' ? (raw.reviews as Record<string, ReviewRecord>) : {};

  // Fold every name-based reference (teams, submissions, frozen outcomes and
  // competitor keys, across ALL contexts) onto one stable, global id registry.
  // Idempotent, so this runs harmlessly on every load.
  const migrated = migrateIdentity({
    players: asArray(raw.players) as Parameters<typeof migrateIdentity>[0]['players'],
    configs,
    working,
    teams: rawTeams as Parameters<typeof migrateIdentity>[0]['teams'],
    thread: rawThread,
  });

  return {
    configs: migrated.configs,
    activeId,
    working: migrated.working,
    roundTargets,
    thread: migrated.thread,
    teams: migrated.teams,
    players: migrated.players,
    // The historical-round pointer belongs to the rejected workspace too.
    viewing: liveMismatch || typeof raw.viewing !== 'string' || !raw.viewing ? null : raw.viewing,
    reviews,
    exportFormat,
    exportSaved,
    formulas,
    freshPlaceholderId,
    liveMismatch,
  };
}

// ─── Legacy localStorage reader ──────────────────────────────

function lsJson(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw == null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}

/** True when any legacy pre-IndexedDB host data is still in localStorage. */
function legacyPresent(): boolean {
  try {
    return localStorage.getItem(LEGACY.configs) != null || localStorage.getItem(LEGACY.working) != null;
  } catch {
    return false;
  }
}

export function readLegacyState(): PersistedHostState {
  return assembleState({
    configs: lsJson(LEGACY.configs),
    active:
      lsJson(LEGACY.active) ??
      (() => {
        // The active id was stored as a bare string, not JSON.
        try {
          return localStorage.getItem(LEGACY.active);
        } catch {
          return null;
        }
      })(),
    working: lsJson(LEGACY.working),
    roundTargets: lsJson(LEGACY.roundTargets),
    thread: lsJson(LEGACY.thread),
    roster: lsJson(LEGACY.roster),
    teams: lsJson(LEGACY.teams),
    players: null, // no pre-IndexedDB analogue — the directory is a new slot
    viewing: (() => {
      try {
        return localStorage.getItem(LEGACY.viewing);
      } catch {
        return null;
      }
    })(),
    reviews: lsJson(LEGACY.reviews),
    exportFormat: lsJson(LEGACY.exportFormat),
    exportSaved: lsJson(LEGACY.exportSaved),
    formulas: lsJson(LEGACY.formulas),
    fresh: null, // legacy users have real data — never onboard them again
  });
}

function removeLegacyKeys(): void {
  try {
    for (const key of Object.values(LEGACY)) localStorage.removeItem(key);
  } catch {}
}

// ─── KV (IndexedDB) reader / writer ──────────────────────────

/** The v1 (pre host-database) store, read without writing anything. */
export async function readV1State(source?: Map<string, unknown>): Promise<PersistedHostState> {
  if (v1UsesLegacyLocalStorage()) return readLegacyState();
  return readV1KvState(source);
}

/** True while the v1 data still lives in the pre-IndexedDB localStorage keys. */
export function v1UsesLegacyLocalStorage(): boolean {
  return !isMigrated() && legacyPresent();
}

/** The pre-IndexedDB localStorage keys (raw strings), for fingerprinting. */
export function legacyLocalStorageRaw(): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const key of Object.values(LEGACY)) {
    try {
      out[key] = localStorage.getItem(key);
    } catch {
      out[key] = null;
    }
  }
  return out;
}

/** `source`: the raw `tpg_host:*` records, when the caller read them itself (strictly). */
export async function readV1KvState(source?: Map<string, unknown>): Promise<PersistedHostState> {
  const all = source ?? (await kvGetAll(HK.prefix));

  // Contexts are one record each; the order key sequences them. Orphaned
  // records (missing from the order) are appended rather than dropped.
  const order = asArray(all.get(HK.ctxOrder)) as string[];
  const byId = new Map<string, HostConfig>();
  for (const [key, value] of all) {
    if (!key.startsWith(HK.ctxPrefix)) continue;
    const ctx = value as HostConfig | null;
    if (ctx && typeof ctx.id === 'string') byId.set(ctx.id, ctx);
  }
  const configs: HostConfig[] = [];
  for (const id of order) {
    const ctx = byId.get(id);
    if (ctx) {
      configs.push(ctx);
      byId.delete(id);
    }
  }
  configs.push(...byId.values());

  return assembleState({
    configs,
    active: all.get(HK.active),
    working: all.get(HK.working),
    roundTargets: all.get(HK.roundTargets),
    thread: all.get(HK.thread),
    roster: all.get(HK.roster),
    teams: all.get(HK.teams) ?? null,
    players: all.get(HK.players) ?? null,
    viewing: all.get(HK.viewing),
    reviews: all.get(HK.reviews),
    exportFormat: all.get(HK.exportFormat),
    exportSaved: all.get(HK.exportSaved),
    formulas: all.get(HK.formulas),
    fresh: all.get(HK.fresh),
  });
}

/** Write a full state into the KV store. True only if EVERY record landed. */
export async function writeKvState(s: PersistedHostState): Promise<boolean> {
  const writes: Promise<boolean>[] = [
    kvSet(
      HK.ctxOrder,
      s.configs.map((c) => c.id),
    ),
    ...s.configs.map((c) => kvSet(HK.ctx(c.id), c)),
    kvSet(HK.active, s.activeId),
    kvSet(HK.working, s.working),
    kvSet(HK.roundTargets, s.roundTargets),
    kvSet(HK.thread, s.thread),
    kvSet(HK.teams, s.teams),
    kvSet(HK.players, s.players),
    kvSet(HK.reviews, s.reviews),
    kvSet(HK.exportFormat, s.exportFormat),
    kvSet(HK.exportSaved, s.exportSaved),
    kvSet(HK.formulas, s.formulas),
    s.viewing ? kvSet(HK.viewing, s.viewing) : kvRemove(HK.viewing).then(() => true),
    s.freshPlaceholderId ? kvSet(HK.fresh, s.freshPlaceholderId) : kvRemove(HK.fresh).then(() => true),
  ];
  const results = await Promise.all(writes);
  return results.every(Boolean);
}

// ─── Load + one-time migration ───────────────────────────────

function isMigrated(): boolean {
  try {
    return localStorage.getItem(MIGRATED_KEY) != null;
  } catch {
    return false;
  }
}

function markMigrated(): void {
  try {
    localStorage.setItem(MIGRATED_KEY, '1');
  } catch {}
}

/**
 * Load the host state from wherever it lives.
 *
 * Until a migration has fully succeeded, legacy localStorage data is the
 * source of truth: it's read, written into the KV store, and the bulky legacy
 * keys are deleted ONLY once every record landed. A partially-failed attempt
 * (quota, IDB hiccup) leaves the legacy data untouched and simply retries on
 * the next load, so migration can never lose a competition.
 */
export async function loadHostState(): Promise<PersistedHostState> {
  if (!isMigrated() && legacyPresent()) {
    const state = readLegacyState();
    const ok = await writeKvState(state);
    if (ok) {
      removeLegacyKeys();
      markMigrated();
    }
    return state;
  }
  if (!isMigrated()) markMigrated(); // fresh browser — nothing to move
  return readV1KvState();
}
