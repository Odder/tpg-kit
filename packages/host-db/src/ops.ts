/**
 * The edit vocabulary of the host database.
 *
 * Every change to a stored record is one of these small, plain-data operations,
 * addressed by PATH. A path walks from the database root through object keys
 * and, inside arrays, SELECTORS — `{ id: 'r5' }` means "the element whose id is
 * r5". An array is never addressed by position: positions shift when another
 * tab inserts or removes, ids don't. That is what makes an edit safe to replay
 * on a newer copy of the record than the one it was made against.
 *
 *   ['ctx', 'c1', 'config', 'rounds', { id: 'r5' }, 'snapshot', 'targets']
 *
 * The same `applyOp` runs on the tab's live view (through Solid's `produce`)
 * and on the record read inside the commit transaction, so the two can't
 * disagree. Setting `undefined` always DELETES the key — never stores an
 * undefined — on both, because the context YAML (the backup hash) would
 * otherwise print it as `null` on one side only.
 */

/** Matches the array element whose fields equal every entry. */
export type Sel = Readonly<Record<string, string | number | boolean>>;
export type Seg = string | Sel;
export type Path = readonly Seg[];

export type Op =
  /** Put `value` at `path` (an object key, or the element a selector names). `undefined` deletes. */
  | { op: 'set'; path: Path; value: unknown }
  /** Shallow-merge into the object at `path`; `undefined` values delete their key. */
  | { op: 'patch'; path: Path; value: Readonly<Record<string, unknown>> }
  /** Insert into the array at `path`: after the element `after` names, at the start for `null`, else at the end. */
  | { op: 'insert'; path: Path; value: unknown; after?: Sel | null }
  /** Replace the element matching `match` in the array at `path`, or append it. */
  | { op: 'upsert'; path: Path; match: Sel; value: unknown }
  /** Append to the array at `path` only if no element matches `match` (first writer wins). */
  | { op: 'ensure'; path: Path; match: Sel; value: unknown }
  /** Remove the element the final selector of `path` names. Already gone = nothing to do. */
  | { op: 'remove'; path: Path }
  /** Move the element the final selector names to just after `after` (null = to the start). */
  | { op: 'move'; path: Path; after: Sel | null }
  /** Add a primitive to the array at `path` unless it's already there. */
  | { op: 'addValue'; path: Path; value: string | number }
  /** Remove every copy of a primitive from the array at `path`. */
  | { op: 'removeValue'; path: Path; value: string | number };

/** An op whose target no longer exists (a deleted context, a removed round…). */
export class OpMiss extends Error {
  constructor(
    readonly path: Path,
    reason: string,
  ) {
    super(`${reason}: ${formatPath(path)}`);
    this.name = 'OpMiss';
  }
}

export const isSel = (seg: Seg): seg is Sel => typeof seg === 'object' && seg !== null;

export function formatPath(path: Path): string {
  return path
    .map((s) =>
      isSel(s)
        ? `[${Object.entries(s)
            .map(([k, v]) => `${k}=${v}`)
            .join(',')}]`
        : s,
    )
    .join('.');
}

/** The record a path lives in: `ctx:<id>` for contexts, else its root key. */
export function recordKeyOf(path: Path): string {
  const head = path[0];
  if (head === 'ctx') {
    const id = path[1];
    if (typeof id !== 'string') throw new OpMiss(path, 'context path without an id');
    return `ctx:${id}`;
  }
  if (typeof head !== 'string') throw new OpMiss(path, 'path must start at a record');
  return head;
}

/** How many leading segments name the record itself (never auto-created). */
const recordDepth = (path: Path): number => (path[0] === 'ctx' ? 2 : 1);

function matches(el: unknown, sel: Sel): boolean {
  if (!el || typeof el !== 'object') return false;
  for (const k in sel) if ((el as Record<string, unknown>)[k] !== sel[k]) return false;
  return true;
}

function findIndex(arr: unknown[], sel: Sel): number {
  for (let i = 0; i < arr.length; i++) if (matches(arr[i], sel)) return i;
  return -1;
}

/**
 * Walk to the container holding the path's last segment. Missing plain objects
 * BELOW the record are created on the way (`pings.overrides` on a context that
 * never had pings); the record itself, and anything a selector names, must
 * already exist.
 */
function walkToParent(root: unknown, path: Path): unknown {
  let node: any = root;
  const depth = recordDepth(path);
  for (let i = 0; i < path.length - 1; i++) {
    const seg = path[i];
    if (isSel(seg)) {
      if (!Array.isArray(node)) throw new OpMiss(path, 'selector on a non-array');
      const at = findIndex(node, seg);
      if (at < 0) throw new OpMiss(path, 'no element matches');
      node = node[at];
      continue;
    }
    let next = node?.[seg];
    if (next === undefined || next === null) {
      if (i < depth || node === undefined || node === null || typeof node !== 'object') {
        throw new OpMiss(path, i < depth ? 'record does not exist' : 'missing parent');
      }
      // Auto-create an intermediate object (Solid's produce wraps it).
      node[seg] = {};
      next = node[seg];
    }
    node = next;
  }
  return node;
}

function arrayAt(root: unknown, path: Path): unknown[] {
  const parent: any = walkToParent(root, path);
  const last = path[path.length - 1];
  if (isSel(last)) throw new OpMiss(path, 'expected an array, got a selector');
  let arr = parent[last];
  if (arr === undefined) {
    parent[last] = [];
    arr = parent[last];
  }
  if (!Array.isArray(arr)) throw new OpMiss(path, 'not an array');
  return arr;
}

function setKey(obj: any, key: string, value: unknown): void {
  if (value === undefined) delete obj[key];
  else obj[key] = value;
}

/**
 * Apply one op to `root` in place. Throws `OpMiss` when its target is gone;
 * the caller decides whether that's a dropped edit (and says so) or a bug.
 */
export function applyOp(root: unknown, op: Op): void {
  const { path } = op;
  if (path.length <= recordDepth(path)) throw new OpMiss(path, 'cannot replace a whole record with an op');
  switch (op.op) {
    case 'set': {
      const parent: any = walkToParent(root, path);
      const last = path[path.length - 1];
      if (isSel(last)) {
        if (!Array.isArray(parent)) throw new OpMiss(path, 'selector on a non-array');
        const at = findIndex(parent, last);
        if (at < 0) throw new OpMiss(path, 'no element matches');
        if (op.value === undefined) parent.splice(at, 1);
        else parent[at] = op.value;
      } else {
        if (typeof parent !== 'object' || parent === null) throw new OpMiss(path, 'missing parent');
        setKey(parent, last, op.value);
      }
      return;
    }
    case 'patch': {
      const parent: any = walkToParent(root, path);
      const last = path[path.length - 1];
      let target: any;
      if (isSel(last)) {
        if (!Array.isArray(parent)) throw new OpMiss(path, 'selector on a non-array');
        const at = findIndex(parent, last);
        if (at < 0) throw new OpMiss(path, 'no element matches');
        target = parent[at];
      } else {
        target = parent[last];
        if (target === undefined || target === null) {
          parent[last] = {};
          target = parent[last];
        }
      }
      if (typeof target !== 'object' || Array.isArray(target)) throw new OpMiss(path, 'not an object');
      for (const k of Object.keys(op.value)) setKey(target, k, op.value[k]);
      return;
    }
    case 'insert': {
      const arr = arrayAt(root, path);
      // Idempotent for elements with an id: inserting one that's already there
      // (an edit replayed onto a copy that already has it) changes nothing.
      const id = (op.value as { id?: unknown } | null)?.id;
      if (typeof id === 'string' && findIndex(arr, { id }) >= 0) return;
      if (op.after === undefined) {
        arr.push(op.value);
        return;
      }
      if (op.after === null) {
        arr.splice(0, 0, op.value);
        return;
      }
      const at = findIndex(arr, op.after);
      // The anchor went away (another tab removed it): append rather than lose the insert.
      arr.splice(at < 0 ? arr.length : at + 1, 0, op.value);
      return;
    }
    case 'upsert': {
      const arr = arrayAt(root, path);
      const at = findIndex(arr, op.match);
      if (at < 0) arr.push(op.value);
      else arr[at] = op.value;
      return;
    }
    case 'ensure': {
      const arr = arrayAt(root, path);
      if (findIndex(arr, op.match) < 0) arr.push(op.value);
      return;
    }
    case 'remove': {
      const last = path[path.length - 1];
      if (!isSel(last)) throw new OpMiss(path, 'remove needs a selector');
      let parent: any;
      try {
        parent = walkToParent(root, path);
      } catch (e) {
        // Removing from something that's already gone is already done — but a
        // missing RECORD is still a miss (the edit is about a deleted context).
        if (e instanceof OpMiss && e.message.startsWith('record does not exist')) throw e;
        return;
      }
      if (!Array.isArray(parent)) return;
      for (let at = findIndex(parent, last); at >= 0; at = findIndex(parent, last)) parent.splice(at, 1);
      return;
    }
    case 'move': {
      const parent: any = walkToParent(root, path);
      const last = path[path.length - 1];
      if (!isSel(last) || !Array.isArray(parent)) throw new OpMiss(path, 'move needs a selector into an array');
      const from = findIndex(parent, last);
      if (from < 0) throw new OpMiss(path, 'no element matches');
      const [item] = parent.splice(from, 1);
      if (op.after === null) {
        parent.splice(0, 0, item);
        return;
      }
      const at = findIndex(parent, op.after);
      parent.splice(at < 0 ? parent.length : at + 1, 0, item);
      return;
    }
    case 'addValue': {
      const arr = arrayAt(root, path);
      if (!arr.includes(op.value)) arr.push(op.value);
      return;
    }
    case 'removeValue': {
      const arr = arrayAt(root, path);
      for (let at = arr.indexOf(op.value); at >= 0; at = arr.indexOf(op.value)) arr.splice(at, 1);
      return;
    }
  }
}

// ─── Builders (what call sites write) ───────────────────────

export const set = (path: Path, value: unknown): Op => ({ op: 'set', path, value });
export const unset = (path: Path): Op => ({ op: 'set', path, value: undefined });
export const patch = (path: Path, value: Record<string, unknown>): Op => ({ op: 'patch', path, value });
export const insert = (path: Path, value: unknown, after?: Sel | null): Op =>
  after === undefined ? { op: 'insert', path, value } : { op: 'insert', path, value, after };
export const upsert = (path: Path, match: Sel, value: unknown): Op => ({ op: 'upsert', path, match, value });
export const ensure = (path: Path, match: Sel, value: unknown): Op => ({ op: 'ensure', path, match, value });
export const remove = (path: Path): Op => ({ op: 'remove', path });
export const move = (path: Path, after: Sel | null): Op => ({ op: 'move', path, after });
export const addValue = (path: Path, value: string | number): Op => ({ op: 'addValue', path, value });
export const removeValue = (path: Path, value: string | number): Op => ({ op: 'removeValue', path, value });

// ─── Turning "the whole new array" into edits ───────────────

/**
 * The edits that turn `prev` into `next` for an array of objects with ids:
 * removals, element replacements (only for elements that actually changed —
 * by reference or by value), inserts after their predecessor, and moves when
 * the order of surviving elements changed.
 *
 * This is how code that computes a whole new list ("the teams after grouping")
 * still saves only WHAT changed: another tab's edit to a different team
 * survives, where writing the whole array back would erase it.
 */
export function diffById<T extends { id: string }>(path: Path, prev: readonly T[], next: readonly T[]): Op[] {
  const ops: Op[] = [];
  const prevById = new Map(prev.map((x) => [x.id, x]));
  const nextIds = new Set(next.map((x) => x.id));
  for (const p of prev) if (!nextIds.has(p.id)) ops.push(remove([...path, { id: p.id }]));

  // Surviving elements in their old order, to detect moves.
  const survivorsPrev = prev.filter((p) => nextIds.has(p.id)).map((p) => p.id);
  const survivorsNext = next.filter((n) => prevById.has(n.id)).map((n) => n.id);
  const reordered = survivorsPrev.some((id, i) => survivorsNext[i] !== id);

  let before: string | null = null;
  for (const n of next) {
    const old = prevById.get(n.id);
    if (!old) {
      ops.push(insert(path, n, before === null ? null : { id: before }));
    } else {
      if (old !== n && !sameValue(old, n)) ops.push(set([...path, { id: n.id }], n));
      if (reordered) ops.push(move([...path, { id: n.id }], before === null ? null : { id: before }));
    }
    before = n.id;
  }
  return ops;
}

/** Order-insensitive edits for an array used as a set of primitives. */
export function diffValues(path: Path, prev: readonly (string | number)[], next: readonly (string | number)[]): Op[] {
  const ops: Op[] = [];
  const nextSet = new Set(next);
  const prevSet = new Set(prev);
  for (const v of prevSet) if (!nextSet.has(v)) ops.push(removeValue(path, v));
  for (const v of nextSet) if (!prevSet.has(v)) ops.push(addValue(path, v));
  return ops;
}

/** Deep equality for plain JSON-shaped data. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const bb = b as unknown[];
    if (a.length !== bb.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameValue(a[i], bb[i])) return false;
    return true;
  }
  const ak = Object.keys(a as object).filter((k) => (a as any)[k] !== undefined);
  const bk = Object.keys(b as object).filter((k) => (b as any)[k] !== undefined);
  if (ak.length !== bk.length) return false;
  for (const k of ak) if (!sameValue((a as any)[k], (b as any)[k])) return false;
  return true;
}
