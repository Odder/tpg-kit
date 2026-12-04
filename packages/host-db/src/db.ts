/**
 * The host database: every context is one record, every change is an edit
 * applied to the NEWEST copy of that record inside one IndexedDB transaction.
 *
 * How a tab works with it:
 *
 *   - `view` is the tab's view of every record — an immutable snapshot after each applied
 *     batch, behind a Readable (view-store.ts) that the UI follows.
 *   - `edit(ops)` applies small id-addressed edits (see ops.ts) to the view at
 *     once, so typing feels instant, and queues them.
 *   - The queue is saved as ONE readwrite transaction: read the latest
 *     records, apply the queued edits in order, bump each record's revision,
 *     write. IndexedDB runs these one at a time across tabs, so an edit is
 *     never applied to a stale copy — there is no "my copy" to write back.
 *   - After a save, a BroadcastChannel message tells other tabs which records
 *     moved. A visible tab re-reads them and re-applies its own unsaved edits
 *     on top (a rebase); a hidden tab only remembers they're stale and catches
 *     up when it's shown (`checkFreshness`, also run on focus/pageshow).
 *   - Decisions — create/delete/restore a context, lock a round — are
 *     `command`s: never applied optimistically, run exactly once on the newest
 *     records inside the transaction, so they can never act on stale data.
 *   - An edit whose target is gone (a deleted context, a restored one, a
 *     removed round) is dropped WITH a notice. Nothing disappears silently.
 *     An edit can name what it depends on (`requires`): when one of those is
 *     gone, the whole edit is dropped with the notice, none of it lands.
 *
 * All view-changing async work (a save's aftermath, a re-read) runs one step
 * at a time in a single lane, so a re-read never interleaves with the
 * aftermath of this tab's own save.
 */

import type { Readable } from '@tpg-kit/base';
import { batch, createSignal } from './view-store';
import { createStore, produce, reconcile, unwrap } from './view-store';
import { applyOp, OpMiss, recordKeyOf, formatPath, isSel, type Op, type Path } from './ops';
import { DELETE, isQuotaError, type Backend, type Writes } from './backend';

/** Bump when a record's stored shape changes incompatibly. A tab whose code is
 *  older than a record it reads goes read-only and asks for a reload. */
export const SCHEMA = 1;

export const CHANNEL_NAME = 'tpg-host';

export interface CtxRecordBase {
  id: string;
  schema: number;
  /** Changes when the context is (re)created or replaced wholesale (restore). */
  epoch: number;
  rev: number;
}

export interface GlobalRecordBase {
  schema: number;
  rev: number;
}

export interface IndexRecord {
  schema: number;
  rev: number;
  /** Context ids, in display order. */
  order: string[];
  ctx: Record<string, { epoch: number; rev: number }>;
  globalRev: number;
  /** The last epoch handed out — epochs are never reused, even across deletes. */
  epochSeq: number;
}

export interface DbRoot<C extends CtxRecordBase, G extends GlobalRecordBase> {
  ctx: Record<string, C>;
  global: G;
  index: IndexRecord;
}

/** Thrown by a command whose precondition no longer holds. */
export class Conflict extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'Conflict';
  }
}

export interface CommandContext<C extends CtxRecordBase, G extends GlobalRecordBase> {
  /** The records the command declared (others are absent), plus the index. */
  readonly root: DbRoot<C, G>;
  nextEpoch(): number;
  now: number;
}

export type CommandFn<C extends CtxRecordBase, G extends GlobalRecordBase> = (cx: CommandContext<C, G>, args: any) => unknown;

export interface Notice {
  kind: 'dropped' | 'conflict' | 'deleted' | 'error' | 'outdated';
  text: string;
  /** The record it's about, when there is one. */
  key?: string;
}

export interface DbStatus {
  /** Edits waiting for, or in, a save. */
  pending: number;
  /** Saves are failing because storage is full; edits are kept and retried. */
  blocked: boolean;
  /** A newer build owns the data: this tab is read-only until it reloads. */
  outdated: boolean;
}

export interface ChannelLike {
  postMessage(message: unknown): void;
  /** Called with the channel's message event; only `data` is read. (Method syntax keeps it
   *  bivariant, so a BroadcastChannel, DOM or Node, is a ChannelLike.) */
  onmessage: { bivarianceHack(e: { data: unknown }): void }['bivarianceHack'] | null;
  close(): void;
}

export interface HostDbOptions<C extends CtxRecordBase, G extends GlobalRecordBase> {
  backend: Backend;
  channel?: ChannelLike | null;
  commands?: Record<string, CommandFn<C, G>>;
  /** Keeps derived fields of a context record in step after any change (idempotent). */
  finalize?: (rec: C) => void;
  /** The global record for a database that has none yet. */
  defaultGlobal: () => G;
  isHidden?: () => boolean;
  onNotice?: (n: Notice) => void;
  /** A context this tab knew about was deleted (by any tab, this one included). */
  onContextDeleted?: (id: string) => void;
  tabId?: string;
}

type OpsEntry = {
  kind: 'ops';
  ops: Op[];
  keys: string[];
  /** The epoch of each context the edits were made against. */
  epochs: Record<string, number>;
  label?: string;
  /** Paths the whole edit depends on: if one no longer resolves, none of its ops apply. */
  requires?: Path[];
};
type CmdEntry = {
  kind: 'cmd';
  name: string;
  args: unknown;
  keys: string[];
  resolve: (v: unknown) => void;
  reject: (e: unknown) => void;
};
type Entry = OpsEntry | CmdEntry;

interface Change {
  key: string;
  rev: number;
  epoch?: number;
  deleted?: boolean;
}
interface CommitMessage {
  type: 'commit';
  from: string;
  changes: Change[];
}

const RETRY_MIN_MS = 2_000;
const RETRY_MAX_MS = 30_000;

const ctxId = (key: string): string | null => (key.startsWith('ctx:') ? key.slice(4) : null);

/** A context record's display name, for notices. */
const nameOf = (rec: unknown, fallback: string): string => (rec as { config?: { name?: string } } | undefined)?.config?.name ?? fallback;

/** Whether `path` names something in `root`: every key there, every selector matching an element. */
function resolves(root: unknown, path: Path): boolean {
  let node: unknown = root;
  for (const seg of path) {
    if (node === null || typeof node !== 'object') return false;
    if (isSel(seg)) {
      if (!Array.isArray(node)) return false;
      node = node.find((el) => !!el && typeof el === 'object' && Object.keys(seg).every((k) => (el as Record<string, unknown>)[k] === seg[k]));
    } else {
      node = (node as Record<string, unknown>)[seg];
    }
    if (node === undefined || node === null) return false;
  }
  return true;
}

/** An edit's requirement that `root` lacks (only those in record `key`, when given). */
function unmet(entry: OpsEntry, root: unknown, key?: string): Path | undefined {
  return entry.requires?.find((p) => (key === undefined || recordKeyOf(p) === key) && !resolves(root, p));
}

function emptyIndex(): IndexRecord {
  return { schema: SCHEMA, rev: 0, order: [], ctx: {}, globalRev: 0, epochSeq: 0 };
}

/** A deep copy of an edit with any Solid store proxies unwrapped. */
function cloneOp(op: Op): Op {
  const value = 'value' in op && op.value !== undefined ? structuredClone(unwrap(op.value as object)) : undefined;
  return 'value' in op ? ({ ...op, value } as Op) : { ...op };
}

export interface HostDb<C extends CtxRecordBase, G extends GlobalRecordBase> {
  /** The tab's view of every record: a new immutable snapshot after each applied batch. */
  readonly view: Readable<DbRoot<C, G>>;
  readonly status: Readable<DbStatus>;
  /** Resolves once the records are loaded into `state`. */
  readonly ready: Promise<void>;
  /**
   * `requires`: paths in the records the edit writes that it depends on as a whole (a round
   * that must still be unlocked, say). If one no longer resolves where the edit is applied (the
   * newest record, at save), the edit is dropped whole, with the notice, rather than its other
   * ops landing without the ones that miss.
   */
  edit(ops: readonly Op[], opts?: { label?: string; requires?: readonly Path[] }): void;
  command<R = unknown>(name: string, args: unknown, keys: readonly string[]): Promise<R>;
  /** Resolves when everything queued so far is saved (false: blocked/outdated). */
  flush(): Promise<boolean>;
  /** Catch up with other tabs' saves (on focus, visibility, bfcache restore). */
  checkFreshness(): Promise<void>;
  /** Read records straight from storage, bypassing the view. */
  readCommitted(keys: readonly string[]): Promise<Map<string, unknown>>;
  close(): void;
}

export function createHostDb<C extends CtxRecordBase, G extends GlobalRecordBase>(opts: HostDbOptions<C, G>): HostDb<C, G> {
  const { backend } = opts;
  const commands: Record<string, CommandFn<C, G>> = { ...builtinCommands<C, G>(), ...opts.commands };
  const tabId = opts.tabId ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const notify = (n: Notice) => {
    if (n.kind === 'error') console.error('[tpg] host db:', n.text);
    else console.warn('[tpg] host db:', n.text);
    opts.onNotice?.(n);
  };

  const [state, setState, view] = createStore<DbRoot<C, G>>({
    ctx: {},
    global: opts.defaultGlobal(),
    index: emptyIndex(),
  } as DbRoot<C, G>);

  /** The revision (and epoch) of the stored copy each view record is based on. */
  const knownRev = new Map<string, number>();
  const knownEpoch = new Map<string, number>();

  let queue: Entry[] = [];
  let inflight: Entry[] | null = null;
  let flushScheduled = false;
  let isolate = 0; // after a failed batch: save the next N entries one by one
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let retryDelay = RETRY_MIN_MS;
  let closed = false;

  const [status, setStatus, statusView] = createSignal<DbStatus>({ pending: 0, blocked: false, outdated: false });
  const updateStatus = (patch: Partial<DbStatus> = {}) => {
    const pending = queue.length + (inflight?.length ?? 0);
    setStatus((prev) => ({ ...prev, pending, ...patch }));
  };
  const outdated = () => status().outdated;

  function goOutdated(why: string): void {
    if (outdated()) return;
    updateStatus({ outdated: true });
    notify({ kind: 'outdated', text: why });
  }

  // ─── The lane ─────────────────────────────────────────────
  let lane: Promise<void> = Promise.resolve();
  function inLane(step: () => Promise<void>): Promise<void> {
    const run = lane.then(step).catch((e) => notify({ kind: 'error', text: `background step failed: ${String(e)}` }));
    lane = run;
    return run;
  }

  // ─── Applying records to the view ─────────────────────────

  function checkSchema(rec: { schema?: number } | undefined): boolean {
    if (rec && typeof rec.schema === 'number' && rec.schema > SCHEMA) {
      goOutdated('The host tool was updated in another tab. Reload this tab to keep editing.');
      return false;
    }
    return true;
  }

  /** Queued edits that touch `key`, in order. */
  const pendingFor = (key: string): OpsEntry[] => queue.filter((e): e is OpsEntry => e.kind === 'ops' && e.keys.includes(key));

  /** Re-apply this tab's unsaved edits to a freshly read record. */
  function replayOnto(key: string, rec: any): void {
    const root = key === 'global' ? { ctx: {}, global: rec, index: state.index } : { ctx: { [ctxId(key)!]: rec }, global: {}, index: state.index };
    for (const entry of pendingFor(key)) {
      if (unmet(entry, root, key)) continue;
      for (const op of entry.ops) {
        if (recordKeyOf(op.path) !== key) continue;
        try {
          applyOp(root, cloneOp(op));
        } catch (e) {
          if (!(e instanceof OpMiss)) throw e;
        }
      }
    }
    if (key !== 'global') opts.finalize?.(rec);
  }

  /** Drop queued edits to a context that was deleted or replaced, saying so. */
  function dropPendingFor(key: string, why: string, keepEpoch?: number): void {
    const dropped: OpsEntry[] = [];
    queue = queue.filter((e) => {
      if (e.kind !== 'ops' || !e.keys.includes(key)) return true;
      if (keepEpoch !== undefined && e.epochs[key] === keepEpoch) return true;
      dropped.push(e);
      return false;
    });
    if (dropped.length) {
      notify({ kind: 'dropped', key, text: `${dropped.length} unsaved change${dropped.length > 1 ? 's' : ''} ${why}` });
      updateStatus();
    }
  }

  /** Make the view's copy of `key` match a stored record (plus this tab's unsaved edits). */
  /** `force`: rebuild even if the stored copy is the one the view is based on — to undo an optimistic edit that will never be saved. */
  function applyFresh(key: string, rec: any | undefined, force = false): void {
    if (key === 'index') {
      if (rec && checkSchema(rec) && rec.rev > (state.index.rev ?? -1)) setState('index', reconcile(rec));
      return;
    }
    if (key === 'global') {
      if (!rec || !checkSchema(rec)) return;
      if (!force && rec.rev <= (knownRev.get(key) ?? -1)) return;
      knownRev.set(key, rec.rev);
      replayOnto(key, rec);
      setState('global', reconcile(rec));
      return;
    }
    const id = ctxId(key)!;
    if (!rec) {
      if (!(id in state.ctx) && !knownRev.has(key)) return;
      dropPendingFor(key, 'were dropped: that context was deleted in another tab.');
      knownRev.delete(key);
      knownEpoch.delete(key);
      setState(
        'ctx',
        produce((all) => {
          delete (all as Record<string, C>)[id];
        }),
      );
      opts.onContextDeleted?.(id);
      return;
    }
    if (!checkSchema(rec)) return;
    const sameEpoch = knownEpoch.get(key) === rec.epoch;
    if (!force && sameEpoch && rec.rev <= (knownRev.get(key) ?? -1)) return;
    if (knownEpoch.has(key) && !sameEpoch) {
      dropPendingFor(key, `to "${rec.config?.name ?? id}" were dropped: it was restored or replaced.`, rec.epoch);
    }
    knownRev.set(key, rec.rev);
    knownEpoch.set(key, rec.epoch);
    replayOnto(key, rec);
    setState('ctx', id, reconcile(rec));
  }

  async function reread(keys: readonly string[], force = false): Promise<void> {
    if (keys.length === 0) return;
    const fresh = await backend.read([...keys]);
    batch(() => {
      for (const key of keys) applyFresh(key, fresh.get(key), force);
    });
  }

  // ─── Boot ─────────────────────────────────────────────────

  const ready = (async () => {
    const all = await backend.readAll();
    batch(() => {
      const index = (all.get('index') as IndexRecord | undefined) ?? emptyIndex();
      checkSchema(index);
      setState('index', reconcile(index));
      const global = all.get('global') as G | undefined;
      if (global) {
        checkSchema(global);
        knownRev.set('global', global.rev);
        setState('global', reconcile(global));
      }
      const ctx: Record<string, C> = {};
      for (const [key, value] of all) {
        const id = ctxId(key);
        if (!id) continue;
        const rec = value as C;
        checkSchema(rec);
        knownRev.set(key, rec.rev);
        knownEpoch.set(key, rec.epoch);
        ctx[id] = rec;
      }
      setState('ctx', reconcile(ctx));
    });
  })();

  // ─── Edits ────────────────────────────────────────────────

  function edit(ops: readonly Op[], editOpts: { label?: string; requires?: readonly Path[] } = {}): void {
    if (closed || ops.length === 0) return;
    if (outdated()) {
      notify({ kind: 'outdated', text: 'This tab is out of date, so that change was not saved. Reload to keep editing.' });
      return;
    }
    // Plain copies (selectors included): the queue keeps them, to check again at save time.
    let requires: Path[] | undefined;
    if (editOpts.requires?.length) {
      try {
        requires = editOpts.requires.map((p) => {
          recordKeyOf(p);
          return p.map((seg) => (isSel(seg) ? { ...seg } : seg));
        });
      } catch (e) {
        notify({ kind: 'error', text: String(e) });
        return;
      }
      // A save reads only the records its edits write, so a requirement in any other record could
      // never be met there and would drop the edit every time: refused here, as a bad path is.
      const writes = new Set(
        ops.flatMap((op) => {
          try {
            return [recordKeyOf(op.path)];
          } catch {
            return [];
          }
        }),
      );
      const outside = requires.find((p) => !writes.has(recordKeyOf(p)));
      if (outside) {
        notify({ kind: 'error', text: `A change wasn't saved: it requires ${formatPath(outside)}, in a record it doesn't write.` });
        return;
      }
    }
    const accepted: Op[] = [];
    const keys = new Set<string>();
    const epochs: Record<string, number> = {};
    setState(
      produce((root) => {
        const touched = new Set<string>();
        const gone = requires?.find((p) => !resolves(root, p));
        if (gone) {
          console.warn('[tpg] host db: edit skipped — what it requires is gone:', formatPath(gone));
          return;
        }
        for (const raw of ops) {
          let key: string;
          try {
            key = recordKeyOf(raw.path);
          } catch (e) {
            notify({ kind: 'error', text: String(e) });
            continue;
          }
          const id = ctxId(key);
          if (id && !(id in root.ctx)) {
            notify({ kind: 'dropped', key, text: `A change was dropped: that context no longer exists (${formatPath(raw.path)}).` });
            continue;
          }
          let op: Op;
          try {
            op = cloneOp(raw);
          } catch {
            notify({ kind: 'error', text: `A change couldn't be saved (not plain data): ${formatPath(raw.path)}` });
            continue;
          }
          try {
            applyOp(root, cloneOp(op));
          } catch (e) {
            if (!(e instanceof OpMiss)) throw e;
            console.warn('[tpg] host db: edit skipped —', e.message);
            continue;
          }
          accepted.push(op);
          keys.add(key);
          touched.add(key);
          if (id) epochs[key] = root.ctx[id].epoch;
        }
        for (const key of touched) {
          const id = ctxId(key);
          if (id && root.ctx[id]) opts.finalize?.(root.ctx[id]);
        }
        // A requirement's record is read at save even when the edit's ops there all missed here.
        if (accepted.length) {
          for (const p of requires ?? []) {
            const key = recordKeyOf(p);
            if (keys.has(key)) continue;
            keys.add(key);
            const id = ctxId(key);
            if (id) epochs[key] = root.ctx[id].epoch;
          }
        }
      }),
    );
    if (accepted.length === 0) return;
    queue.push({ kind: 'ops', ops: accepted, keys: [...keys], epochs, label: editOpts.label, ...(requires ? { requires } : {}) });
    updateStatus();
    scheduleFlush();
  }

  function command<R = unknown>(name: string, args: unknown, keys: readonly string[]): Promise<R> {
    if (closed) return Promise.reject(new Error('database closed'));
    if (outdated()) return Promise.reject(new Conflict('This tab is out of date. Reload to keep editing.'));
    if (!commands[name]) return Promise.reject(new Error(`unknown command ${name}`));
    let clonedArgs: unknown;
    try {
      clonedArgs = structuredClone(unwrap(args as object));
    } catch (e) {
      return Promise.reject(e);
    }
    return new Promise<R>((resolve, reject) => {
      queue.push({ kind: 'cmd', name, args: clonedArgs, keys: [...keys], resolve: resolve as (v: unknown) => void, reject });
      updateStatus();
      scheduleFlush();
    });
  }

  // ─── Saving ───────────────────────────────────────────────

  function scheduleFlush(): void {
    if (flushScheduled || closed) return;
    flushScheduled = true;
    queueMicrotask(() => {
      flushScheduled = false;
      if (!inflight && queue.length > 0 && !outdated()) void inLane(saveNext);
    });
  }

  const idleWaiters: ((ok: boolean) => void)[] = [];
  function settleWaiters(): void {
    if (inflight || (queue.length > 0 && !status().blocked && !outdated())) return;
    const ok = queue.length === 0 && !inflight;
    for (const w of idleWaiters.splice(0)) w(ok);
  }

  async function saveNext(): Promise<void> {
    if (inflight || queue.length === 0 || outdated() || closed) {
      settleWaiters();
      return;
    }
    const take = isolate > 0 ? 1 : queue.length;
    const batchEntries = queue.slice(0, take);
    queue = queue.slice(take);
    inflight = batchEntries;
    updateStatus();

    const keys = new Set<string>(['index']);
    for (const e of batchEntries) for (const k of e.keys) keys.add(k);
    if (batchEntries.some((e) => e.kind === 'cmd')) keys.add('global'); // commands may need names

    // Filled in by the transaction body.
    let readRevs = new Map<string, number | undefined>();
    let written: Writes = new Map();
    const dirty = new Set<string>(); // keys whose committed state differs from the view
    const results = new Map<CmdEntry, { ok: true; value: unknown } | { ok: false; error: unknown }>();
    const drops: Notice[] = [];
    const misses: string[] = [];

    try {
      await backend.transact(
        [...keys],
        (records) => {
          readRevs = new Map();
          written = new Map();
          dirty.clear();
          results.clear();
          drops.length = 0;
          misses.length = 0;

          const index = (records.get('index') as IndexRecord | undefined) ?? emptyIndex();
          const root: DbRoot<C, G> = {
            ctx: {},
            global: (records.get('global') as G | undefined) ?? opts.defaultGlobal(),
            index,
          };
          for (const [key, value] of records) {
            const id = ctxId(key);
            if (id) root.ctx[id] = value as C;
            readRevs.set(key, (value as { rev?: number }).rev);
          }
          const existedBefore = new Set([...records.keys()]);
          const touched = new Set<string>();
          const cx: CommandContext<C, G> = {
            root,
            nextEpoch: () => ++root.index.epochSeq,
            now: Date.now(),
          };

          for (const entry of batchEntries) {
            if (entry.kind === 'ops') {
              const gone = entry.keys.find((k) => {
                const id = ctxId(k);
                return id && (!root.ctx[id] || root.ctx[id].epoch !== entry.epochs[k]);
              });
              if (gone) {
                const id = ctxId(gone)!;
                drops.push({
                  kind: 'dropped',
                  key: gone,
                  text: root.ctx[id]
                    ? `A change to "${nameOf(root.ctx[id], id)}" was dropped: it was restored or replaced.`
                    : 'A change was dropped: that context was deleted in another tab.',
                });
                for (const k of entry.keys) dirty.add(k);
                continue;
              }
              // Something the whole edit depends on is gone (a round another tab locked, say):
              // none of it lands, and it counts as one dropped change.
              const missing = unmet(entry, root);
              if (missing) {
                misses.push(`requires ${formatPath(missing)}`);
                for (const k of entry.keys) dirty.add(k);
                continue;
              }
              for (const op of entry.ops) {
                const key = recordKeyOf(op.path);
                try {
                  applyOp(root, cloneOp(op));
                  touched.add(key);
                } catch (e) {
                  if (!(e instanceof OpMiss)) throw e;
                  misses.push(e.message);
                  dirty.add(key);
                }
              }
            } else {
              const before = new Map<string, unknown>();
              for (const k of entry.keys) {
                const id = ctxId(k);
                before.set(k, structuredClone(id ? root.ctx[id] : k === 'global' ? root.global : undefined));
              }
              const indexBefore = structuredClone(root.index);
              try {
                const value = commands[entry.name](cx, entry.args);
                results.set(entry, { ok: true, value });
                for (const k of entry.keys) {
                  touched.add(k);
                  dirty.add(k);
                }
              } catch (error) {
                // Undo whatever the command did before it gave up.
                for (const [k, v] of before) {
                  const id = ctxId(k);
                  if (id) {
                    if (v === undefined) delete root.ctx[id];
                    else root.ctx[id] = v as C;
                  } else if (k === 'global' && v !== undefined) root.global = v as G;
                }
                root.index = indexBefore;
                cx.root.index = indexBefore;
                results.set(entry, { ok: false, error });
              }
            }
          }

          for (const key of touched) {
            const id = ctxId(key);
            if (id && root.ctx[id]) opts.finalize?.(root.ctx[id]);
          }

          // Revisions + index, then the writes.
          const idx = root.index;
          for (const key of touched) {
            if (key === 'index') continue;
            const id = ctxId(key);
            if (key === 'global') {
              root.global.rev = (readRevs.get('global') ?? 0) + 1;
              root.global.schema = SCHEMA;
              idx.globalRev = root.global.rev;
              written.set('global', root.global);
              continue;
            }
            if (!id) continue;
            const rec = root.ctx[id];
            if (!rec) {
              if (existedBefore.has(key)) written.set(key, DELETE);
              delete idx.ctx[id];
              idx.order = idx.order.filter((x) => x !== id);
              continue;
            }
            rec.rev = (existedBefore.has(key) ? (readRevs.get(key) ?? 0) : 0) + 1;
            rec.schema = SCHEMA;
            idx.ctx[id] = { epoch: rec.epoch, rev: rec.rev };
            if (!idx.order.includes(id)) idx.order.push(id);
            written.set(key, rec);
          }
          if (written.size > 0) {
            idx.rev = (readRevs.get('index') ?? 0) + 1;
            idx.schema = SCHEMA;
            written.set('index', idx);
          }
          return written;
        },
        { strict: batchEntries.some((e) => e.kind === 'cmd') },
      );
    } catch (error) {
      inflight = null;
      if (isQuotaError(error)) {
        // Keep every edit; the banner stays up until a save goes through.
        queue = [...batchEntries, ...queue];
        updateStatus({ blocked: true });
        scheduleRetry();
        settleWaiters();
        return;
      }
      if (batchEntries.length > 1) {
        // Something in this batch can't be saved. Save the entries one at a
        // time so only the culprit is lost.
        queue = [...batchEntries, ...queue];
        isolate = batchEntries.length;
        updateStatus();
        void inLane(saveNext);
        return;
      }
      const [entry] = batchEntries;
      if (isolate > 0) isolate--;
      notify({ kind: 'error', text: `A change couldn't be saved and was dropped (${String((error as Error)?.message ?? error)}).` });
      if (entry.kind === 'cmd') entry.reject(error);
      updateStatus();
      // The view applied it optimistically — put the view back.
      await reread(entry.keys, true);
      if (queue.length) void inLane(saveNext);
      settleWaiters();
      return;
    }

    // ── Saved. Bring the view in line and tell the other tabs. ──
    inflight = null;
    if (isolate > 0) isolate -= batchEntries.length;
    if (status().blocked) {
      retryDelay = RETRY_MIN_MS;
      updateStatus({ blocked: false });
    }

    for (const n of drops) notify(n);
    if (misses.length) {
      notify({
        kind: 'dropped',
        text: `${misses.length} change${misses.length > 1 ? 's were' : ' was'} dropped: what they edited was removed in another tab.`,
      });
    }

    const changes: Change[] = [];
    batch(() => {
      for (const [key, value] of written) {
        if (key === 'index') continue;
        if (value === DELETE) {
          changes.push({ key, rev: (readRevs.get(key) ?? 0) + 1, deleted: true });
          applyFresh(key, undefined);
          continue;
        }
        const rec = value as { rev: number; epoch?: number };
        changes.push({ key, rev: rec.rev, ...(rec.epoch !== undefined ? { epoch: rec.epoch } : {}) });
        const consistent = !dirty.has(key) && readRevs.get(key) === knownRev.get(key) && (rec.epoch === undefined || rec.epoch === knownEpoch.get(key));
        if (consistent) {
          // The view already holds exactly this (plus anything queued since).
          knownRev.set(key, rec.rev);
          if (rec.epoch !== undefined) knownEpoch.set(key, rec.epoch);
        } else {
          applyFresh(key, rec);
        }
      }
      const idx = written.get('index');
      if (idx && idx !== DELETE) applyFresh('index', idx);
    });

    // A record the view still shows but the save found deleted or replaced
    // (its edits were dropped above) — re-read it so the view catches up.
    const unseen = [...dirty].filter((k) => !written.has(k));
    if (unseen.length) await reread(unseen, true);

    for (const [entry, res] of results) {
      if (res.ok) entry.resolve(res.value);
      else entry.reject(res.error);
    }

    if (changes.length) {
      try {
        opts.channel?.postMessage({ type: 'commit', from: tabId, changes } satisfies CommitMessage);
      } catch {}
    }
    updateStatus();
    if (queue.length) void inLane(saveNext);
    settleWaiters();
  }

  function scheduleRetry(): void {
    if (retryTimer) return;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      retryDelay = Math.min(RETRY_MAX_MS, retryDelay * 2);
      void inLane(saveNext);
    }, retryDelay);
  }

  // ─── Other tabs ───────────────────────────────────────────

  const stale = new Set<string>();

  function onMessage(e: { data: unknown }): void {
    const msg = e.data as CommitMessage | undefined;
    if (!msg || msg.type !== 'commit' || msg.from === tabId) return;
    for (const c of msg.changes) {
      const id = ctxId(c.key);
      const known = knownRev.get(c.key);
      if (c.deleted) {
        if (id && id in state.ctx) stale.add(c.key);
        continue;
      }
      if (known === undefined || c.rev > known || (c.epoch !== undefined && c.epoch !== knownEpoch.get(c.key))) {
        stale.add(c.key);
      }
    }
    stale.add('index');
    if (!(opts.isHidden?.() ?? false)) void inLane(catchUp);
  }

  async function catchUp(): Promise<void> {
    if (stale.size === 0) return;
    const keys = [...stale];
    stale.clear();
    await reread(keys);
  }

  async function checkFreshness(): Promise<void> {
    return inLane(async () => {
      const idx = (await backend.read(['index'])).get('index') as IndexRecord | undefined;
      if (idx) {
        if (!checkSchema(idx)) return;
        for (const id of Object.keys(idx.ctx)) {
          const key = `ctx:${id}`;
          const ent = idx.ctx[id];
          if (knownRev.get(key) !== ent.rev || knownEpoch.get(key) !== ent.epoch) stale.add(key);
        }
        for (const id of Object.keys(state.ctx)) if (!(id in idx.ctx)) stale.add(`ctx:${id}`);
        if ((knownRev.get('global') ?? 0) !== idx.globalRev) stale.add('global');
        stale.add('index');
      }
      await catchUp();
    });
  }

  if (opts.channel) opts.channel.onmessage = onMessage;
  backend.onVersionChange(() => goOutdated('The host tool was updated in another tab. Reload this tab to keep editing.'));

  return {
    view,
    status: statusView,
    ready,
    edit,
    command,
    flush() {
      return new Promise<boolean>((resolve) => {
        idleWaiters.push(resolve);
        if (!inflight && queue.length > 0) void inLane(saveNext);
        else void lane.then(settleWaiters);
      });
    },
    checkFreshness,
    readCommitted: (keys) => backend.read([...keys]),
    close() {
      closed = true;
      if (retryTimer) clearTimeout(retryTimer);
      try {
        opts.channel?.close();
      } catch {}
      backend.close();
    },
  };
}

// ─── Built-in commands: a context's whole life ───────────────

function builtinCommands<C extends CtxRecordBase, G extends GlobalRecordBase>(): Record<string, CommandFn<C, G>> {
  return {
    /** Add a new context record (a fresh epoch; position = end unless `after`). */
    $create(cx, args: { record: C; after?: string | null }) {
      const rec = args.record;
      if (cx.root.ctx[rec.id]) throw new Conflict('A context with that id already exists.');
      rec.epoch = cx.nextEpoch();
      rec.rev = 0;
      rec.schema = SCHEMA;
      cx.root.ctx[rec.id] = rec;
      const order = cx.root.index.order.filter((id) => id !== rec.id);
      if (args.after === undefined) order.push(rec.id);
      else if (args.after === null) order.unshift(rec.id);
      else {
        const at = order.indexOf(args.after);
        order.splice(at < 0 ? order.length : at + 1, 0, rec.id);
      }
      cx.root.index.order = order;
      return rec.id;
    },
    /** Delete a context. Already gone = nothing to do. */
    $delete(cx, args: { id: string }) {
      delete cx.root.ctx[args.id];
      return true;
    },
    /**
     * Replace a context wholesale (cloud restore, undo). A new epoch: every tab
     * drops its unsaved edits to the old one rather than replaying them onto
     * the restored copy.
     */
    $replace(cx, args: { record: C }) {
      const rec = args.record;
      rec.epoch = cx.nextEpoch();
      rec.rev = 0;
      rec.schema = SCHEMA;
      cx.root.ctx[rec.id] = rec;
      if (!cx.root.index.order.includes(rec.id)) cx.root.index.order.push(rec.id);
      return rec.id;
    },
  };
}
