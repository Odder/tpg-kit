# @tpg-kit/solid

The Solid bindings, the lowest `ui/` package ([architecture.md § UI packages](../../docs/architecture.md#ui-packages)):
it may import the framework-free packages and Solid, and no other `ui/` package. It turns the
packages' framework-free state into Solid state, so every Solid package above it has one seam (and
a React fork knows what to write instead).

- `fromReadable(r)`: a `Readable` (@tpg-kit/base) as a Solid accessor. It subscribes on first use;
  made inside a reactive owner, it unsubscribes when that owner is cleaned up (after that it
  reads `r.get()` untracked); made outside one (at the top of a module), it never unsubscribes,
  like a module-level signal. Equality is the Readable's own, `Object.is`. The full rules are in
  the comment in `src/from-readable.ts`.
- `createHostDbStore(engine)`: the host database (@tpg-kit/host-db) as a Solid store and a
  signal, in the shape the host tool reads (below).
- `appMemo(fn, …)`: `createMemo` for derived state at the top of a module, living as long as the
  app, in a root of its own (no "never be disposed" warning).
- `cell(initial)`: a value kept twice, `[read, set, now]`. `read` is a signal, for what renders the
  value; `now` is the same value plainly, current as soon as it's set, for the functions of the
  store or the page that owns it, which write and then read back (a signal shows a write at the
  next flush: [docs/solid.md](../../docs/solid.md#a-write-shows-at-the-next-flush)). A view never
  reads the plain side: nothing tracks it, so the view wouldn't follow. `{ equals: false }` tells
  the views about every write. The shell's stores and the CSV tool's editor keep theirs this way.
- `usePageShare(fn)` and `pageShareHandler()`: a page takes over the nav's Share button while it's
  mounted.
- `usePageTitle(title, siteName)`: titles the tab `<page> · <siteName>` while the calling component
  is mounted, and the bare site name after. `title` may be an accessor. The site's name comes
  from the caller (the shell has it from the site's config); nothing is read.

Entry point: `.` (`src/index.ts`).

```ts
import { createHostDb, memoryBackend, openIdbBackend, set } from '@tpg-kit/host-db';
import { createHostDbStore, fromReadable, usePageTitle } from '@tpg-kit/solid';

const backend = (await openIdbBackend(globalThis.indexedDB)) ?? memoryBackend();
const db = createHostDbStore(createHostDb<MyCtx, MyGlobal>({ backend, defaultGlobal: () => ({ schema: 1, rev: 0 }) }));
await db.ready;
db.state.ctx.c1?.config.season; // tracked, fine-grained
db.status().pending; // a signal
db.edit([set(['ctx', 'c1', 'config', 'season'], 3)]); // in db.state at once

const ready = fromReadable(someReadable); // ready() in JSX follows it
usePageTitle('Proximity', site.name); // inside a component
```

## The host database as a store

`createHostDbStore(engine)` takes an engine from `createHostDb` and returns
`{ state, status, engine, ready, edit, command, flush, checkFreshness, readCommitted, close }`:

- **`state`**: the engine's `view` as a read-only Solid store. A computation runs **once per
  engine publish** (one Solid `batch` each), never on a half-applied view, and only when
  something it read changed. A record whose snapshot identity didn't change isn't touched, and
  inside a changed record the adapter goes down by identity too, so an edit costs what it
  changed, not the size of the record. Arrays are reconciled keyed by `id`, as Solid's
  `reconcile` does: a moved team keeps its node.
- **The store owns its copy.** Every node it takes in is a `structuredClone` of the snapshot's,
  because Solid writes into the objects it holds. It never holds, or writes into, an engine
  snapshot. It keeps an array's `undefined` elements, as the snapshot has them.
- **`status`**: the engine's `status` as a signal, the engine's own object each time.
- **`edit` and `command`** unwrap Solid proxies before the engine sees them (it refuses one as
  "not plain data"). Selectors, `match` and `after` are copied too, because the engine keeps them
  and replays the edit later.
- **`close()`** stops following the engine and closes it. The adapter creates no computation, so
  it needs no owner.

### Where the store differs from the engine's view

The values are the same: `src/host-db-store.test.ts` compares them after every publish of a seeded
random walk over snapshots (8 seeds, 150 publishes each). Solid's store shows them a little
differently:

- **Key order:** a record whose keys are reordered keeps its old order in the store.
- **Keys holding `undefined`:** a key the engine adds with the value `undefined` doesn't appear.
- **`-0`** written over `0` shows as `0`.
- A field holding `NaN` re-runs its readers whenever its parent is walked, and deleting a key that
  held `undefined` runs that key's readers (Solid's own rules).
- Readers of an array that holds `undefined` elements re-run when the record is re-created with
  equal content (after another tab saves).

**One thing to know when editing:** Solid's `unwrap` rewires the caller's own objects in place. A
literal handed to `edit` can end up holding a raw store node, and mutating it afterwards writes
silently into the store. Build a fresh value for every edit.

## Tests

Every test runs on Solid's **browser** build (`vitest.config.ts`): on the server build a memo
computes once and never again, so a reactivity test there proves nothing.
`src/browser-build.test.ts` fails if that ever stops.

- `host-db-db.test.ts` runs **host-db's own db tests** (`packages/host-db/src/db.test.ts`, the
  file itself, assertions unchanged) through the real adapter: `vi.mock` puts
  `host-db-tab.test-utils.ts` where host-db has its stand-in (`solid-double.test-utils.ts`), and
  a last test checks that every one of them opened its tabs through the adapter.
- `host-db-equiv.test.ts` runs host-db's **equivalence corpus** (80 seeded two-tab scenarios)
  with the adapter as a third subject. In the recording the view was a Solid store, with a
  computation per tab recording every view it saw. The adapter matches every digest.
- `host-db-store.test.ts` counts: one run per publish, none for an untouched record or field,
  the status signal's runs, unwrapping, what an edit copies, and a seeded walk over arbitrary
  snapshots. Snapshots are frozen before the adapter sees them; one test leaves them unfrozen
  (Solid's `unwrap` copies a frozen object, so freezing alone can't show the store never holds
  one) and checks each against a copy taken when it was published.
