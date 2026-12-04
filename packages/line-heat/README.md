# @tpg-kit/line-heat

Line Heat: where a lines TPG's lines go. A round is scored on the distance to the nearest of its
lines, so this draws thousands of rounds with the TPG's own generator (`@tpg-kit/targets`, the
code a host's Generate button runs) in a pool of Workers, and adds them up on a grid. A core
package: it runs anywhere, with no DOM and no Node
([architecture.md § Package conventions](../../docs/architecture.md#package-conventions)).

- **The grid and its kernels** (`src/grid.ts`). `gridFor(box)` cuts the finest "nice" grid under
  120,000 cells. Per round, `addRound` deposits each line's length in the cells it crosses
  (`depositSegment`, a random-phase walk that is exact on average) and measures every cell
  centre's distance to the nearest line (`nearestField`, exact, pruned by blocks), into
  `HeatSums`: line length, line ends, the summed gap and the rounds with a line within each of
  `WITHIN_KM`. `addSums` merges two.
- **The statistics** (`src/stats.ts`). Line traffic (km of line per km² per round,
  `trafficOf`), the draw area's average (`drawAreaMean`), the share of rounds with a line within
  r (`withinOf`), the typical gap (`gapOf`), quantiles and the readout at a spot (`readoutAt`).
- **The presets** (`src/presets.ts`). Line TPGs rebuilt from a public board, for games this
  browser doesn't host: `presets()` (today European Lines, `europeanLines()`), each with its
  settings, line count, scoring in words, board and what was fitted rather than read. Their
  settings start from `defaultGeneration` in `@tpg-kit/targets`.
- **The worker's message handler** (`src/worker.ts`). `createLineHeatHandler(post)`: a `pilot`
  request draws a few rounds and answers with the box the lines cover; a `run` request draws its
  rounds on a grid and posts the sums every ~250 ms, handing their arrays over.
- **The client** (`src/client.ts`). `createLineHeatClient(spawnWorker, options)`: `runLineHeat`
  pilots on one Worker, cuts the grid, shares the rounds over the pool and reports the running
  total.

Entry point: `.` (`src/index.ts`).

The host's own line generators aren't here: the page reads the host's contexts and makes a TPG
of each line generator itself (the tool, later).

## The Worker the app writes ([D37](../../docs/decisions.md))

The package never makes a Worker and never touches `self`. The app writes the Worker's entry, a
few lines that install what that thread draws from and route messages to the handler:

```ts
// The app's Worker entry, e.g. src/workers/line-heat.worker.ts (a WebWorker program).
import { osmMaps, setGeocoderPlatform } from '@tpg-kit/geocoder';
import { setOsmMaps } from '@tpg-kit/targets';
import { createLineHeatHandler, type LineHeatRequest } from '@tpg-kit/line-heat';

// Land, water and country draws (European Lines) need the geocoder's maps in this thread (D31).
setGeocoderPlatform({
  baseUrl: new URL(`${import.meta.env.BASE_URL}data/`, self.location.href).href,
  fetch: (url) => fetch(url),
});
setOsmMaps(osmMaps);

const handle = createLineHeatHandler((msg, transfer) => self.postMessage(msg, transfer));
self.onmessage = (event: MessageEvent<LineHeatRequest>) => {
  void handle(event.data);
};
```

The handler draws with the OpenStreetMap maps, so the Worker never needs
`setBoundariesLoader` (only Fair Draw's Natural Earth draws do). The transfer list is typed
`ArrayBufferLike[]`, which `postMessage` takes as it is.

The calling side passes a function that makes one Worker. A run makes its pool through it and
terminates every Worker when it ends, fails or is cancelled:

```ts
import LineHeatWorker from './workers/line-heat.worker?worker';
import { createLineHeatClient, presets } from '@tpg-kit/line-heat';

export const lineHeat = createLineHeatClient(() => new LineHeatWorker(), {
  hardwareConcurrency: () => navigator.hardwareConcurrency,
});

const tpg = presets()[0];
const run = lineHeat.runLineHeat({ ...tpg.settings, targetCount: tpg.lines }, 2000, {
  onGrid: (grid, sample) => {},
  onSums: (total, roundsPerSecond) => {}, // the same total object every time, mutated
  onDone: () => {},
  onError: (message) => {},
});
run.cancel();
```

Make one client for the page: run ids count per client.

### The pool

- One Worker fewer than the cores, at least 1, at most 6, with the cores read from
  `options.hardwareConcurrency()` at every run; unknown (or 0) gives 3 Workers.
- Each Worker comes from `spawnWorker()`, the app's.
- The pilot runs first, the others once its box arrives.

## Tests

- A pilot that draws no lines (a points TPG, which the page never runs) answers with an inside-out
  box, and `gridFor` makes a 7,200 × 3,600 grid of it (about 1.9 GB of sums).
- A `sums` reply's `ms` isn't read by the client.
- The client stops a run by terminating its Workers; it never sends the handler's `cancel`.

## Tests

- **Golden digests** (`src/golden.test-utils.ts` says how they're recorded). Math.random is seeded
  and `performance.now` steps a fixed
  amount per call, so draws, posting rhythm and timings repeat:
  - `worker.golden.test.ts`: the handler, 20 cases: pilots and runs over the world, land, wrapped
    lines, custom GeoJSON with the line rules, pairs and intersect anchoring, points only and
    European Lines; small, odd, coarse, wide and whole-world grids; zero rounds, cancels, a run
    superseded, two pilots at once, and errors while preparing, drawing and on a bad grid. Every
    reply, its transfer list and the order, bit for bit;
  - `client.golden.test.ts`: one script of 13 runs: every Worker made, message sent, terminate
    and callback, for core counts from 0 to 32;
  - `pipeline.golden.test.ts`: the client and the handler together, 1 to 6 Workers in this
    thread: every callback and the totals;
  - `grid.golden.test.ts`: every function of `grid.ts` and `stats.ts` over seeded inputs;
  - `presets.golden.test.ts`: the presets, field for field, except the source line.
- `grid.test.ts`: the deposit against the exact length, the field against brute force and
  against `@tpg-kit/geo`'s scoring distance.
- **The new code's own behaviour** (`worker.test.ts`, `client.test.ts`): one state per handler,
  the transfer lists, when Workers are made and how many.

The OpenStreetMap draws read `@tpg-kit/geodata`'s files through `@tpg-kit/geocoder`, both
devDependencies, as the app's Worker entry installs them.
