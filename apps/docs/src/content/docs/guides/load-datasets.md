---
title: Load datasets
description: Load coordinates, CSV files, editable tables and tracker submissions.
sidebar:
  order: 1
---

Most tools in TPG Kit work with a list of locations. In this guide, we'll start with a few coordinates, load them from a file, and eventually use a player's historical submissions as a dataset.

You can stop as soon as you have the data you need. The examples use TypeScript and assume the relevant TPG Kit packages are already available in your application.

## Start with a few coordinates

A location is simply an object with a latitude and longitude:

```ts
const points = [
  { lat: 0, lng: 0 },
  { lat: 0, lng: 2 },
];
```

You can pass these directly to `geo`. There is no dataset class to instantiate or service to initialise.

If someone pastes coordinates into a text field, you can extract them instead:

```ts
import { extractCoordinates } from '@tpg-kit/geo';

const points = extractCoordinates('0.0, 0.0\n0.0, 2.0');
console.log(points);
// [{ lat: 0, lng: 0 }, { lat: 0, lng: 2 }]
```

If nothing is recognised, the result is an empty array. Repeated coordinates may be deduplicated, so use a table import if every original row matters.

## Load a CSV file

Once you want names or other fields alongside each location, a CSV is a convenient format. Save the following as `locations.csv`:

```csv
name,lat,lng,team
Alpha,0,0,Blue
Beta,0,2,Red
Gamma,0,4,Blue
```

Use `parseCSV` from `@tpg-kit/import` when you only need points for calculations:

```ts
import { parseCSV } from '@tpg-kit/import';

const csv = `name,lat,lng,team
Alpha,0,0,Blue
Beta,0,2,Red
Gamma,0,4,Blue`;

const points = parseCSV(csv);
console.log(points.map(({ lat, lng }) => ({ lat, lng })));
// [{ lat: 0, lng: 0 }, { lat: 0, lng: 2 }, { lat: 0, lng: 4 }]
```

In a browser, read a selected file with `await file.text()` before passing the text to `parseCSV`. In Node, use `readFile` from `node:fs/promises` with the `utf8` encoding. The parser doesn't read files itself.

### Use the data

Now that you have points, you can rank them by distance to a target. Add this to the previous example:

```ts
import { getDistance } from '@tpg-kit/geo';

const target = { lat: 0, lng: 1.8 };
const ranked = points
  .map(point => ({
    point,
    km: getDistance(point, target),
  }))
  .sort((a, b) => a.km - b.km);

console.log(ranked[0]?.point.description); // Beta
console.log(ranked[0]?.km); // approximately 22.24
```

The same points can be used for [midpoint searches](../calculate-midpoints/). Keep full precision in your data; round only for display.

## Keep the original table

Sometimes you want to edit the CSV rather than just calculate with it. For example, a row may contain a name and a team but no location yet. Dropping that row would lose information.

Use `parseImport` instead. It retains the table, detects which columns describe the location and reports how confident the detection is.

```ts
import { parseImport } from '@tpg-kit/import';

const text = `name,lat,lng,team
Alpha,0,0,Blue
Beta,,,Red
Gamma,0,4,Blue`;

const parsed = parseImport(text, 'locations.csv');

console.log(parsed.cols[0].length); // 3 rows
console.log(parsed.positions.placed); // 2 usable locations
console.log(parsed.report);
```

The columns are stored as `cols[column][row]`. `roles` identifies the latitude, longitude and name columns; `positions` contains the numeric coordinates for calculations. A missing position is represented by `NaN`, not zero.

If `report.confidence` is `unsure` or `report.orderAmbiguous` is true, check the columns and missing values before using the data. In an import screen, show the user a preview and let them confirm or correct the column roles.

### Edit a row and export it again

Continue with `parsed` from the last example:

```ts
import {
  openWorking, positionChanges, setCells, toPoints, toCsv,
  type Dataset,
} from '@tpg-kit/import';

const now = Date.now();
const dataset: Dataset = {
  id: 'locations',
  name: 'Locations',
  headers: parsed.headers,
  cols: parsed.cols,
  roles: parsed.roles,
  createdAt: now,
  modifiedAt: now,
};

const working = openWorking(dataset);

// Give Beta a location. The second row initially has ID 1.
const edits = positionChanges(working, 1, 0, 2);
setCells(working, edits);

const points = toPoints(working);
console.log(points.length); // 3

const updatedCsv = toCsv(dataset.headers, dataset.cols);
```

Use row IDs rather than row positions when editing a table that can be reordered. `toPoints` returns only placed rows, while `toCsv` exports the full table, including fields such as `team`.

## Load other file formats

`parseImport` also handles delimited text, point KML and GeoJSON. For example, the following can be used instead of the CSV text in the previous section:

```ts
import { parseImport } from '@tpg-kit/import';

const geojson = JSON.stringify({
  type: 'FeatureCollection',
  features: [{
    type: 'Feature',
    properties: { name: 'Beta' },
    geometry: { type: 'Point', coordinates: [2, 0] },
  }],
});

const parsed = parseImport(geojson, 'locations.geojson');
console.log(parsed.positions.placed); // 1
```

:::caution[Coordinate order]
TPG Kit uses `{ lat, lng }`. GeoJSON and KML store longitude before latitude. The file parsers handle this conversion for you. The point importer does not turn polygon or line features into point datasets; inspect `report.skipped` when importing mixed geometry.
:::

For Excel, paste tab-separated cells or export a CSV first. A binary `.xlsx` workbook is not a text input for `parseImport`.

## Load a player's tracker submissions

A tracker contains more than coordinates: each submission belongs to a player, game and round. Use `tracker` when that context matters.

For this example, we'll build an index from two small submission records. In a real application, these rows can come from tracker KML exports.

```ts
import { buildIndex, byHandleMap, searchUsers, type ImportRow }
  from '@tpg-kit/tracker';

const common = {
  game: 'Example game', season: '1', type: 'guess' as const,
  username: 'Alice', distance: '', rank: '',
  source_mid: 'example', discord_server: 'Example server',
};

const rows: ImportRow[] = [
  { ...common, round: 1, lat: 0, lng: 0 },
  { ...common, round: 2, lat: 0, lng: 2 },
];

const index = buildIndex(rows);
const lookup = byHandleMap(index);
const result = searchUsers(index, lookup, 'Alice', {});

const points = result.exact?.p.map(([lat, lng]) => ({ lat, lng })) ?? [];
console.log(points); // the two locations, order not guaranteed
```

The index merges nearby repeat submissions into a single location and retains their round history in the third element of each point tuple. Use that history when counting submissions. Do not equate the number of unique locations with the number of submissions.

A fuzzy candidate is not a confirmed identity. Let the user confirm aliases before combining several accounts.

### Import a tracker sheet in a browser

If you have a tracker sheet containing links to maps, the browser adapter can fetch and index them for you. Try one map before importing the entire sheet:

```ts
import { createTrackerImporter, saveIndex, saveMeta }
  from '@tpg-kit/browser/players';

async function importTrackers(sheetUrl: string) {
  const importer = createTrackerImporter();
  const { index, meta } = await importer.runImport({
    sheetUrl,
    limit: 1,
    concurrency: 2,
  }, progress => console.log(progress.completed, progress.total));

  if (meta.failedCount > 0) {
    throw new Error('Some tracker maps could not be loaded');
  }

  await saveIndex(index);
  await saveMeta(meta);
  return index;
}
```

Call `importTrackers` with your own accessible tracker sheet URL. Remove `limit` only once the small import succeeds. The sheet needs the tracker-specific columns (including game, season and map link); a general spreadsheet of coordinates is not a tracker sheet.

The index and metadata are saved in browser IndexedDB. This replaces the stored index, so do not run the limited test against a valuable existing store unless you intend to replace it. Later sessions can use `loadIndex()` rather than downloading every map again. Fetches remain subject to browser CORS and authentication rules.

For raw KML text, use `parseKml` from `@tpg-kit/tracker` and supply the game/season/source metadata when constructing `ImportRow` objects. For generic KML locations, use `parseImport` from `@tpg-kit/import` instead.

## Load large files without freezing the page

Reading a large file and parsing it on the browser's main thread can block clicks and rendering. Move parsing to a Web Worker if you notice this happening.

Create `parse.worker.ts` in your application:

```ts
import { createParseHandler, type ParseRequest } from '@tpg-kit/import';

const handle = createParseHandler((message, transfer) => {
  self.postMessage(message, { transfer: (transfer ?? []) as Transferable[] });
});
self.onmessage = (event: MessageEvent<ParseRequest>) => {
  void handle(event.data);
};
```

Then create one client in the page (this example uses Vite's Worker syntax):

```ts
import { createParseClient } from '@tpg-kit/import';

const client = createParseClient(() => new Worker(
  new URL('./parse.worker.ts', import.meta.url),
  { type: 'module' },
));

async function loadFile(file: File) {
  const parsed = await client.parseInBackground(file, file.name);
  console.log(parsed.placed, parsed.report);
  return parsed;
}
```

The Worker returns the table and typed coordinate arrays. Check the same confidence and ambiguity fields as before. If a Worker cannot be created, the client can fall back to main-thread parsing, so still measure responsiveness on a typical device. This is a whole-file parser, not streaming: large files can still use considerable memory. For tracker sheets, the browser importer separately accepts a tracker parser Worker factory for parallel map parsing.

## Which approach should I use?

| I want to… | Use |
| --- | --- |
| Read pasted coordinates | `geo.extractCoordinates` |
| Load points from CSV | `import.parseCSV` |
| Preserve and edit table rows | `import.parseImport` + `openWorking` |
| Read GeoJSON or ordinary KML points | `import.parseImport` |
| Search historical player submissions | `tracker.buildIndex` + `searchUsers` |
| Fetch tracker maps in a browser | `browser/players.createTrackerImporter` |
| Parse large files in a browser | `import.createParseClient` with a Worker |

**Next:** [Calculate midpoints](../calculate-midpoints/).

For exact types and other options, see the generated API reference for `geo`, `import`, `tracker` and `browser`. The [import source](https://github.com/Odder/tpg-kit/tree/main/packages/import/src), [tracker source](https://github.com/Odder/tpg-kit/tree/main/packages/tracker/src) and [browser adapter](https://github.com/Odder/tpg-kit/tree/main/packages/browser/src/players) contain the underlying implementations.
