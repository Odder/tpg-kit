# How this repo writes Solid 2

The ui packages, the tools and the apps are on Solid 2 (`solid-js`, `@solidjs/web`, `@solidjs/router` 2). Solid 2 is not
Solid 1 with new names: writes are batched, effects are split, async is part of every computation, and the router has no
components. This page is what the code here does about each, and why. Solid's own references are its
[migration guide](https://github.com/solidjs/solid/blob/main/documentation/solid-2.0/MIGRATION.md) and the cheatsheet
that ships in the package (`ui/solid/node_modules/solid-js/CHEATSHEET.md`, once installed): read the cheatsheet before writing Solid here.

## Where things live

- `solid-js`: signals, memos, effects, stores (`createStore`, `reconcile`, `snapshot`), control flow, context.
- `@solidjs/web`: `render`, `Portal`, `dynamic`, `isServer`, and the JSX types (`JSX`, `ComponentProps`). Every package
  with JSX depends on it, and `tooling/tsconfig/ui.json` takes its JSX from it.
- `@solidjs/vite-plugin`: the compiler, for Vite and vitest.

## A write shows at the next flush

`setX(1); x()` still returns the old value. Signals, memos, stores and everything made of them (`fromReadable`, the host
database's store) show a write when Solid flushes, a microtask later. There is no `batch`: every write is batched.

- **Don't read back what you just wrote.** Keep the value in a local and use that. A handler that writes, then computes
  from several signals, computes from the values it has.
- An external engine is current at once: `db.engine.view.get()` has an edit as soon as `edit` returns, `db.state` at the
  next flush. So in the Host tool **a view reads the store and an action reads the engine**: every function in
  `tools/host`'s `stores/host.ts` that edits and then needs the result reads it through the store's "now" readers
  (`hostNow`), never through a signal or a memo. An engine record is a snapshot: after an `await`, read it again by id.
- The shell's stores are the same: `setSettings`, `setFlagOverride`, `mockLogin` and the rest return before their
  accessors show the change. A change from the previous value goes through the setter's updater (`set((prev) => …)`),
  which sees writes that haven't flushed yet.
- **What saves, saves the value in hand.** A save queued behind a write (a microtask, a debounce) that reads the list
  back from a signal or a store reads the old one whenever the tick is held (below, "held"), and nothing queues it
  again: the edit is never saved. Save what was just written: the value in hand, or what the store's setter saw in its draft
  (`ui/widgets/src/ui/targetStore.ts`). A save that belongs to someone else waits until the write has landed: an
  `onSettled` called outside an owner runs then (`ui/widgets/src/saveWhenLanded.ts`; it must not return anything
  there).
- `flush()` is for tests, and for two rare places outside them: one that must hand a settled DOM to code outside
  Solid (a measurement straight after a write), and a store's first values at start-up. A start that loads what was
  stored, before the first render, flushes before what reads it next (the shell's flags and session, and its other
  stores once together): a memo made straight after would otherwise compute from the defaults, and again a microtask
  later, seeing the start-up as a change. Each use outside a test says why beside it.
- Two events in one tick are one flush. A test case that means "a second change before the first one's answer"
  flushes between the two, or it only ever tests the second.
- In a test, flush before asserting: `setCount(1); flush(); expect(count()).toBe(1)`. A test that awaits anything has
  flushed already.

## Effects have two halves

`createEffect(compute, apply)`: `compute` reads (and is the whole dependency list), `apply` does the work with what
`compute` returned and may return a cleanup. `apply` tracks nothing, so everything it needs comes through `compute`.

```ts
createEffect(
  () => [props.center, zoom()] as const,
  ([center, z]) => {
    map.jumpTo({ center, zoom: z });
  },
);
```

- `on(deps, fn)` is the same thing: the deps are `compute`. `{ defer: true }` is `createEffect`'s own option.
- `compute` runs once as the effect is made (so it can't read a `const` declared further down), and `apply` runs
  first at the flush after, not while the component is being set up.
- What `compute` hands to `apply` is plain: values, or copies of what it read from a store. A store proxy read in
  `apply` warns, and wouldn't be tracked.
- **Effects run before `onSettled`.** A page that loads its saved state in `onSettled` and saves it from an effect
  saves its defaults over the stored state first, unless the saving effect waits for the load (a `loaded` signal in
  its `compute`). Check every load-and-save pair. The same swap reorders an effect that loads what a prop asks for
  against an `onSettled` that restores what was stored: say which of the two wins, and make it win in both orders.
- **State that should move for only some of what it reads** (the old `on([a, b], …)` with other reads untracked in its
  body) is a derived signal that keeps what it was worked out for beside its value, and returns what it holds when
  only the rest changed. `tools/tracker`'s camera (`ConnectionsMap.tsx`, `Explorer.tsx`) is the worked example.
- An async handler that must wait for a signal uses `until(() => ready())`. It doesn't make a root and an effect.
- Work that's debounced or runs in a Worker stays a split effect: `apply` starts it and returns what cancels it. It
  doesn't become an async memo just because it awaits.
  The effect only starts the work. What shows meanwhile (a busy mark, results cleared for a new question) isn't
  written from `apply`, which would be state a flush late: it is derived, from the question asked against the one
  answered (`tools/proximity`'s `analysis/useRadiusContours.ts`).
  A late answer must not land, and "later" counts every source of questions, not only the effect's input: a paste
  taken while a link's draw is on its way is newer than that draw, so one count numbers both (`tools/verify`'s `asked`).
- **An effect that only copies state into other state is a memo.** `createEffect(() => setB(f(a())))` and every
  `createComputed` become `createMemo(() => f(a()))`, or, when the copy is also written by hand,
  `createSignal(() => props.value)` (a writable derived signal: it can be set by hand, and it takes the prop's value
  again every time the prop changes, also after it was set, and also when it's set in the same tick as the prop
  changes). A choice that must stick once made (a list the user opened) keeps a "touched" flag beside it. In the
  `createSignal((prev) => …)` form `prev` is whatever it holds, a hand-set value included, and a run that returns
  without reading anything has no source left and never runs again.
- **State seeded once is read where its owner is made.** Content that is made later than its component (a modal's, at
  each opening) seeds at the opening: a read hoisted to the component's body is the value at page mount.
- Writing a signal or a store from `compute`, from a memo or from a component's body throws in development. Write from
  event handlers, from `apply`, from `onSettled`. `{ ownedWrite: true }` (and `runWithOwner(null, …)` for a store) is
  only for an adapter's own state over something outside Solid, as in `ui/solid`, and says so beside it.

## Things outside Solid

MapLibre, the DOM's own events, a worker, a timer: they call back with no owner and outside any flush.

- **An object made once and then updated** (a map layer, a marker) is one effect: `compute` reads the map and the
  props, `apply` makes the thing when it isn't there and updates it when it is, and the teardown is an `onSettled`
  cleanup. [ui/map](../ui/map/README.md) writes every layer this way.
  - **A change of the object's identity is a remake.** A layer whose `id` changes takes down what it made under the
    old one (its listeners, its layers, its source) and makes it again under the new one. A "made" flag alone keeps
    updating a name that's gone. The teardown takes down what was made, under the name it was made under, not what
    the props say by then. Rows whose names come from their index trade names when a row comes or goes, and a new
    row runs before the row whose name it takes: one waits for the other to let go (`ui/map`'s `src/made.ts`).
  - **What's added to the outside thing comes off when the run that added it ends.** MapLibre drops a style's layers
    on a basemap change but keeps their listeners, so a layer made again after it adds its click a second time unless
    the first came off with the old style.
- **A write and its opposite in one tick is no write.** `setFly(null); setFly(sameBounds)` used to fly again; now the
  two land together and nothing changed. A "do it again" is its own value: a counter, or a new object each time.
  `<Map>`'s camera props are the exception: it matches `flyTo` and `flyToBounds` by their coordinates, so a new object
  for the same place doesn't fly. To fly again to the same place, clear it and set it a flush apart, as
  `tools/pinpoint` does.
- **An ask that something be done once is an event, not a value to keep.** "Open Settings on this tab" is a count
  that goes up, and whoever takes it keeps the count it took beside its own state. Kept as "the last request", it is
  found again by a component made later, and done again: the shell's nav opened Settings by itself that way, each
  time it was made anew. `tools/host`'s `review-request.ts` and the nav's `SettingsAsk` are the worked examples.
- **A callback from outside that needs the effects to have run** (MapLibre's `load`, before a shared view flies in)
  calls `flush()` first, with the reason beside it.
- **Map layers stack as they're written** under a `<Map>`, whatever `<Show>`, `<For>`, `<Switch>` or component sits
  between them, on load, after a style reload and for a layer that arrives later (it takes its written place, not
  the top). `ui/map` sees to it: write layers in the order they should stack and don't wrap or reorder them for
  stacking's sake. (Rows of a keyed `<For>` that swap keep their stacking until the next style reload.)
- **A layer takes its data as it is**: a store, store items in a plain array, or plain data. It reads the data where
  Solid tracks it, so an edit of one point in place reaches the map. Don't copy coordinates for a layer. GeoJSON
  handed to a layer is a store from the top or plain all the way down.
- State that only the outside thing shows (which cell is highlighted on the map) is written to it from the handler. It
  doesn't need a signal and an effect to carry it there.

## Lifecycles settle

- `onMount` is `onSettled`, and it returns its cleanup: `onSettled(() => { subscribe(); return unsubscribe; })`.
  `onCleanup` inside `onSettled` throws.
- **One `onSettled` doesn't see what another just wrote.** Every `onSettled` of a pass runs before the next flush, a
  child's and a hook's included, so a second one that reads state the first loaded reads the defaults (two
  `onMount`s, the second using what the first loaded, became this). What must follow the load takes the loaded
  values in hand, or is an effect whose `compute` reads them.
- A component's setup-and-teardown goes in `onSettled`. `onCleanup` stays where a cleanup belongs to a reactive run: in
  a hook or a primitive, in a memo, in a directive's setup. An `onCleanup` never writes a signal (it throws when the
  row or the branch goes away): a cleanup that writes is returned from `onSettled` or from `apply`.
- A `ref` callback has no owner. It keeps the element and nothing else: `onCleanup` and new primitives in it throw.
  Work that needs the element and a teardown goes in `onSettled`, or in a directive factory (`ref={tooltip(opts)}`,
  whose setup runs in the component and whose returned function is the ref).
- A `createRoot` made under an owner now ends with it, and a memo with no owner at all is dropped whenever nobody
  observes it (it computes again for the next reader, and on every read from a handler). Derived state that lives as
  long as the app is an `appMemo` (`@tpg-kit/solid`): a memo under a root of its own, detached with
  `runWithOwner(null, …)` and never disposed.

## A component reads where it renders

A component's body runs once and tracks nothing. In development Solid warns about a signal, a prop or a store value
read there (`STRICT_READ_UNTRACKED`): it would never update.

- Read in JSX, in a memo, in an effect's `compute`, or in the handler. A hook takes an accessor
  (`usePageTitle(() => props.name, site)`), never a value read on the way in.
- Props are never destructured. `splitProps` is `omit` for the rest, and `props.x` for what was split off.
- Local state seeded from a prop is `createSignal(() => props.initial)`. `untrack` is for a value that must never follow
  its source, and says why beside it. It is never how a warning is silenced.
- A `default*` prop of a primitive (`defaultCollapsed`) is read once, in the primitive, as it's made: a default
  that's followed folds or opens the thing under the person who just toggled it. The caller passes what it means,
  computed or not, and needs no `untrack` of its own. What the primitive still follows is what names the state
  (`storageKey`: a new key is another thing to remember, and takes what that key holds).
- An event handler is bound once: `onClick={cond() ? a : b}` never changes. Decide inside the handler.
  The same goes for a prop bound straight to a native element (`<button onClick={props.onPick}>`): the
  prop is read where the element is made. It keeps the function it was first given, or, inside something
  that tracks (a `<Portal>`'s content), makes that content again whenever the prop changes; and Solid
  warns where the prop is reactive or the props came through a spread. Read it when the event comes:
  `onClick={() => props.onPick()}` (`props.onPick?.()` where it's optional, the event passed on where the
  handler takes it). On a component it is an ordinary prop: `<Button onClick={props.onPick}>` is fine.

## Async is a computation, and loading is a boundary

There is no `createResource`. A memo (or `createStore(fn)`) that returns a promise is async, and a read of it that isn't
ready yet waits at the nearest `<Loading>`.

```tsx
const board = createMemo(() => client.board(props.id));

<Errored fallback={(err, reset) => <LoadFailed error={err()} onRetry={reset} />}>
  <Loading fallback={<BoardSkeleton />}>
    <Board data={board()} />
  </Loading>
</Errored>
```

- **First load is `<Loading>`**, placed where the spinner or skeleton shows today. The data's type has no
  `| undefined` for "still loading".
- **A change on the way is `isPending(() => board())`**, read under that boundary: the page keeps what it shows and
  marks it, as the old `resource.loading` did after the first load. `<Loading on={props.id}>` shows the fallback again
  for a new id, where the old content would be wrong to keep.
- **A failure is `<Errored>`** (or an effect's `{ effect, error }`), not a branch on `.error`.
- `refetch()` is `refresh(board)`, from a handler. A refresh is quiet; `affects(board); refresh(board)` marks it pending.
- **A write made in the same tick as a change that sends an on-screen async memo to ask again is held until the answer
  lands**, whatever it writes: the page shows the tick's writes and the new answer together. So a handler that
  finishes something and reloads a list (`setBusy(false); setNotice('Saved'); refresh(list)`) leaves its button busy
  and its notice unseen until the list answers, and for good if it never does. While something is held, a later tick
  that writes it again is held too, with everything else written in that tick: a second row's busy mark and its error
  wait for the first row's list. What must show now is written from
  `onFlush(() => …)`, which runs right after the pending flush and waits for nothing; a request that should never hold
  anything is a `createDeferred`. What isn't the page's to hold reads the value on its way, `latest(() => x())`: the
  shell's nav and user chip read who is signed in that way, so a page whose request follows the session can't keep the
  chip signed in after a sign-out ([ui/shell](../ui/shell/README.md#the-frame-srcframe)). A plain read and an
  effect wait with the page; a call that must have the value now (a token to send) asks a plain reader. (On a
  deferred request `affects(x); refresh(x)` doesn't read as pending: a "Try again" that should show the loading
  line bumps a signal the request reads, as `tools/host`'s cloud backup card does.)
- **Where there is no spinner today** (a list that renders empty and fills in), the request is
  `createDeferred(() => fetch(), { loadingValue: EMPTY })`: it never waits at a boundary, and a new question keeps
  the last answer on screen while the new one loads. `isPending` is false during that first flight, so "still loading"
  is read from the answer (it carries what it answers). `ui/widgets`' `TargetRoundImport` is the worked example.
- **One request, two readers that wait differently** (a list that shows "Loading round…" and a map that keeps the last
  field): the request is one async memo; the reader that waits sits under the `<Loading>`, and the other reads a
  deferred view of it, `createDeferred(() => memo(), { loadingValue })`. A page title or an effect that reads a pending
  memo simply waits, so one that should say something meanwhile reads a deferred view too.
- Several requests that fill one piece of screen sit under one boundary. There are no `.loading` flags to combine.
  [tools/games](../tools/games) has every shape on its pages.
- `<Loading on={…}>` matters for a change within one route (another id in the same page's address). A change of
  route makes the page anew, with a new boundary; within one route the page stays, and its boundary with it.
  - The frame has a say there too. Its own boundary around the page's area is `<Loading on={location.pathname}>`,
    and that fires for the same route at another path as it does for another route. So a page that asks again for
    the new path under a `<Loading>` without `on` shows neither its fallback nor what it had: the frame's boundary
    takes over, and the page's area is empty until the answer.
  - A page with a request that follows its path gives its own `<Loading>` an `on` that reads the same thing (its
    fallback shows), or asks through `createDeferred` (what it had stays).
  - Another query at the same path is no change of path: the frame says nothing, and the page keeps what it shows
    until the answer.
- A request that may fail and has no `<Errored>` above it catches its own failure (`.then(ok, failed)`) and answers
  with a value that says so. Left to throw, it would stop Solid.
- Read async values in JSX or a memo. A read of a pending one in a component's body or in `apply` throws.
- **Code that loads later is `lazy()` under a `<Loading>`**, which is where its fallback comes from. A lazy component
  with no boundary above it holds the whole page until it arrives. And under an `<Errored>`: a load that is rejected
  with none above it stops Solid ([below](#an-error-nobody-catches-stops-solid)).
- A request is cancelled from its own run: `onCleanup(() => controller.abort())` before the first `await`.

Saving goes through what already owns it: the host database's edits and commands
([tools/host](../tools/host/README.md#the-store)) and the client's calls. Solid's `action` and optimistic stores are
not used for host data.

## Stores, context, lists and the DOM

- A store setter takes a draft: `setStore((s) => { s.user.name = 'A'; })`. There are no path setters and no `produce`.
  `reconcile(next, 'id')(draft.list)` runs inside the setter. `snapshot(store)` gives plain data. Straight after a write, in the
  same run, it already has that write (a read of the store doesn't); once the tick's flush has run with the tick held,
  it is the old value again. Don't save from it, and don't mix it with store reads in one function.
- A store knows a node by the object it came from: don't put one object in two places of a store, and don't keep
  changing an object after a store has it.
- The context is its own provider: `<Theme value={…}>`. `createContext<T>()` with no default throws where there's no
  provider, so a `useX` wrapper that only threw is gone. An optional context holds `null`, never `undefined`.
- `<For>` gives the item and an index accessor; `<For keyed={false}>` (the old `<Index>`) an item accessor and a plain
  index. Read an accessor in JSX or a memo, not at the top of the callback. `<Show>` and `<Match>` function children
  get accessors. Under `<Show when={x()}>`, content that reads `x()!` has been seen to run once more as the condition turns false,
  and throw (the shell's nav did; small probes don't show it): take the value from the function child,
  `{(v) => … v() …}`, which is never called with nothing.
- Conditional classes are `class={['card', { active: isActive() }]}`. There is no `classList`. An empty `style={{}}`
  writes no attribute.
- Attributes are HTML's, lowercase (`tabindex`, `readonly`); events stay camelCase (`onClick`). A boolean attribute is
  there or not.
- A component chosen at run time is `dynamic(() => …)`, made once in the component's body.
- An attribute that takes the words `true` and `false` (`aria-checked`, `aria-expanded`, `draggable`) is given the
  string: `aria-checked={on() ? 'true' : 'false'}`. A boolean there would add or remove the attribute.
- A `<Portal>` puts its children straight into its mount (the `<body>`): there is no wrapper `<div>` around them.

## An error nobody catches stops Solid

An error thrown while rendering or in an effect, with no `<Errored>` above it, halts every update on the page for good
(`REACTIVITY_HALTED`), where Solid 1 logged it and carried on. So what may fail at run time (storage, a parse, a
request) is caught where it happens or sits under an `<Errored>`, and a page never relies on a throw being harmless.
A second Solid root on the page (`render()` into a box) doesn't contain an error either: a throw in it stops the whole
page all the same.

The shell has the last line of defence: one `<Errored>` around the routed page, over the frame's `<Loading>`
([ui/shell](../ui/shell/README.md#the-frame-srcframe)). A page that throws anyway leaves the nav working and
shows "This page ran into an error and stopped.", with "Try again" (the boundary's reset: what failed runs once more),
"Reload" and the error's message. It is for what nobody expected, and it says nothing a person can act on: a tool
still catches what it can explain better, where it happens or under an `<Errored>` of its own with its own words.

The nav sits outside the page's area, so that boundary doesn't cover it. Two more do:

- **What a frame shows for someone else sits under an `<Errored>` of its own, each piece.** A tool hands the shell's
  nav components through its manifest (a section's sub-nav control, the Share button's fallback, a status line in the
  user menu), some of them `lazy()`. One that throws, or whose code fails to load (a tab left open across a deploy
  asks for a chunk that is gone), shows nothing, is said once on the console, and leaves the nav, the page and Settings
  working. A lazy one is asked for again on the next page: `lazy()` forgets a load that was rejected, so a reset of
  the boundary loads it again. Under a `<Loading>` alone, a rejected `lazy()` stops Solid.
- **Around the whole frame, one last boundary**, for what the frame itself gets wrong (a stored session of a shape
  the nav can't read): the site gives way to one notice with "Reload", where the page would be blank or frozen.

A root of its own has no boundary above it.

## The router

`@solidjs/router` 2 has no `<Router>`, `<Route>`, `<A>` or `<Navigate>`.

- The routes are config objects, and `createRouter({ routes })` returns the provider. The shell builds them from the
  tools' manifests.
- A link is an `<a href>`. The router takes same-origin clicks itself; `replace`, `noscroll` and `state` are
  attributes. The active link is CSS: `[aria-current="page"]` (this exact page) and `[data-active]` (this page or
  under it).
- A redirect while rendering is `useNavigate()` called in the component's setup.
- Tests mount with `createRouter({ routes, history: memoryHistory('/start') })`: one router per mount, a new one per
  test, never one inside another.
- Route params arrive decoded.
- **A page that newly follows a param it used to read once** owns everything it worked out for the old value (a
  verdict, a latch, a run on its way): it starts again for the new one. What belongs to the value is made per value, in
  a memo keyed by it, so a new value is a new scope and an old run's answer lands nowhere (`tools/verify`'s `drawState`).
- **Two routers in one document** (a demo with a router of its own, in the gallery): each router listens for clicks on
  the document, and the first one mounted takes them all. The demo's box handles the clicks on its own links itself
  (`routed()` in `ui/shell/src/gallery.tsx`), and the demo is mounted in a Solid root of its own
  (`tools/gallery`'s `GallerySolo.tsx`), so it has no router above it.
- A test that mounts something to see it throw mounts it under an `<Errored>` and rethrows what that caught
  (`mounting()` in `ui/widgets/src/throws.test-utils.tsx`): an uncaught throw halts Solid and fails the test (the
  check after it lifts the halt for the tests that follow).

## What Solid tells you while the page runs

Solid 2 says when code is written the old way, in two tiers. Both are part of what "written for Solid 2" means here:
a page that draws either kind isn't done.

- **The dev build's own diagnostics**, always on in development and in the tests: a reactive read where nothing
  tracks it (`STRICT_READ_UNTRACKED`), a write from a scope (`REACTIVE_WRITE_IN_OWNED_SCOPE`), an uncaught error
  (`REACTIVITY_HALTED`), and the rest the sections above lead away from.
- **The attribution engine's**, which watches the running graph. The dev server switches it on in a browser, and
  so does the tests' shared setup ([tooling/vitest](../tooling/vitest/README.md#solids-diagnostics-in-a-test-run)).
  - `UNSTABLE_LIST_IDENTITY`: a `<For>` was handed new objects for the same records and rebuilt every row, losing
    the rows' focus, scroll and state. Key it by a stable field (`keyed={(r) => r.id}`; the callback then gets
    accessors), or keep the same objects for the same records upstream.
  - `EFFECT_WRITES_OWN_SOURCE`: an effect writes what its own compute reads, so it runs twice a change. What it
    writes is derived state (a memo), or a one-shot latch that doesn't belong among the compute's inputs.
  - `EFFECT_RELAY_TEAR`: an effect copies its input into a signal nothing else writes: state a flush late. A memo.
  - `ASYNC_WATERFALL`: requests that each wait for the one before. Start together what doesn't need the answer.
- A page whose tests stand in for the shell's stores with plain values can't show a misplaced read of them, and
  jsdom shows nothing of the map: the pages are also driven in a real browser before a release of this size
  (`tools/host/src/diagnostics.test.tsx` runs the Host pages over the shell's real stores for that reason).

## Tests and goldens

- The ui packages' tests run on Solid's browser build through the shared preset
  ([tooling/vitest](../tooling/vitest/README.md)). In development builds Solid's checks are on, so a write from a
  scope or an `onCleanup` in a ref fails the test that does it.
- **A test during which Solid reports a warning or an error fails**, from either tier: the shared setup listens on
  Solid's own channel. A test that draws one on purpose names it (`allowSolidDiagnostics`). To read them in a run's
  output, `--silent=false`: vitest hides the console output of tests that pass. What it covers, exactly
  ([tooling/vitest](../tooling/vitest/README.md#solids-diagnostics-in-a-test-run)): what a test draws while it runs;
  what is drawn after a file's last test, within two turns of the task queue (it fails the file); every test of a
  file after a halt, which is lifted once the test that drew it has failed. A file in the node environment imports
  the check itself, and a file that loads Solid afresh (`vi.resetModules`) asks for each copy (`hearFreshSolid()`):
  without that, those aren't heard. `ui/solid`'s own tests (node, the production build) are under none of it.
- Over the mock a request answers in the first turn, so a golden's first frame is the loaded page: it can't show a
  loading state. A page with loading UI has a test that holds the mock's requests and looks before, between and after
  the answers, and at each failure (`tools/games/src/loading.test.tsx`).
- A test over a page with lazy content loads that content's chunk up front, so it doesn't pass only while the chunk
  loads cold (a warm rerun, the mutant runner, watch mode).
- A DOM golden records elements, attributes and text, not what a field holds: a typed value or a select's chosen
  option never shows in one. A draft that keeps what's typed needs a test of its own.
- A golden moves only for a reason Solid 2 gives (markers, attribute spelling, the frame a write shows in), and its
  diff is read like code ([CLAUDE.md](../CLAUDE.md#commands)).
