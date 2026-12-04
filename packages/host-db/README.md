# @tpg-kit/host-db

The host database: where the host tool keeps its competitions, safe with several tabs open on one
browser. A core package: it runs anywhere, with no DOM and no Node
([architecture.md § Package conventions](../../docs/architecture.md#package-conventions)).

- **Records.** One record per host context (`ctx:<id>`), plus `global` (the player registry and
  other shared lists) and `index` (the order, and each context's epoch and revision).
- **Edits** (`src/ops.ts`). Small plain-data operations (`set`, `unset`, `patch`, `insert`,
  `upsert`, `ensure`, `remove`, `move`, `addValue`, `removeValue`) addressed by path, with
  `{ id }` selectors inside arrays, never positions. `diffById` and `diffValues` turn "the whole
  new list" into edits. One `applyOp` runs on the tab's view and on the stored record.
- **Saving** (`src/db.ts`). `edit(ops)` changes the tab's view at once and queues the ops. The
  queue is saved as ONE readwrite transaction that applies the ops to the NEWEST records, so a
  tab never writes back a stale copy. A BroadcastChannel tells the other tabs what moved; a
  visible tab re-reads it and replays its own unsaved edits on top.
- **Commands.** Decisions (create, delete or replace a context, and the host's own: lock a round,
  start the next one…) run once inside the transaction, on the newest records. They may refuse
  with a `Conflict` ("changed in another tab").
- **Notices.** An edit whose target is gone (a deleted or restored context, a removed round) is
  dropped with a notice, never silently. An edit can also name what it needs as a whole,
  `edit(ops, { requires: [path] })`: if another tab took one of those away first (the host's
  round, locked), the whole edit is dropped with the notice, a removal and the writes beside it
  included, rather than the parts that still apply landing without the rest. What it requires
  must be in a record the edit writes (a save reads only those): one elsewhere is refused with an
  error. When storage is full the edits stay queued and are
  retried; any other failure drops that one change, with a notice.
- **Backends** (`src/backend.ts`). `openIdbBackend(factory)` (IndexedDB `tpg-host`, store
  `records`) and `memoryBackend()` (tests, and browsers without IndexedDB).

Entry point: `.` (`src/index.ts`).

```ts
import { CHANNEL_NAME, createHostDb, memoryBackend, openIdbBackend, set } from '@tpg-kit/host-db';

const backend = (await openIdbBackend(globalThis.indexedDB)) ?? memoryBackend();
const db = createHostDb<MyCtx, MyGlobal>({
  backend,
  channel: backend.kind === 'idb' ? new BroadcastChannel(CHANNEL_NAME) : null,
  defaultGlobal: () => ({ schema: 1, rev: 0, players: [] }),
  isHidden: () => document.hidden,
  onNotice: (n) => showNotice(n.text),
});
await db.ready;

const stop = db.view.subscribe((root) => render(root.ctx)); // one call per applied batch
db.edit([set(['ctx', 'c1', 'config', 'season'], 3)]); // in the view at once, saved soon after
await db.command('$delete', { id: 'c2' }, ['ctx:c2']); // runs once, on the newest record
```

## The view: `view` and `status`

`db.view` is a `Readable<DbRoot>` (@tpg-kit/base) and `db.status` a `Readable<DbStatus>`:

- **One publish per applied batch:** loading, each `edit()` (all its ops and `finalize`), each
  re-read, each save's aftermath. Subscribers are called synchronously when the batch ends, once,
  in subscription order; `subscribe` doesn't call back straight away. An edit that applies
  nothing (a selector miss, a context that's gone, data that isn't plain) publishes nothing.
- **Immutable snapshots.** A published snapshot is never written to again. Every write copies the
  nodes on its way (copy on write), so a record nobody changed keeps its object identity from one
  snapshot to the next. An adapter finds what changed by comparing identities.
- **Status** changes inside one batch reach subscribers as one publish, the last value. Outside a
  batch, each change publishes (a new object each time).
- `get()` is always the newest value. A subscriber that edits from inside its callback is called
  again afterwards with the newer snapshot, never re-entrantly (base's `Readable` rules).

`src/view-store.ts` is what makes this. db.ts was written against Solid's store, and view-store
has the same **call shapes** for the part db.ts uses (`createStore`, `produce`, `reconcile`,
`unwrap`, `batch`, `createSignal`), so db.ts reads as it would over Solid's store. It mimics those
call shapes only: there's no tracking and no proxy in what it publishes. The snapshots are plain
objects.

## What the view shows

The view shows what's stored:

- **`undefined`-valued keys are kept**, as Solid's server build and plain objects do (Solid's
  browser store deletes them). That happens when `finalize` assigns `undefined`, or when a stored
  record that has such a key is read. A caller that serializes `view.get()` itself sees them:
  `contextToYaml` (@tpg-kit/scoring) writes such a key as `null`.
- **Key order** is the order the record was stored with.
- **`undefined` array elements** are kept: the view's arrays are the stored ones.
- **-0 and 0**: the view has the stored sign.

And one point of timing: **a notice fired inside an edit sees the snapshot from before that
edit.** `onNotice` can fire while an `edit()` is being applied (an op on a context that no longer
exists). `view.get()` then returns the snapshot from before the edit, since the edit is published
when it's done. The host tool's `onNotice` doesn't read the view.

The equivalence tests compare views in a canonical form (keys sorted, `undefined`-valued keys left
out, which also reads -0 as 0).

### Rules for callers

- **Don't edit from inside `onNotice` or `finalize`.** An `edit()` made there while another
  `edit()` is being applied is stored, but the view loses it until the next re-read of that
  record.
- **Records must be trees.** A structured clone keeps shared sub-objects, so a record with one
  object at two paths stays that way. A write through one path then shows in the stored record
  at both, but in the view only at the path written.

Any export or hash that must agree with the backup (the Contexts and Leaderboard YAML
exports, `boardContentHash`) is built from committed records (`flush()`, then `readCommitted`),
never from `view`.

## What the app passes in

- **`backend`.** `openIdbBackend(factory)` takes the platform's IndexedDB: in a browser,
  `openIdbBackend(globalThis.indexedDB)`. It resolves to null when the factory is undefined or
  the database won't open; fall back to `memoryBackend()`.
- **`channel`.** Anything with `postMessage`, `onmessage` and `close`: a `BroadcastChannel`
  named `CHANNEL_NAME` in a browser (DOM and Node channels both fit `ChannelLike`), or null.
- **`isHidden`** (`() => document.hidden`), and the host's `commands`, `finalize`,
  `defaultGlobal`, `onNotice` and `onContextDeleted`.

Data continuity: the database name (`DB_NAME`, `tpg-host`), its store (`STORE`, `records`) and
version (1), `CHANNEL_NAME` (`tpg-host`) and `SCHEMA` (1) are the ones the site's stored records
use. Don't change them.

**The Solid adapter (@tpg-kit/solid)** turns `view` and `status` into a store and a signal.
It runs one Solid `batch` per publish, reconciles only the records whose identity changed (into
its own copy, so it never writes into a snapshot), and unwraps its store proxies before calling
`edit` or `command`: the engine takes plain data only.
