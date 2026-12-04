# @tpg-kit/board

The public board's engine: what a host publishes, and how the board reads it, with the field
strength, the community seasons and the games directory's pure parts. A core package: it runs
anywhere, with no DOM and no Node
([architecture.md § Package conventions](../../docs/architecture.md#package-conventions)).

- **The snapshot** (`src/snapshot.ts`). `buildSnapshot(args)` bakes a competition into the
  self-contained, versioned, privacy-safe document a board renders: standings, rounds, rows,
  competitors and their colours, stats, the rules, the scoring for the Scoring page, the seed
  pool and the live round's info. It's pure and synchronous: what needs `await` (public ids, the
  seed pool, target labels) is worked out first and handed in. `snapshotToKML` and
  `roundTargetsKML` give its KML. Each new board also records the engine that baked it
  (`engine`: `@tpg-kit/scoring`'s `SCORING_ENGINE`, [D48](../../docs/decisions.md)), and
  `engineDiffers(snapshot)` says whether that's another engine than the one replaying it, which
  is all a board uses it for. A board baked before has no `engine`, and reads as not differing.
  Each round carries the engine that scored its rows (`SnapshotRound.engine`, [D50](../../docs/decisions.md)):
  the round's `scoredBy`, which the host's lock stamps. `engineDiffers(round)` reads it the same way, and
  a round without one (locked before rounds recorded it) is unknown, never the board's `engine`.
- **Public ids** (`src/public-ids.ts`). No Discord id reaches a board: `bakePublicIds` works out
  what everyone goes by (a keyed hash under the board's salt), `toPublicInputs` remaps a
  competition, and `assertNoDiscordIds` is the last check before anything goes out.
- **The live round** (`src/live-feed.ts`, `src/live.ts`, `src/bot-read.ts`, `src/survival.ts`).
  `live-feed.ts` is the contract with the Cloudflare Worker that reads the round in play from the
  TPG bot: the feed's shape and `livePlayerId`, which the Worker and the public ids compute the
  same way. The Worker imports it through a second entry, `@tpg-kit/board/live-feed`, that brings
  nothing else (the root reaches DOM-typed code a Worker program can't take).
  `foldLiveRound(snapshot, feed)` scores the feed's posts with the host's own engine and
  folds them over the board, as the host's publish would. `survival.ts` says who's safe, at risk,
  not submitted or out on a gauntlet board while a round is live.
- **Display helpers** (`src/display.ts`: the board's pages and the Games pages share them,
  D59). Distances and points as the board shows them (`fmtKm`, `fmtPts`, `fmtMeters`, `fmtDist`;
  two decimals of a km on the board, which the Games pages' tight columns set to 0), the 5K
  (bullseye) tallies (`is5K`, `fiveKHits`, `fiveKLeaders`, `fiveKCountriesFrom`, which takes the
  country lookup as a function), how fresh the live round is (`updatedAgo`) and a competitor's
  round-by-round record (`playerHistory`). The formatters use `toLocaleString`.
- **Replays** (`src/sandbox.ts`, `src/breakdown.ts`). The Scoring page's sandbox scores example
  submissions with the real engine (`scoreSandbox`), and a real round loaded in
  (`entriesFromRound`) scores to exactly what the board shows. Score breakdowns (`roundBreakdowns`,
  `breakdownFor`, `seasonBreakdown`) come from that same replay, rule by rule.
- **The rest.** Page titles and link previews (`src/page-meta.ts`), the baked seed pool
  (`src/pool-seeds.ts`), competitors as names (`src/roster.ts`), romanised search and sort for
  names in any script (`src/translit.ts`), links into the analysis tools (`src/analyse-link.ts`)
  and a thread link's `discord://` form (`src/discord-link.ts`).

### Field strength

The Players, Seeds and Head-to-head tabs' analysis (`computeFieldStrength`,
`src/field-strength.ts`), built on the World Cup's pipeline (`@tpg-kit/worldcup`): each
competitor's coverage as a distance row over a pool of seeds.

- **The seed pool.** The board's baked pool (`poolSeeds`: the competition's own draw area). An
  older board carries its draw settings instead, sampled here and kept for the session per
  settings. Otherwise, or when that sampling fails, 40,000 seeds from `@tpg-kit/targets`' land
  pool.
- **The pins.** Each name on the board matched against the app's player data (`matchPlayers`,
  with the manual overrides), then that player's submissions. Or the dev demos' `demoPins`, keyed
  by lowercased name. A team covers what its nearest member covers.
- **The readings.** `strength` is each competitor's expected score against the whole field
  (`pairwiseStrength`). The format-aware seed (`seedByKey`, `seedMetric`) is the projected
  total, from the points the board gave each rank, or on a gauntlet the average finish over 400
  seeded eliminations. Per competitor, `territoryFor` colours the pool by where they rank,
  `matchupsFor` lists their strongest and weakest opponents, and `strengthOf` and `rowOf` read
  the result. `poolBounds` frames an area pool's map.

With fewer than two players found, the result's `matched` is below 2 (the board's empty state).
A run that throws gives an empty result and a warning.

```ts
import { computeFieldStrength, matchupsFor, territoryFor } from '@tpg-kit/board';

const fs = await computeFieldStrength(board, {
  onProgress: (p) => {}, // { phase, done?, total? }
  players: { load: () => source.players(), submissions: (id) => source.points(id), overrides },
  prepare: () => geoReady, // the geo backend the app installs
});
if (fs.matched >= 2) {
  const territory = territoryFor(fs, key); // { colors: one per seed, goldenShare }
  const rivals = matchupsFor(fs, key); // { strongest: [{ key, win }, …], weakest: […] }
}
```

### Seasons

A community season, finished or still live, baked into one file for the Season Explorer
(`SeasonFile`, `src/season/types.ts`): its rounds, targets, results, posts, finds and
eliminations, with Mystery's extras (finder order, the host's own photos) as optional fields.

- **The explorer's views** (`src/season/derive.ts`): a player's season round by round
  (`playerRounds`, `finishLine`), the elimination race after any round (`eliminationRace`: the
  average rank over that round and the two before it, worst first), finder speed, where a result
  sits on the map (`resultLatLng`: a 5K is claimed without coordinates, so it sits on the target),
  and the continent colours and labels the page shares.
- **The stats page's tables** (`src/season/tables.ts`): one row per round, the hot seats, every
  cut with the race behind it and a note when the race alone doesn't explain it (a 5K, a
  tiebreak, a tie, a player who left), a player's game log, the whole season as one grid, and the
  records.
- **The tracker KML** (`seasonToKML`, `src/season/kml.ts`): every counted submission per round,
  official ranks included, in the same My Maps dialect as a board's `.kml`
  (`@tpg-kit/kml`'s writer), so a Tracker import reads it like any game. The Worker builds a
  season's KML from its R2 copy through a second entry, `@tpg-kit/board/season-kml`, that brings
  nothing else (the root reaches DOM-typed code a Worker program can't take).

The season files themselves hold real players' names, so they live in R2 and the Worker serves
them (D24). The tests read a synthetic stand-in (`src/season/stand-in.test-utils.ts`).

```ts
import { cutRows, eliminationRace, seasonToKML, type SeasonFile } from '@tpg-kit/board';

const race = eliminationRace(season, 12); // after round 12, worst average first: [{ name, avg, ranks }, …]
const cuts = cutRows(season); // one row per player out: { n, player, ranks, avg, next, margin, note }
const kml = seasonToKML(season); // '<?xml version="1.0" encoding="UTF-8"?>
<kml …'
```

### Games

The pure parts of the games directory, a spectator view over the official TPG API:

- **The API's shapes** and the views the pages render (`src/games/types.ts`).
- **Season scoring** (`src/games/scoring.ts`). The API carries no points, so
  `scoreRoundSubmissions` scores a round from each submission's distance to the target: distance
  points, ranking points over the field and one bonus (a 5K's, or the top three tie groups'),
  with submissions within 40 m of each other tied and every 5K pooled at the top.
  `computeSeasonStandings` adds a season up. The field size is the official one where the API is
  known to have lost a submission (`officialFieldSize`, `src/games/corrections.ts`).
- **Display helpers** (`src/games/format.ts`): a player's clean display name, the matching key
  for names across sources, avatar initials, round dates, points, and a country's flag code.
- **The official leaderboard sheets' parser** (`parseLeaderboardCsv`, `src/games/sheets.ts`):
  a "Points Leaderboard" tab as CSV, its columns found by header.

```ts
import { computeSeasonStandings, parseLeaderboardCsv, scoreRoundSubmissions } from '@tpg-kit/board';

const rows = scoreRoundSubmissions(round, submissions); // place, 5K, distance and points per submission
const standings = computeSeasonStandings(rounds, submissionsByRound, names);
const sheet = parseLeaderboardCsv(csv); // { rounds: [241, 242, 243], rows: [{ place, name, total, perRound }, …] }
```

Entry point: `.` (`src/index.ts`).

```ts
import { buildSnapshot, foldLiveRound, scoreSandbox, entriesFromRound, sandboxRoundOf } from '@tpg-kit/board';

const board = buildSnapshot({ title: 'Spring Cup', rounds, format, teams, nameOf, scorer: 'closest',
  lowerWins: false, status: 'live', includeImages: false, generatedAt: Date.now(), scoring });
const live = foldLiveRound(board, feed, { isLand }); // the board with the round in play scored
const round = board.rounds[0];
const replay = scoreSandbox(board.scoring!.current, board.scoring!.format, sandboxRoundOf(round),
  entriesFromRound(round), { isLand }); // round.rows, place for place and point for point
```

## What the app passes in

The package reads no settings, no flags and no `window`.

- **`{ isLand }`** on `scoreSandbox`, `roundBreakdowns`, `breakdownFor`, `seasonBreakdown` and
  `foldLiveRound`: is a point on land? The engine asks only when a formula reads `isLand`
  (`@tpg-kit/scoring`'s option of the same name). Pass the same check the host scored with, or a
  replay of a land formula can differ from the board. Without one, every point counts as land.
- **`{ analysisLinks, origin }`** on `analyseRoundUrl`, `openRoundUrl`, `predictRoundUrl` and
  `coverageMatchupUrl`: `analysisLinks` is the app's flag of that name (`@tpg-kit/links`'
  `toolPath`), and `origin` is the site the links start with (the app passes its own).
- **`bakePoolSeeds`** samples with `@tpg-kit/targets`, so a draw area that needs country
  boundaries needs the app's `setBoundariesLoader` installed.
- **`players`** on `computeFieldStrength` (`FieldPlayers`): the app's player data source.
  - `load()` gives the player list, most data first.
  - `submissions(sourceId)` gives one player's points.
  - `overrides` are the manual roster matches the World Cup and the tournament share (stored
    under `tpg_wc_player_overrides`). Storing them is `@tpg-kit/browser`'s. Absent means none.

  The matching stays here. With neither `players` nor `demoPins`, a run ends as it does when the
  player fetch fails: an empty result and a warning.
- **`prepare`** on `computeFieldStrength`: awaited first. The app installs its geo backend
  (`setGeoBackend`, D31) and `prepare` waits until it's ready. Without one, the distances take
  whatever is installed (nothing: geo's JS path). The backend changes the numbers: WASM's
  haversine uses R = 6371.0 km where the plain-JS path uses 6371.0088 km.
- **The maps behind the seed pool**: the land pool and an older board's draw area sample with
  `@tpg-kit/targets`, so they need the app's `setOsmMaps` (and `setBoundariesLoader` for a country
  area). Without the maps, the land pool falls back to uniform-on-sphere seeds, uncached so the
  next run retries, and an older board's land or country area falls back to the land pool.
- **The runtime's locale and time zone**, as they always were: `fmtDay` and `formatRoundDate`
  print a date in the default locale and the local time zone, `formatPoints` groups digits the
  default locale's way, and the season views break ties by name with the default collation.

## Known limits

- `roundBreakdowns` and `seasonBreakdown` cache by round and by board, as they always have: for
  one round object, the first call's land check is the one its breakdowns keep.
- A host's manual tie (a "score as" link) isn't something the sandbox can model, so a row tied
  that way may replay differently; the board shows no breakdown for a row whose replay differs.
- With tie mode `none` and a formula that reads a row's rank, two rows at exactly the same
  distance can swap places and points in a sandbox replay (4 of 20,045 rows in one audit).
- The field strength keeps a player's pins under their name as the board writes it, lowercased,
  but looks a competitor's members up trimmed and lowercased. So a name written with spaces
  around it on every row gets no coverage. `field-strength.test.ts` pins it.
- The field strength's area pools stay cached per draw settings for the session (module state),
  as they always were.
