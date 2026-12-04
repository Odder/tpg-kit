/**
 * The host data model, as stored by the host database (lib/host-db).
 *
 * One record per context. Its `config` is a HostConfig in the STORED shape:
 *
 *   - Every round owns its inputs. The current round is just the round
 *     `currentRoundId` points at — its targets, target mode, circle radius,
 *     submissions and Fair Draw live in `rounds[i].snapshot`, like every other
 *     round's. There is no workspace that a round is swapped into and back out
 *     of (that swap is how one round's data used to land in another).
 *   - The context owns its settings: the generator library (edited by id —
 *     there is no `generation` buffer), scoring, templates, format, roster
 *     (`teams`), metadata and the board pointer.
 *   - A round BEFORE the current one, or a locked round, is history: it scores
 *     with the settings frozen into its snapshot when it was locked. The current
 *     round and the ones after it use the context's live settings.
 *   - A locked round names the engine that scored it (`scoredBy`, D50), stamped
 *     by the lock and cleared by an unlock. It isn't an input, so it sits on the
 *     round beside `outcome`, not in its snapshot, and it travels wherever the
 *     round does (`legacyView`, the YAML export, the backup). A round locked
 *     before rounds recorded it has none.
 *
 * `legacyView` projects a stored config back into the shape everything else
 * (the YAML export, the cloud backup, the Contexts list) knows: top-level
 * `generation`, `targets`, `threadMessages`… taken from the selected
 * generator and the current round. `toStored` goes the other way for anything
 * arriving in that shape (a v1 record, a YAML import, a restore, the wizard).
 *
 * Pure: no Solid, no storage. The commands at the bottom run inside the
 * database's commit transaction, on the newest records.
 */

import type { CtxRecordBase, GlobalRecordBase } from '@tpg-kit/host-db';
import { Conflict } from '@tpg-kit/host-db';
import { uid } from '@tpg-kit/base';
import {
  normalizeConfig,
  reindexRounds,
  sanitizeFirstRoundNumber,
  defaultGeneration,
  type ReviewRecord,
  type SavedFormula,
  type SavedExportFormat,
} from './host-persist';
import { computeRoundOutcome, competitorKey, activeCompetitors, guessRoundTimes, DEFAULT_ROUND_DURATION_HOURS } from '@tpg-kit/scoring';
import { SCORING_ENGINE } from '@tpg-kit/scoring';
import { formatCompetitors, seedByStandings } from '@tpg-kit/scoring';
import { displayName } from '@tpg-kit/scoring';
import type {
  HostConfig,
  HostRound,
  HostTeam,
  HostPlayer,
  RoundSnapshot,
  StoredTargetInput,
  ScoringSettings,
  TeamMode,
  FairDrawState,
  ScoringOptions,
} from '@tpg-kit/scoring';
import type { GenerationSettings, NamedGenerator } from '@tpg-kit/targets';

// ─── Records ─────────────────────────────────────────────────

export interface CtxSide {
  /** Review state per `${roundId}␟${fingerprint}` — re-applied on re-import. */
  reviews: Record<string, ReviewRecord>;
}

/**
 * A context as the host database stores it: a HostConfig without the
 * `generation` buffer, every round owning its inputs (see the header).
 */
export type StoredConfig = Omit<HostConfig, 'generation'> & { generation?: GenerationSettings };

export interface HostCtxRecord extends CtxRecordBase {
  config: StoredConfig;
  side: CtxSide;
}

export interface HostGlobalRecord extends GlobalRecordBase {
  /** The player registry, shared by every context. */
  players: HostPlayer[];
  formulas: SavedFormula[];
  exportSaved: SavedExportFormat[];
  /** The auto-seeded placeholder context while the user is brand new. */
  fresh: string | null;
}

export function defaultGlobal(): HostGlobalRecord {
  return { schema: 1, rev: 0, players: [], formulas: [], exportSaved: [], fresh: null };
}

export function newCtxRecord(config: StoredConfig, side: CtxSide = { reviews: {} }): HostCtxRecord {
  return { id: config.id, schema: 1, epoch: 0, rev: 0, config, side };
}

export const MAX_REVIEW_RECORDS = 1000;

// ─── Small helpers ───────────────────────────────────────────

const cloneJson = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

const BLANK_TARGET = (): StoredTargetInput => ({ id: uid(), input: '', lineEndInput: '' });

/** Give every stored target an id (the card edits targets by id). */
function withTargetIds(targets: readonly StoredTargetInput[] | undefined): StoredTargetInput[] {
  const list = (targets ?? []).map((t) => (t.id ? t : { ...t, id: uid() }));
  return list.length ? list : [BLANK_TARGET()];
}

export function currentRoundOf(c: StoredConfig): HostRound | null {
  return (c.rounds ?? []).find((r) => r.id === c.currentRoundId) ?? null;
}

export function selectedGeneratorOf(c: StoredConfig): NamedGenerator | null {
  const list = c.generators ?? [];
  return list.find((g) => g.id === c.selectedGeneratorId) ?? list[0] ?? null;
}

/** True when `round` is history: locked, or before the current round. */
export function isHistoryRound(c: StoredConfig, round: HostRound): boolean {
  if (round.status === 'locked') return true;
  const list = c.rounds ?? [];
  const cur = list.findIndex((r) => r.id === c.currentRoundId);
  const at = list.findIndex((r) => r.id === round.id);
  return cur >= 0 && at >= 0 && at < cur;
}

/** The teams a round is scored with: its frozen copy for history, else the live roster. */
export function effectiveTeams(c: StoredConfig, round: HostRound | null): HostTeam[] {
  if (round && isHistoryRound(c, round)) return round.snapshot.teams ?? [];
  return c.teams ?? [];
}

export function effectiveScoring(c: StoredConfig, round: HostRound | null): ScoringSettings {
  if (round && isHistoryRound(c, round) && round.snapshot.scoring) return round.snapshot.scoring;
  return c.scoring;
}

export function effectiveGeneration(c: StoredConfig, round: HostRound | null): GenerationSettings {
  if (round && isHistoryRound(c, round) && round.snapshot.generation) return round.snapshot.generation;
  return selectedGeneratorOf(c)?.settings ?? defaultGeneration();
}

/** A round's snapshot as it would be frozen right now (what locking stores). */
export function frozenSnapshot(c: StoredConfig, round: HostRound): RoundSnapshot {
  const history = isHistoryRound(c, round);
  const snap = round.snapshot;
  return {
    generation: cloneJson(effectiveGeneration(c, round)),
    generatorId: history ? snap.generatorId : (selectedGeneratorOf(c)?.id ?? snap.generatorId),
    targets: cloneJson(snap.targets),
    targetMode: snap.targetMode,
    circleRadius: snap.circleRadius,
    scoring: cloneJson(effectiveScoring(c, round)),
    threadMessages: cloneJson(snap.threadMessages),
    teams: cloneJson(effectiveTeams(c, round)),
    ...(snap.fairDraw ? { fairDraw: cloneJson(snap.fairDraw) } : {}),
  };
}

/** A blank snapshot for a new round: inputs empty, settings copied from the context. */
export function emptySnapshot(c: StoredConfig): RoundSnapshot {
  const cur = currentRoundOf(c);
  return {
    generation: cloneJson(selectedGeneratorOf(c)?.settings ?? defaultGeneration()),
    generatorId: selectedGeneratorOf(c)?.id,
    targets: [BLANK_TARGET()],
    targetMode: cur?.snapshot.targetMode ?? 'point',
    circleRadius: cur?.snapshot.circleRadius ?? 500,
    scoring: cloneJson(c.scoring),
    threadMessages: [],
    teams: cloneJson(c.teams ?? []),
  };
}

/** Educated start/end guess for a round created after `prev`. */
export function guessTimesAfter(c: StoredConfig, prev: HostRound | null | undefined, now: number) {
  const d = c.roundDefaults ?? {};
  return guessRoundTimes({ ...d, durationHours: d.durationHours ?? DEFAULT_ROUND_DURATION_HOURS }, prev, now);
}

/** JSON with sorted keys — the same value hashes the same however it was built. */
export function stableStringify(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`)
    .join(',')}}`;
}

function djb2(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36) + ':' + s.length.toString(36);
}

/**
 * Everything locking a round depends on. A lock carries the hash its tab saw;
 * if another tab changed any of it in between, the lock is refused rather than
 * freezing results the host never looked at.
 */
export function roundInputsHash(c: StoredConfig, roundId: string): string {
  const r = (c.rounds ?? []).find((x) => x.id === roundId);
  if (!r) return 'missing';
  return djb2(
    stableStringify({
      snapshot: frozenSnapshot(c, r),
      manual: r.manualEliminations ?? [],
      format: c.format ?? null,
      prior: (c.rounds ?? []).filter((x) => x.status === 'locked').map((x) => [x.id, x.outcome?.eliminated ?? []]),
    }),
  );
}

// ─── Stored shape ↔ the shape everyone else speaks ───────────

type TopLevelLive = 'generation' | 'targets' | 'targetMode' | 'circleRadius' | 'threadMessages' | 'fairDraw';

/**
 * Bring any HostConfig — a v1 record, a YAML import, a restore, a fresh
 * default — into the stored shape. Idempotent on stored configs.
 *
 * Top-level live fields, when present, are the CURRENT round's inputs (that's
 * what they meant everywhere before): they replace the current round's
 * snapshot copy, which was only refreshed on navigation or lock.
 */
export function toStored(input: HostConfig | StoredConfig): StoredConfig {
  // normalizeConfig fills `generation` from the selected generator when absent.
  const n = normalizeConfig(cloneJson(input) as HostConfig);
  let rounds = n.rounds ?? [];
  let currentRoundId = n.currentRoundId;
  const liveShape = n.targets !== undefined || n.threadMessages !== undefined;

  if (rounds.length === 0) {
    const round: HostRound = {
      id: uid(),
      index: sanitizeFirstRoundNumber(n.firstRoundNumber),
      status: 'active',
      snapshot: {
        generation: cloneJson(selectedGeneratorOf(n)?.settings ?? defaultGeneration()),
        generatorId: selectedGeneratorOf(n)?.id,
        targets: n.targets ?? [BLANK_TARGET()],
        targetMode: n.targetMode ?? 'point',
        circleRadius: n.circleRadius ?? 500,
        scoring: cloneJson(n.scoring),
        threadMessages: n.threadMessages ?? [],
        teams: cloneJson(n.teams ?? []),
        ...(n.fairDraw ? { fairDraw: n.fairDraw } : {}),
      },
    };
    rounds = [round];
    currentRoundId = round.id;
  } else if (liveShape) {
    rounds = rounds.map((r) => {
      if (r.id !== currentRoundId || r.status === 'locked') return r;
      const snap: RoundSnapshot = { ...r.snapshot };
      if (n.targets !== undefined) snap.targets = n.targets;
      if (n.targetMode !== undefined) snap.targetMode = n.targetMode;
      if (typeof n.circleRadius === 'number') snap.circleRadius = n.circleRadius;
      if (n.threadMessages !== undefined) snap.threadMessages = n.threadMessages;
      if (n.fairDraw) snap.fairDraw = n.fairDraw;
      else delete snap.fairDraw;
      return { ...r, snapshot: snap };
    });
  }

  rounds = rounds.map((r) => ({ ...r, snapshot: { ...r.snapshot, targets: withTargetIds(r.snapshot.targets) } }));

  const { generation: _g, targets: _t, targetMode: _m, circleRadius: _c, threadMessages: _th, fairDraw: _f, ...rest } = n;
  const out: StoredConfig = { ...rest, rounds: reindexRounds(rounds, n.firstRoundNumber), currentRoundId };
  syncDerived(out);
  return out;
}

/**
 * A stored config in the shape the YAML export, the backup and older readers
 * expect: `generation` is the selected generator, the live fields are the
 * current round's. Shallow — it shares every nested object with `c`.
 */
export function legacyView(c: StoredConfig): HostConfig {
  const snap = currentRoundOf(c)?.snapshot;
  const view: HostConfig = {
    ...c,
    generation: selectedGeneratorOf(c)?.settings ?? defaultGeneration(),
    targets: snap?.targets ?? [],
    targetMode: snap?.targetMode ?? 'point',
    circleRadius: snap?.circleRadius ?? 500,
    threadMessages: snap?.threadMessages ?? [],
  };
  if (snap?.fairDraw) view.fairDraw = snap.fairDraw;
  else delete view.fairDraw;
  return view;
}

export const LEGACY_LIVE_FIELDS: readonly TopLevelLive[] = ['generation', 'targets', 'targetMode', 'circleRadius', 'threadMessages', 'fairDraw'];

// ─── Derived fields (kept in step after every change) ────────

/**
 * Mirrors older builds and templates still read, and the round numbering.
 * Mutates in place and only writes what actually changed, because it runs on
 * every edit — on the live Solid view too.
 */
export function syncDerived(c: StoredConfig): void {
  const rounds = c.rounds ?? [];
  let prev = sanitizeFirstRoundNumber(c.firstRoundNumber) - 1;
  for (const r of rounds) {
    const index = r.status === 'locked' ? r.index : prev + 1;
    if (r.index !== index) r.index = index;
    prev = index;
  }
  const msg = c.message;
  if (!msg) return;
  const cur = rounds.find((r) => r.id === c.currentRoundId);
  const end = cur?.endTime;
  if (cur && msg.roundEnd !== end) {
    if (end === undefined) delete msg.roundEnd;
    else msg.roundEnd = end;
  }
  const first = msg.announcements?.[0];
  if (first) {
    if (msg.template !== first.template) msg.template = first.template;
    if (msg.targetLine !== first.targetLine) msg.targetLine = first.targetLine;
  }
}

export function finalizeCtxRecord(rec: HostCtxRecord): void {
  if (rec.config) syncDerived(rec.config);
}

// ─── Decisions (run inside the commit transaction) ───────────

const nameResolver = (players: readonly HostPlayer[]) => {
  const byId = new Map(players.map((p) => [p.id, p]));
  return (id: string) => displayName(byId.get(id), id);
};

function priorLockedFor(c: StoredConfig, id: string): HostRound[] {
  const list = c.rounds ?? [];
  const pos = list.findIndex((r) => r.id === id);
  return list.filter((r, i) => r.status === 'locked' && i < pos);
}

/**
 * Freeze a round: snapshot + computed results, stamped with the engine that computed them (D50).
 * Returns false if it was already locked. `options` goes to the scoring (the land check).
 */
export function lockRoundIn(c: StoredConfig, roundId: string, players: readonly HostPlayer[], now: number, options: ScoringOptions = {}): boolean {
  const round = (c.rounds ?? []).find((r) => r.id === roundId);
  if (!round) throw new Conflict('That round no longer exists.');
  if (round.status === 'locked') return false;
  const snapshot = frozenSnapshot(c, round);
  const nameOf = nameResolver(players);
  const outcome = computeRoundOutcome(
    snapshot,
    priorLockedFor(c, round.id),
    c.format ?? { mode: 'standard' },
    cloneJson(snapshot.teams),
    nameOf,
    round.manualEliminations ?? [],
    options,
  );
  round.snapshot = snapshot;
  round.outcome = outcome;
  round.status = 'locked';
  round.lockedAt = now;
  // A copy, so nothing that edits the round can change the constant.
  round.scoredBy = { ...SCORING_ENGINE };
  return true;
}

/** Drop competitors who are no longer active (eliminated) from the roster. */
function trimTeamsToActive(list: HostTeam[], activeKeys: Set<string>, teamMode: TeamMode): HostTeam[] {
  if (teamMode === 'individual') {
    return list.map((t) => ({ ...t, memberIds: t.memberIds.filter((id) => activeKeys.has(competitorKey([id]))) })).filter((t) => t.memberIds.length > 0);
  }
  return list.filter((t) => activeKeys.has(competitorKey(t.memberIds)));
}

/** A sensible default draw time: one hour out, local datetime string. */
export function defaultFairDrawTimeAt(now: number): string {
  const t = new Date(now + 60 * 60 * 1000);
  t.setSeconds(0, 0);
  const off = t.getTimezoneOffset() * 60000;
  return new Date(t.getTime() - off).toISOString().slice(0, 16);
}

/**
 * Lock the current round (if it isn't yet) and move on — to the next unlocked
 * round set up ahead of time, else a fresh one (`newRoundId`). Returns the id
 * of the round that is now current. `options` goes to the lock's scoring.
 */
export function startNextRoundIn(
  c: StoredConfig,
  args: { fromRoundId: string; newRoundId: string },
  players: readonly HostPlayer[],
  now: number,
  options: ScoringOptions = {},
): string {
  if (c.currentRoundId !== args.fromRoundId) throw new Conflict('The current round changed in another tab — check it, then start the next round again.');
  const cur = currentRoundOf(c);
  if (!cur) throw new Conflict('There is no current round.');
  const fairWasEnabled = !!cur.snapshot.fairDraw?.enabled;
  if (cur.status !== 'locked') lockRoundIn(c, cur.id, players, now, options);

  const list = c.rounds ?? (c.rounds = []);
  const pos = list.findIndex((r) => r.id === cur.id);
  let next = list.slice(pos + 1).find((r) => r.status !== 'locked');
  if (!next) {
    next = {
      id: args.newRoundId,
      index: 0,
      status: 'active',
      snapshot: emptySnapshot(c),
      ...guessTimesAfter(c, cur, now),
    };
    list.push(next);
  }
  c.currentRoundId = next.id;

  // A new round is a NEW draw: carry the Fair Draw preference forward, never the
  // previous round's commitment or proof.
  if (fairWasEnabled && !next.snapshot.fairDraw) {
    const fair: FairDrawState = { enabled: true, drawTimeUtc: next.startTime || defaultFairDrawTimeAt(now), seed: '' };
    next.snapshot.fairDraw = fair;
  }

  // Teams are the competition's evolving roster: gauntlet trims the eliminated.
  if ((c.format?.mode ?? 'standard') === 'gauntlet') {
    const nameOf = nameResolver(players);
    const liveTeams = cloneJson(c.teams ?? []);
    const lockedPrior = list.filter((r) => r.status === 'locked');
    const active = new Set(activeCompetitors(lockedPrior, undefined, liveTeams, nameOf).map((x) => x.key));
    c.teams = trimTeamsToActive(liveTeams, active, c.scoring.teamMode ?? 'individual');
  }
  ensureSeedsIn(c, players, Math.random);
  return next.id;
}

/** Remove an unlocked round (never the only one). Deleting the current one falls back a round. */
export function deleteRoundIn(c: StoredConfig, roundId: string): void {
  const list = c.rounds ?? [];
  const pos = list.findIndex((r) => r.id === roundId);
  if (pos < 0) return;
  if (list[pos].status === 'locked') throw new Conflict('That round was locked in another tab — unlock it first to delete it.');
  if (list.length <= 1) throw new Conflict("The only round can't be deleted.");
  const remaining = list.filter((r) => r.id !== roundId);
  if (c.currentRoundId === roundId) c.currentRoundId = remaining[Math.max(0, pos - 1)].id;
  c.rounds = remaining;
}

/** Point the competition at another (unlocked) round. */
export function makeCurrentRoundIn(c: StoredConfig, roundId: string, players: readonly HostPlayer[]): void {
  const target = (c.rounds ?? []).find((r) => r.id === roundId);
  if (!target) throw new Conflict('That round no longer exists.');
  if (target.status === 'locked') throw new Conflict('That round was locked in another tab — unlock it first.');
  c.currentRoundId = roundId;
  ensureSeedsIn(c, players, Math.random);
}

/**
 * Freeze the seed order for a tournament / swiss once: by standings when rounds
 * are locked, else roster order, else a random draw.
 */
export function ensureSeedsIn(c: StoredConfig, players: readonly HostPlayer[], random: () => number): void {
  const fmt = c.format ?? { mode: 'standard' };
  if (fmt.mode !== 'tournament' && fmt.mode !== 'swiss') return;
  if (fmt.seeds && fmt.seeds.length) return;
  const teamMode = c.scoring.teamMode ?? 'individual';
  const competitors = formatCompetitors(fmt, cloneJson(c.teams ?? []), teamMode, nameResolver(players));
  if (competitors.length < 2) return;
  const locked = (c.rounds ?? []).filter((r) => r.status === 'locked');
  const seeding = fmt.seeding ?? 'standings';
  const keys = competitors.map((x) => x.key);
  let seeds: string[];
  if (seeding === 'random') {
    seeds = [...keys];
    for (let i = seeds.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [seeds[i], seeds[j]] = [seeds[j], seeds[i]];
    }
  } else if (seeding === 'standings' && locked.length) {
    seeds = seedByStandings(competitors, locked);
  } else {
    seeds = keys;
  }
  c.format = { ...fmt, seeds };
}

/** Did the placeholder context ever get used? (Untouched ones are retired.) */
export function isPristine(c: StoredConfig | undefined): boolean {
  if (!c) return false;
  if ((c.teams ?? []).length) return false;
  const rounds = c.rounds ?? [];
  if (rounds.length > 1) return false;
  const r = rounds[0];
  if (!r) return true;
  return r.status !== 'locked' && (r.snapshot.threadMessages ?? []).length === 0 && (r.snapshot.targets ?? []).every((t) => !t.input.trim());
}
