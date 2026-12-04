# @tpg-kit/format

Host data as text: the leaderboard export templates, the Discord announcements, the map link
and the KML of a round, and the closest, midpoint and simulation leaderboards as Discord text
and TSV. A core package: it runs anywhere, with no DOM and no Node
([architecture.md § Package conventions](../../docs/architecture.md#package-conventions)).

- **Export templates** (`src/export-format.ts`). A host writes a per-row template with
  `{variable}` tokens (`{rank}|{name}|{distance:mi:1}`), plus a header line. Every token is
  defined once, in the `VARIABLES` registry: how it renders, the modifier groups it takes, its
  palette label and its tooltip. The renderer (`renderRow`, `renderHeader`,
  `hostLeaderboardCustom`), the editor palette (`exportVariables`, `applyGroupOption`,
  `activeGroupValue`), the tooltips (`describeToken`) and the unknown-token check
  (`isKnownVariable`, `unknownTokens`) all derive from it. Add new tokens there only.
- **Announcement templates** (`src/announcement-format.ts`). The message and per-target
  vocabulary (`MESSAGE_VARIABLES`, `TARGET_VARIABLES`), defined once in the same way, with the
  Discord formatting snippets and sample targets. A token that belongs to a flagged feature
  declares its flag (`{verify}` declares `fairDraw`): it keeps rendering, and the app's palette
  offers it only while that flag is on. The app reads the flag; this package never does.
- **The renderers** (`src/formatters.ts`). `renderAnnouncement` fills a template with the
  targets, the round, the round end as a Discord timestamp, the players still missing and the
  results (`{results:<range>[:<fact>]}`, tie-aware); `buildTargetsMapUrl` is one link that shows
  every target; `hostLeaderboardKML` is a round as My Maps KML (the writer is `@tpg-kit/kml`'s);
  `splitDiscordMessages`, `areaLabel` and the missing-player helpers.
- **Leaderboards** (`src/leaderboard-formatters.ts`). The closest and midpoint results and the
  TPG, coverage, distance and gauntlet simulations, as Discord text and TSV. Their result types
  are `@tpg-kit/geo`'s, and the simulator's are `src/simulator-types.ts`.

Entry point: `.` (`src/index.ts`).

```ts
import { defaultExportContext, hostLeaderboardCustom, renderAnnouncement } from '@tpg-kit/format';

const tsv = hostLeaderboardCustom(rows, { header: 'Rank\\tName\\tDistance ({unit})', row: '{rank}\\t{name}\\t{distance}' },
  defaultExportContext({ unit: 'miles' })); // 'Rank\tName\tDistance (mi)\n1\tplayer-a\t3.11 …'
const post = renderAnnouncement(targets, { template: 'Round {round}: {maplink}', targetLine: '' }, generation,
  { roundNumber: 3 }, { unit: 'miles', analysisLinks: false, siteUrl: 'https://tpg.example' });
```

## What the app passes in

The package reads no settings. Each comes in as an option, and left out it is the shipped default
(but the site, which has none):

- **`{ unit }`**, the user's distance unit: on `defaultExportContext` (km by default; pass its
  result to `hostLeaderboardCustom`, whose own default context is km) and on
  `renderAnnouncement` (the unit of a bare `{distance}` and of a bare `within:5` band).
- **`{ unit, precision }`** on the closest, midpoint and distance leaderboards, as
  `@tpg-kit/geo`'s `formatDistance` takes them (km and smart by default).
- **`{ analysisLinks }`**, the app's flag of that name, on `buildTargetsMapUrl` and
  `renderAnnouncement` (for the `{maplink}` it builds when none is passed in): off by default,
  as the flag shipped, so the link opens the classic page.
- **`{ siteUrl }`** on `renderAnnouncement`, required: the public site `{maplink}` and `{leaderboard}`
  point at, the site's origin (`siteOrigin()` in `@tpg-kit/shell`; D60). `buildTargetsMapUrl` takes it
  as its `base`, also required.
- **`siteUrl`** for the editor's words: `paletteOnSite(palette, siteUrl)` and
  `describeAnnouncementToken(raw, siteUrl)` name that address in `{maplink}`'s hint. The registry
  itself names none.

`areaLabel` names countries from the list `@tpg-kit/targets` has loaded (until then, by key).
`{end}` reads the round end, a datetime-local string, in the runtime's time zone, and a few
counts and distances print in the default locale (`Number#toLocaleString` with no locale), as
they always did.

## Not here

- The download helpers (`downloadBlob`, `downloadFile`, `downloadTSV`) need the DOM, so they're
  in `@tpg-kit/browser`.
- `competitionKML` and `RoundKML` are `@tpg-kit/kml`'s; `formatters.ts` re-exports them, as it
  did, but the package's entry doesn't.
