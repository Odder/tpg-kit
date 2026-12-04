/**
 * Moving a browser's host data from the v1 store (`tpg-kv` + localStorage) to
 * the host database (`tpg-host`), without losing anything.
 *
 * The v1 store spread the active context over shared slots: its record lagged
 * the live `working` copy by up to 300 ms, its submissions and roster lived in
 * `thread` / `teams`, its target card in localStorage, and while another round
 * was on screen, THAT round's data sat in the workspace. `composeActive`
 * reassembles exactly what the host was looking at, the way v1 would have saved
 * it a moment later; every other context's record is already its whole state.
 *
 * Safety, in order:
 *   1. The v2 marker goes into localStorage first. Tabs still running v1
 *      (with the kill switch) see it, save one last time and go read-only.
 *   2. The v1 store is read STRICTLY: a read error stops the migration (it
 *      retries next load) instead of looking like "no data" and starting over.
 *   3. The migration runs under a Web Lock and re-checks its marker inside the
 *      write transaction, so two tabs booting at once migrate once.
 *   4. Nothing in the v1 store is modified or deleted — it stays as it was.
 *   5. A copy that disagrees with the primary one (a localStorage fallback copy,
 *      or anything an old tab saved AFTER the migration) is imported as
 *      "(recovered)" — never silently picked over, never dropped.
 */

import { openIdbBackend, type Backend } from '@tpg-kit/host-db';
import { SCHEMA, type IndexRecord } from '@tpg-kit/host-db';
import { uid } from '@tpg-kit/base';
import { HK, readV1State, v1UsesLegacyLocalStorage, legacyLocalStorageRaw, type PersistedHostState, type ReviewRecord } from './host-persist';
import { toStored, legacyView, newCtxRecord, stableStringify, defaultGlobal, type HostCtxRecord, type HostGlobalRecord } from './host-model';
import type { HostConfig, StoredTargetInput } from '@tpg-kit/scoring';
import type { TargetMode } from '@tpg-kit/geo';

/** Set once the host database owns this browser's host data (also retires v1 tabs). */
export const V2_MARKER = 'tpg_host_v2';
const CARD_TARGETS = 'tpg_host_targets';
const CARD_MODE = 'tpg_host_target_mode';
const CARD_OWNER = 'tpg_host_targets_owner';
/** How long a v1 tab gets to save its last edits after seeing the marker. */
const V1_FLUSH_GRACE_MS = 1200;
/** After this long, stop checking whether an old tab wrote to the v1 store. */
const RECOVERY_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

export interface MigrationMeta {
  migratedAt: number;
  from: 'tpg-kv' | 'fresh';
  /** Fingerprints of the RAW v1 records at migration (see `rawFingerprints`). */
  fingerprints: Record<string, string>;
}

function lsGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function markerSet(): boolean {
  return lsGet(V2_MARKER) != null;
}

/** Set the marker; true if it wasn't set before. */
export function setMarker(): boolean {
  const had = markerSet();
  try {
    localStorage.setItem(V2_MARKER, '1');
  } catch {}
  return !had;
}

function hash(v: unknown): string {
  const s = stableStringify(v);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return `${h.toString(36)}:${s.length.toString(36)}`;
}

// ─── Reading v1 strictly ─────────────────────────────────────

/**
 * Every raw `tpg_host:*` record of the v1 store. Unlike the v1 KV layer, a
 * failure THROWS: an unreadable store must never pass for an empty one.
 */
export async function readV1Raw(factory: IDBFactory | undefined = globalThis.indexedDB): Promise<Map<string, unknown>> {
  const out = new Map<string, unknown>();
  if (factory) {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = factory.open('tpg-kv', 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains('kv')) req.result.createObjectStore('kv');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('could not open tpg-kv'));
      req.onblocked = () => reject(new Error('tpg-kv is blocked by another tab'));
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('kv', 'readonly');
        const range = IDBKeyRange.bound(HK.prefix, HK.prefix + '￿');
        const req = tx.objectStore('kv').openCursor(range);
        req.onsuccess = () => {
          const cur = req.result;
          if (!cur) return;
          out.set(String(cur.key), cur.value);
          cur.continue();
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error ?? new Error('tpg-kv read aborted'));
      });
    } finally {
      db.close();
    }
    if (out.size > 0) return out;
  }
  // No IndexedDB (or an empty one): the v1 KV layer kept its records in
  // localStorage under the same keys.
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(HK.prefix)) continue;
      try {
        out.set(k, JSON.parse(localStorage.getItem(k) ?? 'null'));
      } catch {}
    }
  } catch {}
  return out;
}

// ─── The target card (v1 kept it in localStorage) ────────────

export interface V1Card {
  targets: StoredTargetInput[] | null;
  targetMode: TargetMode | null;
  circleRadius: number | null;
  owner: { ctx: string; round: string | null } | null;
}

export function readV1Card(): V1Card {
  const parse = <T>(key: string): T | null => {
    try {
      const raw = lsGet(key);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  };
  const targets = parse<{ input?: string; lineEndInput?: string }[]>(CARD_TARGETS);
  const mode = parse<{ mode?: TargetMode; circleRadius?: number }>(CARD_MODE);
  const owner = parse<{ ctx?: string; round?: string | null }>(CARD_OWNER);
  return {
    targets: Array.isArray(targets) ? targets.map((t) => ({ input: t.input ?? '', lineEndInput: t.lineEndInput ?? '' })) : null,
    targetMode: mode?.mode && ['point', 'line', 'circle'].includes(mode.mode) ? mode.mode : null,
    circleRadius: typeof mode?.circleRadius === 'number' && mode.circleRadius > 0 ? mode.circleRadius : null,
    owner: owner && typeof owner.ctx === 'string' ? { ctx: owner.ctx, round: owner.round ?? null } : null,
  };
}

/**
 * Fingerprints of the v1 store's RAW records (not the assembled state: the v1
 * loader mints fresh ids on every read, so its output never compares equal).
 * One per context record, plus `$live` for the shared workspace slots.
 */
export function rawFingerprints(raw: Map<string, unknown>): Record<string, string> {
  const fp: Record<string, string> = {};
  for (const [key, value] of raw) {
    if (key.startsWith(HK.ctxPrefix)) fp[key.slice(HK.ctxPrefix.length)] = hash(value);
  }
  const card: Record<string, string | null> = {};
  for (const k of [CARD_TARGETS, CARD_MODE, CARD_OWNER]) card[k] = lsGet(k);
  fp.$live = hash({
    active: raw.get(HK.active) ?? null,
    working: raw.get(HK.working) ?? null,
    thread: raw.get(HK.thread) ?? null,
    teams: raw.get(HK.teams) ?? null,
    viewing: raw.get(HK.viewing) ?? null,
    card,
    legacy: v1UsesLegacyLocalStorage() ? legacyLocalStorageRaw() : null,
  });
  return fp;
}

// ─── Reassembling the active context ─────────────────────────

/**
 * The active context as v1 would have saved it: `working` (fresher than the
 * record) plus the live slots. While another round was on screen, the
 * workspace held THAT round's data, so it goes into that round — never into
 * the current one.
 */
export function composeActive(record: HostConfig, v1: PersistedHostState, card: V1Card): HostConfig {
  if (v1.liveMismatch) return record; // v1 already rejected the stale workspace
  const w = v1.working;
  const rounds = w.rounds ?? record.rounds ?? [];
  const viewing = v1.viewing && v1.viewing !== w.currentRoundId && rounds.some((r) => r.id === v1.viewing) ? v1.viewing : null;
  // The card is the freshest copy of the targets — but only when its slot says
  // it was saved for this context and the round on screen. (Older builds let
  // other tabs write it; untagged, it can't be trusted.)
  const onScreen = viewing ?? w.currentRoundId ?? null;
  const cardOk = !!card.targets && !!card.owner && card.owner.ctx === record.id && (card.owner.round ?? null) === onScreen;

  if (viewing) {
    const viewedRounds = rounds.map((r) => {
      if (r.id !== viewing || r.status === 'locked') return r;
      return {
        ...r,
        snapshot: {
          ...r.snapshot,
          ...(w.generation ? { generation: w.generation } : {}),
          generatorId: w.selectedGeneratorId,
          scoring: w.scoring,
          targets: cardOk ? card.targets! : r.snapshot.targets,
          targetMode: (cardOk && card.targetMode) || r.snapshot.targetMode,
          circleRadius: (cardOk && card.circleRadius) || r.snapshot.circleRadius,
          threadMessages: v1.thread,
          teams: v1.teams,
          ...(w.fairDraw ? { fairDraw: w.fairDraw } : {}),
        },
      };
    });
    // Context settings and the CURRENT round's inputs come from the record,
    // which still holds them as they were when the host paged away.
    return {
      ...w,
      generation: record.generation,
      selectedGeneratorId: record.selectedGeneratorId,
      scoring: record.scoring,
      teams: record.teams,
      targets: record.targets,
      targetMode: record.targetMode,
      circleRadius: record.circleRadius,
      threadMessages: record.threadMessages,
      fairDraw: record.fairDraw,
      exportFormat: v1.exportFormat,
      name: record.name,
      rounds: viewedRounds,
    };
  }

  return {
    ...w,
    name: record.name,
    teams: v1.teams,
    threadMessages: v1.thread,
    exportFormat: v1.exportFormat,
    targets: cardOk ? card.targets! : record.targets,
    targetMode: (cardOk && card.targetMode) || record.targetMode,
    circleRadius: (cardOk && card.circleRadius) || record.circleRadius,
  };
}

/** Split v1's global review map between the contexts whose rounds it names. */
function reviewsFor(config: { rounds?: HostConfig['rounds'] }, all: Record<string, ReviewRecord>, isActive: boolean): Record<string, ReviewRecord> {
  const roundIds = new Set((config.rounds ?? []).map((r) => r.id));
  const out: Record<string, ReviewRecord> = {};
  for (const [key, rec] of Object.entries(all)) {
    const roundId = key.split('␟')[0];
    if (roundIds.has(roundId) || (roundId === '' && isActive)) out[key] = rec;
  }
  return out;
}

export interface BuiltState {
  records: HostCtxRecord[];
  global: HostGlobalRecord;
  meta: MigrationMeta;
}

/** v1 state → host-database records. Pure apart from minting ids. */
export function buildFromV1(v1: PersistedHostState, card: V1Card, fingerprints: Record<string, string>, now: number): BuiltState {
  const records = v1.configs.map((c) => {
    const isActive = c.id === v1.activeId;
    const config = toStored(isActive ? composeActive(c, v1, card) : c);
    return newCtxRecord(config, { reviews: reviewsFor(config, v1.reviews, isActive) });
  });
  const fresh = !!v1.freshPlaceholderId && v1.configs.length === 1 && v1.configs[0].id === v1.freshPlaceholderId;
  return {
    records,
    global: {
      ...defaultGlobal(),
      players: v1.players,
      formulas: v1.formulas,
      exportSaved: v1.exportSaved,
      fresh: v1.freshPlaceholderId,
    },
    meta: { migratedAt: now, from: fresh ? 'fresh' : 'tpg-kv', fingerprints },
  };
}

/**
 * Contexts that only a localStorage copy has (the v1 KV layer fell back to
 * localStorage in a tab whose IndexedDB failed), or that it has MORE of —
 * imported as "(recovered)", so nothing a fallback tab saved is lost.
 */
function localStorageStrays(primary: HostConfig[], rawFromIdb: boolean): HostConfig[] {
  if (!rawFromIdb) return []; // the localStorage copies WERE the primary source
  const out: HostConfig[] = [];
  const keys: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(HK.ctxPrefix)) keys.push(k);
    }
  } catch {
    return out;
  }
  const byId = new Map(primary.map((c) => [c.id, c]));
  const weight = (c: HostConfig) => (c.rounds ?? []).reduce((n, r) => n + 1 + (r.snapshot?.threadMessages?.length ?? 0), 0) + (c.threadMessages?.length ?? 0);
  for (const key of keys) {
    let copy: HostConfig | null = null;
    try {
      copy = JSON.parse(lsGet(key) ?? 'null');
    } catch {
      copy = null;
    }
    if (!copy || typeof copy.id !== 'string' || !copy.generation || !copy.scoring) continue;
    const main = byId.get(copy.id);
    if (main && weight(copy) <= weight(main)) continue;
    out.push(copy);
  }
  return out;
}

function recoveredCopy(config: HostConfig, note: string): HostCtxRecord {
  return newCtxRecord(toStored({ ...config, id: uid(), name: `${config.name} (${note})`, published: undefined }));
}

function indexFor(records: HostCtxRecord[], globalRev: number): IndexRecord {
  const index: IndexRecord = { schema: SCHEMA, rev: 1, order: [], ctx: {}, globalRev, epochSeq: 0 };
  for (const rec of records) {
    rec.epoch = ++index.epochSeq;
    rec.rev = 1;
    rec.schema = SCHEMA;
    index.order.push(rec.id);
    index.ctx[rec.id] = { epoch: rec.epoch, rev: rec.rev };
  }
  return index;
}

async function withLock<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  return locks ? locks.request(name, fn) : fn();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface MigrationResult {
  migrated: boolean;
  recovered: string[];
}

export interface MigrationDeps {
  readRaw?: () => Promise<Map<string, unknown>>;
  /** Assemble v1 state from raw records (default: the v1 loader). */
  assemble?: (raw: Map<string, unknown>) => Promise<PersistedHostState>;
  graceMs?: number;
}

/**
 * Make sure the host database holds this browser's host data. Safe to call on
 * every boot and from several tabs at once. Throws if the v1 store can't be
 * read (the caller shows an error and retries on the next load).
 */
export async function migrateIfNeeded(backend: Backend, deps: MigrationDeps = {}): Promise<MigrationResult> {
  const newlyMarked = setMarker();
  const existing = (await backend.read(['meta'])).get('meta') as MigrationMeta | undefined;
  if (existing?.migratedAt) return { migrated: false, recovered: [] };

  // Give v1 tabs (which just saw the marker) a moment to save their last edits.
  if (newlyMarked) await sleep(deps.graceMs ?? V1_FLUSH_GRACE_MS);

  return withLock('tpg-host-migrate', async () => {
    const again = (await backend.read(['meta'])).get('meta') as MigrationMeta | undefined;
    if (again?.migratedAt) return { migrated: false, recovered: [] };

    const raw = await (deps.readRaw ?? readV1Raw)();
    const v1 = await (deps.assemble ?? ((r) => readV1State(r)))(raw);
    const card = readV1Card();
    const built = buildFromV1(v1, card, rawFingerprints(raw), Date.now());
    const strays = localStorageStrays(v1.configs, raw.size > 0 && !v1UsesLegacyLocalStorage()).map((c) => recoveredCopy(c, 'recovered from local storage'));
    const records = [...built.records, ...strays];
    built.global.rev = 1;
    const index = indexFor(records, 1);

    let wrote = false;
    await backend.transact(
      ['meta'],
      (recs) => {
        const writes = new Map<string, unknown>();
        if ((recs.get('meta') as MigrationMeta | undefined)?.migratedAt) return writes;
        for (const rec of records) writes.set(`ctx:${rec.id}`, rec);
        writes.set('global', built.global);
        writes.set('index', index);
        writes.set('meta', built.meta);
        wrote = true;
        return writes;
      },
      { strict: true },
    );
    return { migrated: wrote, recovered: strays.map((s) => s.config.name) };
  });
}

/**
 * After the migration, an old tab may still have saved to the v1 store (a tab
 * that predates the kill switch, or a last save that landed late). Anything
 * that changed there since the migration is imported as a "(recovered)" copy.
 * Returns the names of the copies it made.
 */
export async function recoverLateV1Writes(backend: Backend, deps: MigrationDeps = {}): Promise<string[]> {
  const meta = (await backend.read(['meta'])).get('meta') as MigrationMeta | undefined;
  if (!meta?.migratedAt || meta.from !== 'tpg-kv') return [];
  if (Date.now() - meta.migratedAt > RECOVERY_WINDOW_MS) return [];

  let raw: Map<string, unknown>;
  try {
    raw = await (deps.readRaw ?? readV1Raw)();
  } catch {
    return [];
  }
  const now = rawFingerprints(raw);
  const liveChanged = meta.fingerprints.$live !== now.$live;
  const changedIds = Object.keys(now).filter((k) => k !== '$live' && meta.fingerprints[k] !== now[k]);
  if (!liveChanged && changedIds.length === 0) return [];

  const v1 = await (deps.assemble ?? ((r) => readV1State(r)))(raw);
  const card = readV1Card();
  const ids = new Set(changedIds);
  if (liveChanged && v1.activeId) ids.add(v1.activeId);
  const copies = v1.configs
    .filter((c) => ids.has(c.id))
    .map((c) => recoveredCopy(c.id === v1.activeId ? composeActive(c, v1, card) : c, 'recovered from an older tab'));

  let made: string[] = [];
  await backend.transact(
    ['meta', 'index'],
    (recs) => {
      const writes = new Map<string, unknown>();
      const m = recs.get('meta') as MigrationMeta | undefined;
      const index = recs.get('index') as IndexRecord | undefined;
      if (!m || !index) return writes;
      // Another tab already recovered exactly this.
      if (stableStringify(m.fingerprints) === stableStringify({ ...m.fingerprints, ...now })) return writes;
      for (const rec of copies) {
        rec.epoch = ++index.epochSeq;
        rec.rev = 1;
        rec.schema = SCHEMA;
        index.order.push(rec.id);
        index.ctx[rec.id] = { epoch: rec.epoch, rev: rec.rev };
        writes.set(`ctx:${rec.id}`, rec);
      }
      index.rev += 1;
      writes.set('index', index);
      writes.set('meta', { ...m, fingerprints: { ...m.fingerprints, ...now } });
      made = copies.map((c) => c.config.name);
      return writes;
    },
    { strict: true },
  );
  return made;
}

/**
 * The stored contexts in the older shape, for tools outside the host — or
 * null while this browser hasn't moved to the host database yet.
 */
export async function readStoredConfigs(): Promise<HostConfig[] | null> {
  if (!markerSet()) return null;
  const backend = await openIdbBackend(globalThis.indexedDB);
  if (!backend) return null;
  try {
    const all = await backend.readAll();
    const index = all.get('index') as IndexRecord | undefined;
    if (!index) return null;
    return index.order
      .map((id) => all.get(`ctx:${id}`) as HostCtxRecord | undefined)
      .filter((r): r is HostCtxRecord => !!r)
      .map((r) => legacyView(r.config));
  } finally {
    backend.close();
  }
}
