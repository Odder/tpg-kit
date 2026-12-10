---
title: Parsing coordinates
description: Turn coordinates, map links, files and Discord messages into points and player submissions.
sidebar:
  order: 3
---

People don't always submit locations in the same format. One person might paste a pair of numbers, another a Google Maps link, and a third a Discord message containing several locations.

In this guide, we'll turn all of these into data you can use in your application. We'll start with one coordinate, then keep track of which player submitted each location. The examples use TypeScript and assume the TPG Kit packages are available in your application.

## Parse a single coordinate

If you have a text field where someone enters a location, start with `parseCoordinate` from `@tpg-kit/geo`:

```ts
import { parseCoordinate } from '@tpg-kit/geo';

const coord = parseCoordinate('55.6761, 12.5683');
console.log(coord);
// { lat: 55.6761, lng: 12.5683 }
```

You get latitude and longitude in decimal degrees, regardless of how the original coordinate was written. You can pass this object directly to other geographic functions.

The same function understands several common formats:

```ts
parseCoordinate('55.6761 12.5683');
parseCoordinate('55.6761° N, 12.5683° E');
parseCoordinate('55,6761° N, 12,5683° E');
parseCoordinate('https://www.google.com/maps?q=55.6761,12.5683');
parseCoordinate('55°40\'34"N 12°34\'06"E');
```

The last example uses degrees, minutes and seconds and gives a slightly different location due to rounding. Full Plus Codes and supported OpenStreetMap URLs also work. A shortened map link may need resolving first; the parser does not fetch remote pages.

### Handle an invalid coordinate

`parseCoordinate` returns `null` if it can't recognise a valid location. Don't replace that with `{ lat: 0, lng: 0 }` — that is a real location in the Atlantic Ocean.

```ts
import { parseCoordinate, getDistance } from '@tpg-kit/geo';

function distanceFromTarget(input: string) {
  const coord = parseCoordinate(input);
  if (!coord) return null;

  return getDistance(coord, { lat: 55.6761, lng: 12.5683 });
}
```

When you already have two numbers, use `isValidCoordinate(lat, lng)` to check their ranges. Remember that GeoJSON uses longitude first, whereas TPG Kit coordinates have named `lat` and `lng` fields.

## Find coordinates inside a message

A whole message is different from a single coordinate field. There may be several locations, links and unrelated numbers in the same text. Use `extractCoordinates` instead:

```ts
import { extractCoordinates } from '@tpg-kit/geo';

const points = extractCoordinates(`My first submission: 55.6761, 12.5683
Alternative: 59.3293, 18.0686`);

console.log(points);
// [{ lat: 55.6761, lng: 12.5683 },
//  { lat: 59.3293, lng: 18.0686 }]
```

The result is an array, even when there is only one point. If nothing is found, it's empty. The extractor reads line by line and removes duplicate locations at six-decimal precision.

If your application expects exactly one location, you can require the user to choose when several are found:

```ts
import { extractCoordinates, coordinateInputText } from '@tpg-kit/geo';

function readSingleLocation(text: string) {
  const points = extractCoordinates(text);
  if (points.length !== 1) return null;

  return {
    coord: points[0],
    input: coordinateInputText(points[0], text),
  };
}
```

Store the chosen coordinate, not just the original message. This avoids reading a different location when you load it again. Keep the original text separately if you need it for review.

## Read coordinates from a file

For a plain text file containing coordinates, you can use the same extractor. For a CSV, use the CSV parser instead so each location stays associated with its name.

Save this as `submissions.csv`:

```csv
name,lat,lng
Alice,0,0.01
Bob,0,0.03
Cara,0,0.10
```

```ts
import { parseCSV } from '@tpg-kit/import';

async function readLocations(file: File) {
  const text = await file.text();
  return parseCSV(text);
}
```

In Node.js, replace `file.text()` with `readFile(path, 'utf8')` from `node:fs/promises`.

A CSV of locations is useful for geographic calculations, but a host's submission file has a little more meaning: each row belongs to a player and may need to be reviewed before it counts. We'll handle that shortly.

For editable tables, GeoJSON, KML and tracker data, see [Load datasets](../load-datasets/). Don't use free-text extraction on an entire structured table: you risk losing the relationship between the rows and their coordinates.

## Read submissions from Discord

Suppose you're hosting a game and players submit their coordinates in a Discord thread. You want to know both the locations and the players who submitted them.

```ts
import { parseThread } from '@tpg-kit/import';

const text = `Alice — Today at 10:00 AM
0.0, 0.01
Image
Bob — Today at 10:05 AM
0.0, 0.03
Image
Cara — Today at 10:10 AM
0.0, 0.10
Image`;

const messages = parseThread({ text });

const submissions = messages.flatMap(message =>
  message.entries.map(entry => ({
    player: entry.player,
    coord: entry.coord,
  })),
);

console.log(submissions);
// Alice: { lat: 0, lng: 0.01 }
// Bob:   { lat: 0, lng: 0.03 }
// Cara:  { lat: 0, lng: 0.1 }
```

Unlike `extractCoordinates`, `parseThread` keeps the messages, authors, timestamps, attachment indicators and the source text of each location. It also retains messages without coordinates, which you may want to inspect or correct.

The `Image` lines above simulate Discord's plain-text attachment placeholders; they are not actual image verification. A plain-text paste does not include the image itself.

### One message, multiple players

A player may post a location for their teammate as well. Instead of assigning every coordinate to the author, the thread parser understands text mentions:

```ts
import { extractEntries } from '@tpg-kit/import';

const entries = extractEntries('Alice', `0.0, 0.01
@Bob 0.0, 0.03`);

console.log(entries.map(({ player, coord, viaMention }) => ({
  player, coord, viaMention,
})));
// Alice: { lat: 0, lng: 0.01 }, viaMention: false
// Bob:   { lat: 0, lng: 0.03 }, viaMention: true
```

The mention can also be on the line immediately before its coordinate. Mention parsing is based on pasted text and is not an authoritative Discord identity lookup. Review ambiguous names, especially names with spaces or decorations.

Keep the original `messages` when scoring. The flattened list is useful for previewing locations on a map, but loses message-level evidence and review information.

### Keep the actual images from a browser paste

If you are building a browser application, you can read both the HTML and plain text from the clipboard. The browser package provides the HTML parser; the import package remains usable without the DOM.

```ts
import { parseThread } from '@tpg-kit/import';
import { parseThreadHtml } from '@tpg-kit/browser';

function readDiscordPaste(event: ClipboardEvent) {
  const clipboard = event.clipboardData;
  if (!clipboard) return [];

  return parseThread({
    text: clipboard.getData('text/plain'),
    html: clipboard.getData('text/html'),
  }, { parseHtml: parseThreadHtml });
}
```

If HTML cannot be parsed, `parseThread` falls back to the text. Actual attachment URLs are only available when the copied HTML includes them. Treat external URLs as untrusted and don't assume they will remain accessible.

## Read submissions from a spreadsheet

Not every host collects submissions through Discord. A spreadsheet can produce the same reviewable message structure.

```ts
import { csvToMessages } from '@tpg-kit/import';

const csv = `player,lat,lng
Alice,0,0.01
Bob,0,0.03
Cara,0,0.10
Dan,invalid,invalid`;

const result = csvToMessages(csv);
if (!result) throw new Error('Could not read the spreadsheet');

console.log(result.imported); // 3
console.log(result.skipped);  // 1

const messages = result.messages;
```

The parser detects the delimiter and guesses the column roles. A coordinate can occupy one cell or two separate columns. You can also paste tab-separated cells directly from Excel or Google Sheets, or read a CSV file with `file.text()` first. For binary Excel files, export CSV or copy cells first.

Unlike Discord messages, spreadsheet rows are marked as CSV submissions. The scoring engine accepts their coordinates without an image. Only use this route when your game rules allow submissions without screenshots.

### Correct the column mapping

If the spreadsheet has unclear headers, numeric identifiers or reversed coordinate columns, don't rely on guessing alone. Show the table and let the user confirm the mapping.

```ts
import {
  parseDelimitedSubmissions,
  buildCsvMessages,
} from '@tpg-kit/import';

const table = parseDelimitedSubmissions(`who,x,y
Alice,0.01,0
Bob,0.03,0`);

if (!table) throw new Error('Invalid table');

const result = buildCsvMessages(table, ['name', 'lng', 'lat']);
console.log(result.imported); // 2
```

Column roles follow the order of the input columns. Use `ignore` for fields you don't need. Review skipped rows before finalising the results. The structured paste parser handles ordinary delimited rows, not every possible complex CSV dialect.

## Keep player identities and review decisions

Two different players can submit exactly the same location, and the same player can submit several locations. Don't remove duplicates globally by coordinate when processing a competition.

For a one-off preview, the parser's `player` name is enough. For a season, associate every entry with a stable player ID from your roster. The parser intentionally leaves `playerId` empty until the application resolves it.

```ts
import type { ParsedThreadMessage } from '@tpg-kit/import';

const playerIds = new Map([
  ['Alice', 'p1'], ['Bob', 'p2'], ['Cara', 'p3'],
]);

function attachPlayerIds(messages: ParsedThreadMessage[]) {
  for (const message of messages) {
    for (const entry of message.entries) {
      const id = playerIds.get(entry.player);
      if (!id) throw new Error(`Review unknown player: ${entry.player}`);
      entry.playerId = id;
    }
  }
  return messages;
}
```

This simple roster assumes exact names. For a real application, use your player registry and the identity matching APIs in `@tpg-kit/scoring`, confirm uncertain matches, and keep aliases when a player changes their name.

A parsed message can also be excluded, corrected or marked reviewed. Parsing isn't the same as accepting a submission: check evidence, deadlines and identities according to your game rules.

You now have a list of reviewable messages ready for [Scoring a host's game](../scoring-a-hosts-game/).

## Which parser should I use?

| If you have… | Start with |
| --- | --- |
| A single coordinate field | `geo.parseCoordinate` |
| A message with several locations | `geo.extractCoordinates` |
| A CSV of locations | `import.parseCSV` |
| An editable dataset | `import.parseImport` |
| A Discord thread with submissions | `import.parseThread` |
| A spreadsheet of player submissions | `import.csvToMessages` |

For exact signatures, see the generated API reference for `geo` and `import`. The [coordinate parser](https://github.com/Odder/tpg-kit/blob/main/packages/geo/src/coord-utils.ts) and [thread parser](https://github.com/Odder/tpg-kit/blob/main/packages/import/src/discord-thread.ts) are also available in the source.
