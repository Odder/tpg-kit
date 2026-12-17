/**
 * The host tool's state, on the host database (lib/host-db).
 *
 * Every context is one stored record; every change is a small edit addressed
 * by id and applied to the newest copy of that record inside one IndexedDB
 * transaction (see lib/host-db/db.ts). This module is the host's vocabulary on
 * top of it: read views (memos over the database's Solid store) and the
 * actions the pages call, each of which turns into edits or a decision
 * command.
 *
 * What belongs to a TAB, not to the data:
 *   - which context it shows (`?ctx=` in the URL, sessionStorage, else the
 *     last one opened in this browser),
 *   - which round it views (per context, sessionStorage),
 *   - the last Generate result ("Generated" panel), drafts, selections.
 * So two tabs on different contexts are fully independent, and two tabs on
 * the same context both edit it and see each other's changes live. There is
 * no leader tab and no shared "active context".
 *
 * Rules for code in here (they are what makes the above true):
 *   - Address array elements by id (`{ id }` selectors), never by position.
 *   - Turn a "whole new list" into edits with `diffById` / `diffValues`, so a
 *     concurrent edit to another element survives.
 *   - Capture (context, round) BEFORE an await; write back by those ids.
 *   - Mint ids, timestamps and random values outside the edit.
 *   - Decisions (lock, start next round, delete, restore…) are commands: they
 *     run once on the newest record and can refuse ("changed in another tab").
 *   - A view reads the database's Solid store, an action reads the engine (see
 *     "Now"). The store shows an edit at Solid's next flush; the engine has it
 *     as soon as `edit` returns, and an action decides from what is there now.
 */

import { createEffect, createMemo, createProjection, createRoot, createSignal, runWithOwner, snapshot, untrack } from 'solid-js';
import { appMemo, createHostDbStore, type HostDbStore } from '@tpg-kit/solid';
import { planBotRound, planIsEmpty } from '../lib/bot/adapter';
import { newSeasonConfig, type NewSeason } from '../lib/next-season';
import type { BotSubmission } from '@tpg-kit/client';
import { toGeneratedTargets } from '@tpg-kit/targets';
import {
  defaultContext,
  defaultAnnouncement,
  DEFAULT_RESULT_LINE,
  defaultGeneration,
  sanitizeFirstRoundNumber,
  type ReviewRecord,
  type SavedExportFormat,
  type SavedFormula,
} from '@tpg-kit/browser/host';
import {
  defaultGlobal,
  newCtxRecord,
  toStored,
  legacyView,
  finalizeCtxRecord,
  currentRoundOf,
  effectiveTeams,
  isHistoryRound,
  frozenSnapshot,
  emptySnapshot,
  guessTimesAfter,
  roundInputsHash,
  lockRoundIn,
  startNextRoundIn,
  deleteRoundIn,
  makeCurrentRoundIn,
  ensureSeedsIn,
  selectedGeneratorOf,
  isPristine,
  defaultFairDrawTimeAt,
  MAX_REVIEW_RECORDS,
  type HostCtxRecord,
  type HostGlobalRecord,
  type StoredConfig,
} from '@tpg-kit/browser/host';
import { migrateIfNeeded, recoverLateV1Writes } from '@tpg-kit/browser/host';
import { createHostDb, Conflict, CHANNEL_NAME, type Notice, type CommandFn, type DbStatus, type IndexRecord } from '@tpg-kit/host-db';
import { openIdbBackend, memoryBackend, type Backend } from '@tpg-kit/host-db';
import { set, unset, patch, insert, upsert, ensure, remove, addValue, diffById, diffValues, type Op, type Path, type Seg } from '@tpg-kit/host-db';
import { requestPersistence } from '@tpg-kit/browser/storage';
import { type DistanceUnit, uid as mintId } from '@tpg-kit/base';
import { formatCoordinate, round6 } from '@tpg-kit/geo';
import { parseCoordinate } from '@tpg-kit/geo';
import { identifyLocationsBatch } from '@tpg-kit/import';
import { DEFAULT_EXPORT_FORMAT, EXPORT_PRESETS, type ExportFormat } from '@tpg-kit/format';
import { FORMULA_PRESETS } from '@tpg-kit/scoring';
import { computeRoundOutcome, competitorKey, activeCompetitors, isPairingMode, formatEliminates } from '@tpg-kit/scoring';
import { isSubmission } from '@tpg-kit/scoring';
import { resolvePlayer, suggestMatches, displayName, normalizeName, type NameKind } from '@tpg-kit/scoring';
import { migrateIdentity } from '@tpg-kit/scoring';
import { rebuildIdentity, type RebuildStats } from '@tpg-kit/scoring';
import { contextFromYaml, contextPlayersFromYaml } from '@tpg-kit/scoring';
import { carriedRounds, carriedTargets, carryOverActive, resolveCarryOver, type CarriedTarget } from '@tpg-kit/scoring';
import { countriesLoaded, regionsForGeneration, type CountryArea, type GenRegion } from '@tpg-kit/targets';
import { loadCountryAreas } from '@tpg-kit/targets';
import { normalizeHexColor } from '@tpg-kit/scoring';
import { normalizeFiveKMeters } from '@tpg-kit/scoring';
import { SCORING_ENGINE } from '@tpg-kit/scoring';
import { siteApi, siteOrigin, siteServers } from '@tpg-kit/shell/api';
import {
  buildTargetsMapUrl,
  renderAnnouncement,
  type AnnouncementContent,
  type AnnouncementExtras,
  type AnnouncementOptions,
  type MissingPlayer,
} from '@tpg-kit/format';
import { sampleTargetsFor } from '@tpg-kit/format';
import type { ToolTargets } from '@tpg-kit/board';
import { pairingsForNextRound, pairingTotalRounds } from '@tpg-kit/scoring';
import { BOARD_TABS, handGivenIn, publishedScoring, type BoardTabId } from '@tpg-kit/board';
import { buildContract, contractAnchorRound, type FairDrawContract } from '@tpg-kit/fairdraw';
import { flagEnabled } from '@tpg-kit/shell/flags';
import { distanceUnit } from '@tpg-kit/shell/settings';
import type { Formula, ScoreTerm, RoundMatch, FairDrawState, FairDrawCommitment, FairDrawResult, TieSettings } from '@tpg-kit/scoring';
import type { Coordinate, TargetMode } from '@tpg-kit/geo';
import type { TargetEntry } from '@tpg-kit/widgets';
import type { GeneratedTarget, GenerationSettings, NamedGenerator, ExclusionZone, CarryOverSettings } from '@tpg-kit/targets';
import type { ParsedThreadMessage } from '@tpg-kit/import';
import type {
  AnnouncementTemplate,
  HostConfig,
  ScoringSettings,
  HostTeam,
  HostPlayer,
  SubmissionNameKind,
  CompetitionFormat,
  HostRound,
  ManualElimination,
  RoundOutcome,
  RoundScheduleDefaults,
  ContextRules,
  StoredTargetInput,
  BotLink,
  BoardLive,
  PublishedLeaderboard,
} from '@tpg-kit/scoring';

// Alias map: resolve an in-game name → a Discord handle for non-destructive
// auto-fill of player usernames (offline; see stores/aliases).
import { aliasMapReady, resolveHandle as aliasHandle } from '@tpg-kit/shell/aliases';
// The land check every scoring here passes: the shell settings' isPointOnLand.
import { HOST_SCORING } from './scoring-options';

// The API calls, on the site's client and servers registry (@tpg-kit/shell/api): the servers'
// serverLabel, Fair Draw's putContract and the short links' shortenUrl.
const serverLabel = (labelOrId: string | null | undefined): string | undefined => siteServers().serverLabel(labelOrId);
const putContract = (contract: FairDrawContract) => siteApi().fairdraw.put(contract);
const shortenUrl = (url: string): Promise<string> => siteApi().shortLinks.shorten(url);
// What @tpg-kit/format's options take: the settings store's distance unit, the analysisLinks flag (the
// shell's toolLinkOptions(), whose entry also holds the frame's components) and the site's origin
// (D60), else this page's.
const announcementSite = (): string => siteOrigin() ?? location.origin;
const toolLinks = () => ({ analysisLinks: flagEnabled('analysisLinks') });

export {
  uid,
  DEFAULT_TEMPLATE,
  DEFAULT_TARGET_LINE,
  DEFAULT_LINE_TARGET_LINE,
  DEFAULT_RESULT_LINE,
  defaultAnnouncement,
  reminderAnnouncement,
  resultsAnnouncement,
  blankAnnouncement,
} from '@tpg-kit/browser/host';
export type { SavedExportFormat, SavedFormula } from '@tpg-kit/browser/host';

/** `working`'s type: a context with its selected generator's settings filled in. */
export type WorkingView = HostConfig & { generation: GenerationSettings };

const cloneJson = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

// ─── The database ────────────────────────────────────────────

type Db = HostDbStore<HostCtxRecord, HostGlobalRecord>;

const [dbRef, setDbRef] = createSignal<Db | null>(null);
/** The same database, kept plainly for the actions: set with `dbRef`, current before Solid's flush. */
let dbNow: Db | null = null;

/** Flips true once this tab's host data is loaded and it may render the host. */
const [hostHydratedInternal, setHostHydrated] = createSignal(false);
export const hostHydrated = hostHydratedInternal;

/** Where saves go: 'idb', or 'memory' when this browser won't let us store anything. */
const [storageModeInternal, setStorageMode] = createSignal<'idb' | 'memory'>('idb');
export const hostStorageMode = storageModeInternal;

/** Set when the saved host data couldn't be read at all (nothing is shown or written). */
const [loadErrorInternal, setLoadError] = createSignal<string | null>(null);
export const hostLoadError = loadErrorInternal;

const NO_STATUS: DbStatus = { pending: 0, blocked: false, outdated: false };
/** Save status: edits pending, storage full (blocked), or a newer build took over (outdated). */
export const hostStatus = (): DbStatus => dbRef()?.status() ?? NO_STATUS;
/** True while saves fail because storage is full (edits are kept and retried). */
export const storageFull = (): boolean => hostStatus().blocked;
/** True once a newer build owns the data — this tab is read-only until it reloads. */
export const hostOutdated = (): boolean => hostStatus().outdated;

// ─── Notices (what the user is told when an edit couldn't be kept) ───

export interface HostNotice {
  id: number;
  kind: Notice['kind'] | 'info';
  text: string;
}
const [noticesInternal, setNotices] = createSignal<HostNotice[]>([]);
export const hostNotices = noticesInternal;
let noticeSeq = 0;

export function pushHostNotice(n: { kind: HostNotice['kind']; text: string }): void {
  const notice: HostNotice = { id: ++noticeSeq, ...n };
  setNotices((list) => [...list.filter((x) => x.text !== n.text), notice].slice(-5));
}
export function dismissHostNotice(id: number): void {
  setNotices((list) => list.filter((n) => n.id !== id));
}
/** Takes a notice down by what it says: one pushed a moment ago too, which `hostNotices` doesn't show yet. */
export function dismissHostNoticeText(text: string): void {
  setNotices((list) => list.filter((n) => n.text !== text));
}

// ─── What the TPG bot hears about ────────────────────────────
// A linked game on the bot follows the edits made here: a renamed context, a round's targets,
// end time or name. stores/host-bot registers these, and the actions below call them straight
// after their edit, so only the tab that made a change sends it. Never from a reactive effect:
// every tab on the context would run that, and send it again.

export type BotRoundChange = 'targets' | 'end' | 'title';

export interface BotEditHooks {
  contextRenamed(ctxId: string): void;
  roundEdited(ctxId: string, roundId: string, what: BotRoundChange): void;
}

let botHooks: Partial<BotEditHooks> = {};

export function setBotEditHooks(hooks: Partial<BotEditHooks>): void {
  botHooks = hooks;
}

const state = () => dbRef()?.state;
const EMPTY_RECORDS: Record<string, HostCtxRecord> = {};
const records = (): Record<string, HostCtxRecord> => state()?.ctx ?? EMPTY_RECORDS;
const order = (): string[] => state()?.index.order ?? [];
const global = (): HostGlobalRecord | undefined => state()?.global;

function edit(ops: (Op | null | false | undefined)[], label?: string, requires?: Path[]): void {
  const db = dbNow;
  const list = ops.filter((o): o is Op => !!o);
  if (!db || list.length === 0) return;
  db.edit(list, requires ? { label, requires } : { label });
}

/**
 * Run a decision. A refusal (another tab changed what it depends on) is shown
 * to the user and resolves to undefined; it never throws at the caller.
 */
async function decide<R>(name: string, args: unknown, keys: string[]): Promise<R | undefined> {
  const db = dbNow;
  if (!db) return undefined;
  try {
    return await db.command<R>(name, args, keys);
  } catch (e) {
    pushHostNotice({ kind: e instanceof Conflict ? 'conflict' : 'error', text: (e as Error).message || String(e) });
    if (!(e instanceof Conflict)) console.error('[tpg] host:', e);
    return undefined;
  }
}

/** Resolves once every edit made so far is saved (false: storage full / outdated). */
export function flushHost(): Promise<boolean> {
  return dbNow?.flush() ?? Promise.resolve(true);
}

// ─── Paths ───────────────────────────────────────────────────

const CP = (ctxId: string, ...p: Seg[]): Path => ['ctx', ctxId, 'config', ...p];
const RP = (ctxId: string, roundId: string, ...p: Seg[]): Path => CP(ctxId, 'rounds', { id: roundId }, ...p);
const SP = (ctxId: string, roundId: string, ...p: Seg[]): Path => RP(ctxId, roundId, 'snapshot', ...p);
const SIDE = (ctxId: string, ...p: Seg[]): Path => ['ctx', ctxId, 'side', ...p];
const GP = (...p: Seg[]): Path => ['global', ...p];
const ctxKey = (id: string) => `ctx:${id}`;

// ─── Which context and round THIS tab shows ──────────────────

const TAB_KEY = 'tpg_host_tab';
const LAST_KEY = 'tpg_host_last_ctx';

interface TabState {
  ctx?: string;
  viewing?: Record<string, string | null>;
}

function readTab(): TabState {
  try {
    return JSON.parse(sessionStorage.getItem(TAB_KEY) ?? '{}') as TabState;
  } catch {
    return {};
  }
}
function writeTab(patchTab: Partial<TabState>): void {
  try {
    sessionStorage.setItem(TAB_KEY, JSON.stringify({ ...readTab(), ...patchTab }));
  } catch {}
}

const [openCtxIdInternal, setOpenCtxIdInternal] = createSignal<string | null>(null);
const [viewingMap, setViewingMap] = createSignal<Record<string, string | null>>(readTab().viewing ?? {});
/** The same two, kept plainly for the actions (see "Now"): written with their signals. */
let openCtxNow: string | null = null;
let viewingNow: Record<string, string | null> = viewingMap();

/** The context this tab shows. */
export const activeContextId = (): string => openCtxIdInternal() ?? '';
/** @deprecated name kept for older call sites — same as `activeContextId`. */
export const activeConfigId = activeContextId;

function setOpenCtx(id: string): void {
  if (openCtxNow === id) return;
  openCtxNow = id;
  setOpenCtxIdInternal(id);
  writeTab({ ctx: id });
  try {
    localStorage.setItem(LAST_KEY, id);
  } catch {}
}

/** Pick a context to show when the current pick doesn't exist (first load, deleted). */
function resolveOpenCtx(preferred?: string | null): void {
  const recs = recordsNow();
  const ids = orderNow().filter((id) => recs[id]);
  if (ids.length === 0) {
    openCtxNow = null;
    setOpenCtxIdInternal(null);
    return;
  }
  const candidates = [
    preferred,
    openCtxNow,
    readTab().ctx,
    (() => {
      try {
        return localStorage.getItem(LAST_KEY);
      } catch {
        return null;
      }
    })(),
  ];
  const pick = candidates.find((c): c is string => !!c && !!recs[c]) ?? ids[0];
  setOpenCtx(pick);
}

// ─── Now: what an action decides from ────────────────────────
// The views below are memos over the database's Solid store, which shows an edit at Solid's next
// flush. An action can't decide from them: it may run straight after another edit (two in one
// handler, a loop over pasted names), or from an effect's second half, where nothing tracks. So an
// action reads these: the engine's own view, which has every edit as soon as `edit` returns, and
// the tab's open context and round as they were last set. Plain data, never tracked.
// `hostNow` (below the views) is the part of this other modules' actions read.

const recordsNow = (): Record<string, HostCtxRecord> => dbNow?.engine.view.get().ctx ?? EMPTY_RECORDS;
const orderNow = (): string[] => dbNow?.engine.view.get().index.order ?? [];
const globalNow = (): HostGlobalRecord | undefined => dbNow?.engine.view.get().global;
const NO_PLAYERS: HostPlayer[] = [];
const playersNow = (): HostPlayer[] => globalNow()?.players ?? NO_PLAYERS;

/** The registry by id. The engine copies on write, so the same list is the same players. */
let playersIndexed: { list: HostPlayer[]; byId: Map<string, HostPlayer> } | null = null;
function playerByIdNow(): Map<string, HostPlayer> {
  const list = playersNow();
  if (playersIndexed?.list !== list) playersIndexed = { list, byId: new Map(list.map((p) => [p.id, p])) };
  return playersIndexed.byId;
}

/** A context's stored config, by id: the open one's when none is given. */
const configNow = (ctxId: string | null = openCtxNow): StoredConfig | undefined => (ctxId ? recordsNow()[ctxId]?.config : undefined);
const roundNow = (ctxId: string, roundId: string | undefined): HostRound | undefined =>
  roundId ? configNow(ctxId)?.rounds?.find((r) => r.id === roundId) : undefined;

/** The round a tab shows in a context: the one it picked, else (or once that's gone) the current one. */
function viewedRoundIn(c: StoredConfig | undefined, viewingId: string | null | undefined): HostRound | null {
  if (!c) return null;
  const cur = currentRoundOf(c);
  return viewingId ? ((c.rounds ?? []).find((r) => r.id === viewingId) ?? cur) : cur;
}
const viewedRoundNow = (): HostRound | null => viewedRoundIn(configNow(), openCtxNow ? viewingNow[openCtxNow] : null);
const currentRoundNow = (): HostRound | null => {
  const c = configNow();
  return c ? currentRoundOf(c) : null;
};
const liveTeamsNow = (): HostTeam[] => configNow()?.teams ?? [];
/** The selected generator, as the views pick it: the stored selection, else the first. */
const generatorNow = (): NamedGenerator | null => {
  const c = configNow();
  return c ? selectedGeneratorOf(c) : null;
};
/** Its id as `selectedGeneratorId` has it: the stored selection even when that generator is gone. */
const generatorIdNow = (): string | null => {
  const c = configNow();
  return c?.selectedGeneratorId ?? c?.generators?.[0]?.id ?? null;
};
const generationNow = (): GenerationSettings => generatorNow()?.settings ?? FALLBACK_GENERATION;

/**
 * The open context as the engine has it now, for an action outside this module: stores/host-bot's,
 * a page's handler that has just edited, an effect's second half. Never for what renders: nothing
 * here is tracked.
 */
export const hostNow = {
  contextId: (): string => openCtxNow ?? '',
  viewedRound: (): HostRound | null => viewedRoundNow(),
  currentRound: (): HostRound | null => currentRoundNow(),
  rounds: (): HostRound[] => configNow()?.rounds ?? [],
  threadMessages: (): ParsedThreadMessage[] => viewedRoundNow()?.snapshot.threadMessages ?? [],
  teams: (): HostTeam[] => liveTeamsNow(),
  players: (): HostPlayer[] => playersNow(),
  player: (id: string): HostPlayer | undefined => playerByIdNow().get(id),
  generation: (): GenerationSettings => generationNow(),
  botLink: (): BotLink | undefined => configNow()?.botLink,
  published: (): PublishedLeaderboard | undefined => configNow()?.published,
  announcements: (): AnnouncementTemplate[] => announcementsNow(),
  /** The whole stored context (a blank one when none is open), as `working` is for the views. */
  working: (): StoredConfig => configNow() ?? FALLBACK_CONFIG,
  playerName: (id: string): string => NOW.name(id),
  format: (): CompetitionFormat => configNow()?.format ?? DEFAULT_FORMAT,
  lockedRounds: (): HostRound[] => lockedIn(configNow() ?? FALLBACK_CONFIG),
  /** liveCurrentRound, pendingFairDraw and currentBoardContentHash, from the engine. */
  liveCurrentRound: (): HostRound | null => liveCurrentRoundOf(NOW),
  pendingFairDraw: (): { drawTimeUtc: string; code: string } | null => pendingFairDrawOf(NOW),
  boardContentHash: (options?: { feedOn?: boolean }): string => boardContentHash(NOW, true, options?.feedOn ?? liveFeedOn(NOW)),
};

// ─── Views of the open context ───────────────────────────────

const openRecord = (): HostCtxRecord | undefined => {
  const id = openCtxIdInternal();
  return id ? records()[id] : undefined;
};
const openConfig = (): StoredConfig | undefined => openRecord()?.config;

const FALLBACK_CONFIG: StoredConfig = toStored(defaultContext('…'));

export const generatorList = appMemo<NamedGenerator[]>(() => openConfig()?.generators ?? []);
export const selectedGeneratorId = appMemo<string | null>(() => openConfig()?.selectedGeneratorId ?? generatorList()[0]?.id ?? null);
export const selectedGenerator = appMemo<NamedGenerator | null>(
  () => generatorList().find((g) => g.id === selectedGeneratorId()) ?? generatorList()[0] ?? null,
);
const FALLBACK_GENERATION = defaultGeneration();
const selectedSettings = (): GenerationSettings => selectedGenerator()?.settings ?? FALLBACK_GENERATION;

/**
 * The open context, read-only. `generation` is the selected generator's
 * settings. Reads are tracked like any store read; writes go through the
 * actions below, never through this object.
 */
export const working: WorkingView = new Proxy({} as WorkingView, {
  get(_t, key) {
    if (key === 'generation') return selectedSettings();
    return Reflect.get(openConfig() ?? FALLBACK_CONFIG, key);
  },
  has(_t, key) {
    return key === 'generation' || Reflect.has(openConfig() ?? FALLBACK_CONFIG, key);
  },
  ownKeys() {
    const keys = Reflect.ownKeys(openConfig() ?? FALLBACK_CONFIG);
    return keys.includes('generation') ? keys : [...keys, 'generation'];
  },
  getOwnPropertyDescriptor(_t, key) {
    if (key !== 'generation' && !Reflect.has(openConfig() ?? FALLBACK_CONFIG, key)) return undefined;
    const value = key === 'generation' ? selectedSettings() : Reflect.get(openConfig() ?? FALLBACK_CONFIG, key);
    return { configurable: true, enumerable: true, writable: false, value };
  },
});

/** Every context, in order, in the shape exports and the Contexts page read. */
export const contexts = appMemo<HostConfig[]>(() => {
  const recs = records();
  return order()
    .map((id) => recs[id])
    .filter(Boolean)
    .map((r) => legacyView(r.config));
});
/** @deprecated same as `contexts` */
export const hostConfigs = contexts;
export const activeContext = appMemo(() => {
  const c = openConfig();
  return c ? legacyView(c) : null;
});
export const activeContextName = appMemo(() => activeContext()?.name?.trim() || 'Untitled context');

// ─── Rounds (views) ──────────────────────────────────────────

export const rounds = appMemo<HostRound[]>(() => openConfig()?.rounds ?? []);

/** The current (live) round — may be active or already locked. */
export const currentRound = appMemo<HostRound | null>(() => {
  const c = openConfig();
  return c ? currentRoundOf(c) : null;
});

export const lockedRounds = appMemo<HostRound[]>(() => rounds().filter((r) => r.status === 'locked'));

/** Which round this tab shows; null = the current round. Per context, per tab. */
export const viewingRoundId = (): string | null => {
  const id = openCtxIdInternal();
  return id ? (viewingMap()[id] ?? null) : null;
};
export function setViewingRoundId(roundId: string | null): void {
  const ctxId = openCtxNow;
  if (!ctxId) return;
  viewingNow = { ...viewingNow, [ctxId]: roundId };
  setViewingMap(viewingNow);
  writeTab({ viewing: viewingNow });
}

/** The round on screen. */
export const viewedRound = appMemo<HostRound | null>(() => {
  const id = viewingRoundId();
  if (!id) return currentRound();
  return rounds().find((r) => r.id === id) ?? currentRound();
});

/** True when the tab shows a round other than the current one. */
export const isViewingOtherRound = appMemo(() => {
  const r = viewedRound();
  return !!r && r.id !== openConfig()?.currentRoundId;
});

/** True when the round on screen is locked (frozen results, read-only). */
export const isViewedRoundLocked = appMemo(() => viewedRound()?.status === 'locked');

/** Show a round in this tab. Nothing is copied anywhere: rounds own their data. */
export function selectRound(id: string): void {
  const c = configNow();
  if (!c || !(c.rounds ?? []).some((r) => r.id === id)) return;
  setViewingRoundId(id === c.currentRoundId ? null : id);
}

/** Back to the current round. */
export function backToCurrent(): void {
  setViewingRoundId(null);
}

/** Refuse (with a notice) an edit to a locked round's inputs. */
function editableRound(round: HostRound | null | undefined): round is HostRound {
  if (!round) return false;
  if (round.status === 'locked') {
    pushHostNotice({ kind: 'info', text: `Round ${round.index} is locked — unlock it to change it.` });
    return false;
  }
  return true;
}

// ─── Players (global registry) ───────────────────────────────

export const players = appMemo<HostPlayer[]>(() => global()?.players ?? []);
const playerById = appMemo(() => new Map(players().map((p) => [p.id, p])));

/** Display name for a player id (nickname → username → the id itself). */
export function playerName(id: string): string {
  return displayName(playerById().get(id), id);
}
/** The registry-backed resolver handed to the pure scoring/rounds engines. */
const nameOf = (id: string) => playerName(id);

/**
 * Where a derivation reads: the views (tracked, for what renders) or the engine as it is now (for
 * an action). The round in play scored, the board's hash and the pending draw are each written
 * once over a Source, so what a publish sends is worked out exactly as what the page shows is.
 */
interface Source {
  config(): StoredConfig | undefined;
  name(id: string): string;
}
const VIEW: Source = { config: () => openConfig(), name: nameOf };
const NOW: Source = { config: () => configNow(), name: (id) => displayName(playerByIdNow().get(id), id) };
const lockedIn = (c: StoredConfig): HostRound[] => (c.rounds ?? []).filter((r) => r.status === 'locked');
const nameKey = (name: string) => name.trim().replace(/^@/, '').toLowerCase();

/**
 * The id a NEW player gets: derived from the name, so two tabs minting the same
 * newcomer at once make one player, not two. A name already taken by someone
 * else (a renamed player) gets a suffix.
 */
function nameDerivedId(kind: NameKind, clean: string): string {
  const base = `p-${kind[0]}-${hashString(normalizeName(clean) || clean.toLowerCase())}`;
  const have = playerByIdNow();
  for (let n = 1; ; n++) {
    const id = n === 1 ? base : `${base}-${n}`;
    const existing = have.get(id);
    if (!existing) return id;
    const known = [existing.nickname, existing.username, ...(existing.aliases ?? [])].map((s) => normalizeName(s ?? ''));
    if (known.includes(normalizeName(clean))) return id;
  }
}

function hashString(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

/** Record a past spelling on a player so future matches resolve exactly. */
export function addAlias(id: string, name: string): void {
  const p = playerByIdNow().get(id);
  const clean = name.trim().replace(/^@/, '');
  const norm = normalizeName(clean);
  if (!p || !clean || !norm) return;
  const known = [p.nickname, p.username, ...(p.aliases ?? [])].map((s) => normalizeName(s ?? ''));
  if (known.includes(norm)) return;
  edit([p.aliases ? addValue(GP('players', { id }, 'aliases'), clean) : set(GP('players', { id }, 'aliases'), [clean])]);
}

/**
 * Resolve an observed name to a player id, MINTING a provisional player when
 * nothing matches. Records the new player (or a novel spelling as an alias).
 */
function resolveOrCreate(name: string, kind: NameKind, allowCreate = true): { id: string; match: 'username' | 'exact' | 'fuzzy' | 'none' } {
  const res = resolvePlayer(name, kind, playersNow());
  if (res.id) {
    if (res.confidence === 'fuzzy') addAlias(res.id, name);
    return { id: res.id, match: res.confidence };
  }
  // Locked roster: don't mint a stranger (review flags the id-less entry).
  if (!allowCreate) return { id: '', match: 'none' };
  const clean = name.trim().replace(/^@/, '');
  const id = nameDerivedId(kind, clean);
  let player: HostPlayer;
  if (kind === 'username') {
    player = { id, username: clean, nickname: clean };
  } else {
    // Auto-fill the Discord handle from the alias map when this in-game name
    // resolves to exactly one player. Non-destructive.
    const handle = aliasMapReady() ? aliasHandle(clean) : null;
    player = { id, nickname: clean, ...(handle ? { username: handle } : {}) };
  }
  // `ensure`: if another tab minted the same newcomer first, theirs stands.
  edit([ensure(GP('players'), { id }, player)]);
  return { id, match: 'none' };
}

export function suggestPlayers(name: string, excludeId?: string): { id: string; name: string }[] {
  return suggestMatches(name, players(), excludeId).map((id) => ({ id, name: playerName(id) }));
}

/** Resolve a list of names to player ids (creating players), for team editing. */
export function resolveNames(names: string[], kind: NameKind = 'nickname'): string[] {
  return names
    .map((n) => n.trim())
    .filter(Boolean)
    .map((n) => resolveOrCreate(n, kind).id);
}

/** Add imported player rows the registry doesn't have yet (the local registry wins). */
export function mergePlayers(incoming: readonly HostPlayer[]): void {
  const have = playerByIdNow();
  edit(incoming.filter((p) => p?.id && !have.has(p.id)).map((p) => ensure(GP('players'), { id: p.id }, cloneJson(p))));
}

/** The registry row for a player id (undefined if unknown). */
export function player(id: string): HostPlayer | undefined {
  return playerById().get(id);
}

/** Patch a player's identity fields (nickname/username); blanks clear. */
export function updatePlayer(id: string, p: Partial<Pick<HostPlayer, 'nickname' | 'username'>>): void {
  if (!playerByIdNow().has(id)) return;
  const trim = (v: string | undefined) => (v?.trim() ? v.trim() : undefined);
  const change: Record<string, unknown> = {};
  if ('nickname' in p) change.nickname = trim(p.nickname);
  if ('username' in p) change.username = trim(p.username);
  edit([patch(GP('players', { id }), change)]);
}

/**
 * Backfill Discord handles from the alias map, for players with none. Never
 * overwrites a handle; never acts on an ambiguous name; safe in every tab.
 */
export function backfillUsernamesFromAliases(): void {
  if (!aliasMapReady()) return;
  const ops: Op[] = [];
  for (const p of playersNow()) {
    if (p.username?.trim()) continue;
    for (const n of [p.nickname, ...(p.aliases ?? [])]) {
      const h = n ? aliasHandle(n) : null;
      if (h) {
        ops.push(patch(GP('players', { id: p.id }), { username: h }));
        break;
      }
    }
  }
  edit(ops);
}

/** Lower-cased display name → Discord handle (username), for {missing}/{winner}. */
function tagsOf(tagOf: (p: HostPlayer) => string | undefined): Record<string, string> {
  const map: Record<string, string> = {};
  for (const p of players()) {
    const d = tagOf(p);
    if (!d) continue;
    for (const n of [p.nickname, p.username, ...(p.aliases ?? [])]) {
      const k = n?.trim() ? nameKey(n) : '';
      if (k && !(k in map)) map[k] = d;
    }
  }
  return map;
}

export const discordTags = appMemo<Record<string, string>>(() => tagsOf((p) => p.username?.trim()));

/** The same, but a real account id where the bot has told us one, so a post through it pings for real. */
export const discordPingTags = appMemo<Record<string, string>>(() => tagsOf((p) => p.discordUserId ?? p.username?.trim()));

// ─── Teams & roster ──────────────────────────────────────────
// `liveTeams` is the context's roster (Setup edits it; the current and coming
// rounds score with it). `teams` is what the round ON SCREEN scores with — its
// frozen copy when it's history.

export const liveTeams = appMemo<HostTeam[]>(() => openConfig()?.teams ?? []);
export const teams = appMemo<HostTeam[]>(() => {
  const c = openConfig();
  return c ? effectiveTeams(c, viewedRound()) : [];
});

function idsOf(list: readonly HostTeam[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of list)
    for (const id of t.memberIds)
      if (id && !seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
  return out;
}

/** Expected player ids for the round on screen (deduped). */
export const rosterIds = appMemo<string[]>(() => idsOf(teams()));
/** The live roster's player ids. */
export const liveRosterIds = appMemo<string[]>(() => idsOf(liveTeams()));
export const roster = appMemo<string[]>(() => rosterIds().map(nameOf));

function cleanTeams(next: readonly HostTeam[]): HostTeam[] {
  return next
    .map((t) => ({ id: t.id || mintId(), name: t.name?.trim() || undefined, memberIds: [...new Set(t.memberIds.filter(Boolean))] }))
    .map((t) => (t.name ? t : { id: t.id, memberIds: t.memberIds }))
    .filter((t) => t.memberIds.length > 0);
}

/** Set the live roster. Saved as the edits between it and what's there now. */
export function setTeams(next: HostTeam[]): void {
  const ctxId = openCtxNow;
  if (!ctxId) return;
  edit(diffById(CP(ctxId, 'teams'), liveTeamsNow(), cleanTeams(next)));
}

/** Add solo teams for any player ids not already on the roster (auto-roster). */
function addSoloMembers(ids: string[], round: HostRound | null = viewedRoundNow()): void {
  const ctxId = openCtxNow;
  const c = configNow();
  if (!ctxId || !c) return;
  const known = playerByIdNow();
  const live = new Set(idsOf(c.teams ?? []));
  const fresh = [...new Set(ids.filter((id) => id && known.has(id)))];
  // A solo team's id comes from its player: two tabs approving the same newcomer
  // at once add one team, not two.
  const ops: Op[] = fresh.filter((id) => !live.has(id)).map((id) => insert(CP(ctxId, 'teams'), { id: `solo-${id}`, memberIds: [id] }));
  // A history round scores with its own frozen roster: the approved player joins it too.
  let inRound: HostRound | undefined;
  if (round && round.status !== 'locked' && isHistoryRound(c, round)) {
    const theirs = new Set(idsOf(round.snapshot.teams ?? []));
    for (const id of fresh)
      if (!theirs.has(id)) {
        ops.push(insert(SP(ctxId, round.id, 'teams'), { id: `solo-${id}`, memberIds: [id] }));
        inRound = round;
      }
  }
  // D63: writing into that round, the edit requires it unlocked, the live roster's half too: the
  // approval it follows from is dropped with the round (roundInputEdit), so this goes with it.
  edit(ops, undefined, inRound ? [unlockedRound(ctxId, inRound.id)] : undefined);
}

/** Add a player to the roster as a solo team (minting one if new). Returns its id. */
export function addRosterPlayer(name: string): string | null {
  const n = name.trim();
  if (!n) return null;
  const { id } = resolveOrCreate(n, nameKindNow());
  if (id) addSoloMembers([id], null);
  return id;
}

/** Remove a player from the roster entirely (drops empty teams). Registry row stays. */
export function removeRosterMember(playerId: string): void {
  setTeams(liveTeamsNow().map((t) => ({ ...t, memberIds: t.memberIds.filter((id) => id !== playerId) })));
}

/** Group the given players into one team (pulled out of their current teams). */
export function groupIntoTeam(playerIds: string[], name?: string): void {
  const ids = [...new Set(playerIds.filter(Boolean))];
  if (ids.length < 1) return;
  const rest = liveTeamsNow().map((t) => ({ ...t, memberIds: t.memberIds.filter((id) => !ids.includes(id)) }));
  setTeams([...rest, { id: mintId(), name: name?.trim() || undefined, memberIds: ids }]);
}

/** Add a member (by name) to an existing team, pulling them out of any other team. */
export function addTeamMember(teamId: string, name: string): void {
  const n = name.trim();
  if (!n) return;
  const { id } = resolveOrCreate(n, nameKindNow());
  if (!id) return;
  setTeams(
    liveTeamsNow().map((t) =>
      t.id === teamId ? { ...t, memberIds: [...new Set([...t.memberIds, id])] } : { ...t, memberIds: t.memberIds.filter((m) => m !== id) },
    ),
  );
}

/** Rename a team (blank clears back to the auto members-nickname label). */
export function renameTeam(teamId: string, name: string): void {
  setTeams(liveTeamsNow().map((t) => (t.id === teamId ? { ...t, name: name.trim() || undefined } : t)));
}

/** Break a team back into solo players. */
export function disbandTeam(teamId: string): void {
  const live = liveTeamsNow();
  const t = live.find((x) => x.id === teamId);
  if (!t) return;
  setTeams([...live.filter((x) => x.id !== teamId), ...t.memberIds.map((id) => ({ id: mintId(), memberIds: [id] }))]);
}

/** Clear this context's whole roster (registry rows stay). */
export function clearRoster(): void {
  setTeams([]);
}

/**
 * Recovery tool (Setup): put every submitter this context has seen back on the
 * roster — the current round's submissions plus each locked round's results.
 * Additive only; safe to re-run.
 */
export function importPlayersFromSubmissions(): number {
  const c = configNow();
  if (!c) return 0;
  const have = new Set(idsOf(c.teams ?? []));
  const teamKeys = new Set((c.teams ?? []).map((t) => competitorKey(t.memberIds)));
  const seenSolo = new Set<string>();
  const added: HostTeam[] = [];
  const regOps: Op[] = [];
  const ensureReg = (id: string, name: string) => {
    if (id && !playerByIdNow().has(id)) regOps.push(ensure(GP('players'), { id }, { id, nickname: (name || '').trim() || id }));
  };
  const addGroup = (ids: string[], names: string[]) => {
    const clean = ids.filter(Boolean);
    if (clean.length === 0) return;
    clean.forEach((id, i) => ensureReg(id, names[i] ?? ''));
    if (clean.length === 1) {
      const id = clean[0];
      if (have.has(id) || seenSolo.has(id)) return;
      seenSolo.add(id);
      added.push({ id: mintId(), memberIds: [id] });
    } else {
      const key = competitorKey(clean);
      if (teamKeys.has(key) || added.some((t) => competitorKey(t.memberIds) === key)) return;
      teamKeys.add(key);
      added.push({ id: mintId(), memberIds: [...clean] });
    }
  };
  for (const m of currentRoundOf(c)?.snapshot.threadMessages ?? []) {
    for (const e of m.entries) {
      const id = e.playerId || resolveOrCreate(e.player, nameKindNow()).id;
      if (id) addGroup([id], [e.player]);
    }
  }
  for (const r of c.rounds ?? []) for (const row of r.outcome?.rows ?? []) addGroup(row.playerIds ?? [], row.players ?? []);
  edit(regOps);
  if (added.length) setTeams([...liveTeamsNow(), ...added]);
  return added.length;
}

/**
 * Rebuild identity from scratch (Setup recovery). Runs on the newest record
 * and registry, inside one save. Resolves with what changed.
 */
export async function rebuildIdentityFromSubmissions(aliasGroups: string[][] = []): Promise<RebuildStats> {
  const ctxId = openCtxNow;
  const none = { playersBefore: 0, playersAfter: 0, merged: 0, entriesRelinked: 0 };
  if (!ctxId) return none;
  const stats = await decide<RebuildStats>('host.rebuildIdentity', { ctxId, aliasGroups }, [ctxKey(ctxId), 'global']);
  if (stats) importPlayersFromSubmissions();
  return stats ?? none;
}

// ─── Submission identity & roster rules ──────────────────────

export function submissionNameKind(): SubmissionNameKind {
  return working.submissionNameKind ?? 'nickname';
}
/** The same two, for an action: the open context's as the engine has them now. */
const nameKindNow = (): SubmissionNameKind => configNow()?.submissionNameKind ?? 'nickname';
const lockRosterNow = (): boolean => configNow()?.lockRoster ?? false;
export function lockRoster(): boolean {
  return working.lockRoster ?? false;
}
export function setLockRoster(v: boolean): void {
  setCtx('lockRoster', v);
}
export function setSubmissionNameKind(kind: SubmissionNameKind): void {
  setCtx('submissionNameKind', kind);
}

/**
 * Resolve every submission entry to a stable player id, by the context's
 * name-kind. Mints provisional players for unknown submitters; reviewed /
 * manually-corrected entries are left alone. Doesn't roster anyone — approval
 * in review does (`rosterFromApprovedSubmission`).
 */
export function resolveSubmissionIdentities(messages: ParsedThreadMessage[]): ParsedThreadMessage[] {
  const kind = nameKindNow();
  const allowCreate = !lockRosterNow();
  const known = playerByIdNow();
  const dangling = (id: string) => !!id && !known.has(id);
  return messages.map((msg) => {
    if (msg.reviewed && !msg.entries.some((e) => dangling(e.playerId))) return msg;
    let changed = false;
    const entries = msg.entries.map((e) => {
      if ((e.corrected || msg.reviewed) && !dangling(e.playerId)) return e;
      const { id, match } = resolveOrCreate(e.player, kind, allowCreate);
      if (e.playerId === id && e.match === match) return e;
      changed = true;
      return { ...e, playerId: id, match };
    });
    return changed ? { ...msg, entries } : msg;
  });
}

/** An approved submission's players join the roster (standard, individual games). */
function rosterFromApprovedSubmission(m: ParsedThreadMessage): void {
  if (!m.reviewed || m.excluded) return;
  const c = configNow();
  if (!c || lockRosterNow()) return;
  if ((c.format ?? DEFAULT_FORMAT).mode !== 'standard') return;
  if ((c.scoring.teamMode ?? 'individual') !== 'individual') return;
  const ids = m.entries.map((e) => e.playerId).filter(Boolean);
  if (ids.length) addSoloMembers(ids);
}

// ─── Context settings ────────────────────────────────────────

/** Set one top-level field of the open context (undefined clears it). */
function setCtx<K extends keyof HostConfig>(key: K, value: HostConfig[K]): void {
  const ctxId = openCtxNow;
  if (ctxId) edit([set(CP(ctxId, key as string), value)]);
}

export function setContextSeason(season: number | undefined): void {
  setCtx('season', season != null && Number.isFinite(season) ? season : undefined);
}
/** A known community is stored under its canonical label; free text verbatim. */
export function setContextDiscordServer(server: string | undefined): void {
  setCtx('discordServer', serverLabel(server) || undefined);
}
export function setContextDiscordThread(url: string | undefined): void {
  setCtx('discordThreadUrl', url?.trim() || undefined);
}
export function setContextRules(rules: ContextRules | undefined): void {
  setCtx('rules', rules);
}
export function setContextAccentColor(color: string | undefined): void {
  setCtx('accentColor', normalizeHexColor(color));
}
export function setContextFiveKMeters(meters: number | string | undefined): void {
  setCtx('fiveKMeters', normalizeFiveKMeters(meters));
}
/** The unit the board counts in; km is the default, so it's stored as nothing. */
export function setContextDistanceUnit(unit: DistanceUnit): void {
  setCtx('distanceUnit', unit === 'km' ? undefined : unit);
}
/** Toggle a public-board page; stored in BOARD_TABS order, empty = absent. */
export function toggleHiddenBoardTab(id: BoardTabId): void {
  const cur = new Set(configNow()?.hiddenBoardTabs ?? []);
  if (cur.has(id)) cur.delete(id);
  else cur.add(id);
  const next = BOARD_TABS.map((t) => t.id).filter((t) => cur.has(t));
  setCtx('hiddenBoardTabs', next.length ? next : undefined);
}

// Reminder pings (consent for {missing}).
export function pingDefaultOptIn(): boolean {
  return working.pings?.defaultOptIn !== false;
}
export function setPingDefaultOptIn(v: boolean): void {
  const ctxId = openCtxNow;
  if (ctxId) edit([set(CP(ctxId, 'pings', 'defaultOptIn'), v)]);
}
export function playerPingOptedIn(id: string): boolean {
  return working.pings?.overrides?.[id] ?? pingDefaultOptIn();
}
export function setPlayerPing(id: string, optIn: boolean): void {
  const ctxId = openCtxNow;
  if (ctxId) edit([set(CP(ctxId, 'pings', 'overrides', id), optIn)]);
}
/** Explicitly opt every rostered player in or out (the default stays). */
export function setAllPings(optIn: boolean): void {
  const ctxId = openCtxNow;
  if (!ctxId) return;
  const overrides: Record<string, boolean> = {};
  for (const id of idsOf(liveTeamsNow())) overrides[id] = optIn;
  edit([patch(CP(ctxId, 'pings', 'overrides'), overrides)]);
}

/** Rename the open competition (as typed — the input is bound to it). */
export function setActiveContextName(name: string): void {
  setCtx('name', name);
  const ctxId = openCtxNow;
  if (ctxId) botHooks.contextRenamed?.(ctxId);
}

export function renameContext(id: string, name: string): void {
  const clean = name.trim();
  if (!clean || !recordsNow()[id]) return;
  edit([set(CP(id, 'name'), clean)]);
  botHooks.contextRenamed?.(id);
}

/** Merge a patch into one context's top-level fields, by id. */
export function updateContext(id: string, change: Partial<HostConfig>): void {
  if (recordsNow()[id]) edit([patch(['ctx', id, 'config'], change as Record<string, unknown>)]);
}

/**
 * Record (or clear) where a competition is published. Async publish paths pass
 * the id they CLAIMED before the upload, so a board pointer lands on the
 * context it was published from whatever is on screen now.
 */
export function setContextPublished(published: HostConfig['published'], ctxId?: string): void {
  const id = ctxId ?? openCtxNow;
  if (id && recordsNow()[id]) edit([set(CP(id, 'published'), published)]);
}

/** A context's board pointer, by id: async paths read it again after their awaits. */
export const publishedOf = (ctxId: string): PublishedLeaderboard | undefined => recordsNow()[ctxId]?.config.published;

/** Change part of a board pointer, by id. What it doesn't mention (the board's salt, its live key) stays. */
export function updateContextPublished(change: Partial<PublishedLeaderboard>, ctxId: string): void {
  if (recordsNow()[ctxId]?.config.published) edit([patch(CP(ctxId, 'published'), change as Record<string, unknown>)]);
}

/**
 * The board's salt on the newest copy of the context: an existing board gets one on its next
 * publish, and two tabs both asking get the same one. Mint it outside and hand it in.
 */
export function ensureBoardSalt(ctxId: string, slug: string, minted: string): Promise<string | undefined> {
  return decide<string>('host.ensureBoardSalt', { ctxId, slug, salt: minted }, [ctxKey(ctxId)]);
}

/** Record the live round's key on the newest copy, or clear it. Saved by the time this resolves. */
export function commitBoardLive(ctxId: string, slug: string, live: BoardLive | undefined): Promise<boolean | undefined> {
  return decide<boolean>('host.setBoardLive', { ctxId, slug, live: live ?? null }, [ctxKey(ctxId)]);
}

// ─── Scoring ─────────────────────────────────────────────────

export function setScoring<K extends keyof ScoringSettings>(key: K, value: ScoringSettings[K]): void {
  const ctxId = openCtxNow;
  if (ctxId) edit([set(CP(ctxId, 'scoring', key as string), value)]);
}
export function setScoringTies(change: Partial<TieSettings>): void {
  const ctxId = openCtxNow;
  if (ctxId) edit([patch(CP(ctxId, 'scoring', 'ties'), change as Record<string, unknown>)]);
}
/** Replace the active scoring formula (a preset, a saved one). */
export function setFormula(formula: Formula): void {
  const ctxId = openCtxNow;
  if (ctxId) edit([set(CP(ctxId, 'scoring', 'formula'), formula)]);
}
/** Edit the formula's terms in place; saved as per-term edits (terms have ids). */
export function editFormulaTerms(fn: (terms: ScoreTerm[]) => void): void {
  const ctxId = openCtxNow;
  const prev: ScoreTerm[] = configNow()?.scoring.formula?.terms ?? [];
  if (!ctxId) return;
  const next = cloneJson(prev);
  fn(next);
  edit(diffById(CP(ctxId, 'scoring', 'formula', 'terms'), prev, next));
}

// ─── Generators ──────────────────────────────────────────────

/** Path into the SELECTED generator's settings (captured now, by id). */
function genPath(...p: Seg[]): Path | null {
  const ctxId = openCtxNow;
  const genId = generatorIdNow();
  return ctxId && genId ? CP(ctxId, 'generators', { id: genId }, 'settings', ...p) : null;
}

/** Set one setting of the selected generator. */
export function setGeneration<K extends keyof GenerationSettings>(key: K, value: GenerationSettings[K]): void {
  const p = genPath(key as string);
  if (p) edit([set(p, value)]);
}

/**
 * A setter bound to the generator selected NOW, for a write that lands after
 * an await (a file read): it goes to that generator in that context, whatever
 * the host has switched to meanwhile.
 */
export function bindGeneration(): <K extends keyof GenerationSettings>(key: K, value: GenerationSettings[K]) => void {
  const base = genPath();
  return (key, value) => {
    if (base) edit([set([...base, key as string], value)]);
  };
}

export function selectGenerator(id: string): void {
  if (id === generatorIdNow() || !(configNow()?.generators ?? []).some((g) => g.id === id)) return;
  setCtx('selectedGeneratorId', id);
}

export function addGenerator(name?: string): NamedGenerator {
  const ctxId = openCtxNow!;
  const gen: NamedGenerator = {
    id: mintId(),
    name: name?.trim() || `Generator ${(configNow()?.generators ?? []).length + 1}`,
    settings: defaultGeneration({ area: 'land' }),
  };
  edit([insert(CP(ctxId, 'generators'), gen), set(CP(ctxId, 'selectedGeneratorId'), gen.id)]);
  return gen;
}

/** Copy a generator (kept unselected). */
export function duplicateGenerator(id: string): NamedGenerator | null {
  const ctxId = openCtxNow;
  const src = (configNow()?.generators ?? []).find((g) => g.id === id);
  if (!ctxId || !src) return null;
  const copy: NamedGenerator = { id: mintId(), name: `${src.name} (copy)`, settings: cloneJson(src.settings) };
  edit([insert(CP(ctxId, 'generators'), copy, { id })]);
  return copy;
}

export function renameGenerator(id: string, name: string): void {
  const ctxId = openCtxNow;
  const clean = name.trim();
  if (ctxId && clean) edit([set(CP(ctxId, 'generators', { id }, 'name'), clean)]);
}

/** Delete a generator (never the last). Deleting the selected one selects the first remaining. */
export function deleteGenerator(id: string): void {
  const ctxId = openCtxNow;
  const list = configNow()?.generators ?? [];
  if (!ctxId || list.length <= 1) return;
  const remaining = list.filter((g) => g.id !== id);
  edit([remove(CP(ctxId, 'generators', { id })), generatorIdNow() === id && set(CP(ctxId, 'selectedGeneratorId'), remaining[0].id)]);
}

// Carry-over ("avoid recent rounds").
const carryOverTouched = (c: CarryOverSettings): boolean => c.lookback > 0 || (c.radius ?? 'off') !== 'off' || (c.region ?? 'off') !== 'off';

export function carryOverSettings(): CarryOverSettings {
  return working.generation.carryOver ?? { lookback: 0 };
}
export function setCarryOver(change: Partial<CarryOverSettings>): void {
  const next: CarryOverSettings = { ...(generationNow().carryOver ?? { lookback: 0 }), ...change };
  setGeneration('carryOver', carryOverTouched(next) ? next : undefined);
}

// No-pick zones & per-region rules.
export function addCircleExclusion(center: Coordinate, radiusKm = 0): string {
  const id = mintId();
  const p = genPath('exclusions');
  if (p) edit([insert(p, { id, kind: 'circle', enabled: true, center, radiusKm } satisfies ExclusionZone)]);
  return id;
}
export function addPolygonMask(path: Coordinate[], mode: 'include' | 'exclude'): string {
  const id = mintId();
  const p = genPath('exclusions');
  const zone: ExclusionZone = { id, kind: 'polygon', enabled: true, mode, path, name: mode === 'include' ? 'Include area' : 'Exclude area' };
  if (p) edit([insert(p, zone)]);
  return id;
}
export function addGeoJsonExclusion(geoJson = '', name = 'GeoJSON zone'): string {
  const id = mintId();
  const p = genPath('exclusions');
  if (p) edit([insert(p, { id, kind: 'geojson', enabled: true, name, geoJson } satisfies ExclusionZone)]);
  return id;
}
export function updateExclusion(id: string, change: Partial<ExclusionZone>): void {
  const p = genPath('exclusions', { id });
  if (p) edit([patch(p, change as Record<string, unknown>)]);
}
export function removeExclusion(id: string): void {
  const p = genPath('exclusions', { id });
  if (p) edit([remove(p)]);
}

/** A region's current weight (1 = neutral default, 0 = off). */
export function regionWeightOf(key: string): number {
  return working.generation.regionWeights?.find((w) => w.key === key)?.weight ?? 1;
}
/** Set a region's weight multiplier (stored only when != 1; 0 = off). */
export function setRegionWeight(key: string, weight: number): void {
  const list = genPath('regionWeights');
  if (!list) return;
  edit([weight === 1 ? remove([...list, { key }]) : upsert(list, { key }, { key, weight })]);
}
export function toggleRegionActive(key: string): void {
  const weight = generationNow().regionWeights?.find((w) => w.key === key)?.weight ?? 1;
  setRegionWeight(key, weight === 0 ? 1 : 0);
}
export function resetRegionWeights(): void {
  setGeneration('regionWeights', []);
}

// Line anchor points (fixed / pairs).
export function addLineAnchorPoint(coord: Coordinate): void {
  addLineAnchorPoints([coord]);
}
/** Append anchor points (exact duplicates skipped), then label them from a reverse geocode. */
export function addLineAnchorPoints(coords: Coordinate[]): void {
  const list = genPath('lineAnchorPoints');
  if (!list) return;
  const have = new Set((generationNow().lineAnchorPoints ?? []).map((p) => `${p.lat},${p.lng}`));
  const fresh = coords.filter((c) => {
    const key = `${c.lat},${c.lng}`;
    if (have.has(key)) return false;
    have.add(key);
    return true;
  });
  if (fresh.length === 0) return;
  edit(fresh.map((c) => ensure(list, { lat: c.lat, lng: c.lng }, { lat: c.lat, lng: c.lng })));
  // Labels are cosmetic; they go to THIS generator's point by its coordinates,
  // whatever is on screen when the lookup lands.
  void identifyLocationsBatch(fresh)
    .then((locs) => {
      const ops: Op[] = [];
      for (const c of fresh) {
        const label = locs.get(`${c.lat.toFixed(4)},${c.lng.toFixed(4)}`)?.formatted;
        if (label) ops.push(patch([...list, { lat: c.lat, lng: c.lng }], { label }));
      }
      edit(ops);
    })
    .catch(() => {});
}
export function removeLineAnchorPoint(index: number): void {
  const list = genPath('lineAnchorPoints');
  const pt = generationNow().lineAnchorPoints?.[index];
  if (list && pt) edit([remove([...list, { lat: pt.lat, lng: pt.lng }])]);
}
export function clearLineAnchorPoints(): void {
  setGeneration('lineAnchorPoints', []);
}

/** Union countries into the selection (used by the draw-include flow). */
export function selectCountries(keys: string[]): void {
  const codes = genPath('countryCodes');
  const area = genPath('area');
  if (!codes || !area || keys.length === 0) return;
  edit([...keys.map((k) => addValue(codes, k)), set(area, 'countries')]);
}

/**
 * Add/remove a country from the sampled set. 'land' = ALL selected,
 * 'countries' = an explicit subset; rechecking the last one collapses back.
 */
export function toggleCountryMembership(key: string, allKeys: string[]): void {
  const codes = genPath('countryCodes');
  const area = genPath('area');
  if (!codes || !area) return;
  const g = generationNow();
  if (g.area === 'land') {
    edit([
      set(
        codes,
        allKeys.filter((k) => k !== key),
      ),
      set(area, 'countries'),
    ]);
    return;
  }
  const next = g.countryCodes.includes(key) ? g.countryCodes.filter((k) => k !== key) : [...g.countryCodes, key];
  if (allKeys.length > 0 && next.length === allKeys.length) {
    edit([set(codes, []), set(area, 'land')]);
  } else {
    edit([...diffValues(codes, g.countryCodes, next), g.area !== 'countries' && set(area, 'countries')]);
  }
}
export function selectAllCountries(): void {
  const codes = genPath('countryCodes');
  const area = genPath('area');
  if (codes && area) edit([set(codes, []), set(area, 'land')]);
}
export function clearAllCountries(): void {
  const codes = genPath('countryCodes');
  const area = genPath('area');
  if (codes && area) edit([set(codes, []), set(area, 'countries')]);
}

/** Which region (country / custom shape) is highlighted across map + sidebar. */
export const [focusedRegion, setFocusedRegion] = createSignal<string | null>(null);
/** Live generation progress, shown as an overlay on the map (null = idle). */
export const [genProgress, setGenProgress] = createSignal<{ done: number; total: number } | null>(null);

// ─── The round on screen: its target card ────────────────────

/** A stored target as the card's entry: its inputs, and the coordinates they parse to. */
const entryOf = (t: StoredTargetInput): TargetEntry => ({
  id: t.id ?? '',
  input: t.input,
  coord: parseCoordinate(t.input),
  lineEndInput: t.lineEndInput,
  lineEnd: parseCoordinate(t.lineEndInput),
});

/**
 * The card's targets for the round on screen, as editable entries: a store derived from the round,
 * which keeps each entry (by id) while the round keeps its target. Under a root of its own with no
 * owner, as the memos here are (appMemo): it lives as long as the app, and stays computed.
 */
const card = runWithOwner(null, () =>
  createRoot(() => {
    const entries = createProjection<TargetEntry[]>(() => (viewedRound()?.snapshot.targets ?? []).map(entryOf), [], { key: 'id' });
    const validTargets = createMemo(() => entries.filter((t) => t.coord !== null) as (TargetEntry & { coord: Coordinate })[]);
    return { entries, validTargets };
  }),
);

/** Edits to the round on screen's inputs — refused on a locked round. Says where it wrote, if it did. */
function roundInputEdit(build: (ctxId: string, roundId: string) => (Op | null | false | undefined)[]): { ctxId: string; roundId: string } | null {
  const ctxId = openCtxNow;
  const round = viewedRoundNow();
  if (!ctxId || !editableRound(round)) return null;
  edit(build(ctxId, round.id), undefined, [unlockedRound(ctxId, round.id)]);
  return { ctxId, roundId: round.id };
}

/**
 * D63: an edit to a round's inputs requires its round, unlocked. This tab's view is checked above,
 * but another tab may have locked the round before this one heard: saved on that newer record, the
 * whole edit is dropped with the database's notice, as an edit to a gone target is, rather than
 * land in a locked round. Whole: a removal (which on its own finds nothing to remove and is done)
 * and the review records an edit writes beside the round go with it.
 */
const unlockedRound = (ctxId: string, roundId: string): Path => CP(ctxId, 'rounds', { id: roundId, status: 'active' });

/** An edit to the round on screen's targets, which a round on the bot then follows. */
function roundTargetsEdit(build: (ctxId: string, roundId: string) => (Op | null | false | undefined)[]): void {
  const at = roundInputEdit(build);
  if (at) botHooks.roundEdited?.(at.ctxId, at.roundId, 'targets');
}

const blankTarget = (): StoredTargetInput => ({ id: mintId(), input: '', lineEndInput: '' });

/**
 * The Round Target card: the round on screen's targets, mode and radius. Same
 * shape as the other tools' target stores (TargetCard drives it), but backed
 * by the round itself — there is no separate copy that could belong to
 * another context or round.
 */
export const hostTargets = {
  targets: card.entries,
  validTargets: card.validTargets,
  firstTargetCoord: appMemo(() => card.validTargets()[0]?.coord ?? null),
  targetMode: (): TargetMode => viewedRound()?.snapshot.targetMode ?? 'point',
  circleRadius: (): number => viewedRound()?.snapshot.circleRadius ?? 500,
  setTargetMode(mode: TargetMode) {
    roundTargetsEdit((c, r) => [set(SP(c, r, 'targetMode'), mode)]);
  },
  setCircleRadius(radius: number) {
    roundTargetsEdit((c, r) => [set(SP(c, r, 'circleRadius'), radius)]);
  },
  /** Kept for TargetCard's call sites — mode and radius save as they change. */
  saveTargetModeSettings() {},
  /** Adds a blank target and returns its entry: the card fills it in before the list shows it. */
  addTarget(): TargetEntry {
    const blank = blankTarget();
    roundTargetsEdit((c, r) => [insert(SP(c, r, 'targets'), blank)]);
    return entryOf(blank);
  },
  removeTarget(id: string) {
    if ((viewedRoundNow()?.snapshot.targets ?? []).length <= 1) return;
    roundTargetsEdit((c, r) => [remove(SP(c, r, 'targets', { id }))]);
  },
  clearTargets() {
    roundTargetsEdit((c, r) => [set(SP(c, r, 'targets'), [blankTarget()])]);
  },
  updateTargetInput(id: string, input: string) {
    roundTargetsEdit((c, r) => [set(SP(c, r, 'targets', { id }, 'input'), input)]);
  },
  updateTargetLineEnd(id: string, input: string) {
    roundTargetsEdit((c, r) => [set(SP(c, r, 'targets', { id }, 'lineEndInput'), input)]);
  },
  setTargetCoord(id: string, coord: Coordinate) {
    hostTargets.updateTargetInput(id, formatCoordinate(coord.lat, coord.lng, 6));
  },
  setTargetLineEndCoord(id: string, coord: Coordinate) {
    hostTargets.updateTargetLineEnd(id, formatCoordinate(coord.lat, coord.lng, 6));
  },
  bulkImportTargets(list: { input: string; lineEndInput: string }[]) {
    const next = (list.length ? list : [{ input: '', lineEndInput: '' }]).map((t) => ({ id: mintId(), input: t.input, lineEndInput: t.lineEndInput }));
    roundTargetsEdit((c, r) => [set(SP(c, r, 'targets'), next)]);
  },
};

/** The round on screen's targets in generator shape — announcements, map links. */
export const liveTargets = appMemo<GeneratedTarget[]>(() =>
  toGeneratedTargets(hostTargets.validTargets(), hostTargets.targetMode(), hostTargets.circleRadius()),
);
export const liveTargetMode = hostTargets.targetMode;

// ─── The last Generate run (this tab only) ───────────────────
// What the "Generated" panel shows. It belongs to one context + round and
// lives only in this tab: the round's targets are what's saved.

const [generated, setGenerated] = createSignal<{ key: string; targets: GeneratedTarget[] }>({ key: '', targets: [] });
const generatedKey = () => `${openCtxIdInternal() ?? ''}␟${viewedRound()?.id ?? ''}`;
const generatedKeyNow = () => `${openCtxNow ?? ''}␟${viewedRoundNow()?.id ?? ''}`;

export const roundTargets = appMemo<GeneratedTarget[]>(() => (generated().key === generatedKey() ? generated().targets : []));

function clampRoundTargets(targets: GeneratedTarget[]): GeneratedTarget[] {
  const clamped = (c: Coordinate) => c.lat === round6(c.lat) && c.lng === round6(c.lng);
  if (targets.every((t) => clamped(t.coord) && (!t.lineEnd || clamped(t.lineEnd)))) return targets;
  return targets.map((t) => ({
    ...t,
    coord: { lat: round6(t.coord.lat), lng: round6(t.coord.lng) },
    ...(t.lineEnd ? { lineEnd: { lat: round6(t.lineEnd.lat), lng: round6(t.lineEnd.lng) } } : {}),
  }));
}

export function setRoundTargets(targets: GeneratedTarget[]): void {
  setGenerated({ key: generatedKeyNow(), targets: clampRoundTargets(targets) });
}

/** A Generate run: remember it (this tab) and make it the round's targets. */
export function applyGeneratedTargets(targets: GeneratedTarget[], claim?: ContextClaim): void {
  const clamped = clampRoundTargets(targets);
  const ctxId = claim?.id ?? openCtxNow;
  const roundId = claim?.roundId ?? viewedRoundNow()?.id;
  if (!ctxId || !roundId) return;
  if (ctxId === openCtxNow && roundId === viewedRoundNow()?.id) setRoundTargets(clamped);
  if (clamped.length === 0) return;
  const round = recordsNow()[ctxId]?.config.rounds?.find((r) => r.id === roundId);
  if (!editableRound(round)) return;
  const circle = clamped.find((t) => t.radius != null);
  const mode: TargetMode = circle ? 'circle' : clamped.some((t) => t.lineEnd) ? 'line' : 'point';
  edit(
    [
      set(
        SP(ctxId, roundId, 'targets'),
        clamped.map((t) => ({
          id: mintId(),
          input: formatCoordinate(t.coord.lat, t.coord.lng, 6),
          lineEndInput: t.lineEnd ? formatCoordinate(t.lineEnd.lat, t.lineEnd.lng, 6) : '',
        })),
      ),
      set(SP(ctxId, roundId, 'targetMode'), mode),
      circle && set(SP(ctxId, roundId, 'circleRadius'), Math.round(circle.radius!)),
      set(SP(ctxId, roundId, 'generatorId'), generatorIdNow() ?? undefined),
    ],
    undefined,
    [unlockedRound(ctxId, roundId)],
  );
  botHooks.roundEdited?.(ctxId, roundId, 'targets');
}

// ─── Context safety: claims ──────────────────────────────────
// An async action captures WHICH context and round it started on, and writes
// back by those ids. `held()` says whether this tab still shows them — for
// results that only make sense on screen (a draw's flight to the map).

export interface ContextClaim {
  readonly id: string;
  readonly name: string;
  readonly roundId: string | undefined;
  held(): boolean;
}

export function claimContext(): ContextClaim {
  const id = openCtxNow ?? '';
  const roundId = viewedRoundNow()?.id;
  const name = configNow()?.name ?? '';
  return { id, name, roundId, held: () => openCtxNow === id && viewedRoundNow()?.id === roundId };
}

// ─── Announcements ───────────────────────────────────────────

/**
 * The context's announcements. Legacy contexts carried one template/targetLine
 * pair on `message` — reads present it as one announcement (stable id);
 * mutations materialize the array.
 */
export function announcements(): AnnouncementTemplate[] {
  return announcementsIn(working.message);
}
function announcementsIn(message: HostConfig['message']): AnnouncementTemplate[] {
  const list = message.announcements;
  if (list && list.length > 0) {
    return list.some((a) => a.resultLine === undefined) ? list.map((a) => (a.resultLine === undefined ? { ...a, resultLine: DEFAULT_RESULT_LINE } : a)) : list;
  }
  return [{ id: 'legacy', name: 'New round', template: message.template, targetLine: message.targetLine, resultLine: DEFAULT_RESULT_LINE }];
}
/** The same, for an action: as the engine has them now. */
const messageNow = (): HostConfig['message'] => (configNow() ?? FALLBACK_CONFIG).message;
const announcementsNow = (): AnnouncementTemplate[] => announcementsIn(messageNow());

function writeAnnouncements(list: AnnouncementTemplate[]): void {
  const ctxId = openCtxNow;
  if (!ctxId) return;
  const stored = messageNow().announcements;
  const path = CP(ctxId, 'message', 'announcements');
  edit(stored && stored.length > 0 ? diffById(path, stored, list) : [set(path, list)]);
}

export function setAnnouncements(list: AnnouncementTemplate[]): void {
  writeAnnouncements(list.length > 0 ? list : [defaultAnnouncement()]);
}

export function updateAnnouncement(id: string, change: Partial<Omit<AnnouncementTemplate, 'id'>>): void {
  const ctxId = openCtxNow;
  if (!ctxId) return;
  if (messageNow().announcements?.some((a) => a.id === id)) {
    edit([patch(CP(ctxId, 'message', 'announcements', { id }), change as Record<string, unknown>)]);
  } else {
    writeAnnouncements(announcementsNow().map((a) => (a.id === id ? { ...a, ...change } : a)));
  }
}

export function setAnnouncementLine(id: string, base: string, value: string): void {
  const ctxId = openCtxNow;
  if (!ctxId) return;
  if (messageNow().announcements?.some((a) => a.id === id)) {
    edit([set(CP(ctxId, 'message', 'announcements', { id }, 'lineTemplates', base), value)]);
  } else {
    writeAnnouncements(announcementsNow().map((a) => (a.id === id ? { ...a, lineTemplates: { ...a.lineTemplates, [base]: value } } : a)));
  }
}

export function addAnnouncement(prebuilt?: AnnouncementTemplate): AnnouncementTemplate {
  const list = announcementsNow();
  const fresh = prebuilt ?? defaultAnnouncement(`Announcement ${list.length + 1}`);
  writeAnnouncements([...list, fresh]);
  return fresh;
}

export function removeAnnouncement(id: string): void {
  setAnnouncements(announcementsNow().filter((a) => a.id !== id));
}

/** Roster player ids with no counted submission among `messages`. */
function missingIdsIn(messages: readonly ParsedThreadMessage[], memberIds: string[]): string[] {
  const submitted = new Set<string>();
  for (const message of messages) {
    if (message.excluded || !isSubmission(message)) continue;
    for (const entry of message.entries) if (entry.playerId) submitted.add(entry.playerId);
  }
  return memberIds.filter((id) => !submitted.has(id));
}

/** Player id → how many locked rounds back they last submitted (before `beforeIndex`). */
function lastPlayedAgoMap(beforeIndex: number): Map<string, number> {
  const prior = rounds()
    .filter((r) => r.status === 'locked' && r.outcome && r.index < beforeIndex)
    .sort((a, b) => a.index - b.index);
  const map = new Map<string, number>();
  for (let i = prior.length - 1; i >= 0; i--) {
    const ago = prior.length - i;
    for (const row of prior[i].outcome!.rows) for (const id of row.playerIds ?? []) if (id && !map.has(id)) map.set(id, ago);
  }
  return map;
}

function missingEntries(ids: string[], beforeIndex: number): MissingPlayer[] {
  const ago = lastPlayedAgoMap(beforeIndex);
  return ids.map((id) => ({
    id,
    name: nameOf(id),
    ...(ago.has(id) ? { lastPlayedAgo: ago.get(id) } : {}),
    ...(playerPingOptedIn(id) ? {} : { optedOut: true }),
  }));
}

/** Every rostered player with no counted submission in the CURRENT round yet. */
export function missingPlayers(): MissingPlayer[] {
  const cur = currentRound();
  const c = openConfig();
  if (!cur || !c) return [];
  const active = idsOf(effectiveTeams(c, cur).map((t) => ({ ...t, memberIds: activeMembers(t) })));
  return missingEntries(missingIdsIn(cur.snapshot.threadMessages ?? [], active), announcementRoundNumber());
}

/** The round an announcement is about: the live round, or the next one. */
function announcementRoundNumber(): number {
  const cur = currentRound();
  if (cur) return cur.index;
  const list = rounds();
  if (list.length === 0) return firstRoundNumber();
  return list.reduce((m, r) => Math.max(m, r.index), 0) + 1;
}

// Map-link shortening (read-through cache).
const [shortMapLinks, setShortMapLinks] = createSignal<Record<string, string>>({});
const shortMapPending = new Set<string>();

/** The share URL for {maplink}: shortened once known (multi-target links only). */
export function resolveMapLink(longUrl: string, targetCount: number): string {
  if (!longUrl || targetCount <= 1) return longUrl;
  const cached = shortMapLinks()[longUrl];
  if (cached) return cached;
  if (!shortMapPending.has(longUrl)) {
    shortMapPending.add(longUrl);
    shortenUrl(longUrl)
      .then((short) => setShortMapLinks((m) => ({ ...m, [longUrl]: short })))
      .catch(() => {})
      .finally(() => shortMapPending.delete(longUrl));
  }
  return longUrl;
}

/** Values announcements can reference beyond the targets, for the CURRENT round. */
export function announcementExtras(): AnnouncementExtras {
  const cur = currentRound();
  return {
    verifyUrl: cur?.snapshot.fairDraw?.committed?.url,
    roundNumber: announcementRoundNumber(),
    leaderboardSlug: working.published?.slug,
    roundEnd: cur?.endTime ?? working.message.roundEnd,
    missingPlayers: missingPlayers(),
    rows: (liveCurrentRound() ?? cur)?.outcome?.rows ?? [],
    discordTags: discordTags(),
  };
}

/** Announcement extras for a SPECIFIC round (Communications' round picker). */
export function announcementExtrasFor(round: HostRound | null): AnnouncementExtras {
  if (!round || round.id === working.currentRoundId) return announcementExtras();
  return {
    verifyUrl: round.snapshot.fairDraw?.committed?.url,
    roundNumber: round.index,
    leaderboardSlug: working.published?.slug,
    roundEnd: round.endTime,
    missingPlayers: missingEntries(missingIdsIn(round.snapshot.threadMessages, idsOf(round.snapshot.teams)), round.index),
    rows: round.outcome?.rows ?? [],
    discordTags: discordTags(),
  };
}

// ─── A message about a round, rendered (Communications, and what goes through the bot) ───

/** Any round's targets in generator shape, from its own record: a past circle round keeps its radius. */
export function targetsOfRound(round: HostRound): GeneratedTarget[] {
  const entries = round.snapshot.targets.flatMap((t) => {
    const coord = parseCoordinate(t.input);
    return coord ? [{ coord, lineEnd: parseCoordinate(t.lineEndInput) }] : [];
  });
  return toGeneratedTargets(entries, round.snapshot.targetMode, round.snapshot.circleRadius);
}

/** The targets a message about `round` shows: the target card's for the round on screen, else the round's own. */
export function messageTargetsFor(round: HostRound | null): GeneratedTarget[] {
  if (!round) return [];
  return round.id === viewedRound()?.id ? liveTargets() : targetsOfRound(round);
}

/**
 * The generation settings behind a message ({maplink}'s shape…). A round other than the current
 * one has its own; the current round uses the context's, shaped by the round's target mode once
 * it has targets (a hand-set line round is a line round, whatever the generator says).
 */
export function messageGenerationFor(round: HostRound | null, targets: readonly GeneratedTarget[]): GenerationSettings {
  if (round && round.id !== working.currentRoundId) return { ...round.snapshot.generation, targetMode: round.snapshot.targetMode };
  return targets.length > 0 ? { ...working.generation, targetMode: round?.snapshot.targetMode ?? liveTargetMode() } : working.generation;
}

/**
 * An announcement rendered for a round, exactly as Communications shows it: real values, the
 * round's own extras, and the short {maplink} once there is one. `samples` stands in example targets
 * when the round has none, for a preview. `ping` makes a mention the player's real Discord account
 * where the bot has told us it, so a post through the bot pings for real.
 */
export function renderRoundAnnouncement(
  round: HostRound | null,
  announcement: AnnouncementContent,
  options: { ping?: boolean; samples?: boolean } = {},
): string {
  const real = messageTargetsFor(round);
  const generation = messageGenerationFor(round, real);
  const targets = real.length === 0 && options.samples ? sampleTargetsFor(generation.targetMode ?? 'point') : real;
  const mapLinkUrl = real.length > 0 ? resolveMapLink(buildTargetsMapUrl(real, generation, announcementSite(), toolLinks()), real.length) : undefined;
  const extras: AnnouncementExtras = { ...announcementExtrasFor(round), mapLinkUrl, ...(options.ping ? { discordTags: discordPingTags() } : {}) };
  return renderAnnouncement(targets, announcement, generation, extras, announcementOptions());
}

// ─── Fair Draw (provably-fair generation) — per round ────────

export function defaultFairDrawTime(): string {
  return defaultFairDrawTimeAt(Date.now());
}

/** The round on screen's Fair Draw state (defaulted when absent). */
export function fairDrawState(): FairDrawState {
  return { enabled: false, drawTimeUtc: '', seed: '', ...viewedRound()?.snapshot.fairDraw };
}

/**
 * Patch a round's Fair Draw state. Async paths pass the context + round they
 * claimed: a commitment or beacon proof is a public claim about ONE round.
 */
export function setFairDraw(change: Partial<FairDrawState>, ctxId?: string, roundId?: string): void {
  const id = ctxId ?? openCtxNow;
  const rid = roundId ?? (id === openCtxNow ? viewedRoundNow()?.id : recordsNow()[id ?? '']?.config.currentRoundId);
  if (!id || !rid) return;
  // D63: a round input, refused on a locked round as roundInputEdit's are.
  if (!editableRound(recordsNow()[id]?.config.rounds?.find((r) => r.id === rid))) return;
  edit([patch(SP(id, rid, 'fairDraw'), change as Record<string, unknown>)], undefined, [unlockedRound(id, rid)]);
}

/** A contract from the round's generation (carry-over resolved) + its time/seed, at today's algorithm. */
function newFairDrawContract(): FairDrawContract {
  const fd = fairDrawState();
  return buildContract({ drawTimeUtc: fd.drawTimeUtc, seed: fd.seed, generation: resolvedGeneration() });
}

/**
 * The round's contract as its commitment pinned it: the drift check and the draw build this. A
 * commitment is a public promise, so one made at an older algorithm (v4, where today's is v5) draws as
 * committed (flags gate creating, not honouring); before any commitment, today's algorithm.
 */
export function buildFairDrawContract(): FairDrawContract {
  const contract = newFairDrawContract();
  const algo = fairDrawState().committed?.algo;
  return algo ? { ...contract, algo } : contract;
}

/** Commit the current settings: store the contract and remember its code/hash. */
export async function commitFairDraw(): Promise<FairDrawCommitment> {
  const claim = claimContext();
  // A new commitment (a re-commit too) takes today's algorithm.
  const contract = newFairDrawContract();
  const stored = await putContract(contract);
  const commitment: FairDrawCommitment = {
    code: stored.code,
    specHash: stored.specHash,
    url: stored.url,
    roundNumber: contractAnchorRound(contract),
    roundCount: contract.target.roundCount,
    drawTimeUtc: contract.target.drawTimeUtc,
    algo: contract.algo,
  };
  setFairDraw({ committed: commitment, result: undefined }, claim.id, claim.roundId);
  return commitment;
}

/** Record the beacon proof once the draw has fired, on the claimed round. */
export function applyFairDrawResult(result: FairDrawResult, ctxId?: string, roundId?: string): void {
  setFairDraw({ result }, ctxId, roundId);
}

/**
 * The committed-but-not-yet-drawn Fair Draw the public board should count down
 * to: the current round's, else the round right after it — never further.
 */
export function pendingFairDraw(): { drawTimeUtc: string; code: string } | null {
  return pendingFairDrawOf(VIEW);
}
function pendingFairDrawOf(src: Source): { drawTimeUtc: string; code: string } | null {
  if (!flagEnabled('fairDraw')) return null;
  const c = src.config();
  const list = c?.rounds ?? [];
  const curIdx = list.findIndex((r) => r.id === c?.currentRoundId);
  if (curIdx < 0) return null;
  const pending = (r: HostRound | undefined) => {
    const f = r?.snapshot.fairDraw;
    return f?.enabled && f.committed && !f.result ? f.committed : null;
  };
  const next = pending(list[curIdx]) ?? pending(list.slice(curIdx + 1).find((r) => r.status !== 'locked'));
  return next ? { drawTimeUtc: next.drawTimeUtc, code: next.code } : null;
}

// ─── Competition format & eliminations ───────────────────────

const DEFAULT_FORMAT: CompetitionFormat = { mode: 'standard' };

export function competitionFormat(): CompetitionFormat {
  return working.format ?? DEFAULT_FORMAT;
}

export function setCompetitionFormat(change: Partial<CompetitionFormat>): void {
  const ctxId = openCtxNow;
  const c = configNow();
  if (!ctxId || !c) return;
  const current = c.format ?? DEFAULT_FORMAT;
  const next: CompetitionFormat = { ...cloneJson(current), ...change };
  // Changing the mode or the seeding rule invalidates a frozen bracket/seed order.
  if ((change.mode && change.mode !== current.mode) || (change.seeding && change.seeding !== current.seeding)) next.seeds = undefined;
  const probe: StoredConfig = { ...cloneJson(c), format: next };
  ensureSeedsIn(probe, playersNow(), Math.random);
  edit([set(CP(ctxId, 'format'), probe.format)]);
}

export const eliminatedKeys = appMemo<Set<string>>(() => {
  const out = new Set<string>();
  for (const r of lockedRounds()) for (const k of r.outcome?.eliminated ?? []) out.add(k);
  return out;
});

export function isEliminationFormat(): boolean {
  return formatEliminates(competitionFormat().mode);
}
export function playerEliminated(id: string): boolean {
  return eliminatedKeys().has(competitorKey([id]));
}
export function teamEliminated(team: HostTeam): boolean {
  const mode = working.scoring.teamMode ?? 'individual';
  if (mode === 'individual') return team.memberIds.length > 0 && team.memberIds.every((id) => playerEliminated(id));
  return eliminatedKeys().has(competitorKey(team.memberIds));
}
/** A team's members still in the running (elimination formats drop the out). */
export function activeMembers(team: HostTeam): string[] {
  if (!isEliminationFormat()) return team.memberIds;
  const mode = working.scoring.teamMode ?? 'individual';
  if (mode !== 'individual') return teamEliminated(team) ? [] : team.memberIds;
  return team.memberIds.filter((id) => !playerEliminated(id));
}
/** Roster player ids still in the running, for the round on screen. */
export const activeRosterIds = appMemo<string[]>(() => idsOf(teams().map((t) => ({ ...t, memberIds: activeMembers(t) }))));

/** Every competitor knocked out — reconstructed from the round snapshots. */
export const eliminatedPool = appMemo<{ key: string; memberIds: string[] }[]>(() => {
  if (!isEliminationFormat()) return [];
  const mode = working.scoring.teamMode ?? 'individual';
  const memberIdsByKey = new Map<string, string[]>();
  const index = (t: HostTeam) => {
    if (mode === 'individual') for (const id of t.memberIds) memberIdsByKey.set(competitorKey([id]), [id]);
    else memberIdsByKey.set(competitorKey(t.memberIds), t.memberIds);
  };
  for (const t of liveTeams()) index(t);
  for (const r of lockedRounds()) for (const t of r.snapshot.teams) index(t);
  return [...eliminatedKeys()].map((key) => ({ key, memberIds: memberIdsByKey.get(key) ?? key.split('|') }));
});

/** A competitor key's label: a real team's own name, else the members' names. */
export function competitorName(key: string): string {
  const ids = key.split('|').filter(Boolean);
  if (ids.length > 1) {
    const team = liveTeams().find((t) => competitorKey(t.memberIds) === key) ?? teams().find((t) => competitorKey(t.memberIds) === key);
    if (team?.name?.trim()) return team.name.trim();
  }
  return ids.map(playerName).join(' + ') || key;
}

export const currentPairings = appMemo<RoundMatch[]>(() => {
  const fmt = competitionFormat();
  if (!isPairingMode(fmt.mode)) return [];
  return pairingsForNextRound(lockedRounds(), fmt, liveTeams(), working.scoring.teamMode ?? 'individual', nameOf);
});

export const pairingProgress = appMemo<{ current: number; total: number } | null>(() => {
  const fmt = competitionFormat();
  if (!isPairingMode(fmt.mode)) return null;
  const total = pairingTotalRounds(fmt, liveTeams(), working.scoring.teamMode ?? 'individual');
  const played = lockedRounds().filter((r) => (r.outcome?.matches?.length ?? 0) > 0).length;
  return { current: played + 1, total };
});

// ─── Carry-over ("avoid recent rounds") ──────────────────────

const [countryAreas, setCountryAreas] = createSignal<CountryArea[] | null>(countriesLoaded());
let countryAreaLoad: Promise<unknown> | null = null;
function ensureCountryAreas(): Promise<unknown> {
  if (countryAreas()) return Promise.resolve();
  countryAreaLoad ??= loadCountryAreas()
    .then(setCountryAreas)
    .catch(() => {});
  return countryAreaLoad;
}

function carryOverNeedsRegions(g: GenerationSettings): boolean {
  return carryOverActive(g.carryOver) && (g.carryOver?.region ?? 'off') !== 'off';
}

const carryOverRegions = appMemo<GenRegion[]>(() => {
  const g = working.generation;
  if (!carryOverNeedsRegions(g)) return [];
  if (g.area !== 'custom') void ensureCountryAreas();
  return regionsForGeneration(g.area, g.countryCodes, g.customGeoJson, countryAreas());
});

/** Targets the round ON SCREEN carries in from the rounds before it. */
export const carriedIntoRound = appMemo<CarriedTarget[]>(() => {
  const c = working.generation.carryOver;
  if (!carryOverActive(c)) return [];
  return carriedTargets(rounds(), viewedRound()?.id ?? null, c!.lookback);
});

/**
 * The settings a draw runs with: the selected generator, with carry-over
 * materialized into ordinary masks and region weights.
 */
export const resolvedGeneration = appMemo<GenerationSettings>(
  () => {
    JSON.stringify(working.generation); // deep-track: any edit re-resolves
    return resolveCarryOver(snapshot(working.generation), carriedIntoRound(), carryOverRegions());
  },
  { equals: false },
);

/** `resolvedGeneration()`, with any region polygons it needs loaded first. */
export async function generationForDraw(): Promise<GenerationSettings> {
  if (carryOverNeedsRegions(working.generation) && working.generation.area !== 'custom') await ensureCountryAreas();
  return resolvedGeneration();
}

export async function generationRegionsNow(): Promise<GenRegion[]> {
  const g = working.generation;
  if (g.area !== 'custom') await ensureCountryAreas();
  return regionsForGeneration(g.area, g.countryCodes, g.customGeoJson, countryAreas());
}

export function carriedSeedRounds(): CarriedTarget[][] {
  const c = working.generation.carryOver;
  if (!carryOverActive(c)) return [];
  return carriedRounds(rounds(), viewedRound()?.id ?? null, c!.lookback);
}

// ─── Round lifecycle ─────────────────────────────────────────

export function firstRoundNumber(): number {
  return sanitizeFirstRoundNumber(working.firstRoundNumber);
}
export function setFirstRoundNumber(n: number): void {
  const clean = sanitizeFirstRoundNumber(n);
  setCtx('firstRoundNumber', clean === 1 ? undefined : clean);
}

/** The current round (every stored context has one). */
export function ensureFirstRound(): HostRound | null {
  return currentRound();
}

export function roundDefaults(): RoundScheduleDefaults {
  return working.roundDefaults ?? {};
}
export function setRoundDefaults(change: Partial<RoundScheduleDefaults>): void {
  const ctxId = openCtxNow;
  if (ctxId) edit([patch(CP(ctxId, 'roundDefaults'), change as Record<string, unknown>)]);
}

/** Append a future round (times guessed from the schedule defaults + the last round). */
export function addRound(): HostRound {
  const ctxId = openCtxNow!;
  const c = configNow()!;
  const list = c.rounds ?? [];
  const round: HostRound = {
    id: mintId(),
    index: 0,
    status: 'active',
    snapshot: emptySnapshot(c),
    ...guessTimesAfter(c, list[list.length - 1], Date.now()),
  };
  edit([insert(CP(ctxId, 'rounds'), round)]);
  // As stored: the edit gives it its number.
  return roundNow(ctxId, round.id) ?? round;
}

/** Patch a round's start/end times (not on a locked round). */
export function setRoundTimes(id: string, change: { startTime?: string; endTime?: string }): void {
  const ctxId = openCtxNow;
  const target = ctxId ? roundNow(ctxId, id) : undefined;
  if (!ctxId || !target || target.status === 'locked') return;
  const p: Record<string, unknown> = {};
  if ('startTime' in change) p.startTime = change.startTime || undefined;
  if ('endTime' in change) p.endTime = change.endTime || undefined;
  edit([patch(RP(ctxId, id), p)], undefined, [unlockedRound(ctxId, id)]);
  if ('endTime' in change) botHooks.roundEdited?.(ctxId, id, 'end');
}

export function renameRound(id: string, name: string): void {
  const ctxId = openCtxNow;
  if (!ctxId || !roundNow(ctxId, id)) return;
  edit([set(RP(ctxId, id, 'name'), name.trim() || undefined)]);
  botHooks.roundEdited?.(ctxId, id, 'title');
}

/**
 * Freeze the round on screen. Refused if anything it depends on changed in
 * another tab since this tab last saw it (the host reviews, then locks again).
 */
export function lockRound(): Promise<boolean> {
  return lockClaimedRound(claimContext());
}

/** The same, for the round a claim holds, whatever the tab shows now. */
export function lockClaimedRound(claim: ContextClaim): Promise<boolean> {
  const config = recordsNow()[claim.id]?.config;
  const target = claim.roundId ? config?.rounds?.find((r) => r.id === claim.roundId) : undefined;
  if (!config || !target || target.status === 'locked') return Promise.resolve(false);
  const hash = roundInputsHash(config, target.id);
  return decide<boolean>('host.lockRound', { ctxId: claim.id, roundId: target.id, hash }, [ctxKey(claim.id)]).then(Boolean);
}

/**
 * Unlock a locked round so its data can be fixed; the outcome recomputes on the next lock, and so
 * does the engine it names (D50: no result, no engine that scored it).
 */
export function unlockRound(id: string): void {
  const ctxId = openCtxNow;
  const target = ctxId ? roundNow(ctxId, id) : undefined;
  if (!ctxId || !target || target.status !== 'locked') return;
  edit([patch(RP(ctxId, id), { status: 'active', outcome: undefined, lockedAt: undefined, scoredBy: undefined })]);
}

/** Point the competition at another round (unlocked only). */
export function makeCurrentRound(id: string): Promise<void> {
  const ctxId = openCtxNow;
  if (!ctxId || id === configNow()?.currentRoundId) return Promise.resolve();
  return decide('host.makeCurrentRound', { ctxId, roundId: id }, [ctxKey(ctxId)]).then(() => {
    setViewingRoundId(null);
  });
}

/** Lock the current round and move on (to a round set up ahead, else a fresh one). */
export function startNextRound(): Promise<void> {
  const ctxId = openCtxNow;
  const c = configNow();
  const cur = currentRoundNow();
  if (!ctxId || !c || !cur) return Promise.resolve();
  const hash = cur.status === 'locked' ? undefined : roundInputsHash(c, cur.id);
  return decide('host.startNextRound', { ctxId, fromRoundId: cur.id, newRoundId: mintId(), hash }, [ctxKey(ctxId)]).then(() => {
    setViewingRoundId(null);
  });
}

/** Remove an unlocked round (never the only one). */
export function deleteRound(id: string): Promise<void> {
  const ctxId = openCtxNow;
  if (!ctxId) return Promise.resolve();
  return decide('host.deleteRound', { ctxId, roundId: id }, [ctxKey(ctxId)]).then(() => {
    if (openCtxNow && viewingNow[openCtxNow] === id) setViewingRoundId(null);
  });
}

export const canDeleteCurrentRound = appMemo(
  () => !isViewingOtherRound() && rounds().length > 1 && currentRound()?.status !== 'locked' && currentRound() !== null,
);

export function deleteCurrentRound(): Promise<void> {
  const id = configNow()?.currentRoundId;
  return id ? deleteRound(id) : Promise.resolve();
}

// Manual eliminations (gauntlet) — on the round on screen.

function priorLockedFor(id: string): HostRound[] {
  const list = rounds();
  const pos = list.findIndex((r) => r.id === id);
  return list.filter((r, i) => r.status === 'locked' && i < pos);
}

export const manualEliminations = appMemo<ManualElimination[]>(() => viewedRound()?.manualEliminations ?? []);

/** The round on screen's outcome: frozen if locked, else what a lock would produce now. */
export function viewedRoundOutcome(): RoundOutcome | null {
  const r = viewedRound();
  const c = openConfig();
  if (!r || !c) return null;
  if (r.status === 'locked') return r.outcome ?? null;
  const snap = frozenSnapshot(snapshot(c), snapshot(r));
  return computeRoundOutcome(snap, priorLockedFor(r.id), competitionFormat(), snap.teams, nameOf, r.manualEliminations ?? [], HOST_SCORING);
}

/** Competitors still standing going INTO the round on screen — who can be cut. */
export function viewedRoundField(): { key: string; name: string }[] {
  const r = viewedRound();
  const c = openConfig();
  if (!r || !c) return [];
  const snap = frozenSnapshot(snapshot(c), snapshot(r));
  return activeCompetitors(priorLockedFor(r.id), snap, snap.teams, nameOf);
}

export function addManualElimination(key: string, reason = ''): void {
  if (!key) return;
  roundInputEdit((c, r) => [ensure(RP(c, r, 'manualEliminations'), { key }, { key, ...(reason.trim() ? { reason: reason.trim() } : {}) })]);
}
export function removeManualElimination(key: string): void {
  roundInputEdit((c, r) => [remove(RP(c, r, 'manualEliminations', { key }))]);
}
export function setManualEliminationReason(key: string, reason: string): void {
  const clean = reason.trim();
  roundInputEdit((c, r) => [set(RP(c, r, 'manualEliminations', { key }), { key, ...(clean ? { reason: clean } : {}) })]);
}

/**
 * The current round scored as if it were locked — for publishing a LIVE board
 * without freezing it, stamped with the engine that scored it here, as a lock
 * would be (D50). Null for a truly blank round. Pure read.
 */
export function liveCurrentRound(): HostRound | null {
  return liveCurrentRoundOf(VIEW);
}
// Everything is read through the source: the store for a view, the engine for an action. No
// snapshot() of the store here: it already has an edit Solid hasn't flushed, where a read of the
// store hasn't, so straight after an edit the two described different rounds. The round's own data
// is read without being followed (untrack), as snapshot() read it: a view that has to move with a
// submission or a target says so itself, as boardHasDrift does.
function liveCurrentRoundOf(src: Source): HostRound | null {
  const c = src.config();
  const cur = c ? currentRoundOf(c) : null;
  if (!cur || !c || cur.status === 'locked') return null;
  const frozen = untrack(() => frozenSnapshot(c, cur));
  const outcome = computeRoundOutcome(frozen, lockedIn(c), c.format ?? DEFAULT_FORMAT, frozen.teams, src.name, cur.manualEliminations ?? [], HOST_SCORING);
  const hasTarget = frozen.targets.some((t) => parseCoordinate(t.input));
  if (outcome.rows.length === 0 && !hasTarget) return null;
  // The round's own fields, copied. Its stored snapshot gives way to the frozen one, so it isn't
  // read for the copy (through the store that's every submission a second time): its key keeps its place.
  const own = untrack(() => cloneJson({ ...cur, snapshot: null }));
  return { ...own, snapshot: frozen, outcome, status: 'locked' as const, scoredBy: { ...SCORING_ENGINE } };
}

// ─── Submissions (the round on screen) ───────────────────────

export const threadMessages = appMemo<ParsedThreadMessage[]>(() => viewedRound()?.snapshot.threadMessages ?? []);

/**
 * Set the round on screen's submissions. Saved as per-message edits, so a
 * submission another tab added or reviewed meanwhile survives.
 */
export function setThreadMessages(update: ParsedThreadMessage[] | ((prev: ParsedThreadMessage[]) => ParsedThreadMessage[])): void {
  const prev = viewedRoundNow()?.snapshot.threadMessages ?? [];
  const next = typeof update === 'function' ? update(prev) : update;
  if (next === prev) return;
  roundInputEdit((c, r) => {
    const path = SP(c, r, 'threadMessages');
    // A new submission is added unless one with the same fingerprint is
    // already there — two tabs pasting the same thread make one copy.
    return diffById(path, prev, next).map((op) =>
      op.op === 'insert' && (op.value as ParsedThreadMessage).fingerprint
        ? ensure(path, { fingerprint: (op.value as ParsedThreadMessage).fingerprint }, op.value)
        : op,
    );
  });
}

/** The round whose submissions are on screen (review state belongs to its round). */
function reviewRoundId(): string {
  return viewedRoundNow()?.id ?? '';
}
const reviewsNow = (): Record<string, ReviewRecord> => (openCtxNow ? recordsNow()[openCtxNow]?.side.reviews : undefined) ?? {};
function reviewKey(fingerprint: string, roundId: string = reviewRoundId()): string {
  return `${roundId}␟${fingerprint}`;
}

/** Re-apply stored review state (and corrections) to freshly parsed messages. */
export function applyReviewRecords(messages: ParsedThreadMessage[]): ParsedThreadMessage[] {
  const reviews = reviewsNow();
  const roundId = reviewRoundId();
  return messages.map((message) => {
    const record = reviews[reviewKey(message.fingerprint, roundId)];
    if (!record) return message;
    return {
      ...message,
      reviewed: record.reviewed,
      excluded: record.excluded,
      entries: cloneJson(record.entries) ?? message.entries,
      ...(record.bonuses ? { bonuses: cloneJson(record.bonuses) } : {}),
      ...(record.immune ? { immune: true } : {}),
    };
  });
}

/** Persist the review state of one message. */
export function persistReview(message: ParsedThreadMessage): void {
  const ctxId = openCtxNow;
  if (!ctxId) return;
  edit(reviewEdits(ctxId, message));
}

/** The edits that store one message's review state (and drop the oldest records past the cap). */
function reviewEdits(ctxId: string, message: ParsedThreadMessage): Op[] {
  const record: ReviewRecord = {
    reviewed: message.reviewed,
    excluded: message.excluded,
    entries: cloneJson(snapshot(message.entries)),
    ...(message.bonuses && Object.keys(message.bonuses).length > 0 ? { bonuses: cloneJson(snapshot(message.bonuses)) } : {}),
    ...(message.immune ? { immune: true } : {}),
    at: Date.now(),
  };
  const ops: Op[] = [set(SIDE(ctxId, 'reviews', reviewKey(message.fingerprint)), record)];
  const reviews = reviewsNow();
  const keys = Object.keys(reviews);
  if (keys.length >= MAX_REVIEW_RECORDS) {
    const oldest = keys.sort((a, b) => reviews[a].at - reviews[b].at).slice(0, keys.length - MAX_REVIEW_RECORDS + 1);
    for (const k of oldest) ops.push(unset(SIDE(ctxId, 'reviews', k)));
  }
  return ops;
}

/** Update one submission (by id) and persist its review record. */
export function updateThreadMessage(id: string, change: Partial<ParsedThreadMessage>): void {
  const round = viewedRoundNow();
  const current = round?.snapshot.threadMessages.find((m) => m.id === id);
  if (!current || !editableRound(round)) return;
  const updated = { ...cloneJson(current), ...change } as ParsedThreadMessage;
  // A review record is what brings a decision back when a thread is pasted again. A
  // bot post isn't pasted, and the bot owns its status. Rulings stay on the row.
  // The record goes in the round's edit, so the two land together or not at all (D63).
  roundInputEdit((c, r) => [
    patch(SP(c, r, 'threadMessages', { id }), change as Record<string, unknown>),
    ...(updated.source !== 'bot' ? reviewEdits(c, updated) : []),
  ]);
  rosterFromApprovedSubmission(updated);
}

/** Drop one submission (by id) and forget its review record. */
export function removeThreadMessage(id: string): void {
  const current = viewedRoundNow()?.snapshot.threadMessages.find((m) => m.id === id);
  if (!current) return;
  roundInputEdit((c, r) => [
    remove(SP(c, r, 'threadMessages', { id })),
    reviewsNow()[reviewKey(current.fingerprint)] && unset(SIDE(c, 'reviews', reviewKey(current.fingerprint))),
  ]);
}

// ─── The TPG bot ─────────────────────────────────────────────
// A context can take its submissions from a game on the bot (lib/host/bot, and
// stores/host-bot for the polling). The async work there captures a claim and writes
// back through these, by ids, so the answer lands on the round that asked.

export const botLink = appMemo<BotLink | undefined>(() => working.botLink);

export function setBotLink(link: BotLink | undefined): void {
  setCtx('botLink', link);
}

const claimedRound = (claim: ContextClaim) => (claim.roundId ? recordsNow()[claim.id]?.config.rounds?.find((r) => r.id === claim.roundId) : undefined);

/** Which bot round a round takes its posts from. */
export function setBotRound(claim: ContextClaim, botRoundId: string | undefined): void {
  if (claim.roundId && claimedRound(claim)) edit([set(RP(claim.id, claim.roundId, 'botRoundId'), botRoundId)]);
}

/** Bot rounds already taken by a round in this context: one thread of posts can't count twice. */
export function botRoundsInUse(ctxId: string): Set<string> {
  return new Set((recordsNow()[ctxId]?.config.rounds ?? []).map((r) => r.botRoundId).filter((id): id is string => !!id));
}

/**
 * Bring a round up to date with the bot. Writes only what changed, so a quiet round
 * writes nothing. A locked round is never touched, and isn't told so each time either:
 * the caller reports it once.
 */
export function applyBotRound(claim: ContextClaim, subs: readonly BotSubmission[]): 'applied' | 'locked' | 'gone' {
  const round = claimedRound(claim);
  if (!round) return 'gone';
  if (round.status === 'locked') return 'locked';
  const ctxId = claim.id;
  const roundId = round.id;
  const allowCreate = !recordsNow()[ctxId]?.config.lockRoster;
  const plan = planBotRound({
    current: round.snapshot.threadMessages,
    subs,
    players: playersNow(),
    allowCreate,
    resolveName: (name) => resolveOrCreate(name, 'nickname', allowCreate),
  });
  if (planIsEmpty(plan)) return 'applied';
  const path = SP(ctxId, roundId, 'threadMessages');
  // D63: when the plan writes the round, the round's, unlocked, for the whole edit, the registry's
  // half too (all or nothing: the next poll brings it again). A plan that only links or adds
  // players writes the registry alone, with no requirement: the database refuses one outside the
  // records an edit writes.
  const writesRound = plan.inserts.length > 0 || plan.patches.length > 0 || plan.removes.length > 0;
  edit(
    [
      ...plan.newPlayers.map((p) => ensure(GP('players'), { id: p.id }, p)),
      ...plan.playerLinks.map((l) => set(GP('players', { id: l.id }, 'discordUserId'), l.discordUserId)),
      // `ensure`: two tabs polling the same round make one copy of a new post.
      ...plan.inserts.map((row) => ensure(path, { fingerprint: row.fingerprint }, row)),
      ...plan.patches.map((p) => patch(SP(ctxId, roundId, 'threadMessages', { id: p.id }), p.change as Record<string, unknown>)),
      ...plan.removes.map((r) => remove(SP(ctxId, roundId, 'threadMessages', { id: r.id }))),
    ],
    undefined,
    writesRound ? [unlockedRound(ctxId, roundId)] : undefined,
  );
  // Nothing disappears silently.
  for (const gone of plan.removes)
    pushHostNotice({
      kind: 'info',
      text: `A post by ${gone.name} has gone from the bot's round, so it's gone from Round ${round.index} too. It was deleted, moved to another round, or they asked to be removed.`,
    });
  for (const name of plan.droppedRulings)
    pushHostNotice({
      kind: 'info',
      text: `${name} edited a post you'd ruled on in Round ${round.index}, so that ruling no longer applies. Have another look.`,
    });
  if (claim.held()) for (const row of plan.newlyVerified) rosterFromApprovedSubmission(row);
  return 'applied';
}

/** A context's locked rounds that took their posts from the bot. */
export const botLockedRounds = (ctxId: string): HostRound[] => (recordsNow()[ctxId]?.config.rounds ?? []).filter((r) => r.status === 'locked' && r.botRoundId);

/** Whether a decision can be made here. A locked round says why not, as it does to anyone. */
export const botRoundEditable = (claim: ContextClaim): boolean => editableRound(claimedRound(claim));

/** Show a decision at once, ahead of the bot's answer. Only the bot's answer makes it so. */
export function patchBotRow(claim: ContextClaim, id: string, change: (row: ParsedThreadMessage) => Partial<ParsedThreadMessage>): void {
  const round = claimedRound(claim);
  const row = round?.snapshot.threadMessages.find((m) => m.id === id);
  if (!round || !row || round.status === 'locked') return;
  const applied = change(row);
  edit([patch(SP(claim.id, round.id, 'threadMessages', { id }), applied as Record<string, unknown>)], undefined, [unlockedRound(claim.id, round.id)]);
  // The sync that follows sees it as already verified, so this is the moment to roster them.
  if (claim.held()) rosterFromApprovedSubmission({ ...cloneJson(row), ...applied });
}

/** A context's bot link, by id: an answer from the bot lands on the context that asked. */
export const botLinkOf = (ctxId: string): BotLink | undefined => recordsNow()[ctxId]?.config.botLink;

/** A round, by its ids, whatever the tab shows now. */
export const roundOf = (ctxId: string, roundId: string): HostRound | undefined => recordsNow()[ctxId]?.config.rounds?.find((r) => r.id === roundId);

/** A context's name as stored, by id. */
export const contextNameOf = (ctxId: string): string | undefined => recordsNow()[ctxId]?.config.name;

/** What a link decides about a context, besides the link itself. Absent: left as it is. */
export interface BotLinkedValues {
  season?: number;
  discordServer?: string;
  discordThreadUrl?: string;
}

/**
 * Link a context to a game on the bot, and fill in what the link now decides (the season, the
 * server, the thread). By id, as the bot's answer may land after the host has moved on. With
 * `seasonRoundIds`, an unlocked round that takes its posts from a round outside that season
 * (another game's, an older season's) stops: it would go on listening to the wrong thread.
 * Locked rounds keep theirs. They're history.
 */
export function applyBotLink(ctxId: string, link: BotLink, values: BotLinkedValues, seasonRoundIds?: ReadonlySet<string>): void {
  const config = recordsNow()[ctxId]?.config;
  if (!config) return;
  const stray = seasonRoundIds ? (config.rounds ?? []).filter((r) => r.status !== 'locked' && r.botRoundId && !seasonRoundIds.has(r.botRoundId)) : [];
  edit([
    set(CP(ctxId, 'botLink'), link),
    values.season !== undefined && set(CP(ctxId, 'season'), values.season),
    values.discordServer !== undefined && set(CP(ctxId, 'discordServer'), serverLabel(values.discordServer) || undefined),
    values.discordThreadUrl !== undefined && set(CP(ctxId, 'discordThreadUrl'), values.discordThreadUrl.trim() || undefined),
  ]);
  // D63: each its own edit, requiring its round unlocked: a round another tab has just locked
  // keeps its bot round (with the notice), and the link lands either way.
  for (const r of stray) edit([unset(RP(ctxId, r.id, 'botRoundId'))], undefined, [unlockedRound(ctxId, r.id)]);
}

/** Change what a link shows (its game's title, after a rename). The ids stay. */
export function patchBotLink(ctxId: string, change: Partial<Pick<BotLink, 'gameTitle' | 'guildName' | 'seasonNumber'>>): void {
  if (recordsNow()[ctxId]?.config.botLink) edit([patch(CP(ctxId, 'botLink'), change as Record<string, unknown>)]);
}

/**
 * A round opened from Discord brings what it was opened with: its targets, if the round here has
 * none, its end time, if it has none, and its name, if it has none of its own (the bot existed
 * first, so it fills the name in once; from then on the name here is what goes to the bot). What's
 * already here wins. The targets keep the bot's ids, so two tabs taking them write the same thing.
 * Says what it took.
 */
export function importBotRoundSetup(
  claim: ContextClaim,
  setup: { targets?: ToolTargets; endTime?: string; name?: string },
): { targets: boolean; endTime: boolean; name: boolean } {
  const round = claimedRound(claim);
  const took = { targets: false, endTime: false, name: false };
  if (!round || round.status === 'locked') return took;
  const ops: (Op | false)[] = [];
  const hasTargets = round.snapshot.targets.some((t) => parseCoordinate(t.input));
  const incoming = setup.targets;
  if (!hasTargets && incoming && incoming.targets.length > 0) {
    took.targets = true;
    ops.push(
      set(
        SP(claim.id, round.id, 'targets'),
        incoming.targets.map((t, i) => ({
          id: `bot-${incoming.ids[i]}`,
          input: formatCoordinate(t.coord.lat, t.coord.lng, 6),
          lineEndInput: t.lineEnd ? formatCoordinate(t.lineEnd.lat, t.lineEnd.lng, 6) : '',
        })),
      ),
      set(SP(claim.id, round.id, 'targetMode'), incoming.mode),
      incoming.radiusKm !== undefined && set(SP(claim.id, round.id, 'circleRadius'), incoming.radiusKm),
    );
  }
  if (!round.endTime && setup.endTime) {
    took.endTime = true;
    ops.push(set(RP(claim.id, round.id, 'endTime'), setup.endTime));
  }
  if (!round.name?.trim() && setup.name?.trim()) {
    took.name = true;
    ops.push(set(RP(claim.id, round.id, 'name'), setup.name.trim()));
  }
  edit(ops, undefined, [unlockedRound(claim.id, round.id)]);
  return took;
}

/** A round's results went to the thread through the bot. Bookkeeping: allowed on a locked round. */
export function markBotResultsPosted(ctxId: string, roundId: string): void {
  if (recordsNow()[ctxId]?.config.rounds?.some((r) => r.id === roundId)) edit([set(RP(ctxId, roundId, 'botResultsPosted'), true)]);
}

/** Whose words a round's start post went out in, as it was started on the bot from here. Bookkeeping. */
export function markBotStartPost(ctxId: string, roundId: string, words: 'host' | 'bot' | undefined): void {
  if (recordsNow()[ctxId]?.config.rounds?.some((r) => r.id === roundId)) edit([set(RP(ctxId, roundId, 'botStartPost'), words)]);
}

// ─── Export formats & saved formulas ─────────────────────────

export const exportFormat = appMemo<ExportFormat>(() => working.exportFormat ?? DEFAULT_EXPORT_FORMAT);
export function setExportFormat(format: ExportFormat): void {
  setCtx('exportFormat', { ...format });
}

export const savedExportFormats = appMemo<SavedExportFormat[]>(() => global()?.exportSaved ?? []);
export function saveExportFormatAs(name: string): SavedExportFormat {
  const entry: SavedExportFormat = { id: mintId(), name: name.trim() || 'Untitled', format: { ...(configNow()?.exportFormat ?? DEFAULT_EXPORT_FORMAT) } };
  edit([insert(GP('exportSaved'), entry)]);
  return entry;
}
export function deleteSavedExportFormat(id: string): void {
  edit([remove(GP('exportSaved', { id }))]);
}

export interface NamedExportFormat {
  id: string;
  name: string;
  builtIn: boolean;
  format: ExportFormat;
}
export const allExportFormats = appMemo<NamedExportFormat[]>(() => [
  ...EXPORT_PRESETS.map((p) => ({ id: p.id, name: p.name, builtIn: true, format: p.format })),
  ...savedExportFormats().map((f) => ({ id: f.id, name: f.name, builtIn: false, format: f.format })),
]);
export const activeExportFormatName = appMemo<string | null>(() => {
  const cur = exportFormat();
  return allExportFormats().find((f) => f.format.row === cur.row && f.format.header === cur.header)?.name ?? null;
});

export const savedFormulas = appMemo<SavedFormula[]>(() => global()?.formulas ?? []);
export function saveFormulaAs(name: string): SavedFormula {
  const entry: SavedFormula = { id: mintId(), name: name.trim() || 'Untitled', formula: cloneJson((configNow() ?? FALLBACK_CONFIG).scoring.formula) };
  edit([insert(GP('formulas'), entry)]);
  return entry;
}
export function deleteSavedFormula(id: string): void {
  edit([remove(GP('formulas', { id }))]);
}

export interface NamedFormula {
  id: string;
  name: string;
  builtIn: boolean;
  formula: Formula;
}
export const allFormulas = appMemo<NamedFormula[]>(() => [
  ...FORMULA_PRESETS.map((p) => ({ id: p.id, name: p.name, builtIn: true, formula: p.formula })),
  ...savedFormulas().map((f) => ({ id: f.id, name: f.name, builtIn: false, formula: f.formula })),
]);
export const activeFormulaName = appMemo<string | null>(() => {
  const cur = JSON.stringify(working.scoring.formula);
  return allFormulas().find((f) => JSON.stringify(f.formula) === cur)?.name ?? null;
});

// ─── Published-board drift detection ─────────────────────────

function djb2(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

/** This context's board has its current round switched on live. */
function liveFeedOn(src: Source): boolean {
  const c = src.config();
  return flagEnabled('botHook') && !!c?.botLink && !!c.published?.live;
}

/**
 * Hash of the current board-relevant state — see `boardHasDrift`. `feedOn` says
 * whether the round in play is left to the live feed: publishing passes what it's
 * actually doing, as that can be about to change.
 */
export function currentBoardContentHash(options?: { feedOn?: boolean }): string {
  return boardContentHash(VIEW, true, options?.feedOn ?? liveFeedOn(VIEW));
}

function boardContentHash(src: Source, withScoring: boolean, feedOn: boolean): string {
  const working = src.config() ?? FALLBACK_CONFIG;
  const format = working.format ?? DEFAULT_FORMAT;
  const locked = lockedIn(working);
  const inPlay = liveCurrentRoundOf(src);
  // The round in play reaches the board through the feed then, so posts coming in aren't drift.
  // What the host gives it by hand is, and so is its target, as only a publish takes those to the board.
  const held = inPlay && feedOn && inPlay.botRoundId ? inPlay : null;
  const live = inPlay && !held ? inPlay : null;
  const list = live ? [...locked, live] : locked;
  const given = held ? handGivenIn(held, format, !working.hiddenBoardTabs?.includes('scoring')) : undefined;
  const gaveAnything = !!given && (Object.keys(given.marks).length > 0 || given.immune.length > 0 || given.manualEliminated.length > 0);
  const payload = {
    format,
    scorer: working.scoring.scorer,
    lowerWins: working.scoring.lowerWins ?? false,
    season: working.season ?? null,
    discordServer: working.discordServer ?? null,
    discordThreadUrl: working.discordThreadUrl ?? null,
    rules: working.rules ?? null,
    teams: (working.teams ?? []).map((t) => ({ n: t.name ?? '', m: [...t.memberIds].sort() })),
    rounds: list.map((r) => ({
      i: r.index,
      n: r.name ?? '',
      tm: r.snapshot.targetMode,
      cr: r.snapshot.circleRadius ?? null,
      t: r.snapshot.targets.map((t) => [t.input, t.lineEndInput ?? '']),
      rows: (r.outcome?.rows ?? []).map((row) => ({
        rk: row.rank,
        ids: row.playerIds ?? [],
        nm: (row.playerIds ?? []).map((id) => src.name(id)),
        c: row.coord,
        s: row.sourceCoords,
        d: row.distanceKm,
        p: row.points,
        loc: row.location ?? '',
        ...(row.scoredAt ? { sa: row.scoredAt } : {}),
        ...(row.scoreAs ? { sr: row.scoreAs } : {}),
      })),
      m: r.outcome?.matches ?? null,
    })),
    ...(working.accentColor ? { accent: working.accentColor } : {}),
    ...(working.hiddenBoardTabs?.length ? { hiddenTabs: working.hiddenBoardTabs } : {}),
    ...(working.fiveKMeters ? { fiveKMeters: working.fiveKMeters } : {}),
    ...(working.distanceUnit ? { distanceUnit: working.distanceUnit } : {}),
    ...(withScoring && !working.hiddenBoardTabs?.includes('scoring') ? { scoringRules: publishedScoring(working.scoring) } : {}),
    // Sorted, so a change in who's closest doesn't read as a change in what the host gave.
    ...(held
      ? {
          heldRound: {
            i: held.index,
            n: held.name ?? '',
            b: held.botRoundId,
            tm: held.snapshot.targetMode,
            cr: held.snapshot.circleRadius ?? null,
            t: held.snapshot.targets.map((t) => [t.input, t.lineEndInput ?? '']),
          },
        }
      : {}),
    ...(gaveAnything
      ? { handGiven: [Object.entries(given!.marks).sort(([a], [b]) => a.localeCompare(b)), [...given!.immune].sort(), [...given!.manualEliminated].sort()] }
      : {}),
  };
  return djb2(JSON.stringify(payload));
}

/** True when the published (live) board is out of date vs. the current edits. */
export const boardHasDrift = appMemo(() => {
  const pub = working.published;
  if (!pub?.contentHash) return false;
  if (pub.status === 'final') return false;
  // A publish has just compared what's here with the board, so look again, even if the hash came out the same.
  void pub.lastUpdated;
  // The hash reads an unwrapped copy of the round in play, so say here what in it counts: a
  // bonus or immunity given mid-round, or a change to its target, has to show as the board being behind.
  const cur = currentRound();
  void JSON.stringify([cur?.snapshot.threadMessages, cur?.snapshot.targets, cur?.snapshot.targetMode, cur?.snapshot.circleRadius, cur?.name, cur?.botRoundId]);
  return currentBoardContentHash() !== pub.contentHash && boardContentHash(VIEW, false, liveFeedOn(VIEW)) !== pub.contentHash;
});

// ─── Onboarding placeholder ──────────────────────────────────

export const hostOnboardingActive = appMemo(() => {
  const fresh = global()?.fresh;
  const ids = order();
  return !!fresh && ids.length === 1 && ids[0] === fresh;
});

/** "I'll explore myself" — keep the placeholder as a normal context. */
export function dismissHostOnboarding(): void {
  edit([set(GP('fresh'), null)]);
}

/** Keys a context-acquiring command needs so it can retire the placeholder. */
function freshKeys(): string[] {
  const fresh = globalNow()?.fresh;
  return fresh ? [ctxKey(fresh), 'global'] : ['global'];
}

// ─── Contexts: create, switch, delete, import, restore ───────

/** Show another context in this tab (other tabs are unaffected). */
export function switchContext(id: string): void {
  if (recordsNow()[id]) setOpenCtx(id);
}

/** Create a fresh, empty context and switch to it. */
export function createContext(name: string): HostConfig {
  return createContextFromConfig(defaultContext(name.trim() || 'New context'));
}

/** Add a prebuilt context (e.g. from the setup wizard) and switch to it once saved. */
export function createContextFromConfig(ctx: HostConfig): HostConfig {
  const stored = toStored({ ...ctx, id: ctx.id || mintId() });
  void decide<string>('host.createContext', { record: newCtxRecord(stored) }, [ctxKey(stored.id), ...freshKeys()]).then((id) => {
    if (id) setOpenCtx(id);
  });
  return legacyView(stored);
}

/** Duplicate a context (a full copy, including submissions — but not its board). */
export function duplicateContext(id: string): void {
  const newId = mintId();
  void decide('host.duplicateContext', { id, newId }, [ctxKey(id), ctxKey(newId)]);
}

/**
 * Start a context's next season and switch to it: a context beside it, with its settings and players
 * and no rounds yet (`newSeasonConfig`). The season it was stays as it is.
 */
export async function startNewSeason(id: string, season: Omit<NewSeason, 'newId' | 'roundId'>): Promise<void> {
  const to: NewSeason = { ...season, newId: mintId(), roundId: mintId() };
  const made = await decide<string>('host.startNewSeason', { id, to }, [ctxKey(id), ctxKey(to.newId)]);
  if (made) setOpenCtx(made);
}

export function deleteContext(id: string): void {
  const last = orderNow().filter((x) => x !== id && recordsNow()[x]).length === 0;
  const replacement = last ? newCtxRecord(toStored(defaultContext('Main TPG'))) : null;
  const keys = [ctxKey(id), 'global', ...(replacement ? [ctxKey(replacement.id)] : [])];
  void decide('host.deleteContext', { id, replacement }, keys);
}

/** Add an imported context (caller assigns a fresh id) without switching to it. */
export function importContext(ctx: HostConfig, embeddedPlayers: readonly HostPlayer[] = []): void {
  const stored = toStored(ctx);
  void decide('host.importContext', { record: newCtxRecord(stored), players: embeddedPlayers }, [ctxKey(stored.id), ...freshKeys()]);
}

/**
 * Parse + import an exported context YAML (fresh id, published pointer
 * stripped — a file is a copy, not a claim on someone's board). False when the
 * text isn't a readable context export.
 */
export function importContextFromYaml(text: string): boolean {
  const parsed = contextFromYaml(text);
  if (!parsed) return false;
  // Nor a second listener on someone's game on the bot: its rounds go with the link, as in a duplicate.
  const rounds = parsed.rounds?.map(({ botRoundId: _round, botResultsPosted: _posted, botStartPost: _start, ...round }) => round);
  importContext({ ...parsed, id: mintId(), published: undefined, botLink: undefined, ...(rounds ? { rounds } : {}) }, contextPlayersFromYaml(text));
  return true;
}

/**
 * Overwrite (or create) a context from a cloud backup, keyed by the backup's
 * context id, keeping `published`. A new epoch: every tab drops unsaved edits
 * to the replaced copy instead of replaying them onto the restored one.
 * Resolves with the replaced local context (for Undo), or null.
 */
export async function replaceContextFromBackup(ctx: HostConfig, embeddedPlayers: readonly HostPlayer[] = []): Promise<HostConfig | null> {
  const stored = toStored(ctx);
  const before = recordsNow()[stored.id];
  const prior = before ? legacyView(cloneJson(before.config)) : null;
  const ok = await decide('host.restoreContext', { record: newCtxRecord(stored), players: embeddedPlayers }, [ctxKey(stored.id), ...freshKeys()]);
  if (ok === undefined) return prior;
  if (openCtxNow === stored.id) setViewingRoundId(null);
  return prior;
}

/**
 * A context exactly as saved (after this tab's pending edits land), with the
 * registry, for the cloud backup. Never reads the screen.
 */
export async function committedContext(id: string): Promise<{ config: HostConfig; players: HostPlayer[]; epoch: number; rev: number } | null> {
  const db = dbNow;
  if (!db) return null;
  await db.flush();
  const got = await db.readCommitted([ctxKey(id), 'global']);
  const rec = got.get(ctxKey(id)) as HostCtxRecord | undefined;
  if (!rec) return null;
  const glob = got.get('global') as HostGlobalRecord | undefined;
  return { config: legacyView(rec.config), players: glob?.players ?? [], epoch: rec.epoch, rev: rec.rev };
}

/** Every context's id + revision, for the backup's change check. */
export function contextRevisions(): { id: string; epoch: number; rev: number }[] {
  const recs = recordsNow();
  return orderNow()
    .filter((id) => recs[id])
    .map((id) => ({ id, epoch: recs[id].epoch, rev: recs[id].rev }));
}

// ─── Decisions (run inside the save transaction) ─────────────

type HostCommand = CommandFn<HostCtxRecord, HostGlobalRecord>;

function requireCtx(cx: Parameters<HostCommand>[0], id: string): HostCtxRecord {
  const rec = cx.root.ctx[id];
  if (!rec) throw new Conflict('That context was deleted in another tab.');
  return rec;
}

/** Retire the untouched placeholder once a real context arrives. */
function retirePlaceholder(cx: Parameters<HostCommand>[0], acquiredId: string): void {
  const fresh = cx.root.global.fresh;
  if (!fresh || fresh === acquiredId) return;
  cx.root.global.fresh = null;
  const ph = cx.root.ctx[fresh];
  if (ph && isPristine(ph.config) && cx.root.index.order.filter((id) => id !== fresh).length > 0) delete cx.root.ctx[fresh];
}

/** Add a context made from another one, right after it in the list. */
function addBeside(cx: Parameters<HostCommand>[0], id: string, rec: HostCtxRecord): string {
  rec.epoch = cx.nextEpoch();
  cx.root.ctx[rec.id] = rec;
  const order = cx.root.index.order.filter((x) => x !== rec.id);
  order.splice(Math.max(0, order.indexOf(id)) + 1, 0, rec.id);
  cx.root.index.order = order;
  return rec.id;
}

/** Fold a context onto the (newest) global registry; returns the migrated config. */
function foldIdentity(cx: Parameters<HostCommand>[0], config: StoredConfig, embedded: readonly HostPlayer[]): StoredConfig {
  const reg = cx.root.global.players;
  const have = new Set(reg.map((p) => p.id));
  const seeded = [...reg, ...embedded.filter((p) => p?.id && !have.has(p.id))];
  const legacy = legacyView(config);
  const migrated = migrateIdentity({ players: seeded, configs: [legacy], working: legacy, teams: [], thread: [] });
  cx.root.global.players = migrated.players;
  return toStored(migrated.configs[0]);
}

const COMMANDS: Record<string, HostCommand> = {
  'host.lockRound'(cx, a: { ctxId: string; roundId: string; hash?: string }) {
    const rec = requireCtx(cx, a.ctxId);
    const round = rec.config.rounds?.find((r) => r.id === a.roundId);
    if (round?.status === 'locked') return false;
    if (a.hash && roundInputsHash(rec.config, a.roundId) !== a.hash) {
      throw new Conflict(`Round ${round?.index ?? ''} changed in another tab — check it, then lock it again.`);
    }
    return lockRoundIn(rec.config, a.roundId, cx.root.global.players, cx.now, HOST_SCORING);
  },
  'host.ensureBoardSalt'(cx, a: { ctxId: string; slug: string; salt: string }) {
    const published = requireCtx(cx, a.ctxId).config.published;
    if (!published || published.slug !== a.slug) throw new Conflict('That board changed in another tab. Have another look, then publish again.');
    published.salt ??= a.salt;
    return published.salt;
  },
  'host.setBoardLive'(cx, a: { ctxId: string; slug: string; live: BoardLive | null }) {
    const published = requireCtx(cx, a.ctxId).config.published;
    if (!published || published.slug !== a.slug) throw new Conflict('That board changed in another tab. Have another look, then try again.');
    if (a.live) published.live = a.live;
    else delete published.live;
    return true;
  },
  'host.startNextRound'(cx, a: { ctxId: string; fromRoundId: string; newRoundId: string; hash?: string }) {
    const rec = requireCtx(cx, a.ctxId);
    const cur = currentRoundOf(rec.config);
    if (a.hash && cur && cur.status !== 'locked' && roundInputsHash(rec.config, cur.id) !== a.hash) {
      throw new Conflict(`Round ${cur.index} changed in another tab — check it, then start the next round again.`);
    }
    return startNextRoundIn(rec.config, a, cx.root.global.players, cx.now, HOST_SCORING);
  },
  'host.deleteRound'(cx, a: { ctxId: string; roundId: string }) {
    deleteRoundIn(requireCtx(cx, a.ctxId).config, a.roundId);
  },
  'host.makeCurrentRound'(cx, a: { ctxId: string; roundId: string }) {
    makeCurrentRoundIn(requireCtx(cx, a.ctxId).config, a.roundId, cx.root.global.players);
  },
  'host.createContext'(cx, a: { record: HostCtxRecord }) {
    const rec = a.record;
    if (cx.root.ctx[rec.id]) throw new Conflict('A context with that id already exists.');
    rec.epoch = cx.nextEpoch();
    cx.root.ctx[rec.id] = rec;
    cx.root.index.order = [...cx.root.index.order.filter((id) => id !== rec.id), rec.id];
    retirePlaceholder(cx, rec.id);
    return rec.id;
  },
  'host.duplicateContext'(cx, a: { id: string; newId: string }) {
    const src = requireCtx(cx, a.id);
    const config: StoredConfig = { ...structuredClone(src.config), id: a.newId, name: `${src.config.name} (copy)` };
    // A copy is not the original's public board, nor its committed Fair Draw, nor
    // a second listener on the original's game on the bot.
    delete config.published;
    delete config.botLink;
    for (const r of config.rounds ?? []) {
      delete r.botRoundId;
      delete r.botResultsPosted;
      delete r.botStartPost;
    }
    for (const r of config.rounds ?? []) {
      if (r.status !== 'locked' && r.snapshot.fairDraw) {
        const { committed: _c, result: _r, ...rest } = r.snapshot.fairDraw;
        r.snapshot.fairDraw = rest;
      }
    }
    return addBeside(cx, a.id, newCtxRecord(config, structuredClone(src.side)));
  },
  'host.startNewSeason'(cx, a: { id: string; to: NewSeason }) {
    const config = newSeasonConfig(requireCtx(cx, a.id).config, a.to, cx.now);
    ensureSeedsIn(config, cx.root.global.players, Math.random);
    return addBeside(cx, a.id, newCtxRecord(config));
  },
  'host.deleteContext'(cx, a: { id: string; replacement: HostCtxRecord | null }) {
    delete cx.root.ctx[a.id];
    const remaining = cx.root.index.order.filter((id) => id !== a.id && (id in cx.root.ctx || cx.root.index.ctx[id]));
    if (remaining.length === 0 && a.replacement) {
      // Back to square one — the reseeded default is a placeholder again.
      const rec = a.replacement;
      rec.epoch = cx.nextEpoch();
      cx.root.ctx[rec.id] = rec;
      cx.root.index.order = [rec.id];
      cx.root.global.fresh = rec.id;
    }
    if (cx.root.global.fresh === a.id) cx.root.global.fresh = null;
    return true;
  },
  'host.importContext'(cx, a: { record: HostCtxRecord; players: HostPlayer[] }) {
    const rec = a.record;
    if (cx.root.ctx[rec.id]) throw new Conflict('A context with that id already exists.');
    rec.config = foldIdentity(cx, rec.config, a.players);
    rec.epoch = cx.nextEpoch();
    cx.root.ctx[rec.id] = rec;
    cx.root.index.order = [...cx.root.index.order.filter((id) => id !== rec.id), rec.id];
    retirePlaceholder(cx, rec.id);
    return rec.id;
  },
  'host.restoreContext'(cx, a: { record: HostCtxRecord; players: HostPlayer[] }) {
    const rec = a.record;
    const before = cx.root.ctx[rec.id];
    rec.config = foldIdentity(cx, rec.config, a.players);
    if (before) rec.side = before.side;
    rec.epoch = cx.nextEpoch();
    cx.root.ctx[rec.id] = rec;
    if (!cx.root.index.order.includes(rec.id)) cx.root.index.order = [...cx.root.index.order, rec.id];
    retirePlaceholder(cx, rec.id);
    return true;
  },
  'host.rebuildIdentity'(cx, a: { ctxId: string; aliasGroups: string[][] }) {
    const rec = requireCtx(cx, a.ctxId);
    const { players: rebuiltPlayers, config, stats } = rebuildIdentity(legacyView(rec.config), cx.root.global.players, { aliasGroups: a.aliasGroups });
    cx.root.global.players = rebuiltPlayers;
    rec.config = toStored(config);
    return stats;
  },
};

// ─── Boot ────────────────────────────────────────────────────

let starting: Promise<void> | null = null;

/**
 * Open the host database (migrating this browser's v1 data on first run) and
 * load it. Idempotent; the Host page and the nav's context chip call it.
 */
export function startHostStore(): Promise<void> {
  if (starting) return starting;
  starting = (async () => {
    let backend: Backend | null = await openIdbBackend(globalThis.indexedDB);
    if (!backend) {
      // No IndexedDB (a private window in some browsers, or blocked storage):
      // run on an in-memory copy and say plainly that nothing is saved.
      backend = memoryBackend();
      setStorageMode('memory');
    }
    try {
      if (backend.kind === 'idb') {
        const res = await migrateIfNeeded(backend);
        for (const name of res.recovered) pushHostNotice({ kind: 'info', text: `Recovered "${name}" — a copy only one of your browser's storage areas had.` });
      } else {
        await seedMemory(backend);
      }
    } catch (e) {
      console.error('[tpg] host: could not read the saved host data', e);
      setLoadError('Your saved host data could not be read just now. Nothing was changed — reload the page to try again.');
      return;
    }

    try {
      await openDb(backend);
    } catch (e) {
      // Never a blank page that looks like "no contexts": say it, keep the data.
      console.error('[tpg] host: could not load the host database', e);
      setLoadError('Your saved host data could not be opened just now. Nothing was changed — reload the page to try again.');
    }
  })();
  return starting;
}

/** Load the host database into this tab's view, then show it. */
async function openDb(backend: Backend): Promise<void> {
  const channel = backend.kind === 'idb' && typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL_NAME) : null;
  const db: Db = createHostDbStore(
    createHostDb<HostCtxRecord, HostGlobalRecord>({
      backend,
      channel,
      commands: COMMANDS,
      finalize: finalizeCtxRecord,
      defaultGlobal,
      isHidden: () => typeof document !== 'undefined' && document.hidden,
      onNotice: (n) => pushHostNotice(n),
      onContextDeleted: (id) => {
        if (openCtxNow === id) {
          queueMicrotask(() => resolveOpenCtx());
        }
      },
    }),
  );
  await db.ready;
  dbNow = db;
  setDbRef(db);
  resolveOpenCtx(new URLSearchParams(typeof location !== 'undefined' ? location.search : '').get('ctx'));
  wireTab(db, backend);
  requestPersistence();
  setHostHydrated(true);

  if (backend.kind === 'idb') void checkForLateV1Writes(backend, db);
}

/** In-memory mode: start from whatever the v1 store has (read-only for it). */
async function seedMemory(backend: Backend): Promise<void> {
  const { readV1State } = await import('@tpg-kit/browser/host');
  const { buildFromV1, readV1Card } = await import('@tpg-kit/browser/host');
  const built = buildFromV1(await readV1State(), readV1Card(), {}, Date.now());
  let epoch = 0;
  await backend.transact([], () => {
    const writes = new Map<string, unknown>();
    const order: string[] = [];
    const ctx: Record<string, { epoch: number; rev: number }> = {};
    for (const rec of built.records) {
      rec.epoch = ++epoch;
      rec.rev = 1;
      writes.set(ctxKey(rec.id), rec);
      order.push(rec.id);
      ctx[rec.id] = { epoch: rec.epoch, rev: 1 };
    }
    writes.set('global', { ...built.global, rev: 1 });
    writes.set('index', { schema: 1, rev: 1, order, ctx, globalRev: 1, epochSeq: epoch });
    return writes;
  });
}

/** Keep this tab in step: catch up when shown, guard unsaved edits on close. */
function wireTab(db: Db, backend: Backend): void {
  if (typeof window === 'undefined') return;
  const catchUp = () => {
    void db.checkFreshness();
  };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) void db.flush();
    else catchUp();
  });
  window.addEventListener('focus', catchUp);
  window.addEventListener('pageshow', (e) => {
    if ((e as PageTransitionEvent).persisted) catchUp();
  });
  window.addEventListener('beforeunload', (e) => {
    const s = db.engine.status.get();
    // A save normally lands in milliseconds; warn only when saves are failing.
    if (s.pending > 0 && (s.blocked || backend.kind === 'memory')) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
}

/** An old tab (v1) that saved after the migration: import what it saved as a copy. */
async function checkForLateV1Writes(backend: Backend, db: Db): Promise<void> {
  const run = async () => {
    const names = await recoverLateV1Writes(backend).catch(() => [] as string[]);
    if (names.length) {
      for (const name of names) pushHostNotice({ kind: 'info', text: `An older tab saved changes after the update — kept as "${name}".` });
      void db.checkFreshness();
    }
  };
  await run();
  // v1 tabs announce their saves on this channel.
  if (typeof BroadcastChannel === 'undefined') return;
  try {
    const legacy = new BroadcastChannel('tpg_host_data');
    let timer: ReturnType<typeof setTimeout> | undefined;
    legacy.onmessage = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void run(), 1500);
    };
  } catch {}
}

// Keep the open context valid as contexts come and go (another tab deleting it).
// The view says when (the open context is gone and another is there); resolveOpenCtx picks from
// what the engine has by then. With no owner: it runs as long as the app.
runWithOwner(null, () =>
  createRoot(() => {
    createEffect(
      () => {
        if (!dbRef()) return false;
        const id = openCtxIdInternal();
        const recs = records();
        return (!id || !recs[id]) && order().some((x) => recs[x]);
      },
      (lost) => {
        if (lost) resolveOpenCtx();
      },
    );
  }),
);

// ─── What an announcement reads from the site ───────

/**
 * The options every announcement here renders with (D60): the settings' distance unit, the site its
 * links start with (announcementSite) and where a map link opens (toolLinks). renderRoundAnnouncement
 * passes them, and so does the announcement editor's preview (AnnouncementModal).
 */
export const announcementOptions = (): AnnouncementOptions => ({ unit: distanceUnit(), siteUrl: announcementSite(), ...toolLinks() });

// ─── What the backup's change check reads (D64) ───────

/**
 * Every stored context's id + revision as saved, this tab's edits saved first: the index record's. The
 * backup's change check compares these (D64), not this tab's view (contextRevisions), whose
 * revision doesn't move when the tab saves its own edit.
 */
export async function committedRevisions(): Promise<{ id: string; epoch: number; rev: number }[]> {
  const db = dbNow;
  if (!db) return [];
  await db.flush();
  const index = (await db.readCommitted(['index'])).get('index') as IndexRecord | undefined;
  if (!index) return [];
  return index.order.filter((id) => index.ctx[id]).map((id) => ({ id, epoch: index.ctx[id].epoch, rev: index.ctx[id].rev }));
}
