// biome-ignore-all lint/suspicious/noExplicitAny: setIn and the live proxy walk paths through records of any shape
/**
 * The tab's view of the host database, framework-free.
 *
 * db.ts is written in the terms of Solid's store. This module has the same CALL SHAPES for the
 * part of Solid that db.ts uses (`createStore`, `produce`, `reconcile`, `unwrap`, `batch`,
 * `createSignal`), with no Solid in it. Nothing else is Solid-like: there is no tracking and
 * no proxy in the result. The view is a chain of immutable snapshots behind a `Readable`
 * (@tpg-kit/base), which any framework can follow (@tpg-kit/solid turns it into a store).
 *
 *   - Every write copies on write. `reconcile(v)` at a path copies the nodes above the path and
 *     puts `v` there, by reference. `produce(fn)` runs `fn` on a draft: a proxy that copies a node
 *     the first time it is written. When `fn` returns, the copied nodes replace the old ones.
 *     A published snapshot is never written to again, and a subtree nobody wrote to keeps its
 *     object identity, so an adapter can find what changed by comparing identities.
 *   - Like Solid's `produce`, what `fn` wrote before it threw stays written, and the error is
 *     rethrown after the new snapshot is in place. A draft that wrote nothing changes nothing.
 *   - Unlike Solid's browser build, assigning `undefined` keeps the key with the value
 *     `undefined` (as Solid's server build and plain objects do). `reconcile(undefined)` at a
 *     path deletes the key, as Solid does.
 *   - `batch(fn)`: the stores and signals written inside publish once, when the outermost batch
 *     ends, in the order they were first written. Outside a batch, every write publishes at once.
 *     Reads (`get()`, the live root, a signal's getter) return the newest value, inside a batch too.
 *   - createStore returns `[root, setState, readable]`. `root` is a live, read-only view: `root.ctx`
 *     is the newest snapshot's `ctx` at the moment it is read. createSignal returns
 *     `[get, set, readable]`.
 *   - `unwrap` is the identity: what goes into the database must already be plain data (a Solid
 *     adapter unwraps its proxies before calling `edit` or `command`).
 */
import { createReadable, type Readable } from '@tpg-kit/base';

// ─── Batches ────────────────────────────────────────────────

let depth = 0;
/** What to publish when the outermost batch ends, in the order it was first written. */
const pending = new Set<() => void>();

/** Run every pending publish; a publish that throws doesn't stop the others. */
function flushPending(): void {
  let failed: { error: unknown } | undefined;
  while (pending.size > 0) {
    const [publish] = pending;
    pending.delete(publish);
    try {
      publish();
    } catch (error) {
      failed ??= { error };
    }
  }
  if (failed) throw failed.error;
}

export function batch<T>(fn: () => T): T {
  depth++;
  try {
    return fn();
  } finally {
    if (--depth === 0) flushPending();
  }
}

function schedule(publish: () => void): void {
  if (depth > 0) pending.add(publish);
  else publish();
}

// ─── Signals ────────────────────────────────────────────────

export function createSignal<T>(initial: T): [() => T, (value: T | ((prev: T) => T)) => T, Readable<T>] {
  let value = initial;
  const readable = createReadable(initial);
  const publish = () => readable.set(value);
  const get = () => value;
  const set = (next: T | ((prev: T) => T)): T => {
    value = typeof next === 'function' ? (next as (prev: T) => T)(value) : next;
    schedule(publish);
    return value;
  };
  return [get, set, { get, subscribe: readable.subscribe }];
}

export const unwrap = <T>(value: T): T => value;

// ─── Stores ─────────────────────────────────────────────────

const RECONCILE = Symbol('reconcile');
const PRODUCE = Symbol('produce');

/** `reconcile(value)`: put `value` at the path. */
export interface Reconcile<T> {
  readonly [RECONCILE]: T;
}
/** `produce(fn)`: let `fn` write to a draft of the node at the path. */
export interface Produce<T> {
  readonly [PRODUCE]: (draft: T) => void;
}
/** What `setState` applies at a path. `T` is the node's type. */
export type Updater<T> = Reconcile<T> | Produce<T>;
export const reconcile = <T>(value: T): Reconcile<T> => ({ [RECONCILE]: value });
export const produce = <T>(fn: (draft: T) => void): Produce<T> => ({ [PRODUCE]: fn });

/** The call shapes db.ts uses: at the root, one key down, two keys down. */
export interface SetStore<T> {
  (updater: Updater<T>): void;
  <K1 extends keyof T>(k1: K1, updater: Updater<T[K1]>): void;
  <K1 extends keyof T, K2 extends keyof T[K1]>(k1: K1, k2: K2, updater: Updater<T[K1][K2]>): void;
}

/** A copy of `node` with `value` at `path`; `undefined` deletes the last key. */
function setIn(node: any, path: readonly PropertyKey[], value: unknown): any {
  if (path.length === 0) return value;
  const [head, ...rest] = path;
  const copy = Array.isArray(node) ? node.slice() : { ...node };
  const next = setIn(node?.[head as any], rest, value);
  if (next === undefined && rest.length === 0) delete copy[head as any];
  else copy[head as any] = next;
  return copy;
}

const readOnly = (): never => {
  throw new Error('the view is read-only: change it through setState');
};

export function createStore<T extends object>(initial: T): [T, SetStore<T>, Readable<T>] {
  let root = initial;
  const readable = createReadable(initial);
  const publish = () => readable.set(root);
  const live = new Proxy({} as T, {
    get: (_target, key) => (root as any)[key],
    has: (_target, key) => key in root,
    ownKeys: () => Reflect.ownKeys(root),
    getOwnPropertyDescriptor: (_target, key) => {
      const d = Reflect.getOwnPropertyDescriptor(root, key);
      return d && { ...d, configurable: true };
    },
    set: readOnly,
    deleteProperty: readOnly,
    defineProperty: readOnly,
  });
  function setState(...args: unknown[]): void {
    const updater = args.pop() as Updater<unknown>;
    const path = args as PropertyKey[];
    let next: T;
    let failed: { error: unknown } | undefined;
    if (RECONCILE in updater) next = setIn(root, path, updater[RECONCILE]);
    else {
      let node: any = root;
      for (const key of path) node = node?.[key as any];
      const [produced, error] = produceDraft(node, updater[PRODUCE]);
      failed = error;
      next = produced === node ? root : setIn(root, path, produced);
    }
    if (next !== root) {
      root = next;
      schedule(publish);
    }
    if (failed) throw failed.error;
  }
  return [live, setState as SetStore<T>, { get: () => root, subscribe: readable.subscribe }];
}

// ─── Drafts (copy on write) ─────────────────────────────────

const DRAFT = Symbol('draft');

interface DraftState {
  readonly base: any;
  /** A shallow copy of `base`, made when the draft first hands out a child or is written. */
  copy: any;
  /** Written to, itself or below: its copy replaces its base. */
  modified: boolean;
  readonly parent: DraftState | null;
}

const isPlain = (v: unknown): v is object =>
  v !== null && typeof v === 'object' && (Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
const draftOf = (v: unknown): DraftState | undefined => (v !== null && typeof v === 'object' ? (v as { [DRAFT]?: DraftState })[DRAFT] : undefined);
const latest = (st: DraftState): any => st.copy ?? st.base;
const hasOwn = (o: object, key: PropertyKey): boolean => Object.hasOwn(o, key);

function prepareCopy(st: DraftState): void {
  if (!st.copy) st.copy = Array.isArray(st.base) ? st.base.slice() : { ...st.base };
}

function markChanged(st: DraftState): void {
  for (let s: DraftState | null = st; s && !s.modified; s = s.parent) {
    s.modified = true;
    prepareCopy(s);
  }
}

function createDraft(base: any, parent: DraftState | null): any {
  const st: DraftState = { base, copy: null, modified: false, parent };
  // An array target, so Array.isArray(draft) holds; its non-configurable `length` is reported as such.
  return new Proxy(Array.isArray(base) ? [] : {}, {
    get(_target, key) {
      if (key === DRAFT) return st;
      const source = latest(st);
      const value = source[key];
      if (!hasOwn(source, key) || !isPlain(value) || draftOf(value)) return value;
      // A node of the base, reached for the first time: hand out its draft, kept in the copy.
      if (value === st.base[key]) {
        prepareCopy(st);
        st.copy[key] = createDraft(value, st);
        return st.copy[key];
      }
      return value; // assigned in this draft: already its own
    },
    set(_target, key, value) {
      const source = latest(st);
      const current = source[key];
      const currentDraft = draftOf(current);
      if (hasOwn(source, key) && (Object.is(current, value) || (currentDraft !== undefined && currentDraft.base === value))) {
        return true;
      }
      markChanged(st);
      st.copy[key] = value;
      return true;
    },
    deleteProperty(_target, key) {
      if (hasOwn(latest(st), key)) {
        markChanged(st);
        delete st.copy[key];
      }
      return true;
    },
    has: (_target, key) => key in latest(st),
    ownKeys: () => Reflect.ownKeys(latest(st)),
    getOwnPropertyDescriptor(_target, key) {
      const owner = latest(st);
      const d = Reflect.getOwnPropertyDescriptor(owner, key);
      if (!d) return d;
      return {
        writable: true,
        configurable: !Array.isArray(owner) || key !== 'length',
        enumerable: d.enumerable,
        value: owner[key],
      };
    },
    defineProperty: () => {
      throw new Error('defineProperty on a draft');
    },
    setPrototypeOf: () => {
      throw new Error('setPrototypeOf on a draft');
    },
  });
}

/** A draft's final value: its base if nothing was written, else its copy with every draft in it finished. */
function finish(st: DraftState): any {
  if (!st.modified) return st.base;
  const copy = st.copy;
  const seen = new WeakSet<object>();
  for (const key of Object.keys(copy)) {
    const v = copy[key];
    const inner = draftOf(v);
    if (inner) copy[key] = finish(inner);
    else if (isPlain(v) && v !== st.base[key]) finishAssigned(v, seen);
  }
  return copy;
}

/** A value assigned in the draft may hold drafts (a moved element, a spread): finish them in place. */
function finishAssigned(v: any, seen: WeakSet<object>): void {
  if (seen.has(v)) return;
  seen.add(v);
  for (const key of Object.keys(v)) {
    const x = v[key];
    const inner = draftOf(x);
    if (inner) v[key] = finish(inner);
    else if (isPlain(x)) finishAssigned(x, seen);
  }
}

function produceDraft<T>(base: T, fn: (draft: T) => void): [T, { error: unknown } | undefined] {
  if (!isPlain(base)) return [base, undefined]; // like Solid: nothing to draft, fn isn't called
  const draft = createDraft(base, null);
  let failed: { error: unknown } | undefined;
  try {
    fn(draft);
  } catch (error) {
    failed = { error };
  }
  return [finish(draft[DRAFT]), failed];
}
