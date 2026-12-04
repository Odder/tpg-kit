# @tpg-kit/explorer

Tracker Explorer's engine: every submission in the tracker index as one table, one query over it,
and the ways a selection is listed, summarised, coloured, linked and cut into map tiles. A core
package: it runs anywhere, with no DOM and no Node
([architecture.md § Package conventions](../../docs/architecture.md#package-conventions)).

- **The table** (`src/table.ts`). `buildTable(index, aliases)` turns a `@tpg-kit/tracker`
  `PlayerIndex` and its alias map into typed arrays: one row per submission (who, which round,
  where, the recorded placing, the distance to the round's target), people folded by alias group,
  rounds with their target, host, server and winner, and the orders every query scans. A round with
  exactly one target is placed by distance; recorded placings stand only where distance can't say.
- **The query** (`src/query.ts`). `select(table, { players, games, area }, places)`: each part
  narrows, an empty part means any. `upQuery` goes one level up. Areas are a country, a circle or a
  map view (across the antimeridian too).
- **Countries** (`src/places.ts`). `tagPlaces(table, lookup, options)` gives every map location and
  every round's target its country, in chunks with a pause between them. A spot just outside the
  simplified borders takes the nearest country around it.
- **Lenses and focus views** (`src/lenses.ts`, `src/focus.ts`). The selection by player, by game
  (game › season › round) and by place; a round's standings, a player's profile, countries, rounds
  and reused spots, two players head to head, one spot's summary, a submission's other uses.
- **Games search** (`src/search.ts`). `searchGames(table, "gauntlet 3 7")`, `topGames`,
  `seasonsOf`, `refLabel`.
- **Paint** (`src/colour.ts`). `resolveColour` picks what "auto" means for a selection;
  `paintRows` gives every row a palette index and a draw order, plus the legend.
- **URL state and CSV** (`src/url.ts`, `src/csv.ts`). `readState`/`writeState` keep the query, lens,
  colour and sort in a query string; `selectionCsv` and `csvFileName` give the selection as a
  spreadsheet.
- **The tiles** (`src/tiles/`). `PointTiler` cuts the submissions into one-layer Mapbox Vector
  Tiles, per paint version, with each row's colour and draw order as properties, so recolouring
  100k+ points never restyles a layer. `createTileHandler(send)` is its Worker's message handler,
  and `TileRequest`/`TileResponse` are the messages. The tiles are written with `@tpg-kit/base`'s
  `Writer`, the one every vector tile in the toolkit uses ([D43](../../docs/decisions.md)).

Entry point: `.` (`src/index.ts`).

```ts
import { buildTable, playersLens, readState, select } from '@tpg-kit/explorer';

const table = buildTable(index, aliases); // a PlayerIndex and an AliasMap from @tpg-kit/tracker
const { query, sort } = readState('?p=player-a,player-b&sort=median');
const selection = select(table, query, null);
const rows = playersLens(table, selection, sort); // [{ person, submissions, rounds, wins, median }]
```

## What the app passes in

- **The country lookup.** `tagPlaces` takes a `CountryLookup` (a batch of coordinates in, a
  `{ code, name }` or null each out). The Tracker Explorer passes the geocoder's boundary lookup
  (`geocodeMany` from `@tpg-kit/geocoder`, mapped to `{ code, name }`), on the main thread.
- **The runtime's locale**, as it always was: `compareLabel` (game, season and round labels, player
  names) is an `Intl.Collator` made with the default locale when `table.ts` is imported.

## The tiler's Worker ([D37](../../docs/decisions.md))

The package never makes a Worker and never touches `self`. The tiler needs nothing installed, so
the app's entry is three lines:

```ts
// The app's Worker entry, e.g. src/workers/explorer-tiles.worker.ts (a WebWorker program).
import { createTileHandler, type TileRequest } from '@tpg-kit/explorer';

const handle = createTileHandler((msg, transfer) => self.postMessage(msg, transfer ?? []));
self.onmessage = (event: MessageEvent<TileRequest>) => handle(event.data);
```

A tile's reply hands its buffer over; the other replies come with no transfer list.

The client (the `tpgexplorer://` protocol MapLibre asks for tiles through, the paint versions, the
main-thread fallback) is `@tpg-kit/maplibre/explorer`'s `createSubmissionTileClient(maplibre,
spawnWorker)` (D43), typed against `TileRequest` and `TileResponse`. Its Worker's entry is
the one above; without a Worker it cuts tiles on the main thread with this package's `PointTiler`.

## Known limits

- A paint version longer than the points (the page never sends one) draws the extra rows at the
  corner of every tile.
- `tagPlaces`'s `signal` stops it with a `DOMException` named `AbortError`, the runtime's.

## Tests

- `explorer.test.ts` and `tiles/tiler.test.ts` (it decodes tiles with `pbf` and
  `@mapbox/vector-tile`).
- **Golden digests** (`src/golden.test-utils.ts` says how they're recorded). The default locale is
  pinned to en-US.
  - `explorer.golden.test.ts`: 13 sections over 4 generated synthetic tracker indexes (their alias
    maps, one without), older index shapes and an empty one, each with countries and without: the
    tables, 310 selections and their way up, every lens and sort, every colour mode and paint, the
    focus views, games search, URL state, CSVs and file names, countries (chunks, the near-coast
    search, aborts) and the tiles of 24 paint versions per index, byte for byte.
  - `tiles/worker.golden.test.ts`: the handler through one script of 199 replies (before any
    points, paints, tiles, evictions, errors, an unknown op, new points), with their transfer lists.
  - `tiles/tiler.golden.test.ts`: the tiler on its own over 0 to 40,000 generated points
    where the projection clamps (the poles, ±85.0511° and past it, ±180°), colours past the palette,
    seven paint versions kept and evicted: 4,734 tiles asked for (976 there, 10.5 MB), byte for byte.
    It pins the tiler's `Writer`, which is `@tpg-kit/base`'s.
- **The new code's own behaviour** (`tiles/worker.test.ts`): one tiler per handler, the transfer
  list, a request that throws.
