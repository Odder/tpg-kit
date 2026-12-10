# @tpg-kit/vitest

The ui packages' shared test tooling. One copy of each file, which the packages point at by a
relative path; nothing here is published or imported by runtime code.

| File | What | Used by |
|---|---|---|
| `solid.ts` | the vitest preset: Solid's browser build, one copy of it, and jsdom with the setup below (`solidTests(import.meta.url, { build, dom })`) | each ui package's `vitest.config.ts` |
| `jsdom.test-utils.ts` | what jsdom lacks: `matchMedia` driven by a viewport width (`setViewport`, `mediaListenerCount`) and `ResizeObserver`; and the check below, which it loads | set up before every test file by the preset (`dom: true`); a package's `src/viewport.test-utils.ts` re-exports it |
| `solid-diagnostics.test-utils.ts` | the check that fails a test during which Solid reports a warning or an error ([below](#solids-diagnostics-in-a-test-run)): `allowSolidDiagnostics`, `takeSolidDiagnostics`, `lateSolidDiagnostics`, `hearFreshSolid`. No DOM | `jsdom.test-utils.ts`, which re-exports it; a node-environment test file that uses Solid, directly |
| `equiv.test-utils.ts` | the equivalence harness ([D44](../../docs/decisions.md)): play a case (flushing Solid after the mount, every step and the dispose), record the `<body>`, the body's style, the callbacks and localStorage, and compare; the goldens' on-disk form; DOM events the way a person causes them | `ui/ui`, `ui/map` and `ui/widgets`, through their `src/equiv.test-utils.ts` |
| `browser-build.test-utils.ts` | `browserBuildTests()`: fails if a package's tests stop running on Solid's browser build, in a document, on one copy of Solid | `ui/ui`, `ui/map` and `ui/widgets`, from their `src/browser-build.test.ts` |
| `gallery.test-utils.ts` | `galleryCoverageTests()`: every component a package exports has a gallery entry (or a written exemption, or a listed gap), and the entries are well formed, every golden they name a case in `__fixtures__` ([tools/gallery](../../tools/gallery/README.md#the-checks)) | `ui/ui`, `ui/map`, `ui/widgets` and `ui/shell`, from their `src/gallery.test.ts`; its own checks are `tools/gallery/src/coverage.test.ts` |
| `goldens.test-utils.ts` | the JSON goldens' record mode (below): `goldenRecorder()`, which compares by default and with `TPG_RECORD_GOLDENS=1` writes the golden from the current code; `expectSource()` for the goldens' `source`; `withoutMeta()`; the layouts `BY_ID` and `inGroups()` (`RUNS`, the played cases' layout, is in `equiv.test-utils.ts`, which re-exports this file). No Solid: node tests import it directly | every test that compares with a `__fixtures__` JSON golden, in `ui/`, `tools/`, `apps/`, `packages/browser` and `packages/host-db`; its own tests are `goldens.test.ts` (this folder's vitest project) |
| `digests.test-utils.ts` | the digest goldens' record mode (below): `digestGoldens()` reads a test's pinned digests from `__fixtures__/<name>.digests.json`, and with `TPG_RECORD_GOLDENS=1` writes them | every `*.golden.test.ts` in `packages/` |
| `home-paths.test-utils.ts` | the home folder pattern, read from the privacy sweep's `HOME_PATH` line (`tooling/scripts/privacy-sweep.mjs`), so the sweep and the build output's checks ([D36](../../docs/decisions.md)) share one pattern: `HOME_PATH`, `homePathPattern()` | `packages/geo-wasm`'s `home-paths.test.ts` and `packages/geodata`'s `data.test.ts` |

## How a ui package uses them

```ts
// vitest.config.ts
export default defineProject(
  mergeConfig(solidTests(import.meta.url, { build: 'dev', dom: true }), { plugins: [solid()], test: { name: 'ui' } }),
);

// src/equiv.test-utils.ts: the whole file (its comment aside)
export * from '../../../tooling/vitest/equiv.test-utils';

// src/viewport.test-utils.ts
export { mediaListenerCount, setViewport } from '../../../tooling/vitest/jsdom.test-utils';

// src/browser-build.test.ts
import { browserBuildTests } from '../../../tooling/vitest/browser-build.test-utils';

browserBuildTests();
```

The cases and tests keep importing `./equiv.test-utils` and `./viewport.test-utils`, so their
imports read the same in every package. `pnpm test:tooling` (`tooling/scripts/vitest-preset.test.mjs`)
holds `ui/ui`, `ui/map` and `ui/widgets` to these four pointers: a package that grows its own copy
of the harness again fails it.

**Why this folder is a package.** `equiv.test-utils.ts` and `browser-build.test-utils.ts` import
`solid-js`. At test time the preset's aliases send every `solid-js` import, these included, to the
package's own copy. TypeScript and dependency-cruiser resolve it from the importing file's folder,
though, so this folder needs its own `node_modules/solid-js`: the same files in pnpm's store. Its
`typecheck` compiles its files under `@tpg-kit/tsconfig/ui-test.json`.

**One module instance.** The harness imports the viewport controls from `./jsdom.test-utils`, the
file the preset sets up, so `play`, the tests' `setViewport` and the components' `matchMedia` share
one viewport. A copy of `jsdom.test-utils.ts` under another name would be a second instance, with
a viewport of its own.

## Solid's diagnostics in a test run

A test during which Solid reports a warning or an error fails. Solid 2 says when code is written the old way
([docs/solid.md](../../docs/solid.md#what-solid-tells-you-while-the-page-runs)), in two tiers, and the check
(`solid-diagnostics.test-utils.ts`, which `jsdom.test-utils.ts` loads, so it is set up before every test file of a
`dom: true` package) hears both:

- what the dev build says by itself (a reactive read where nothing tracks it, a write from a scope, an uncaught error
  that halts the page): the tests run on the dev build;
- what the attribution engine says (a list whose rows are rebuilt for the same records, an effect that writes what it
  reads, state relayed through an effect a flush late, requests that wait on each other). The dev server switches that
  engine on in a browser; the setup switches it on here the same way (no log of every re-run, no cost checks).

It listens on Solid's own channel (`OBSERVE.diagnostics`), not the console, so a test that takes `console.warn` for
itself hides nothing, and it fails the test in an `afterEach` with what was reported and the component path.
`ui/ui/src/diagnostics-guard.test.tsx` tests the check itself.

- **After a file's last test** nothing runs an `afterEach`, so an `afterAll` waits two turns of the task queue (a
  timer due then, and the flush its write queues) and fails the file with whatever was reported since, allowing
  nothing. A timer set further off than that is still unheard.
- **A halt** (`REACTIVITY_HALTED`: an error nothing caught) fails the test that drew it, and the check then lifts it
  (Solid's `resetErrorHalt`), so the file's later tests run on a Solid that updates and say what they find
  themselves: kept halted, they would pass on updates that never happen, or fail for a reason that isn't theirs. A
  halted test that leaves its roots behind may throw once more as Solid runs again; vitest reports that as an
  unhandled error after that test.

- **A test that draws one on purpose** names it at its top, with the reason beside it:
  `allowSolidDiagnostics('ASYNC_WATERFALL')` (from `tooling/vitest/jsdom.test-utils`). Two do today: the Games' player
  page, whose three requests wait on each other for a reason, and ui/map's test of its own listener.
- **`TPG_SOLID_ATTRIBUTION=0`** leaves the engine off, to tell an engine finding from a dev-build one.
- **To read them all in one run**, the console still has them: `--silent=false` (vitest hides the console output of
  tests that pass), then `grep -E "[[A-Z][A-Z_]{7,}]"`; each names its component path and its file:line.
- **A test file that sets jsdom up for itself** (`// @vitest-environment jsdom`, in a package without `dom: true`)
  is under the check once it loads this setup: by importing `tooling/vitest/jsdom.test-utils` (apps/cellery's
  `routes.test.ts`, apps/verify's `paste.test.tsx`), or the harness, which imports it (`equiv.test-utils.ts`:
  apps/verify's equivalence and attribution tests). A new one that renders Solid starts with that import.
  `apps/gallery` is a `dom: true` package.
- **A test file in the node environment** (`// @vitest-environment node` in a `dom: true` package: its package's
  setup skips jsdom there) imports `tooling/vitest/solid-diagnostics.test-utils` itself. ui/shell's
  `auth/mock-session.test.ts` and `stores-equiv/stores.equivalence.test.ts`, and tools/proximity's
  `analysis/setups.test.ts` do.
- **A test file that makes a fresh module registry** (`vi.resetModules`) loads a Solid of its own each time, and the
  check heard only the copy loaded first. Such a file calls `await hearFreshSolid()` after each reset, before it
  imports what uses Solid: the check then listens to that copy too and switches its attribution engine on (the three
  files above do). Two older ones listen their own way, reading `console.warn`, where both tiers also arrive:
  `tools/host/src/diagnostics.test.tsx`, and ui/shell's ShellApp tests through `renderShell`
  (`src/shell-app.test-utils.ts`), whose `quietWarnings()` reads the lines back and expects none
  (`src/shell-app.diagnostics.test.ts` checks both tiers are heard there). `ui/solid` (node, the production build)
  is under none of it.

## Re-recording the JSON goldens

The JSON goldens (`__fixtures__/*-goldens.json` and kin, read by the equivalence tests) are regression
tests: each one holds what the code did on a fixed set of cases, and the test that owns it plays the
same cases on the code as it is now and compares. The tests record them themselves, from this repo's
code.

**Re-record only when behaviour changes on purpose**, in the same change as the behaviour, and review
the golden's diff like code: every case that changed is one the change meant to change, and nothing
else moved. A golden re-recorded to make a failing test pass, without that review, is a test deleted.

From the repo's root, record, then run the tests as usual (they now compare with what was written):

```sh
TPG_RECORD_GOLDENS=1 pnpm test                                   # every golden
TPG_RECORD_GOLDENS=1 pnpm exec vitest run ui/widgets/src/cards   # the tests whose path holds this
pnpm test                                                        # then compare, as ci:local does
git diff --stat -- '*__fixtures__*'                              # and review what moved
```

In PowerShell: `$env:TPG_RECORD_GOLDENS = '1'; pnpm test; Remove-Item Env:TPG_RECORD_GOLDENS`. Any
value but `1` compares.

**What a recording writes.** The test plays every case exactly as it does when it compares, then
writes the file in the layout it had: one-space JSON with a final newline (ui/map's two goldens, a line
per case), the cases in the test's order, the frames numbered afresh. Two fields come first:

- `source`: `tpg-kit <the test that recorded it> @ <the commit's first ten characters>`, with
  ` + uncommitted changes` when the tree differed from that commit (the goldens aside). The tests take
  that form and no other (`expectSource`). A golden two tests share names the one that wrote it last.
- `recordedWith`: the version of each npm package the committed file named (or the test names, else
  vitest), as this run resolved it. The tests that pin those versions fail if a dependency moved:
  re-record on purpose then too.

A case that fails writes nothing for its file, and neither does a run that leaves cases out (`-t`,
`.only`, a failed `beforeAll`): the file stays as it was and the run says how many cases were missing.
A golden two test files share (ui/map's desktop and touch files, ui/shell's Worker and mock frame
files) keeps the other file's cases as they are on disk, so each file can be recorded on its own.

**While recording, nothing compares with a golden.** Whatever reads one is skipped
(`describe.skipIf(recording())`): in a test that owns a golden, its other checks of it (in most of them
everything but the recording), and elsewhere the links, storage and services tests that read a golden
they don't record. The files are being rewritten; the normal run after the recording checks them all.

**Reviewing a re-record.** Compare the goldens case by case, by script rather than by eye: load the
committed file (`git show HEAD:<file>`) and the new one, and list the cases whose recording changed.
The frames are numbered afresh, so one new frame renumbers those after it in the file, and a line
diff overstates what moved. Every case on the list must be one the change meant to change;
`source` changes with every recording, and `recordedWith` when a dependency moved.

**Adopting it in a new equivalence test:**

```ts
const recorder = goldenRecorder(import.meta.url, './__fixtures__/x-goldens.json', { ids: all.map((c) => c.id), format: RUNS });

describe.skipIf(recording())('the goldens', () => {
  it('carry their source', () => expectSource(goldens.source));
});

it(c.id, async () => {
  const got = await play(c);
  if (recorder.record(c.id, got)) return; // record mode: kept for the file, nothing compared
  expect(firstDifference(fromGoldens(goldens, c.id)!, got)).toBeNull();
});
```

`ids` are the cases in the file's order (left out, the test records the file whole with
`recordAll`); `format` is the layout (`BY_ID`, the default: each case's recording under its id;
`RUNS` for played cases; `inGroups()`; or the test's own `build`); `shared` lists every case of a file
two tests record into. A golden keyed by case gets the two fields too, so a test that lists its keys
reads them through `withoutMeta()`.

## Digest goldens

`digests.test-utils.ts` is the digest goldens' fixture and record mode. A
`packages/*/src/**/x.golden.test.ts` keeps what it pins in `__fixtures__/x.digests.json` beside it:
one top-level key per table (`PINNED`, `GOLDEN`, `CHALLONGE`, …), each the inline literal the test
used to hold, key for key. The layout is fixed: keys sorted at every depth, arrays as they are, two
spaces, a newline at the end. Its own checks are `packages/format/src/digest-goldens.test.ts` (this
folder has no vitest project).

```ts
import { digestGoldens } from '../../../tooling/vitest/digests.test-utils';

const golden = digestGoldens(import.meta.url); // once, at the file's top level

it('covers every script', () => golden.keys(Object.keys(SCRIPTS), 'GOLDEN'));
for (const name of Object.keys(SCRIPTS)) {
  it(name, async () => golden.check(await runScript(name), 'GOLDEN', name));
}
```

- `check(got, ...path)`: `got` must equal (`toEqual`) the fixture's value there: a table
  (`'PINNED'`), one entry (`'GOLDEN', name`) or deeper (`'GOLDEN', 'store', backend`).
- `keys(keys, ...path)`: the table there has exactly these keys, in any order.
- `pinned(...path)`: the committed value, only to name tests after a table that a `beforeAll`
  computes (connections, explorer and scoring's goldens). Those tests also `check` the whole table
  once, so a recording gets every entry, new ones included.

Once every test of the file has passed, an afterAll checks that every value in the fixture was
compared: a value no `check` reaches fails the file (`no test compares GOLDEN › …`). A run where a
test failed or didn't run skips that check.

### Re-recording

With `TPG_RECORD_GOLDENS=1` (the JSON goldens' switch too) nothing is compared: `check` keeps what
it is given, and once every test of the file has passed the afterAll rewrites the fixture from those
values alone. From the repository's root:

```bash
TPG_RECORD_GOLDENS=1 pnpm test .golden.test.ts                              # every golden test
TPG_RECORD_GOLDENS=1 pnpm test packages/bracket/src/worker.golden.test.ts   # one
git diff --stat -- '*.digests.json'                                         # what changed
```

- Record whole files. A file where a test fails or doesn't run (a `-t` filter, a skip) writes
  nothing and fails (`not recorded`).
- One place checked twice must get the same value both times (datasets' refresh test checks both
  ways of fetching against one list), or the recording fails.
- Not in the fixtures: the counts beside the digests (board's and scoring's `COVERAGE`, board's
  `REPLAYED` and `STAMPED`, the corpora's `counts`). A change to a corpus changes them by hand.
- tools/worldcup, tools/line-heat and tools/tracker keep copies of some packages' tables and check
  them against the fixture; tools/csv and tools/proximity read theirs from it. A re-recorded table
  that a tool copies needs the same change in the copy.
