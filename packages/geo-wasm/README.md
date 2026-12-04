# @tpg-kit/geo-wasm

The optional Rust/WebAssembly accelerator for `@tpg-kit/geo`. It covers midpoints between two
lists, closest distances to point, line and circle targets, the spherical Voronoi diagram,
merged midpoint contours, the group-mode strategy and CSV parsing. The two Delusional kernels,
which ship as npm packages, come through here too. An adapter, not core
([D19](../../docs/decisions.md)): its generated loader uses `fetch`, `Response` and
`WebAssembly.instantiateStreaming`. Everything it does, `@tpg-kit/geo` can also do in plain JS.

Entry point: `.` (`src/index.ts`). Importing it loads nothing: the generated module is fetched
and compiled by `init()`.

```ts
import { setGeoBackend, findTopMidpoints } from '@tpg-kit/geo';
import { init, wasmKernels, delusionalKernels } from '@tpg-kit/geo-wasm';

// Install once at start-up. geo uses a kernel only while it's ready, so this can come first.
setGeoBackend({ wasm: wasmKernels, delusional: delusionalKernels, computeBackend: () => 'wasm' });
await init(undefined, { threads: navigator.hardwareConcurrency || 4 });
findTopMidpoints(listA, listB, target, 10); // now answered by WASM
```

## The API

- **Loading.** `init(source?, { threads? })` (also exported as `initWasm`). It resolves to `true`
  and is idempotent. `source` is the `.wasm` as a URL, a `Response` or bytes; without one, the
  generated loader fetches `src/wasm/geo_wasm_bg.wasm` next to itself (bundlers that understand
  `new URL(…, import.meta.url)` handle that). `threads` starts the thread pool (below). Without
  it there's no pool.
- **Readiness.** `wasmReady` is a `Readable<boolean>` (`fromReadable(wasmReady)` in Solid).
  `isWasmReady()` and `isThreadPoolReady()` are the plain reads. Known race: it
  turns ready before the pool is up, and a kernel called in between pins rayon to one thread.
- **For geo's slot** ([D31](../../docs/decisions.md)): `wasmKernels` (`WasmKernels`) and
  `delusionalKernels` (`DelusionalKernels`).
- **Called directly** (geo has no slot for them): `wasmComputeVoronoi` (cells for geo's
  `voronoiCellsToGeoJSON`), `wasmGenerateMergedContours`, `wasmComputeAllMidpoints`,
  `wasmComputeAllMidpointsFast` with `MidpointDataView`, and `wasmParseCSVBytes(file)`.
  `wasmComputeStrategy` and `wasmThreadCount` pass straight through to the generated
  `compute_strategy` and `get_thread_count`. The strategy blocks its thread, so call it in a
  Worker that runs its own `init`.
- **Delusional.** `initDelusional(source?, { threads? })` and `initPointProximity(source?,
  { threads? })`, with `delusionalMidpointReady` and `pointProximityReady` (Readables) and
  `isDelusionalReady()` and `isPointProximityReady()`. The app passes its bundler's URL for each
  package's `.wasm` (Vite's `?url` imports give one).

## Threads ([D35](../../docs/decisions.md))

The package's own code never constructs a Worker. The thread pool is started by the generated
wasm-bindgen-rayon helper (`src/wasm/snippets/…/workerHelpers.js`, the same one that's inside
both Delusional packages), and only when the app passes `threads`. Each pool worker loads the
module again with the shared memory. What the app must provide:

- **Cross-origin isolation:** `Cross-Origin-Opener-Policy: same-origin` and
  `Cross-Origin-Embedder-Policy: credentialless`, on the dev server, the preview server and the
  host. Without it, posting the shared memory to the workers fails.
- **ES-module workers** in its bundler. In Vite that's `worker: { format: 'es' }`. Also keep the
  Delusional packages out of dependency pre-bundling (`optimizeDeps.exclude`), so their `.wasm`
  and helper stay next to their loader.

When the pool can't start, `init` warns and the module runs single-threaded (rayon falls back to
the calling thread). When the browser can't make shared memory at all, `init` rejects, and geo
stays on plain JS. Each Worker that wants WASM runs its own `init` and installs its own kernels.

In Node the loader needs a `self`, because the helper listens on it at import. The tests give it
one in `src/test-setup.ts`.

## The strategy kernel's fix

`crate/src/strategy.rs` has one fix, which the owner approved. The kernel used to trap
(`unreachable`) on the inputs below; they now get an answer. Every input it answered before the
fix gives the same result, bit for bit (checked on 15,500 generated inputs).

- **Deep mode, when another team has more eligible members than mine** and I have at least two.
  Phase 1 sized each team's future by its own roster but sampled the shared futures for mine,
  and read past them. Now every team plays over my remaining rounds, as Monte Carlo and deep
  mode's own model of the opponents already did. A team with more members than rounds fields its
  best member for each round (the assignment search runs on the transpose). Phase 2 still picks
  such a team's members by index, because that path also runs on inputs the kernel answered
  before the fix.
- **An empty seed pool** (`poolSize` 0) with at least two of mine. Deep mode's refinement (depth 2
  or more, with an iteration, a refined candidate and a round-2 sample) and Monte Carlo's report
  read pool rows that aren't there, so Monte Carlo could trap too. Those runs now return the
  empty bail-out `[0, 0, 1]`, like the other inputs the kernel can't use.

## The build ([D36](../../docs/decisions.md))

The Rust crate is in `crate/`. The built output is committed in `src/wasm/`, so contributors
who only write JS never need Rust. `.gitattributes` stores the folder with no line-ending
conversion (`-text`): the rayon snippet (as wasm-bindgen copies it) and the hand-patched
`package.json` are CRLF, and `geo_wasm.js` and the two `.d.ts` files are LF.

`crate/build.sh` runs `wasm-pack build --target web --out-dir ../src/wasm/ --release --no-opt`
and then:

- passes `--remap-path-prefix` flags for the cargo registry (to `/cargo`) and the toolchain's
  rust-src (to `/rustc/<commit>`), appended to `.cargo/config.toml`'s rustflags with `--config`.
  Rust's panic locations would otherwise embed the builder's home directory.
  `src/home-paths.test.ts` fails if any file in `src/wasm/` holds an absolute home path;
- removes wasm-pack's `.gitignore` (`*`), which would hide the output from git;
- restores the committed `package.json` with `git checkout`. Old wasm-pack wrote
  `"sideEffects": false`, which broke the helper's `import('../../..')` under Vite. wasm-pack
  0.14 writes the same content with LF line endings.

`--no-opt` keeps the output exactly what wasm-bindgen writes, which is what was always
committed: without it, wasm-pack runs whatever `wasm-opt` it finds, and an old one fails on this
module after the files are already written.

**The toolchain the committed output was built with.** `rust-toolchain.toml` says only
`nightly`; pinning it is an open follow-up.

| | |
|---|---|
| Rust | the nightly dated 2026-02-10: `rustc 1.95.0-nightly (18d13b533 2026-02-09)`, `cargo 1.95.0-nightly (fe2f314ae 2026-01-30)`, with `rust-src` and `wasm32-unknown-unknown` |
| wasm-pack | 0.14.0, with `--no-opt` |
| wasm-bindgen | 0.2.106 (from `Cargo.lock`; wasm-pack fetches the matching CLI) |
| where | Linux or WSL. The crate needs nightly's `build-std` with atomics, and the Windows path never worked |

**To reproduce it.** A rebuild with this toolchain gives one of two known `.wasm` files: wasm-bindgen
0.2.106 orders two `__wbindgen_cast_*` imports differently from run to run. The two behave
identically, and every other file comes out the same every time.

| Blob | |
|---|---|
| `41fba6be94f3f71345b26c1100547f9059d0cf8f` | the committed one |
| `e7450a22e8c0706fff7508b6e7339d25c058aa93` | the other order of those two imports (the import, element, code and name sections) |

Before the fix to `strategy.rs` (above), the pair was `974b6330` (committed then) and `adfc751f`.

```sh
# In a checkout made by Linux git. In WSL, clone first: a Windows worktree's .git file points
# at a Windows path, and build.sh's `git checkout` step needs git to follow it.
bash packages/geo-wasm/crate/build.sh
git hash-object packages/geo-wasm/src/wasm/geo_wasm_bg.wasm   # one of the two blobs above
git status --porcelain packages/geo-wasm                       # nothing, or only the .wasm
```

If it gives the other blob and the Rust didn't change, restore the committed file: in
`packages/geo-wasm`, `git checkout -- src/wasm/geo_wasm_bg.wasm`. Any third blob means something
changed: the Rust, the toolchain or the flags.

With rustup, that's all. To build without letting cargo or rustup write to your home directory
(no installs, no registry updates), run it with a copy of the cargo registry, the nightly's
`bin` first on `PATH`, a copy of wasm-pack's cache, and a copy of wasm-pack itself (not a
symlink: wasm-pack writes `wasm-pack.stamp` next to its own binary). The remap makes the
location of the copies irrelevant:

```sh
NIGHTLY=~/.rustup/toolchains/nightly-x86_64-unknown-linux-gnu
ENV=/tmp/geo-wasm-env                        # anywhere: the remap hides it
mkdir -p "$ENV/cargo" "$ENV/cache" "$ENV/bin"
cp -r ~/.cargo/registry "$ENV/cargo/"        # the crates, for an offline build
cp -r ~/.cache/.wasm-pack "$ENV/cache/"      # wasm-pack's wasm-bindgen 0.2.106
cp ~/.cargo/bin/wasm-pack "$ENV/bin/"           # a copy: its stamp file goes here
CARGO_HOME="$ENV/cargo" XDG_CACHE_HOME="$ENV/cache" CARGO_NET_OFFLINE=true \
  PATH="$NIGHTLY/bin:$ENV/bin:/usr/bin:/bin" bash packages/geo-wasm/crate/build.sh
```

## Tests

The tests run in Node, single-threaded, with the `.wasm` loaded from bytes:

- **Equivalence** (`equivalence.test.ts`, `delusional.test.ts`): each kernel against geo's
  plain-JS answer on seeded synthetic inputs, through `setGeoBackend`. The tolerances, and where
  each comes from, are in `equivalence.test-utils.ts`. WASM uses R = 6371.0 km where turf uses
  6371.0088 km, and Delusional's distances differ from turf's by the same ratio. `find_best_pair`'s
  ranking uses `fast_inv_sqrt`, which is off by up to 1.75e-3.
- **Characterisation** (`characterisation.test.ts`): Voronoi cells checked against geo's
  distances; contours checked against geo's midpoints; every pair from the all-midpoints
  kernels; CSV against `@tpg-kit/import`'s `parseCSV`; and a SHA-256 of seeded Voronoi, contour
  and strategy output, so a rebuild that changes a result fails. For the strategy fix, the inputs
  the kernel trapped on (three triggers at every depth, pinned from the fixed build; the empty
  pool's bail-outs), and the inputs around them that never trapped, pinned from the build before
  the fix.
- **Loading and threads** (`index.test.ts`, `threads.test.ts`), and **no home paths**
  (`home-paths.test.ts`).

Browser-only, so not here: the thread pool itself, results under several threads, cross-origin
isolation, and loading from the default URL.
