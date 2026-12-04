# @tpg-kit/worldcup

The World Cup forecast: 17 groups of four into a Round of 32, played as closest-wins matches over
each player's coverage. A core package: it runs anywhere, with no DOM and no Node
([architecture.md § Package conventions](../../docs/architecture.md#package-conventions)).

Everything reads off one matrix: each player's distance to every seed in a pool of land
locations (`buildDistanceRows`, `src/matrix.ts`). A match is one random seed, and the closer
player wins.

- **The rules** (`src/standings.ts`). `buildGroupTable` (3 points a win, then head-to-head or a
  mini-table, then the lowest cumulative distance), `rankRunnersUp` for the 15 wildcards and the
  fixed `R32_TEMPLATE`.
- **The Monte Carlo** (`src/simulate.ts`). `runTournamentSimulation` plays thousands of cups with
  every real result pinned: each player's odds of every stage, who stands in each bracket slot,
  and who meets whom (`getKnockoutPath`). `computeDrawLuckMonteCarlo` re-draws the groups to say
  how kind the real draw was, and `computeMatchupStats` gives one match's exact odds over the
  whole pool.
- **The analytics** (`src/analytics.ts`). `pairwiseStrength` is the round-robin of everyone
  against everyone, and `computeAnalytics` adds power seeds, group strength, form against the
  model and upsets. The Bribe Tracker™ (`computeBribeTracker`) is a joke that pools draw luck and
  form into one verdict.
- **The rest.** `computeTerritory` colours the map by where a player ranks at each seed
  (`src/territory.ts`). `matchPlayers` resolves roster names against the player data through the
  community alias map (`src/matching.ts`). `parseWorldCupCsv` and `matchStartMs` read the
  schedule (`src/api.ts`).

Entry point: `.` (`src/index.ts`).

```ts
import { buildDistanceRows, parseWorldCupCsv, runTournamentSimulation, type SimInput } from '@tpg-kit/worldcup';

const data = parseWorldCupCsv(csvText, Date.now());
const rowsByName = await buildDistanceRows(pinsByName, seeds); // name → Float64Array over the seeds
const input: SimInput = { players: data.players, rows: data.players.map((p) => rowsByName.get(p.name) ?? null),
  seedCount: seeds.length, matches: data.matches, groups: data.groups };
const results = await runTournamentSimulation(input, { iterations: 10_000 });
```

## What the app passes in

The package reads no settings, no storage and no URL.

- **The data source.** The page URL, the CSV URL and the organiser's name live in R2 behind the
  Worker, and are never in git. The app fetches the CSV (cache-busted, `cache: 'no-store'`) and
  hands the text to `parseWorldCupCsv(text, fetchedAt)`. The fetch belongs with the app or
  `@tpg-kit/client`; it isn't here.
- **The organiser**: `computeBribeTracker(analytics, drawLuck, { organiser })`. Eight of its
  verdicts name the cup's organiser, so the app passes the name from that config. Without one they
  say "the organiser" (two of the eight then read a little oddly, which is fine for a fork).
- **The overrides**: `matchPlayers(names, users, overrides, alias?)`. `overrides` is required: a
  roster name maps to a source id, or to null for "no data". The app keeps them (under
  `tpg_wc_player_overrides`, shared by the World Cup, the tournament and the board's field
  strength). Storing them belongs to `@tpg-kit/browser`.
- **The alias map**, as an `AliasResolver` (`namesFor`, `handleFor`), from the Worker's
  `/aliases`.
- **The geo backend.** `buildDistanceRows` uses `@tpg-kit/geo`'s `batchClosestDistances`, and so
  whatever backend the app installed on that thread (`setGeoBackend`,
  [D31](../../docs/decisions.md)). The backend changes the matrix: WASM's haversine uses
  R = 6371.0 km where the plain-JS path uses 6371.0088 km.
- **The runtime's locale and time zone data**, as they always were: the tables, the bracket
  candidates and the power seeds break ties with `localeCompare` in the default locale, and
  `matchStartMs` reads Europe/Copenhagen's offset from the runtime's time zone data.

## The Worker the app writes ([D37](../../docs/decisions.md))

The package never makes a Worker and never touches `self`. The simulation, the lottery and the
analytics need nothing installed, so the entry is three lines:

```ts
// The app's Worker entry, e.g. src/workers/worldcup.worker.ts (a WebWorker program).
import { createWorldCupHandler, type WorkerRequest } from '@tpg-kit/worldcup';

const handle = createWorldCupHandler((msg) => self.postMessage(msg));
self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  void handle(event.data);
};
```

The calling side passes a function, so the Worker is made on the first job. Make one client for
the page: the client holds the Worker.

```ts
import WorldCupWorker from './workers/worldcup.worker?worker';
import { createWorldCupClient } from '@tpg-kit/worldcup';

export const worldcup = createWorldCupClient(() => new WorldCupWorker());
const results = await worldcup.simulateInWorker(input, 10_000, (done, total) => {}); // null: superseded
const luck = await worldcup.lotteryInWorker(input, 30_000);
const analytics = await worldcup.analyticsInWorker(data, rows, seedCount);
```

`createWorldCupClient(worker)` also takes the Worker itself, and wires it on the first job. Each
kind keeps one job in flight. A new job of that kind cancels the one before (the worker stops at
its next chunk) and resolves that job's promise with null. A crash rejects every job in flight.

## Tests

- `worldcup.test.ts` (its `matchPlayers` fixtures are synthetic) and `analytics.test.ts`.
- **Golden digests** (`src/golden.test-utils.ts` says how they're recorded). Math.random is seeded
  and `localeCompare` is pinned to en-US.
  - `worldcup.golden.test.ts`: 6 generated cups through the engine (two simulations, every
    knockout path, two lotteries, the analytics, the tables, matchups, territory and statistics);
    the Bribe Tracker with an organiser and without one; the CSV parser over the cups and broken
    files; the dates, the constants and the normal-distribution helpers; roster matching; and the
    distance rows over `@tpg-kit/geo`.
  - `worker.golden.test.ts`: the handler through 3 scripts (a simulation, a lottery on its budget
    alone, the analytics, a cancel mid-run, a broken input, two jobs at once). Every reply, in
    order, bit for bit.
  - `client.golden.test.ts`: one script of jobs, supersedes, stale replies, an error and two
    crashes.
- **The new code's own behaviour** (`worker.test.ts`, `client.test.ts`, `bribes.test.ts`): one
  state per handler and per client, both ways in, and the organiser option (put in literally).
