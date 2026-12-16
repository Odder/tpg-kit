# @tpg-kit/import

Reads what TPG players and hosts paste or upload, from CSV, Excel and KML to Discord threads, into points and submissions.

```bash
npm install @tpg-kit/import
```

```ts
import { parseImport, parseThread } from '@tpg-kit/import';

const table = parseImport('name,lat,lng\nEiffel Tower,48.8584,2.2945');
console.log(table.roles); // { lat: 1, lng: 2, coord: null, name: 0 }

const [message] = parseThread({ text: 'player-a — Today at 2:47 PM\n48.8584, 2.2945' });
console.log(message.entries[0].player, message.entries[0].coord); // player-a { lat: 48.8584, lng: 2.2945 }
```

The whole API is in [the reference](https://tpg-kit.odder.dev/reference/import/). The guide is [Load datasets](https://tpg-kit.odder.dev/guides/load-datasets/).

## What it has

Reads the outside world into TPG data. A core package: it runs anywhere, with no DOM and no Node
([architecture.md § Package conventions](https://github.com/Odder/tpg-kit/blob/main/docs/architecture.md#package-conventions)).
Settings and I/O come in as arguments: the player source, `fetch`, the official API's base URL,
the HTML parser for a browser paste. The country labels come from
[`@tpg-kit/geocoder`](https://github.com/Odder/tpg-kit/blob/main/packages/geocoder/README.md), whose platform the app installs first (below).

`fetch.ts`'s `AbortSignalLike` and `FetchInitLike` exist for typing only. Pass a real
`AbortSignal`: the platform's `fetch` rejects a plain `{ aborted }` object as a signal.

- **Points from text** (`src/csv-parser.ts`, `src/excel-parser.ts`, `src/discord-parser.ts`):
  `parseCSV` with header and column detection, `parseLine`, `toCSV`; pasted name lists for
  players, teams and groups, matched against a `PlayerSource` the app passes in; Discord message
  parsing.
- **Players** (`src/user.ts`, `src/player-search.ts`, `src/roster.ts`, `src/official-import.ts`):
  the `User` shape, fuzzy search with a relevance threshold, rosters from a name list, and the
  official TPG API importer, which takes `{ baseUrl, fetch }` and returns tracker-shaped rows.
- **The smart inputs** (`src/source-search.ts`, `src/roster-paste.ts`, `src/target-paste.ts`):
  `searchDatasetSources(query, sources)` finds the players, community CSVs and files a
  query names, each source cut to its best few, the groups ranked by their best match
  (`rankByRelevance` underneath, which TargetCard's games use too); `classifyRosterPaste(text)`
  says whether a roster paste is a Discord thread, a name list or a query; and
  `targetPasteActions(coords, typed, ctx)` and `targetPasteHint` say what the target field
  offers for the coordinates it found, the page's props given as getters.
- **Datasets** (`src/types.ts`, `src/tokenize.ts`, `src/detect.ts`, `src/coords.ts`,
  `src/import.ts`, `src/working.ts`, `src/nearest.ts`, `src/land.ts`): the CSV editor's lossless
  tables. Any delimited text, KML or GeoJSON becomes columns plus roles (`parseImport`); an open
  dataset (`openWorking`) keeps stable row ids and positions for fast edits and undo.
  `settleOrder(lat, lng)` settles a lat/lng order the headers and value ranges couldn't: whichever
  order puts more of a 150-row sample on land wins (`swap`), and `sure` says it won clearly.
- **Country labels** (`src/location-identifier.ts`): `identifyLocation(lat, lng)` gives a
  `LocationInfo` (the code, every claimant, the name, the claimants' flags and "🇫🇷 France"), or
  null at sea; `identifyLocationsBatch(coords)` answers many in a `Map` keyed `"lat,lng"` at 4
  decimals; `enrichPointsWithLocation(points)` fills each point's empty `location`. Each loads the
  geocoder's country map first, once for every caller; `preloadBoundaries()` starts that early and
  `areBoundariesLoaded()` says it's done. `getCountryName` and `countryCodeToFlag` are
  `@tpg-kit/geo`'s, re-exported by the module (not from the package entry).
- **The share template** (`src/tpg-template.ts`): `buildTemplateData(context)` turns a midpoint
  result, its players and its labels into `{{variable}}` values, and
  `renderTemplate(template, data)` fills a template (`DEFAULT_TPG_TEMPLATE` is the default).
- **Links** (`src/sheet-link.ts`, `src/player-link.ts`, `src/tracker-rounds.ts`): a dataset
  following a Google Sheet (`fetchSheet(url, fetch)`, `mergeSheet`) or a player's tracker
  submissions (`syncWithTracker`), merged without undoing the user's edits.
- **The dataset parse Worker** (`src/parse-worker.ts`, `src/parse-client.ts`, `src/yield.ts`): an
  import parsed off the main thread ([D37](https://github.com/Odder/tpg-kit/blob/main/docs/decisions.md), D39). `createParseHandler(post)` is
  the Worker's message handler; `createParseClient(spawnWorker?)` is the calling side, with one
  Worker made at the first parse. Without `spawnWorker`, or when it throws, imports parse on the
  main thread. `yieldToMain` and `CHUNKY_ROWS` split big per-column work across tasks.
- **Host submissions** (`src/discord-thread.ts`, `src/csv-submissions.ts`,
  `src/thread-types.ts`): a pasted Discord thread or spreadsheet becomes reviewable messages
  with attributed coordinates. `parseThread(input, { parseHtml })` uses the HTML parser the
  app hands it for a browser paste, and the plain-text parser otherwise.
- **Community CSVs** (`src/community/`): what My CSV and the publish picker send to the Worker.
  `pointsToPublishCsv(points)` writes a point list as CSV (lat, lng, radius, the metadata columns,
  the name last), and `validateCommunityCsv(text)` checks it (at most `MAX_ROWS` rows and
  `MAX_BYTES` once canonical) and gives `{ ok: true, canonicalCsv, rowCount }` or
  `{ ok: false, errors }`. Underneath, `buildCanonicalCsv` reads any CSV with lat and lng in its
  first two columns and writes the one canonical form the Worker re-checks and stores (it
  throws `CanonicalCsvError`), and `sanitizeCell`/`sanitizeRow` guard every cell against
  spreadsheet formula injection (a number stays a number). Pure, so the Worker can share them.
  The allow-list rule (`DISCORD_ID_RE`: 17-20 digits; `MAX_ALLOWED_USERS`: 50) is the one the Worker
  enforces, shared with it (D72) through a second entry, `@tpg-kit/import/allow-list`, that brings
  nothing else.

Entry point: `.` (`src/index.ts`).

```ts
import { parseImport, parseThread, fetchSheet, matchPlayersToUsers } from '@tpg-kit/import';

const table = parseImport('name,lat,lng\nPlace 1,48.8584,2.2945');
// table.roles → { lat: 1, lng: 2, coord: null, name: 0 }

const messages = parseThread({ text: 'player-a — Today at 2:47 PM\n48.8584, 2.2945' });
// messages[0].entries[0] → { player: 'player-a', coord: { lat: 48.8584, lng: 2.2945 }, … }

const { text } = await fetchSheet(sheetUrl, fetch);
const matched = await matchPlayersToUsers([{ playerName: 'player-a' }], playerSource);
```

## Country labels: what the app installs

The location identifier and the land check read the geocoder's country map, so the app installs
the geocoder's platform (D31) before the first lookup, in every thread that labels points. The
[geocoder README](https://github.com/Odder/tpg-kit/blob/main/packages/geocoder/README.md#what-the-app-installs) has the whole of it (the worker
client, the source setting); the identifier needs only where the data is served and a `fetch`:

```ts
import { setGeocoderPlatform } from '@tpg-kit/geocoder';
import { identifyLocation, identifyLocationsBatch } from '@tpg-kit/import';

setGeocoderPlatform({ baseUrl: new URL(`${import.meta.env.BASE_URL}data/`, location.href).href, fetch: (url) => fetch(url) });

await identifyLocation(46, 2);
// → { countryCode: 'FR', claims: ['FR'], countryName: 'France', flag: '🇫🇷', formatted: '🇫🇷 France' }
const labels = await identifyLocationsBatch(points); // '46.0000,2.0000' → LocationInfo | null
```

- With no platform installed, the map can't load: a lookup answers null and
  `enrichPointsWithLocation` skips with its warning, as when the map couldn't be fetched.
- `areBoundariesLoaded()` reads the geocoder's `geocoderReady` (a `Readable`) once; a component
  that needs to re-render when the map arrives subscribes to `geocoderReady` itself.
- The perf timers keep their names: `LOCATION:identifyLocationsBatch` and
  `LOCATION:enrichPointsWithLocation`, each with its `BATCH:` line, after the geocoder's
  `LOCATION:loadGeocoder`.

`locations.golden.test.ts` runs one script through these modules against recorded digests
(`locations.golden.test-utils.ts` says how), on geodata's real maps: about 106,000 generated
points (a whole-degree grid, random points,
the poles, the antimeridian, 2,000 bisected borders, a lattice in each of the country map's 32
disputed or unclaimed areas), both map sources and failing loads, with every answer, key,
mutation, verdict, text, fetch, timer and console line. `location-identifier.test.ts`,
`land.test.ts` and `tpg-template.test.ts` say what each module does in plain cases.

## The parse Worker the app writes (D37)

```ts
// The app's Worker entry, e.g. src/workers/parse.worker.ts (a WebWorker program).
import { createParseHandler, type ParseRequest } from '@tpg-kit/import';

const handle = createParseHandler((msg, transfer) => self.postMessage(msg, transfer));
self.onmessage = (event: MessageEvent<ParseRequest>) => void handle(event.data);
```

```ts
// The calling side (the CSV editor): one client for the page.
import ParseWorker from './workers/parse.worker?worker';
import { createParseClient } from '@tpg-kit/import';

const parser = createParseClient(() => new ParseWorker());
const parsed = await parser.parseInBackground(file, file.name); // a File, a Blob or text
```

The handler answers with the columns joined into one string each (cheap to clone) and hands the
positions' buffers over. A Worker that reports an error leaves its pending parses unanswered (the
client logs it). `parse.golden.test.ts` checks both against recorded digests on generated imports
(`parse.golden.test-utils.ts` says how), and `parse-client.test.ts` covers the client on its own.
