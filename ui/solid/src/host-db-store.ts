import type { CtxRecordBase, DbRoot, DbStatus, GlobalRecordBase, HostDb, Op, Seg, Sel } from '@tpg-kit/host-db';
import { type Accessor, batch, createSignal } from 'solid-js';
import { createStore, produce, reconcile, unwrap } from 'solid-js/store';

/**
 * The host database (@tpg-kit/host-db) as Solid state, the shape the host tool reads, over the
 * framework-free engine.
 *
 * - `state` is the engine's `view` as a Solid store: read-only, fine-grained. A computation
 *   reading `state.ctx.c1.config.season` runs when that value changes, and only then.
 * - `status` is the engine's `status` as a signal.
 * - `edit` and `command` unwrap Solid store proxies before the engine sees them (it takes plain
 *   data only). Everything else is the engine's own method. `engine` is the engine itself.
 * - `close()` stops following the engine and closes it.
 */
export interface HostDbStore<C extends CtxRecordBase, G extends GlobalRecordBase> extends Omit<HostDb<C, G>, 'view' | 'status'> {
  /** The tab's view of every record, as a read-only Solid store. */
  readonly state: DbRoot<C, G>;
  readonly status: Accessor<DbStatus>;
  /** The engine underneath. */
  readonly engine: HostDb<C, G>;
}

type Key = string | number;
type Node = Record<Key, unknown>;
type Write = (path: readonly Key[], updater: unknown) => void;

/** What Solid's store wraps: plain objects and arrays. Anything else is a value. */
const isWrappable = (v: unknown): v is Node => {
  if (v === null || typeof v !== 'object') return false;
  if (Array.isArray(v)) return true;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};
const isObject = (v: unknown): v is Node => isWrappable(v) && !Array.isArray(v);

/** A copy the store may own: it never holds (and so never writes into) a snapshot's object. */
const own = <T>(v: T): T => (v !== null && typeof v === 'object' ? structuredClone(v) : v);

/**
 * Brings the store's node at `parent[key]` from the snapshot value `prev` to `next`, touching
 * only what changed. The store holds a copy of `prev` (by induction), so a subtree whose
 * identity didn't change is skipped: the engine copies on write, so an untouched record, or an
 * untouched part of one, keeps its identity. Where something changed, it writes `next` the
 * way Solid's `reconcile(next)` (keyed by `id`) would, from a copy:
 *   - two plain objects with the same `id` (or none): each key, recursively; keys `next` lacks
 *     are deleted;
 *   - two arrays of the same length whose elements pair up (identical, both values, both arrays,
 *     or objects with the same `id`): each element, recursively;
 *   - two arrays otherwise: Solid's `reconcile`, which moves keyed elements;
 *   - anything else (a value, a new node, a different `id`, an object turned array, an array
 *     with an `undefined` element, or one that would go to `reconcile` with one inside):
 *     replaced.
 */
function sync(write: Write, parent: readonly Key[], key: Key, prev: unknown, next: unknown): void {
  if (prev === next) return;
  const path = [...parent, key];
  if (isObject(prev) && isObject(next) && prev.id === next.id) {
    for (const k of Object.keys(next)) sync(write, path, k, prev[k], next[k]);
    for (const k of Object.keys(prev)) {
      if (!(k in next))
        write(
          path,
          produce((node: Node) => {
            delete node[k];
          }),
        );
    }
    return;
  }
  if (Array.isArray(prev) && Array.isArray(next)) {
    if (!hasGap(next) && prev.length === next.length && prev.every((p, i) => pairs(p, next[i]))) {
      for (let i = 0; i < next.length; i++) sync(write, path, i, prev[i], next[i]);
      return;
    }
    if (!anyGap(next)) {
      write(path, reconcile(own(next)));
      return;
    }
  }
  // Replaced: Solid's own assignment through a draft of the parent (a plain setState would
  // merge an object into the old one instead).
  const value = own(next);
  write(
    parent,
    produce((node: Node) => {
      node[key] = value;
    }),
  );
}

/**
 * An array with an `undefined` element (or a hole). Solid's store deletes an element it's given
 * `undefined` for, and its reconcile drops trailing ones (the store's array would be shorter than
 * the stored one). So such an array is replaced whole, as the snapshot has it, and so is an
 * array that would go to `reconcile` with one anywhere inside.
 */
function hasGap(a: readonly unknown[]): boolean {
  for (let i = 0; i < a.length; i++) if (a[i] === undefined) return true;
  return false;
}
function anyGap(v: unknown): boolean {
  if (!isWrappable(v)) return false;
  if (Array.isArray(v) && hasGap(v)) return true;
  for (const x of Object.values(v)) if (anyGap(x)) return true;
  return false;
}

/** Two array elements at the same position that reconcile would pair (keyed by `id`). */
function pairs(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!isWrappable(a) && !isWrappable(b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) return true;
  return isObject(a) && isObject(b) && a.id === b.id;
}

/** A plain copy of a selector, so a queued edit never reads a live store (or its raw object). */
const plainSel = (sel: Sel): Sel => ({ ...unwrap(sel) });
const plainSeg = (seg: Seg): Seg => (typeof seg === 'object' && seg !== null ? plainSel(seg) : seg);

/**
 * An op the engine can take: no Solid store proxy anywhere in it. `value` is unwrapped (the
 * engine copies it at once); the path's selectors, `match` and `after` are copied as they are
 * now, because the engine keeps them and replays the edit later.
 */
function plainOp(op: Op): Op {
  const out: Record<string, unknown> = { ...op, path: op.path.map(plainSeg) };
  if ('value' in op) out.value = unwrap(op.value);
  if ('match' in op) out.match = plainSel(op.match);
  if ('after' in op && op.after) out.after = plainSel(op.after);
  return out as Op;
}

/**
 * The host database `engine` as a Solid store and signal (see `HostDbStore`).
 *
 * - **One Solid `batch` per engine publish.** A computation reading the store runs once per
 *   applied batch (an `edit`, a re-read, a save's aftermath), never on a half-applied one.
 * - **Only what changed is reconciled.** A record whose snapshot identity didn't change isn't
 *   touched, so nothing that reads only it runs. Inside a changed record the walk goes down by
 *   identity too (`sync`), so an edit costs what it changed, not the record's size.
 * - **The store owns its copy.** It starts from a `structuredClone` of the view, and every node
 *   it takes in is a `structuredClone` of the snapshot's. Solid writes into the objects it holds
 *   (its reconcile, its bookkeeping), so it never holds an engine snapshot's.
 * - **Plain data in.** `edit` and `command` unwrap Solid proxies first: the engine refuses a
 *   proxy as "not plain data".
 *
 * Make it once per engine, outside any reactive owner or inside one: it creates no computation.
 * A computation that edits from inside a publish is fine; the engine's Readables deliver the
 * newer snapshot after the current one, never re-entrantly.
 */
export function createHostDbStore<C extends CtxRecordBase, G extends GlobalRecordBase>(engine: HostDb<C, G>): HostDbStore<C, G> {
  let prev = engine.view.get();
  const [state, setState] = createStore<DbRoot<C, G>>(own(prev));
  const write: Write = (path, updater) => (setState as (...args: unknown[]) => void)(...path, updater);
  const stopView = engine.view.subscribe((next) => {
    batch(() => {
      for (const k of Object.keys(next) as (keyof DbRoot<C, G> & string)[]) sync(write, [], k, prev[k], next[k]);
      for (const k of Object.keys(prev)) {
        if (!(k in next))
          write(
            [],
            produce((root: Node) => {
              delete root[k];
            }),
          );
      }
    });
    // Only once it's in: if a write threw, the next publish is compared with what the store
    // last took in full, and puts the rest in.
    prev = next;
  });

  const [status, setStatus] = createSignal<DbStatus>(engine.status.get());
  const stopStatus = engine.status.subscribe((s) => setStatus(() => s));

  return {
    engine,
    state,
    status,
    ready: engine.ready,
    edit: (ops, opts) => engine.edit(ops.map(plainOp), opts),
    command: (name, args, keys) => engine.command(name, unwrap(args), keys),
    flush: () => engine.flush(),
    checkFreshness: () => engine.checkFreshness(),
    readCommitted: (keys) => engine.readCommitted(keys),
    close() {
      stopView();
      stopStatus();
      engine.close();
    },
  };
}
