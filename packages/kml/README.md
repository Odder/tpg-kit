# @tpg-kit/kml

KML in Google My Maps' own dialect: the one writer behind every KML a TPG site hands out (a
host's round and competition exports, a published board's `.kml`, a season's tracker KML).
A core package with no imports at all, so a Worker can bundle it as it is.

`competitionKML(name, rounds, includeImages = false)` returns the whole document as a string:
one top-level `Folder` per round, which My Maps turns into one layer per round. Each round has
its target as a black pin named by its coordinates (in line mode, a black great-circle line
between the two ends, split at the antimeridian), then one pin per finisher in the order given,
coloured by rank (1st, 2nd, 3rd, then blue), described as `lat, lng | N km`. With `includeImages`, a
finisher's `imageUrls` go into its description and its `gx_media_links` field; `data` becomes
`ExtendedData` columns. The types are structural (`RoundKML`, `KmlFinisher`, `KmlTarget`).

Entry point: `.` (`src/index.ts`).

```ts
import { competitionKML, type RoundKML } from '@tpg-kit/kml';

const round: RoundKML = {
  label: 'Round 1',
  mode: 'point',
  targets: [{ coord: { lat: 10, lng: 20 } }],
  rows: [
    { name: 'player-a', coord: { lat: 10.5, lng: 20.25 }, distanceKm: 61.7, rank: 1 },
    { name: 'player-b', coord: { lat: -1.25, lng: 30 }, distanceKm: 1512.49, rank: 2 },
  ],
};
const kml = competitionKML('Game 1', [round]); // '<?xml version="1.0" encoding="UTF-8"?>\n<kml …'
```

`src/writer.test.ts` pins today's output exactly. The cases where it looks wrong are marked
"noted" there.
