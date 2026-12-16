# @tpg-kit/tracker

Reads TPG games kept as Google My Maps (their KML exports) into one index of every player's submissions.

```bash
npm install @tpg-kit/tracker
```

```ts
import { buildIndex, byHandleMap, parseKml, searchUsers } from '@tpg-kit/tracker';

const kml = `<kml><Document><Folder><name>Round 1</name>
  <Placemark><name>player-a</name><Point><coordinates>2.35,48.86</coordinates></Point></Placemark>
  <Placemark><name>Answer</name><Point><coordinates>2.29,48.85</coordinates></Point></Placemark>
</Folder></Document></kml>`;

const rows = parseKml(kml).map((row) => ({
  ...row,
  round: row.round ?? '',
  game: 'Example TPG',
  season: '1',
  source_mid: 'map-1',
  discord_server: '',
}));
const index = buildIndex(rows);
const found = searchUsers(index, byHandleMap(index), 'player-a', {});
console.log(found.exact?.n); // 1 submission
```

The whole API is in [the reference](https://tpg-kit.odder.dev/reference/tracker/).

## What it has

The Tracker's player data: the community's Google My Maps games, read into one compact index of
every player's submissions. A core package: it runs anywhere, with no DOM and no Node
([architecture.md § Package conventions](https://github.com/Odder/tpg-kit/blob/main/docs/architecture.md#package-conventions)).

- **Reading a map** (`src/kml.ts`): `parseKml(text)` turns a My Maps KML export into submission
  and target rows. Map layouts vary a lot between games, so it carries heuristics: a folder per
  round, sequential "Round N" markers, several tied players on one label, team maps with a
  separate "Individual" folder, overlays to ignore.
- **The trackers sheet** (`src/trackers.ts`, `src/csv.ts`): `sheetCsvUrl`, `extractMid`,
  `directKmlUrl` and `summarizeTrackers` read the public sheet that lists each game's map, and
  `parseCsv` reads its CSV export.
- **The index** (`src/index-build.ts`): `buildIndex(rows)` groups the rows by normalised handle
  (`src/normalize.ts`), merges a player's repeat submissions within 10 m (`src/proximity.ts`),
  and records each round's target, host and number of distinct targets.
- **Players and aliases** (`src/search.ts`, `src/aliases.ts`, `src/auto-alias.ts`,
  `src/combine-aliases.ts`): search by handle, edits to an alias map, suggested alias groups
  (digit suffixes, decorations, typos), and folding a Discord alias index, passed in as data,
  into the groups.
- **The Discord alias index** (`src/alias-index.ts`): `buildAliasIndex(players)` indexes the
  redacted alias map (`AliasMapPayload`: canonical names and in-game aliases, no Discord ids) both
  ways, case-insensitively. `resolveHandle(index, name)` gives an in-game name's handle, or null
  when it's unknown or shared by several players; `aliasesForHandle(index, handle)` gives a
  handle's aliases. It is not `src/aliases.ts`, the older module that edits an alias map.
- **Exports** (`src/export.ts`): the index as CSVs in a ZIP, as GeoJSON, or as one TPG
  Game-State Standard document per game and season.

- **The import's parse Workers** (`src/parse-client.ts`, `src/parse-worker.ts`, D37, D39):
  `createTrackerParseClient(spawnWorker?, { hardwareConcurrency })` is the pool the tracker import
  sends each fetched map to: `initParserPool()` makes one Worker per core (2 to 8; 4 when the
  count is unknown), `parseKmlAsync(kml)` deals maps out in turn, `disposeParserPool()` rejects
  what's still waiting with `ImportAbortedError` and ends them. With no Workers (none given, or
  making one throws, which warns), it parses on the calling thread. `createTrackerParseHandler(post)`
  is the Worker's message handler; the app writes the entry that routes messages to it.

Fetching the sheet and the maps (the importer that drives the pool) and the IndexedDB store are
browser-bound, so they aren't here: they're `@tpg-kit/browser/players`.

Entry point: `.` (`src/index.ts`).

```ts
import { buildIndex, byHandleMap, parseKml, searchUsers } from '@tpg-kit/tracker';
import type { ImportRow } from '@tpg-kit/tracker';

const rows: ImportRow[] = parseKml(kmlText).map((r) => ({
  ...r,
  game: 'Example TPG',
  season: '1',
  round: r.round ?? '',
  source_mid: 'mid-1',
  discord_server: '',
}));
const index = buildIndex(rows);
const result = searchUsers(index, byHandleMap(index), 'player-a', {});
```
