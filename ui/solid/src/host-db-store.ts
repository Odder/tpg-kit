import type { CtxRecordBase, DbRoot, DbStatus, GlobalRecordBase, HostDb, Op, Seg, Sel } from '@tpg-kit/host-db';
import { type Accessor, createSignal, createStore, reconcile, runWithOwner, snapshot } from 'solid-js';

/**
 * The host database (@tpg-kit/host-db) as Solid state, the shape the host tool reads, over the
 * framework-free engine.
 *
 * - `state` is the engine's `view` as a Solid store: read-only, fine-grained. A computation
 *   reading `state.ctx.c1.config.season` runs when that value changes, and only then.
 * - `status` is the engine's `status` as a signal.
 * - `edit` and `command` take a plain `snapshot` of Solid store proxies before the engine sees them
 *   (it takes plain data only). Everything else is the engine's own method. `engine` is the engine itself.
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

/** What Solid's store wraps: plain objects and arrays. Anything else is a value. */
const isWrappable = (v: unknown): v is Node => {
  if (v === null || typeof v !== 'object') return false;
  if (Array.isArray(v)) return true;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};
const isObject = (v: unknown): v is Node => isWrappable(v) && !Array.isArray(v);
const record = (v: object): Node => v as Node;

/**
 * A copy the store may own. Solid's store never writes into an object it's given, but it knows a
 * node by the object it came from: one object held in two places would be one node, and a change
 * to either place would show in both. A copy per place it's taken in keeps every place its own.
 */
const own = <T>(v: T): T => (v !== null && typeof v === 'object' ? structuredClone(v) : v);

/**
 * Brings the store's node at `node[key]` from the snapshot value `prev` to `next`, touching only
 * what changed. `node` is the setter's draft of the parent. The store holds a copy of `prev` (by induction),
 * so a subtree whose identity didn't change is skipped: the engine copies on write, so an untouched
 * record, or an untouched part of one, keeps its identity. Where something changed:
 *   - two plain objects with the same `id` (or none): each key, recursively; keys `next` lacks
 *     are deleted;
 *   - two arrays of the same length whose elements pair up (identical, both values, both arrays,
 *     or objects with the same `id`): each element, recursively;
 *   - two arrays otherwise: Solid's `reconcile`, keyed by `id`, which moves keyed elements;
 *   - anything else (a value, a new node, a different `id`, an object turned array, an array
 *     with an `undefined` element, or one that would go to `reconcile` with one inside):
 *     replaced.
 */
function sync(node: Node, key: Key, prev: unknown, next: unknown): void {
  if (prev === next) return;
  if (isObject(prev) && isObject(next) && prev.id === next.id) {
    const child = node[key] as Node;
    for (const k of Object.keys(next)) sync(child, k, prev[k], next[k]);
    for (const k of Object.keys(prev)) if (!(k in next)) delete child[k];
    return;
  }
  if (Array.isArray(prev) && Array.isArray(next)) {
    if (!hasGap(next) && prev.length === next.length && prev.every((p, i) => pairs(p, next[i]))) {
      const child = node[key] as Node;
      for (let i = 0; i < next.length; i++) sync(child, i, prev[i], next[i]);
      return;
    }
    if (!anyGap(next)) {
      reconcile(own(next), 'id')(node[key]);
      return;
    }
  }
  node[key] = own(next);
}

/**
 * An array with an `undefined` element (or a hole). Such an array is replaced whole, as the
 * snapshot has it, and so is an array that would go to `reconcile` with one anywhere inside:
 * a keyed diff has no place to keep a hole.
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
const plainSel = (sel: Sel): Sel => ({ ...snapshot(sel) });
const plainSeg = (seg: Seg): Seg => (typeof seg === 'object' && seg !== null ? plainSel(seg) : seg);

/**
 * An op the engine can take: no Solid store proxy anywhere in it. `value` is a plain snapshot (the
 * engine copies it at once); the path's selectors, `match` and `after` are copied as they are
 * now, because the engine keeps them and replays the edit later.
 */
function plainOp(op: Op): Op {
  const out: Record<string, unknown> = { ...op, path: op.path.map(plainSeg) };
  if ('value' in op) out.value = snapshot(op.value);
  if ('match' in op) out.match = plainSel(op.match);
  if ('after' in op && op.after) out.after = plainSel(op.after);
  return out as Op;
}

/**
 * The host database `engine` as a Solid store and signal (see `HostDbStore`).
 *
 * - **One store write per engine publish.** A computation reading the store runs once per applied
 *   batch (an `edit`, a re-read, a save's aftermath), never on a half-applied one. It runs at
 *   Solid's next flush, as after any write, so several publishes in one task reach it as one.
 * - **Only what changed is written.** A record whose snapshot identity didn't change isn't
 *   touched, so nothing that reads only it runs. Inside a changed record the walk goes down by
 *   identity too (`sync`), so an edit costs what it changed, not the record's size.
 * - **The store owns its copy.** It starts from a `structuredClone` of the view, and every node
 *   it takes in is a `structuredClone` of the snapshot's (see `own`). So it never holds an engine
 *   snapshot's object, and an object the engine has in two places is two nodes here.
 * - **Plain data in.** `edit` and `command` take a `snapshot` of Solid proxies first: the engine
 *   refuses a proxy as "not plain data".
 *
 * Make it once per engine, outside any reactive owner or inside one: it creates no computation.
 * A computation that edits from inside a publish is fine; the engine's Readables deliver the
 * newer snapshot after the current one, never re-entrantly. The store and the status signal are
 * this adapter's own state, so the engine may publish while a scope is running.
 */
export function createHostDbStore<C extends CtxRecordBase, G extends GlobalRecordBase>(engine: HostDb<C, G>): HostDbStore<C, G> {
  let prev = engine.view.get();
  const [state, setState] = createStore<DbRoot<C, G>>(own(prev));
  const stopView = engine.view.subscribe((next) => {
    // The roots as plain records, to walk them by key.
    const from = record(prev);
    const to = record(next);
    // With no owner: the engine may publish while a scope is running (an edit made from one), and
    // this is the adapter taking the engine's state in, not that scope writing app state.
    runWithOwner(null, () =>
      setState((draft) => {
        const root = record(draft);
        for (const k of Object.keys(to)) sync(root, k, from[k], to[k]);
        for (const k of Object.keys(from)) if (!(k in to)) delete root[k];
      }),
    );
    // Only once it's in: if a write threw, the next publish is compared with what the store
    // last took in full, and puts the rest in.
    prev = next;
  });

  const [status, setStatus] = createSignal<DbStatus>(engine.status.get(), { ownedWrite: true });
  const stopStatus = engine.status.subscribe((s) => setStatus(() => s));

  return {
    engine,
    state,
    status,
    ready: engine.ready,
    edit: (ops, opts) => engine.edit(ops.map(plainOp), opts),
    command: (name, args, keys) => engine.command(name, snapshot(args), keys),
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
