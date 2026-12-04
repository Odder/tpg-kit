# @tpg-kit/bracket

A seeded single-elimination tournament (TPG Tournament), read off Challonge and solved exactly. A
core package: it runs anywhere, with no DOM and no Node
([architecture.md § Package conventions](../../docs/architecture.md#package-conventions)).

- **Reading Challonge** (`src/challonge.ts`). `parseChallongeModule(html, slug, fetchedAt)` lifts
  the bracket out of the embed page Challonge serves at `/:slug/module` (its `TournamentStore`
  JSON). A match's side is a seeded player or the winner of an earlier match, and the prereq wins
  over the player. `toSnapshot` and `fromSnapshot` give the JSON form, with `roundTitles` as a
  record.
- **The tree** (`src/bracket.ts`). `buildBracket` rebuilds the final's tree: vertical order, round
  names (a play-in round is "Preliminary"), each player's route, the four quarters and where two
  players can meet (`meetingMatch`, `sideInMatch`).
- **The forecast** (`src/forecast.ts`). `forecastBracket(bracket, winProb)` solves the bracket in
  closed form, bottom-up. The independent subtrees need no Monte Carlo. It gives every player's
  odds of reaching each round and of winning, conditioned on the results so far (or not, or on
  pins, or on a re-seeded draw). `opponentsAt`, `meetProbability`, `eliminators` and
  `pathDifficulty` read it.
- **Draw luck and leverage** (`src/luck.ts`). `computeDrawLuck` re-seeds the field into the same
  bracket thousands of times and places each player's real draw in their own distribution.
  `computeLeverage` re-solves every match that's ready both ways, and `rootingInterest` says who a
  bystander should root for.
- **The analysis** (`src/analysis.ts`). `splitDraws` builds the win matrix from the coverage
  model's win and draw matrices (`@tpg-kit/worldcup`'s `pairwiseStrength`). Also here: the seeding
  against the model (`seedCheck`, `seedAgreement`), how balanced the quarters are
  (`sectionStrengths`), and results against the model (`playedMatches`, `playerForm`,
  `chalkReport`).
- **The rest.** `findMe` says which entrant is the signed-in user (`src/me.ts`). `getTargetPool`
  draws land without Antarctica (`src/targets.ts`). The registry of tournaments and the copy of a
  shared link's preview live in `src/page-meta.ts`.

Entry point: `.` (`src/index.ts`).

```ts
import { buildBracket, fromSnapshot, forecastBracket, parseChallongeModule, splitDraws } from '@tpg-kit/bracket';
import { pairwiseStrength } from '@tpg-kit/worldcup';

const data = parseChallongeModule(html, 'tpgtournament3', Date.now()); // or fromSnapshot(snapshot)
const bracket = buildBracket(data);
const { win, draw } = pairwiseStrength(rows, seedCount); // rows aligned to data.participants
const forecast = forecastBracket(bracket, splitDraws(win, draw));
forecast.champion; // Float64Array: P(player i wins it all)
```

## What the app passes in

The package reads no settings, no storage and no URL.

- **The tournament.** The tournament snapshots are real tournaments with real players' names, so
  they aren't in git ([D24](../../docs/decisions.md)), and the tool reads them at runtime from the
  Worker. The app fetches the module page and hands it to `parseChallongeModule`, or hands
  a snapshot to `fromSnapshot`. The fetch and the fallback belong with the app or
  `@tpg-kit/client`; they aren't here.
- **Who the user said they are**: `findMe(slug, participants, names, alias?, overrides)`.
  `overrides` maps a tournament's slug to an entrant's name, or to null for "not me". The app keeps
  them (stored under `tpg_tt_me`).
- **The alias map**, as `@tpg-kit/worldcup`'s `AliasResolver`.
- **The land maps.** `getTargetPool` samples `@tpg-kit/targets`' land pool, which draws with the
  OpenStreetMap maps the app installs on that thread (`setGeocoderPlatform`, `setOsmMaps`,
  [D31](../../docs/decisions.md)). Without them it falls back to the sphere, with a warning and
  without caching.

## The Worker the app writes ([D37](../../docs/decisions.md))

The package never makes a Worker and never touches `self`. The two heavy jobs (the pairwise
round-robin and the draw-luck lottery) need nothing installed, so the entry is three lines:

```ts
// The app's Worker entry, e.g. src/workers/bracket.worker.ts (a WebWorker program).
import { createBracketHandler, type BracketWorkerRequest } from '@tpg-kit/bracket';

const handle = createBracketHandler((msg) => self.postMessage(msg));
self.onmessage = (event: MessageEvent<BracketWorkerRequest>) => {
  void handle(event.data);
};
```

The calling side passes a function, so the Worker is made on the first job. Make one client for
the page: the client holds the Worker.

```ts
import BracketWorker from './workers/bracket.worker?worker';
import { createBracketClient } from '@tpg-kit/bracket';

export const bracketJobs = createBracketClient(() => new BracketWorker());
const pairwise = await bracketJobs.pairwiseInWorker(rows, seedCount); // null: superseded
const luck = await bracketJobs.luckInWorker(data, winProb, 2000, (done, total) => {});
```

`createBracketClient(worker)` also takes the Worker itself, and wires it on the first job. Each
kind keeps one job in flight. A new job of that kind cancels the one before and resolves that
job's promise with null. A crash rejects every job in flight.

## Tests

- `bracket.test.ts` (37 tests). Its name-matching and who-am-I fixtures are synthetic.
  The manual pick goes through the `overrides` argument. The snapshot tests run on stand-ins with
  the real snapshots' shapes (`src/stand-in.test-utils.ts`: 86 entrants all played, 81 none
  played; the names, ids, draw and results are generated).
- **Golden digests** (`src/golden.test-utils.ts` says how they're recorded). Math.random is seeded.
  - `forecast.golden.test.ts`: 56 generated tournaments (18 sizes from 2 to 86 entrants, none,
    some and all played, and the two snapshot shapes). Each goes through the tree, five forecasts,
    every per-player reading, leverage and the analysis, bit for bit.
  - `luck.golden.test.ts`: draw luck for each, with an rngSeed and with Math.random's, and its
    progress.
  - `challonge.golden.test.ts`: the parser over generated module pages and broken ones, the
    snapshot round trip and the registry; `findMe` with its overrides; and `getTargetPool` with
    the OpenStreetMap maps.
  - `worker.golden.test.ts`: the handler through 5 scripts (pairwise, luck, a cancel mid-run, two
    jobs at once, an error, the default redraws, a cancel before its job). Every reply, in order.
  - `client.golden.test.ts`: one script of jobs, supersedes, a stale reply, an error and two
    crashes.
- **The new code's own behaviour** (`worker.test.ts`, `client.test.ts`): one state per handler and
  per client, and both ways in. `contract.test.ts` keeps `page-meta.ts` import-free, because the
  Pages Function bundles it on its own.

`@tpg-kit/geocoder` and `@tpg-kit/geodata` are devDependencies, for the target pool's maps.
