# @tpg-kit/strategy

The closest-mode group strategy: given the field, which of my team's members should submit this
round. A core package: it runs anywhere, with no DOM and no Node
([architecture.md § Package conventions](../../docs/architecture.md#package-conventions)).

The algorithm (depth-1 fictitious play, the depth-2/3/4 nested lookahead, the Monte Carlo
playthrough) is Rust: `compute_strategy` in `@tpg-kit/geo-wasm` (`packages/geo-wasm/crate/src/strategy.rs`).
This package is the TypeScript around it:

- **Precompute** (`src/precompute.ts`). `precomputeWorkerInput(opts)` turns the groups, the
  target and a seed pool into the worker's input: each member's distance to the target, and to
  every seed in the pool (capped at 1500, reservoir-sampled above that). Pool distances are
  cached per member across calls. `buildSeedPool(groups)` pools the members' points.
- **The worker's message handler** (`src/strategyWorker.ts`). `createStrategyHandler(kernels,
  post)` flattens the input into typed arrays, runs the kernel, streams its progress and posts
  the ranked recommendations with the strategy report.
- **The client** (`src/client.ts`). `createStrategyClient(worker)` runs the precompute on the
  calling thread, hands the input to the Worker, drops replies to superseded requests and maps
  the replies onto `onProgress` / `onResult` / `onError`.
- **The types** (`src/types.ts`): `WorkerInput`, `WorkerOutput`, `StrategyRecommendation`,
  `StrategyReportData`, `StrategyProgress` and the rest. The groups (`ClosestGroup`,
  `ClosestGroupMember`, `PlayerData`) are `@tpg-kit/geo`'s.

Entry point: `.` (`src/index.ts`).

## The Worker the app writes ([D37](../../docs/decisions.md))

The package never makes a Worker and never touches `self`. The app writes the Worker's entry, a
few lines that install `@tpg-kit/geo-wasm` in that thread and route messages to the handler:

```ts
// The app's Worker entry, e.g. src/workers/strategy.worker.ts (a WebWorker program).
import { init, wasmComputeStrategy, wasmThreadCount } from '@tpg-kit/geo-wasm';
import { createStrategyHandler, type WorkerInput } from '@tpg-kit/strategy';

const handle = createStrategyHandler(
  {
    init: () => init(undefined, { threads: self.navigator?.hardwareConcurrency ?? 4 }),
    computeStrategy: wasmComputeStrategy,
    threadCount: wasmThreadCount,
  },
  (msg) => self.postMessage(msg),
);
self.onmessage = (event: MessageEvent<WorkerInput>) => handle(event.data);
```

The calling side passes a function, so the Worker is made on the first hand-off (and not at all
for an empty field or a failed precompute):

```ts
import StrategyWorker from './workers/strategy.worker?worker';
import { createStrategyClient } from '@tpg-kit/strategy';

export const strategy = createStrategyClient(() => new StrategyWorker());
strategy.runStrategy({ currentTarget, targetMode, circleRadius, lineEnd, myGroupId, allGroups, seedPool,
  samplingSeed, maxIterations, algorithm }, { onProgress, onResult, onError });
strategy.cancelStrategy();
```

`createStrategyClient(worker)` takes the Worker itself too; it's wired on the first hand-off.

### The thread pool ([D35](../../docs/decisions.md))

`init`, called once on the first message, starts geo-wasm:

- `init(undefined, …)` (or the app's `?url` for the `.wasm`), with
  `{ threads: self.navigator?.hardwareConcurrency ?? 4 }`, evaluated on the first message.
- When the pool fails (no cross-origin isolation), geo-wasm's `init` warns and runs on one thread.
- Every message waits for the handler's one `init` promise, which settles after the pool.
  geo-wasm's own ready flag turns before the pool is up; the handler doesn't use it.
- A failed load fails every later message with the same error: the failed promise is kept.

The pool needs what geo-wasm's README lists: COOP `same-origin` and COEP `credentialless`, and
ES-module workers in the bundler. geo-wasm logs the pool; the handler's ready line doesn't say
how many threads were asked for.

### The calling thread's geo backend

Precompute's distances come from `@tpg-kit/geo`'s `batchClosestDistances`, which uses whatever
backend the app installed on that thread (`setGeoBackend`, [D31](../../docs/decisions.md)). The
backend matters: WASM's haversine uses R = 6371.0 km where geo's plain-JS path (turf) uses
6371.0088 km, and a different distance can change the recommendation.

## Known limits

- The app's land seed pool (ten thousand places) is over the cap of 1500, so precompute samples
  a new pool on every call: the pool-distance cache never hits, and the input changes from run
  to run (`Math.random`).

Fixed in the kernel (geo-wasm's README has the details): the kernel used to trap, and the handler
replied with the error `unreachable`, in two cases:

- **Deep mode, when another team had more eligible members than mine** and I had at least two
  (between teams of the same size, one of mine disabled was enough). Now every team plays over
  my remaining rounds, and a bigger team fields its best members.
- **An empty seed pool** (`poolSize` 0) with at least two of mine, wherever the kernel would read
  it: deep mode's refinement (depth 2 or more), and Monte Carlo too. Those runs now get the
  kernel's empty bail-out: `done` with no recommendations, as for the other inputs it can't use.

Every other input gives the same result as before the fix, bit for bit.

## Tests

- **Golden digests** (`src/golden.test-utils.ts` says how they're recorded, and names the four
  cases recorded from the fixed kernel):
  - `strategyWorker.golden.test.ts`: the handler on geo-wasm's real kernel (from bytes,
    single-threaded), 21 cases: every depth, the defaults precompute sends, Monte Carlo, the
    kernel's bail-outs, the inputs the kernel trapped on before the fix, the handler's own errors,
    messages queued before the load and one after another. The whole message sequence, bit for
    bit;
  - `strategyWorker.init-fails.golden.test.ts`: a kernel that can't load;
  - `client.golden.test.ts`: one script of runs, superseded runs, cancels, error replies and
    Worker errors: every callback, every message to the Worker, when the Worker was made;
  - `precompute.golden.test.ts`: the inputs for point, line and circle targets, the cache, and
    oversized pools.
- **The new code's own behaviour** (`strategyWorker.test.ts`, `client.test.ts`): one load for
  every message, what the kernel is handed and how its answer is decoded, both ways in to the
  client.

Browser-only, so not here: results under several threads.
