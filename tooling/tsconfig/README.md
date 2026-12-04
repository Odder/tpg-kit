# @tpg-kit/tsconfig

The TypeScript bases, one per layer ([architecture.md § How the rules are enforced](../../docs/architecture.md#how-the-rules-are-enforced)).
All of them share `base.json`: `strict` (with `noUnusedLocals`, `noUnusedParameters` and
`noFallthroughCasesInSwitch`), `ES2022`, `noEmit`, and `types: []`.

`types: []` only stops TypeScript from adding every installed `@types/*` package on its own. It
doesn't keep a types package out of a program. A dependency's `.d.ts` that says
`/// <reference types="node" />` (exifr's does) pulls in the root's `@types/node`, and with it
`localStorage`, `sessionStorage`, `navigator`, `process` and `fetch`. The typecheck can't see
that, so `pnpm check:core-types` (below) looks at what's in each core and adapter program.

| Base | For | `lib` |
|---|---|---|
| `core.json` | core `packages/*`: runtime files | `ES2022` plus `universal.d.ts`. **No DOM, no Node** |
| `core-test.json` | core `packages/*`: tests, test helpers and fixtures ([below](#test-files-test-helpers-and-fixtures)) | `core.json` plus Node types (`types: ["node"]`). **No DOM** |
| `adapter.json` | adapters (`maplibre`, `client`, `browser`, `geo-gpu`, `geo-wasm`) | `ES2022`, `DOM`, `DOM.Iterable` |
| `adapter-test.json` | adapters: tests (a package's `tsconfig.test.json`; its `tsconfig.json` leaves the tests out itself) | `adapter.json` plus Node types (`types: ["node"]`), over `src/` |
| `worker.json` | worker entry files, compiled as their own project | `ES2022`, `WebWorker` |
| `ui.json` | `ui/*`, `tools/*`, `apps/*` | the adapter base plus Solid's JSX (`preserve`, `solid-js`) |
| `ui-test.json` | `ui/*`: tests (a package's `tsconfig.test.json`, which sets its own `include`) | `ui.json` plus Node types (`types: ["node"]`) |

Which `packages/*` are adapters is listed once, in `tooling/layers.cjs`. `pnpm depcruise` and
`pnpm check:core-types` both read it. Every other package is core, except `tokens`.

`DOM` and `WebWorker` can't share one program, so a package with a worker entry has a second
tsconfig (for example `tsconfig.worker.json` extending `worker.json`) and its `typecheck` script
runs both.

## A core package opts in like this

`package.json`:

```json
{
  "devDependencies": { "@tpg-kit/tsconfig": "workspace:*" },
  "scripts": { "typecheck": "tsc -p tsconfig.json && tsc -p tsconfig.test.json" }
}
```

`tsconfig.json`, the runtime files:

```json
{ "extends": "@tpg-kit/tsconfig/core.json" }
```

`tsconfig.test.json`, the tests:

```json
{ "extends": "@tpg-kit/tsconfig/core-test.json" }
```

That's all. `core.json` brings in the universal globals through its `files` entry, which a
child inherits even when it sets its own `include`. It also defaults `include` to the package's
`src/` (through `${configDir}`), because a base that lists `files` would otherwise leave a child
with no sources at all. It excludes the test files, so `tsconfig.json` covers the runtime files
only. `core-test.json` has the same `include` and excludes nothing, so `tsconfig.test.json`
covers the tests, and the runtime files they import, with Node types and still no DOM
([D20](../../docs/decisions.md)).

`pnpm check:packages` holds a core package's `typecheck` script to exactly this text, give or
take whitespace around it:

```
tsc -p tsconfig.json && tsc -p tsconfig.test.json
```

Nothing looser can be checked. `tsc` reads its flags in any case and abbreviated, so
`--P other.json` (the last project wins), `--v` (prints the version) and `--h` (prints the help)
all exit 0 whatever the program holds, and so does a `&`, `;`, `||` or a newline that hides the
first command's failure. The same check fails a core package whose `tsconfig.json` or
`tsconfig.test.json` sets `"noCheck": true`, itself or through `extends`, and one that names
`typescript` in its dependencies with anything but `"catalog:"`.

`pnpm check:core-types` then makes sure each program holds the package's files: the runtime
program every git-tracked file in `src/` that isn't test code, and the test program every test
file, helper and fixture. A solution-style `tsconfig.json` (`"files": []` with `references`, as
the Vite and Nx templates write it) or a narrowed `include` type-checks nothing, and exits 0.

Known limits. These checks catch mistakes; deliberate tricks are out of scope
([D26](../../docs/decisions.md)), so these are known and left alone:

- The `noCheck` check reads a tsconfig its own way, not tsc's: a duplicate `compilerOptions` key,
  or an `extends` that resolves through a package's `"types"` export condition, can read
  differently.
- The script runs whatever `tsc` resolves to: a `tsc` bin from another dependency, a
  `"typescript": "link:…"` or override where check:packages doesn't look (the root `package.json`,
  pnpm overrides), `node-options` in an `.npmrc`, or a `// @ts-nocheck` at the top of every file
  would all make it pass.
- `pnpm check:core-types` sees the files git knows: tracked or staged (`git ls-files`). A new
  file in `src/` that isn't staged yet can be left out of a program unnoticed until it is.

### Test files, test helpers and fixtures

Three kinds of file are test code. `core.json` leaves them out, `core-test.json` takes them in,
and depcruise lets them import `node:*` modules:

| File | For |
|---|---|
| `**/*.test.ts` | the tests |
| `**/*.test-utils.ts` | helpers that several tests share (builders, a fake clock, fixture loaders) |
| `**/__fixtures__/**` | fixture files and the code that only tests read |

A runtime file never imports one of them. If it did, the helper would be pulled into
`tsconfig.json`'s program, and `pnpm check:core-types` would fail on the Node types it brings.

- **Never set `files`** in a core package's tsconfig: it replaces the inherited one and the
  universal globals disappear.
- Setting `include` (for example `["src", "test"]`) is fine. If `tsconfig.json` sets its own
  `exclude`, keep the three test patterns above in it.
- Don't add `DOM` to `lib` in either file, and don't add `node` to `types` in `tsconfig.json`.
  Browser-only code belongs in an adapter, and Node-only code (build scripts) in `tooling/` or a
  data package's `scripts/`. Test code may import `node:*` modules; depcruise allows that in the
  three kinds of test file only.
- In a test, a global that `universal.d.ts` declares too (`crypto`, `performance`, `URL`,
  `TextEncoder`/`TextDecoder` …) keeps its universal shape: `skipLibCheck` hides the clash with
  `@types/node`, and the first declaration wins. When a test needs more, import the Node module
  (`node:crypto`, `node:perf_hooks`).

`universal.d.ts` declares only the globals every JS runtime has: `console`,
`setTimeout`/`clearTimeout`, `queueMicrotask`, `structuredClone`, `TextEncoder`/`TextDecoder`,
`URL`/`URLSearchParams`, `performance.now`, `crypto.getRandomValues` and `atob`/`btoa`. Adding
one is a layer decision, so it changes architecture.md too. This package's own `typecheck`
compiles it under `core.json` with `skipLibCheck` off.

## `pnpm check:core-types`

`tooling/scripts/check-core-types.mjs` lists both programs of every core package with
`tsc -p <config> --listFilesOnly`:

- `tsconfig.json` fails on any file under `@types/node`, and on any `lib.dom*`, `lib.webworker*`
  or `lib.scripthost` file;
- `tsconfig.test.json` fails on those lib files (Node types are allowed there);
- a core package without both files fails.

It lists an adapter's programs the same way: its `tsconfig.json` (the runtime files) and its
`tsconfig.worker.json` (the Worker program, where there is one) fail on any file under
`@types/node`. DOM and WebWorker are an adapter's platform, and its tests may use Node types. That's
what `packages/browser`'s `paths` mapping for exifr is for: without it, exifr's
`/// <reference types="node" />` brings Node's types into both programs, and the check fails.

When a file shouldn't be there, it says which file pulled it in (from `--explainFiles`).
