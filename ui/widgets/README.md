# @tpg-kit/widgets

The TPG components ([architecture.md § UI packages](../../docs/architecture.md#ui-packages)): the
target card, the dataset pickers and cards, the leaderboard items, the Simulator, the Games and
community cards, the Fair Draw badges, and the public board's CSS. They read site-wide state only
through `useServices()` ([D45](../../docs/decisions.md)), never a store; a tool's own state comes in
as props.

`ui/widgets` sits above `ui/map` in the ui order (solid → ui → map → widgets → shell). It may import
the packages (core and adapters), `@tpg-kit/solid`, `@tpg-kit/ui` and `@tpg-kit/map`, never the
shell, a tool or an app.

The sections below go by group: [the components](#the-components), [the results
widgets](#the-results-widgets), [the target widgets](#the-target-widgets), [the data-source
widgets](#the-data-source-widgets), [the Datasets components](#the-datasets-components), [the
community and Games cards](#the-community-and-games-cards), [the map widgets](#the-map-widgets) and
[the tools' shared pieces](#the-tools-shared-pieces). The tests are on the ui packages' shared
harness ([below](#tests)).

## Entry points

| Entry | Holds |
|---|---|
| `.` (`src/index.ts`) | the components, `ServicesProvider`, `useServices` and the contract's types |
| `./mock` (`src/mock/index.ts`) | `createMockServices()`: a whole `Services` over the mock backend and synthetic data, for the gallery and the tests. Never imported by `.` (`src/entry.test.ts`), so a site's production bundle doesn't carry it |
| `./leaderboard.css` (`src/leaderboard.css`) | the public board's look: `import '@tpg-kit/widgets/leaderboard.css'` |
| `./gallery` (`src/gallery.tsx`) | the components' gallery entries (`gallery: GalleryEntry[]`), which [`tools/gallery`](../../tools/gallery/README.md) renders: 49 entries, 121 states, every component but `ServicesProvider` (exempt: it renders nothing of its own), at most three states each, their props mirroring the golden cases. Each state makes its own mock services, and the map widgets their map settings from them as the shell does (D46). A failing player list isn't shown (the component logs it with `console.error`, which the browser run fails), and no state writes out a URL (this is a runtime file: `src/hard-coded.test.ts`). `.` never loads it; `src/gallery.test.ts` checks every component has one |

```tsx
import { ServicesProvider, useServices, AddPointModal } from '@tpg-kit/widgets';
import { createMockServices } from '@tpg-kit/widgets/mock';

const { services } = createMockServices({ signedInAs: 'member' });

<ServicesProvider services={services}>
  <App />
</ServicesProvider>;

function Distance(props: { km: number }) {
  const { formatDistance } = useServices().settings; // once, at setup
  return <span>{formatDistance(props.km)}</span>;
}
```

## The services (`src/services.tsx`)

One object, `Services`, that the shell builds and provides with `<ServicesProvider services={…}>`.
A widget reads it with `useServices()`. The full TypeScript is in `src/services.tsx`; this is the
summary.

**Every member has its store's export name and signature**, so a component destructures what it
reads:

```ts
const { playerSource } = useServices().settings;
const communityBackend = useServices().api.community;
```

| Member | What | The mock |
|---|---|---|
| `settings` | `playerSource`, `mapTheme`, `distanceFormat` (accessors); `formatDistance`, `convertDistance`, `kmFromDisplay`, `getDistanceUnitLabel` (reactive) | signals with the defaults (km, smart, tracker, the default map theme); `control.setSettings` |
| `auth` | `accessToken` (accessor); `isInServer`, `myTpgServers` (reactive); `ensureGuilds` (the user's guilds as `DiscordGuild`s `{ id, name, icon }`, or null), `login` | the mock backend's session and the signed-in cast member's servers (`ensureGuilds` names a guild after its server, else by its id); `login()` and `ensureGuilds()` are recorded in `control.calls()`, never navigate |
| `api` | `@tpg-kit/client`'s `ApiClient` (the Worker, the games, the bot …) | `createMockApi()` (D40), whose world has the CSVs, boards, games and the alias map; `api.kind === 'mock'` |
| `sources` | the player list (`fetchPlayers`, `fetchPlayerData`, `fetchUserList`, `fetchUserPoints`, which together are `@tpg-kit/import`'s `PlayerSource`); the tracker's state (`trackerReady` accessor, `trackerUpdatesPaused`, `trackerAgeLabel` reactive); the CSV editor's datasets (`EDITOR_FILES_KEY`, `loadEditorFiles`, `loadEditorFilePoints`, `resolveEditorFileId`, `loadDatasetRecents`, `pushDatasetRecent`, `migrateLegacyFiles`, `loadDatasetIndex`, `loadDatasetPoints`); a picker's kept upload (`saveToStorage`, `loadFromStorage`) | `MOCK_PLAYERS` (the cast, at public landmarks), listed most points first (ties in order), each with its `aliases` array; `MOCK_DATASETS`; the tracker imported an hour before the mock clock's start; the stores' rules for the age, the pause, the recents (newest first, one per source, six) and the upload (`tpg_csv_<key>`), over the mock's storage and clock |
| `aliases` | `ensureAliasMap`; `allNamesFor` (reactive) | the backend's synthetic alias map, fetched once signed in, with the alias index's rules; like the store it never rejects (a fault keeps the map it has) |
| `servers` | `resolveServer`, `serverOptionText` | the backend's `MOCK_SERVERS` (SERVER-A …), with the registry's lookups |
| `storage` | `getItem`, `setItem`, `removeItem`: where widgets remember things between visits, under their keys | an in-memory map, seeded by `options.storage`, read back with `control.storage()` |
| `link` | `link(target, params?)`: the path of another tool's page, or null when the site doesn't ship that tool (D45's amendment). The widgets ask for five: `tracker:settings`, `csv:editor`, `csv:community`, `games:game` and `games:player`, the last three with `{ id }` | the recorded paths for the five (the id put in as written, not encoded), null for any other target; like the shell's, it throws when a route that takes the id gets none |

- **The same signatures as the stores'**, member by member, pinned at the type level by
  `src/services.types.test.ts` (against the function itself where it is @tpg-kit/browser/datasets',
  else the signature transcribed there). Two members have no store export. One is
  **`settings.distanceFormat`**, the unit and precision as `{ unit, precision }`, because core's
  formatters (`@tpg-kit/geo`'s `formatDistance`, `@tpg-kit/format`'s `distanceDiscord` …) take them as
  options; the four one-argument functions are there too.
- **`link`, the other** (D45's amendment). The widgets' nine links to other tools'
  pages ask it for the path instead of writing it in, through `InternalLink` (`src/InternalLink.tsx`,
  internal to the package). With a path it is a plain `<a href>` with every other prop passed on (the
  router takes the click, [docs/solid.md](../../docs/solid.md#the-router)).
  With null it is the same content without the link: it keeps the text and hides
  nothing. A link in a sentence, or one that looks like a button, leaves its text alone, unstyled;
  a link that is a row or a card stays a `div` with the link's class, classList, style and title, so
  the layout holds. The nine: the tracker import (`tracker:settings`) from DataSourcePicker,
  UserSearch and DatasetsPlayers' hint; CommunityCsvCard's "Details →" (`csv:community`);
  PublishFromEditorPicker's editor (`csv:editor`); GameCard (`games:game`, a card: OverviewCard's
  `href` takes null for it); and a player (`games:player`, rows) from RoundLeaderboard and
  StandingsTable's podium and rows. The tools' manifests declare those route names.
- **`MapTheme` is `@tpg-kit/map`'s type** (D46), re-exported here under the same name
  ([below](#the-map-widgets)).
- **Two `PlayerSource`s.** `settings.playerSource()` is a `PlayerSource`, `'local' | 'tracker'`:
  the settings' own name. `@tpg-kit/import`'s `PlayerSource` is another thing, the
  interface of `fetchUserList` + `fetchUserPoints`, which `sources` satisfies.
- **Reactivity.** A reactive member is a Solid accessor, or a function that reads one, so a memo or
  JSX that calls it re-runs when it changes. No member is a raw `Readable`:
  where the shell holds an adapter's Readable, it wraps it with `fromReadable`.
- **Call `useServices()` once, at a component's or a hook's setup, and destructure.** It finds the
  provider through Solid's owner chain, which an event handler or a promise callback doesn't have.
  A computation created under the component (an effect, a memo) still finds it.
- **Without a provider it throws**, naming `<ServicesProvider>` and `createMockServices()`. A widget
  that never calls it renders without one: the Fair Draw badges and the modals do (`src/services.test.tsx`).
- **Not in it** (D45): target recents (TargetCard's own format, kept through `storage`), flags (no
  widget reads them yet), and a tool's own state, which comes in as props (`roster={closest}`, a
  polygon filter).
  A tool may read a superset of these services on the same context (the shell's, later).

### The mock (`@tpg-kit/widgets/mock`)

```ts
const { services, control } = createMockServices({
  signedInAs: 'member',          // or pass `mock: createMockApi(…)`, the backend to read
  settings: { distanceUnit: 'miles' },
  storage: { tpg_target_recents: '[]' },
  trackerImportedAt: null,       // no tracker dataset
});
control.signIn('owner'); control.mock.control.clock.advance(86_400_000); control.setLocalFolderError('no-folder');
```

- **Options:** `mock`, `signedInAs`, `settings`, `storage`, `players`, `datasets`,
  `trackerImportedAt`, `legacyIds` (old editor file ids → datasets).
- **Controls:** `mock` (the backend and its own controls: faults, latency, the clock, the world),
  `setSettings`, `signIn`, `signOut`, `syncAuth` (after changing the session through
  `mock.control`), `setTrackerImportedAt`, `setLocalFolderError` (fetchPlayers throws the real
  `LocalFolderError` with playerSource `'local'`), `setPlayers`, `setDatasets`, `calls()`, `storage()`.
  A control that changes what the services read flushes Solid before it returns, so a test reads the
  page straight after it.
- Everything runs on the backend's clock (MOCK_EPOCH, 2030-03-14T12:00:00Z) and is synthetic (D24):
  the cast's names, `example.invalid`, public landmarks. `src/mock/mock.test.ts` pins every member.

## What a site supplies

1. **The tokens and the primitives' needs**, as `@tpg-kit/ui`'s README says: `tokens.css` and the
   tokens' Tailwind preset, the `pb-safe`/`pt-safe` utilities, and `setUiPlatform(…)`.
2. **Tailwind's `content` glob for these sources**, `ui/widgets/src/**/*.tsx`. The classes are whole
   literals, as in `@tpg-kit/ui`.
3. **The services**: `<ServicesProvider services={…}>` around everything that renders a widget.
   The shell builds them; until it does, the gallery uses `createMockServices()`.
4. **The fonts.** Inter and JetBrains Mono, as for the tokens, and for the board's CSS **Big
   Shoulders Display** (weights 600, 700, 800), from Google Fonts (one link with all three
   families).
5. **A router** (`@solidjs/router`) above the widgets that link to a page (the dataset pickers, the
   Games and community cards). The paths are `services.link`'s: the site's tools' routes, by the
   names the widgets ask for (`link` above).
6. **The map settings** around the map widgets, as well as the services: `<MapSettingsProvider
   settings={…}>` from `@tpg-kit/map` (D46), whose `mapTheme` is the services' own
   ([below](#the-map-widgets)).

## The components

Each one's props. Defaults in brackets.

| Component | Props |
|---|---|
| `AirgapBadge` | none: the verify pages' "you are offline" badge |
| `EntropyProgress` | `rounds` (the drand rounds a draw mixes), `nowMs`, `fetching?` (`{ done, total }` once verification fetches). Before the draw: how many rounds are published (QuickNet's clock); renders nothing for one round when not fetching |
| `ManualBeacon` | `rounds`, `chainHash`, `offline?`, `busy?`, `onVerify(randomnessHexByRound)`. Pasting one or many drand rounds (JSON blocks in any order, or a bare randomness or signature for one round); links each round on api.drand.sh, and one round's mirror on api2.drand.sh. For one round, a paste that names only other rounds is refused, saying which round it needs (D62) |
| `BackendSuggestionModal` | `isOpen`, `combinations`, `onSwitchDelusional`, `onSwitchGpu?` (shows the WebGPU button), `onDismiss` (also Escape, the backdrop, ×) |
| `VoronoiWarningModal` | `gate`: a `VoronoiGate` from `useVoronoiGate` |
| `useVoronoiGate({ wanted, setWanted, pointCount })` | gates a voronoi on/off preference behind a size warning above `VORONOI_WARNING_THRESHOLD` (50,000) points; returns `{ active, request, warningOpen, acceptWarning, dismissWarning, pointCount }` |
| `AddPointModal` | `coordinate` (a preset point, or null), `manualEntry?` (type a coordinate), `onSave(coordinate, description, listType?)`, `onCancel` (also Escape, the backdrop), `showListSelection?`, `listAName?` [List A], `listBName?` [List B]. Enter saves (Shift+Enter doesn't) |

## The results widgets

The leaderboard (a resizable list with "show more", and its items for points, midpoints and
groups), the Simulator (TPG, coverage, distance and gauntlet results, each copied as Discord text and
downloaded as TSV) and ImportModal (what a shared link carries, applied section by section).
Defaults in brackets.

| Export | What |
|---|---|
| `Leaderboard` | `selectedIndex: Accessor<number \| null>`, `setSelectedIndex`, `highlightCount` [5] (the top ones in the accent), `accentColor` (`'green'` · `'blue'` · `'orange'`) [green], `initialHeight` [480] (px), `minHeight` [120], `heightStorageKey` (remembers a resized height), `totalCount` and `visibleCount` with `onShowMore()` ("Showing 20 of 45 — Show 20 more"), `children` (the items). On a desktop a fixed height you resize by dragging the handle below it; on a phone its natural height and no handle |
| `LeaderboardItemPoint` | `index`, `point`, `distance` (km), `getCachedLocation(coord)` (the page's location cache), `entity?` (`{ name, color }`, a player), `matchedTargetIndex?` with `isMultiTarget?` (the T1, T2 … badge). A click selects and expands it, a second folds it; a click that ends a text selection does neither |
| `LeaderboardItemMidpoint` | `index`, `pointA`, `pointB`, `midpoint`, `distance?` (to the target, when there is one), `distanceAB`, `getCachedLocation`, `entity?` (a team), `matchedTargetIndex?`, `isMultiTarget?` |
| `LeaderboardItemGroup` | `index`, `group`, `member` (unnamed reads "(unnamed)"), `point`, `distance`, `getCachedLocation`, `matchedTargetIndex?`, `isMultiTarget?` |
| `useLeaderboard()` | the enclosing leaderboard's `{ selectedIndex, select, highlightCount, accentColor }`; throws outside one |
| `useShowMore(total, pageSize = 20)` | `{ visibleCount, showMore, slice }`: pages of `pageSize` up to the total, back to the first page when the total changes |
| `PointDetailRow` | `label?`, `description?` (an image link shows the image), `location?`, `lat`, `lng`, `dotColor` |
| `SimulatorContent` | `simulationTypes` (`SimulationTypeConfig[]`, the tabs), `simulationType` and `setSimulationType`, `isSimulating`, `simulationProgress` (%), `runSimulation()`, `inputValue` and `setInputValue` (clamped to the type's bounds; junk or 0 is its default), `tpgResults`, `coverageResults`, `distanceResults`, `gauntletResults`, `totalLandSamples`, `headerContent?`. Each result block has its copy and download buttons |
| `SimulatorCard` | the same in a Card: `title` [Simulator], `storageKey` [simulator] (the Card's fold), `defaultCollapsed` |
| `SIMULATION_CONFIGS` | the presets: `teamTPG`, `tpg`, `coverage`, `distance`, `gauntlet` |
| `ImportModal` | `isOpen`, `state` (a `URLState`, `@tpg-kit/links`'), `onClose()`, `onApply(state)` (the sections left checked). Lists what the link carries (targets, players, the map, overlays, layers), all checked when it opens; applying or dismissing (Dismiss, ×, the backdrop) clears the page's query string. It renders in a Portal |
| types | `AccentColor`, every props type above, `SimulationTypeConfig`, `SimulationParticipant` and the four result types (`TPGResult`, `CoverageResult`, `DistanceResult`, `GauntletResult`), which are `@tpg-kit/format`'s, whose formatters the buttons use |

**What they read of the services**, at their setup (D45): the leaderboard `storage`; each item and
ImportModal `settings.formatDistance`; the Simulator's distance results `settings.formatDistance` and
`settings.distanceFormat` (the copy's and the download's `{ unit, precision }`, read on the click). So
the leaderboard, its items and ImportModal (closed too) throw without a `<ServicesProvider>`, and
SimulatorContent and SimulatorCard once they show distance results; PointDetailRow and useShowMore
need none.

**What a site supplies for them**, beyond the list above:

- **`storage` is `localStorage`**: a resized leaderboard keeps its height under its key,
  `tpg_lb_height_<heightStorageKey>`, in whole pixels (`"631"`), so people keep theirs. A stored value
  that doesn't read (`parseInt`) as a positive number is ignored.
- **`setUiPlatform({ storage })`**: SimulatorCard's Card remembers its fold under
  `tpg_collapse_<storageKey>` (`tpg_collapse_simulator` unless the page names another).
- **The browser** (`@tpg-kit/browser`): the copies go to `navigator.clipboard` (`copyToClipboard`), the
  downloads through a Blob link (`downloadTSV`), and ImportModal drops the query string with
  `history.replaceState` (`clearURLParams`).

**Tests.** `results.equivalence.test.tsx` plays the 57 cases in `results.cases.test-utils.tsx` on the
components and requires the recordings (`__fixtures__/results-goldens.json`): every kind of
point, midpoint and group item (a description, a flag borrowed from the location or one of its own,
an image link, a plain link, nothing but coordinates), each accent, the highlights, selecting,
folding, a text selection, the multi-target badge; "show more" with useShowMore (pages, the end, a
new total); the handle (dragging, a fraction of a pixel, the minimum, a release after unmounting)
and the stored heights (good, fractional, `42px`, 0, negative, junk, empty, under another key); the
phone layout and a live switch to it; each Simulator result type copied and downloaded (the file
read back), the tabs, the input's bounds, running (every result hidden) and its progress, a refused
copy, an unknown type, the card and its fold; ImportModal closed, open without a state, every
section, toggled, applied, dismissed three ways, reopened with another link, the URL before and
after, the targets' short entries (a circle without its radius, a line with three numbers), the name
lists at exactly 12 and at 13, one player with one point, one layer toggle; distances in km and in miles, fixed precision, and live switches between them.
`features/Leaderboard/LeaderboardContext.test.tsx` runs the heights on the mock's in-memory storage
(the goldens can't tell it from localStorage) and requires exactly what the recording stored;
`results.services.test.tsx` checks which widgets need a provider and that each reads the nearest
one, and the entry's exports; `results.types.test.ts` pins the props and signatures (a type-level
test) and the result types to `@tpg-kit/format`'s.

## The target widgets

TargetCard (targets as chips plus one smart input that takes a typed or pasted coordinate, a map
pick, a recent target set or a round from a game), its round import and provenance bar,
CoordinateInput, and their two hooks. Defaults in brackets.

| Export | What |
|---|---|
| `TargetCard` | Two prop shapes. **Many targets** (a page's target store): `targets: TargetEntry[]`, `onUpdateTarget(id, input)`, `onUpdateTargetLineEnd(id, input)`, `onAddTarget()` (which returns the new, empty entry: the card fills it before the list shows it), `onRemoveTarget(id)`, `onClearAll?` (the confirmed "Remove all targets"), `activePickTargetId`, `activePickField` (`'coord'` · `'lineEnd'` · null), `onPickTarget(id, field)`, `onCancelPick()`. **One target** (the legacy pages): `value: Accessor<string>`, `onInput(value)`, `isPickMode`, `onPickModeToggle()`. Both: `title` [Target], `collapsible` [true], `storageKey` (the Card's remembered fold), `frameless` (a bare labelled section, no Card), `showModeSelector` with `targetMode: Accessor<TargetMode>`, `onTargetModeChange`, `circleRadius: Accessor<number>` (km) [500] and `onCircleRadiusChange(km)` (the radius is shown and typed in the user's unit), `onBulkImport(entries)` (paste many, recents, rounds), and `enableRoundImport` with `provenance: Accessor<RoundProvenance \| null>` and `onProvenanceChange` (also needs `onBulkImport`): sets targets only, never players. A card with no valid target left shows no round, and has the page forget it (`onProvenanceChange(null)`, once a round). Four or more targets fold behind a summary; on a phone the input is a tap target that opens MobileSearchOverlay |
| `CoordinateInput` | `value`, `onInput(value)`, `label?`, `placeholder` [lat, lng], `isPickMode?`, `onPickModeToggle?` (shows the pick button), `pickModeActiveText` [Click map to set...], `pickModeInactiveText` [Pick from map], `pickModeColor` (`'red'` · `'blue'` · `'purple'` · `'green'`) [red], `showPickButton` [true], `class` (the wrapper); every other prop goes to the `<input>` |
| `ProvenanceBar` | `provenance`, `edited`, `rs` (a `RoundSource`), `onOpenSwitch()`: "game · S2 · R4 · live" with ◀ ▶ to the neighbouring rounds |
| `createRoundSource({ provenance, onImport })` | The card's games: the official games and the community boards of servers the user is in, fetched lazily; `searchSources()`, `importCurrent(ref)`, `neighbor(±1)`, `syncToProvenance()` … (`RoundSource`) |
| `payloadForApiRound(gameId, gameName, round)`, `payloadForBoardRound(slug, round, api)`, `resolveRoundPayload(ref, api)`, `newerFollowedRound(provenance, currentSig, api)` | A round as targets, a `RoundRef` resolved (a game's current round, or a pinned one), and a followed round moved on to the game's newest. `api` is a `RoundApi`: what they read of `useServices().api` (`games.fetchGames`, `fetchRounds`, `cachedCommunityBoards`, `leaderboards.loadSnapshot`), which an `ApiClient` is |
| `useTargetRecents()` | `{ recents, refresh, pushRecent, removeRecent }` and `sigOfEntries(entries)`: whole target states (targets, mode, radius, provenance), newest first, at most 8, deduped by the set's signature |
| `useLocationCache()` | `{ getLocation, getLocationInfo, isCached, prefetchLocations(coords, limit?), prefetchResultLocations(results, limit = 20), clearCache, cacheSize }` and `getCoordKey` (`"lat,lng"` at 4 decimals, the batch's own key): country labels for the chips and recents, through `@tpg-kit/import`'s `identifyLocationsBatch` |
| types | `TargetEntry`, `RoundProvenance` (owned here); `TargetMode` is `@tpg-kit/geo`'s |

**What they read of the services**, at their setup (D45): TargetCard `settings.convertDistance`,
`kmFromDisplay` and `getDistanceUnitLabel`; `createRoundSource` `api.games` (`fetchGames`,
`fetchRounds`, `fetchCommunityBoards`, `cachedCommunityBoards`), `api.leaderboards.loadSnapshot`
and `auth.isInServer`; `useTargetRecents` `storage`. So TargetCard, `createRoundSource` and
`useTargetRecents` throw without a `<ServicesProvider>`; CoordinateInput, ProvenanceBar,
`useLocationCache` and the module functions (which take their `api` as an argument) need none.

**What a site supplies for them**, beyond the list above:

- **The geocoder's platform** (`setGeocoderPlatform`, [packages/import](../../packages/import/README.md#country-labels-what-the-app-installs)):
  the chips' and recents' country labels come from it. Without one, a chip shows its coordinates.
- **`storage` is `localStorage`**: the recents keep their keys and format, so people keep theirs:
  `tpg_target_recents` (a JSON list of `{ sig, targets: [{ input, lineEndInput }], mode,
  circleRadius, provenance, ts }`) and, when there is no readable list, the older per-coordinate
  `tpg_target_history`, migrated into it (and never deleted). A settled target set is remembered 3 s after it last
  changed.
- **`setUiPlatform({ storage })`**: the card's Card remembers its fold under `tpg_collapse_<storageKey>`.

**Tests.** `targets.equivalence.test.tsx` plays the 94 cases in `targets.cases.test-utils.tsx` on
the components and requires the recordings (`__fixtures__/targets-goldens.json`): one
target and many, the chips and their edit rows, the dropdown's keyboard, the modes and the radius
in km and in miles (and a live switch between them), pasting one or many coordinates, the recents
(listed, restored on each kind of page, removed, the old history migrated, an unreadable list, a
set remembered after 3 s), the round import's rows (signed out, as a member and as the owner, by
search, with the games directory unreachable), the provenance bar (saved, edited, stepped,
forgotten), the phone layout, the card, CoordinateInput, and both hooks through probes. The last 13
log whether the card took each key (`preventDefault`), closed and open, on a phone, on an
empty list, on a highlight the rows shrank under and with only spaces typed; and pin the games search's ties and its
threshold (a score exactly at it is kept), the hint at 7 and 8 characters, with recents and
without, replacing a line list with points, and a list where no target parses. `targets.order.test.tsx`
looks where a recording can't, which shows the page once each step has settled: on a phone the overlay's
field has the focus in the same task as the tap that opens it (the tap target, Enter and Space on it,
the "add more" link, a legacy chip with its coordinate selected: iOS shows the keyboard only for a
focus made inside the gesture), the add field folds back into its link once the count is one again,
and a rounds request that fails reads as no rounds while the page goes on. `ui/TargetRoundImport.test.ts` holds 7 tests over a fake
`api`. `hooks/useTargetRecents.test.tsx` runs the recents on the mock's in-memory storage (the
goldens can't tell it from localStorage) and requires exactly what the recording stored, under both
keys; `targets.services.test.tsx` checks which widgets need a provider, that the module
functions read only the `api` they're given (a live ref with a pin too, as a share link makes),
the entry's exports and `prefetchResultLocations`' default; `targets.types.test.ts` pins the
types and signatures, the trailing `api` aside (a type-level test).

## The data-source widgets

The pickers a page loads its points with, and what sits beside them: DataSourcePicker (one search
field across the tracker's players, the community CSVs and the CSV page's files, with an upload,
collapsing to a chip once something is loaded), UserSearch (a player search with the community
CSVs merged in), TrackerPausedNotice (the tracker data is going stale and can't refresh while
signed out) and PolygonFilter (keep the points inside or outside some polygons). Defaults in
brackets.

| Export | What |
|---|---|
| `DataSourcePicker` | `onDataLoaded(points, source, name, discordId?)` (`source`: `'user'` · `'community'` · `'csv'`; the id is the player's for `user`, the uploader's for `community`; a cleared picker calls it with `([], 'csv', '')`), `label?`, `storageKey?` (remembers the selection, and a small upload's text, between visits), `userRequest?` (`{ id, name }`: load this player, e.g. from a deep link; a new object for each request, which the picker takes once, and which beats the remembered selection whichever comes first) with `onUserRequestConsumed?` (the page takes the request away again), `keepNearby?` [false] (hand over points within 10 m of each other instead of merging them). Browsing lists Recent, Players, Community and Your CSV files; a search ranks the three groups by their best match. On a phone the field is a tap target that opens MobileSearchOverlay |
| `UserSearch` | `onSelect(user)`, `placeholder?` [Search users...], `initialQuery?`, `autofocus?`, `inputClass?` (replaces the field's classes), `communityEntries?` (a page's community CSVs: each one under the player whose name matches its display name, the rest when the query matches them) with `onSelectCommunity?(entry)` |
| `TrackerPausedNotice` | `class?`. Shows while the tracker data is a day old or more and there's no guild data to refresh it with (signed out, or signed in without servers), with a Sign in button (disabled on the mock backend) |
| `PolygonFilter` | `filter` (the page's polygon filter, a `PolygonFilterWidgetState`), `totalPoints?` and `filteredPoints?` (accessors: the row then says `214/999 pts`), `storageKey?` (kept for the call sites; the row's open state isn't remembered) |
| `PolygonFilterWidgetState` | what PolygonFilter reads of a page's polygon filter: `@tpg-kit/map`'s `PolygonFilterState` (D46, what the Layers panel reads) and the store's three other exports it uses, `polygonFilterMode`, `setPolygonFilterMode(mode)` and `loadPolygonFilterFromMyMaps(url)`, under the store's names. A tool passes the same object to `getPolygonFilterLayerOption(filter)` |
| types | `UserSearchProps`, `PolygonFilterProps` (DataSourcePicker's props type wasn't exported, and still isn't) |

**What they read of the services**, at their setup (D45): DataSourcePicker `settings.playerSource`,
`auth.accessToken`, `api.community`, `aliases.ensureAliasMap` and
`allNamesFor`, `sources` (`fetchPlayers`, `fetchPlayerData`, `trackerReady`, the CSV page's datasets,
the recents, `migrateLegacyFiles`, `saveToStorage`/`loadFromStorage`), `storage` and `link`; UserSearch
`settings.playerSource`, `sources.fetchPlayers` and `trackerReady`, and `link`; TrackerPausedNotice `api.kind`
(`'mock'` on the mock backend), `auth.login`, `sources.trackerUpdatesPaused` and
`trackerAgeLabel`. So those three throw without a `<ServicesProvider>`; PolygonFilter needs none and
reads only the filter it's given.

**What a site supplies for them**, beyond the list above:

- **A router** above DataSourcePicker and UserSearch: with no player data they link to the tracker
  import, at `link('tracker:settings')` (`/tracker/settings` on the mock). On a site without
  the tracker tool (null), "Go to import →" shows as text, without the link.
- **`storage` is `localStorage`**: the picker keeps its selection under its key and format,
  `tpg_selection_<storageKey>`, a JSON object `{ mode, discordId?, userName?, filename?,
  editorFileId?, csvSourceType?, communityId?, communityName? }` (`mode`: `user` · `community` ·
  `csv`; `csvSourceType`: `editor` · `upload`). A file restored by an old CSV-editor id keeps that id.
  The shell's `sources` keep the rest in their places: the recents (`tpg_recent_datasets`) and a
  small upload's text (`tpg_csv_<storageKey>`; a file over 20 MB isn't kept).
- **`sources.fetchPlayers` throws `@tpg-kit/browser/players`' `LocalFolderError`** for a local
  folder's failures: the pickers test for that class to show "Choose / Reconnect your local CSV
  folder in Settings." (as the mock's `setLocalFolderError` does). Importing the widgets imports
  `@tpg-kit/browser/players`, which restores the saved folder handle on load.
- **The geocoder's platform** (`setGeocoderPlatform`): the picker preloads the country map at mount
  (`preloadBoundaries`); without a platform that preload fails quietly.

**Tests.** `datasources.equivalence.test.tsx` plays the 118 cases in
`datasources.cases.test-utils.tsx` and requires the recordings
(`__fixtures__/datasources-goldens.json`, 148 distinct frames): browsing (signed out and in, the list
following a sign-in, the recents with a gone file and an old editor id, the limits), searching (the
groups ranked, ties, aliases with and without the alias map, no matches, the limits), the keys and
the mouse (the upload row, Escape, keys while closed, a press outside), each source loading (a
player, a community CSV, a CSV-page file, near points merged or kept, a slow CSV's loading row),
uploads (small, large, cancelled, replacing), every error (the local folder's three, the player list
failing or slow, a player, a file without points, a CSV that fails, the community list), the tracker
nudge and the paused notice in the list, every kind of restored selection (and the broken ones),
`userRequest`, the chip, the CSV page's files live (the storage event, the 2 s poll, the link
dropped when another source loads), the phone layout; UserSearch's (the keys, the community rows,
more than fifty, the empty and error states);
the notice signed in and out, on the mock and off it, following the sign-in and the data's age;
PolygonFilter on and off, its modes and the My Maps import (the cases' filter holds the import's
answer until the next step lets it go, so the frame with "loading…" is there on any machine; the
three cases are played again with the page stalled 20 ms after every step, and must record the
same). `datasources.services.test.tsx` pins the
stored selection: each kind's JSON written out as a literal, what the goldens stored, and the picker
writing, reading and removing it in `services.storage` and never in localStorage; which widgets
need a provider; PolygonFilter reading only its own filter; and the entry. `datasources.order.test.tsx`
plays what a case can't, where every answer comes back in the turn it was asked: a requested user
against the restored selection, in both orders (there at mount, the stored player, file or upload is
never asked for; arriving later, it loads over a restore that landed, and a restore still on its
way drops its answer, a failure too, for each kind of stored selection), two opens in one task asking
for the players once, and the phone overlay's field having the focus in the same task as the tap that
opens it, from the tap target and from the chip (the name selected). `datasources.types.test.ts`
pins the props (a type-level test).

## The Datasets components

The roster cards a tool builds its players and teams with, and what they're made of: DatasetsPlayers
(one card per player, each with its DataSourcePicker, and one smart input that searches the players,
the community CSVs and the CSV page's files, or takes a pasted Discord thread or list of names),
DatasetsTeams (two pickers per team; pasted rows of two names become teams), EntityCard (the
collapsible card both use) and TeamManagementModal (the groups of the closest tool: a sheet import with
a preview, then each group's members, renamed, switched on and off, given a dataset or added by
name). The props take the tool's state too; defaults in brackets.

| Export | What |
|---|---|
| `DatasetsPlayers` | `roster: PlayersRoster`, `polygonFilter: PlayersPolygonFilter`, `storageKey?` ['datasets'] (the prefix of the card's fold, `tpg_collapse_<prefix>_players`, and of each player's picker, `<prefix>_player_<id>`) |
| `DatasetsTeams` | `roster: TeamsRoster`, `polygonFilter: PolygonFilterWidgetState` (for its PolygonFilter), `storageKey?` ['datasets'] (`<prefix>_teams`, `<prefix>_team_<id>_a` / `_b`) |
| `TeamManagementModal` | `isOpen`, `onClose()` (also Escape and the backdrop), `roster: GroupsRoster`. The import's fold is `tpg_collapse_closest_group_import` (until its header is clicked, the card starts folded when there are teams as the modal opens), a member's picker `closest_group_member_<id>` |
| `EntityCard` | `name`, `color` (the border and the dot), `summary?`, `isCollapsed`, `onToggle()`, `onRemove()` (doesn't toggle), `children` (the body). Needs no services |
| `PlayersRoster` | the closest store's six player exports, under their old names and signatures: `players` (the store), `setPlayers`, `addPlayer(player?)` (returns the player added), `removePlayer(id)`, `updatePlayer(id, data)`, `savePlayersToStorage()` |
| `TeamsRoster` | the analysis store's six: `teams`, `setTeams`, `addTeam(team?)` (returns the team), `removeTeam(id)`, `updateTeamPlayer(id, 'A' \| 'B', data)`, `saveTeamsToStorage()` |
| `GroupsRoster` | the closest store's 12 group exports: `groups`, `setGroups`, `addGroup(group?)`, `removeGroup`, `renameGroup`, `addMemberToGroup(groupId, member?)` (returns the member), `removeMemberFromGroup`, `toggleMemberEnabled`, `renameMember`, `updateMemberData`, `reassignGroupColors`, `saveGroupsToStorage` |
| `PlayersPolygonFilter` | what PolygonFilter reads (`PolygonFilterWidgetState`) and the polygon-filter store's `applyPolygonFilter(points, insideSet?)`, which the players' header runs for its `214/999 pts` count |
| types | `DatasetsPlayersProps`, `DatasetsTeamsProps`, `EntityCardProps`, `TeamManagementModalProps` |

**The rosters** (D45): a tool's state comes in as one object under the store's own
names, so the tool passes its store module and its own code doesn't change:

```tsx
import * as closest from '@/stores/closest';            // the tool's store
import * as polygonFilter from '@/stores/polygon-filter';

<DatasetsPlayers roster={closest} polygonFilter={polygonFilter} storageKey="closest" />
<TeamManagementModal isOpen={open()} onClose={() => setOpen(false)} roster={closest} />
```

Each component destructures its roster once, at its setup, so pass a stable object (a store module,
or one object built once): a prop written as a call (`roster={makeRoster()}`) is a getter in Solid,
and every read would build another. TeamManagementModal hands its roster to its rows (GroupRow,
MemberRow, AddMemberInline) through a context of its own, so it stays off their props. The
components call the store's functions and leave saving to them (the roster's `save…ToStorage` after
replacing or appending a list). That save is asked for once the write has landed
(`features/Datasets/saveWhenLanded.ts`): a roster's save reads its store, which shows a write at
Solid's flush, or only when the answer lands while Solid holds the tick
([docs/solid.md](../../docs/solid.md#async-is-a-computation-and-loading-is-a-boundary)).

**What they read of the services**, at their setup (D45): DatasetsPlayers `settings.playerSource`,
`auth.accessToken`, `api.community`, and `sources` (`fetchPlayers`,
`fetchPlayerData`, `fetchUserList`, `fetchUserPoints`, `trackerReady`, `loadEditorFiles`,
`loadEditorFilePoints`, `resolveEditorFileId`, `loadDatasetRecents`, `pushDatasetRecent`) and `link`;
DatasetsTeams and TeamManagementModal `sources.fetchUserList` and `fetchUserPoints` (the inline add
too). The name, row and sheet matchers (`@tpg-kit/import`'s `matchPlayersToUsers`, `loadMatchedTeams`
…) take a `PlayerSource`, built as `{ fetchUserList, fetchUserPoints }` from `services.sources`. So
those three throw without a `<ServicesProvider>`, and so do the DataSourcePickers inside them;
EntityCard needs none.

**What a site supplies for them**: what DataSourcePicker needs ([above](#the-data-source-widgets):
the router, the services' storage, the geocoder's platform), and `setUiPlatform({ storage })`
([@tpg-kit/ui](../ui/README.md)): the cards' Card keeps its fold under `tpg_collapse_<storageKey>`.
The players' hint links to the tracker import, at `link('tracker:settings')`; without the tracker
tool (null), its words show without the link.

**The label (D24, the owner's decision, 2026-11-15).** A member's player dataset reads
**"Player · <name>"** ("CSV · …" and "Community · …" for the other sources), never the retired player
source's name, which is an alias-map word.

**Tests.** `datasets.equivalence.test.tsx` plays the 84 cases in `datasets.cases.test-utils.tsx` on
the components and requires the recordings (`__fixtures__/datasets-goldens.json`, 160
distinct frames): each roster's states (empty, players, teams, groups, one of each, a remembered fold),
adding and removing (the colours reassigned), the players' smart input browsing (the recents, a gone
file, an old file id, the blank player), searching (ranked across players, community CSVs and files,
signed in and out, no matches, one line shaped like a thread message, nothing imported and its link, the keyboard, a slow list, a player or a
CSV that fails, ties between the sources and inside one, a score exactly at the threshold and one just
over it, each source's limit) and the paste classification (a Discord thread added or replacing, five
players, a list of names matched with one unmatched, an alias, none matched, the user list failing,
points failing, a search typed over a list, a line and a break, CRLF line ends, blank lines only), a picker inside a card and one remembered, the teams' rows
(matched, replacing, appending, unmatched, more than three, one name per line, failures) and both
pickers, the polygon filter on (inside, outside, switched and cleared) and off, the modal's import
(rows and columns, transposed, the preview's ✓ and ✗ and the matched name, nothing matched, slow,
failures), its teams (collapsed, renamed with Enter, by leaving the field, to a blank name, removed,
added; Escape while renaming closes the modal), its members (each source's label, switched
off and on, renamed, removed, a dataset from the picker) and the inline add (matched by Enter and by
the button, unmatched, blank, failing, slow), EntityCard, and the phone layout. The cases' rosters are
recording fakes: a Solid store with the store's own logic for the functions the component calls
(persistence left out), each call logged (a call of `setPlayers`, `setTeams` or `setGroups` with the
list it left), the roster logged at the end. The label of a player's
dataset, "Player · <name>" (D24), is pinned on its own: it shows in 8 frames of 4 cases, as an open
member's current dataset, and in no other frame. `datasets.services.test.tsx`
pins which components need a provider, that each one reads and changes only the roster it's given
(two of each side by side, the modal's rows through its context), that the matchers and the inline add
read `services.sources`, the label, and the entry's exports. `datasets.order.test.tsx` plays what a
case can't, one mount and every answer in the turn it was asked: the modal opened twice (its import
card folded by the teams there are at each opening, both ways round, never folding itself while open,
also when its own import lands, and a clicked header remembered over both), and a match overtaken in
each roster card (a first paste whose player list answers after a second paste's: the second paste's
matches stay listed, the "Loading…" or "Matching names…" hint is gone, and adding takes the second
paste's), and the players card opened twice in one task asking for the players once. `held-saves.test.tsx`
holds the tick over each roster (a pasted thread appended or replacing,
pasted team rows, an imported sheet) with a roster that saves by reading its store, as a page's store
module does: nothing is saved while the store shows the old list, and the new one is once it lands.
`datasets.types.test.ts` pins the
rosters to the stores' exports (their `createStore` tuples and function signatures, and a whole store
module assignable to them), the roster types and the props plus the tool's state (a type-level test).

## The community and Games cards

The community cards (who can see a published CSV, its badge, the library's disclaimer, a community
CSV's card, the server picker and the publish picker), the share button, and the Games cards (the
avatar, the badges and the submission tag, the overview, game and season cards, the pre-game strip,
the standings with their count-up, the round chips, a round's leaderboard, the section header and
the remembered fold). Defaults in brackets.

| Export | What |
|---|---|
| `VisibilityPanel` | `initialVisibility` (`'public'` · `'list'` · `'private'`), `initialAllowedUsers` (Discord ids), `isSaving`, `saveError`, `onSave(visibility, allowedUsers)` (the allow list for `'list'`, else `[]`). Folded at first, its header the saved state ("Shared with 2 people"); "· unsaved" and Save once the choice differs. The allow list (at most 50, shown as "Anonymous #" and an id's last four characters) takes people from a UserSearch or a pasted id of 17–20 digits. It adopts a new saved state from the parent |
| `VisibilityBadge` | `visibility?` [public: renders nothing], `size?` (`'sm'` · `'md'`) [sm] |
| `DisclaimerBanner` | none |
| `CommunityCsvCard` | `meta` (a `CommunityCsvMeta`), `onView?` (shows "View on map"), `onUse?` ("Use in analysis"), `isOwn?` (the green ring and "You"). Its server's label shows only for a server you're in (membership is a permission); "Updated 3d ago" from `Date.now()`; "Details →" links to `link('csv:community', { id })` (`/csv/community/<id>`) |
| `ServerSelect` | `value` (a guild id, a label or an alias), `onChange(server \| null)`, `noneLabel?` (an explicit "no server" choice; without it a server is mandatory and an unset value shows "Choose a server"), `class?`, `disabled?`. Offers only your servers ("Not in any TPG server" when there are none), asks for them once at mount, and keeps its selection when they arrive |
| `PublishFromEditorPicker` | `onPick({ canonicalCsv, rowCount, label, datasetId })` (a `PublishPick`, checked as a community CSV first), `highlightDatasetId?` (put first, in green). Lists the CSV page's datasets, copies the old editor's files in at mount and polls the list every 2 s (a change is a new id or `modifiedAt`); with no datasets it links to the editor, `link('csv:editor')` (`/csv/editor`) |
| `ShareLinkButton` | `url?` [the page's, `window.location.href`], `title?` (for the share sheet), `label?` [Share, or Copy link without one], `class?`. The share sheet where `navigator.share` exists (backing out does nothing; a refused share copies instead), else the clipboard; "Link copied" for 2 s |
| `Avatar` | `name` (its initials), `id` (its colour, `@tpg-kit/base`'s `getColorForId`), `size?` [36] (px), `class?` |
| `LiveBadge`, `SoonBadge` | `label?` [Live], `class?`; `class?` |
| `SubmissionTag`, `SubStatus` | `status`: `'submitted'` · `'missing'` · `'none'` (nothing) |
| `Stat`, `FormatChip` | `value` (a number, text or an element), `label`; `label` |
| `OverviewCard` | `href` (an `http(s)://` link opens a new tab; anything else is a plain `<a href>`, which the router takes; null, a page the site doesn't ship, is the card without a link), `accent`, `title`, `format`, `meta?`, `badge?`, `strip`, `footer?` |
| `GameCard` | `game`, `seasons`, `rounds`, `active` (the live round, or null), `players?` [—], `accent?` [accent yellow], `format?` [Standard], `season?` (else the game's region label), `submission?`. Links to `link('games:game', { id })` (`/games/<id>`) |
| `SeasonCard`, `SeasonWinner` | `href`, `season`, `rounds`, `active` (who's in the lead, or the winner), `winner` (`{ name, discordId, points }`; `undefined` while computing, `null` with no submissions), `estimate?` (a "~"), `accent?` [accent yellow] |
| `PreGamePanel` | `roster` (`{ key, name }[]`): six faces, then "+N" |
| `StandingsTable` | `standings`, `showPodium?` [true; it needs three], `estimate?`. The podium 2 · 1 · 3 in the medal colours, then the rows with a points bar; each links to `link('games:player', { id })` (`/games/players/<id>`); the totals count up |
| `RoundLeaderboard` | `field` (`ScoredSubmission[]`), `names` (id → name, or undefined: the id shows), `live?` (the "provisional" note), `estimate?`. Pending submissions in orange; each row links to the player |
| `RoundSelector`, `RoundSelection` | `rounds`, `selected` (a round's number or `'all'`), `onSelect(value)`. A round that is really live (`@tpg-kit/client`'s `isLiveRound`) has a red dot |
| `Hero` | `eyebrow?`, `title`, `subtitle?`, `backHref?` with `backLabel?` [Back], `right?`, `children?` |
| `Collapsible` | `header`, `children`, `defaultOpen?` [false], `storageKey?` (remembers it open or closed), `accent?` (a stripe and a glow on the header), `class?` |
| `useCountUp(target, durationMs = 900)` | an accessor counting from 0 to `target()` with an ease-out, on `requestAnimationFrame`; it snaps for 0 and under `prefers-reduced-motion: reduce` |

**What they read of the services**, at their setup (D45): CommunityCsvCard `auth.isInServer` and
`servers.resolveServer`; ServerSelect `auth.ensureGuilds` and `myTpgServers`, `servers.resolveServer`
and `serverOptionText`; PublishFromEditorPicker `sources.loadDatasetIndex`, `loadDatasetPoints` and
`migrateLegacyFiles`; Collapsible `storage`; and the links read `link`: CommunityCsvCard
and PublishFromEditorPicker, GameCard, StandingsTable (and its podium) and RoundLeaderboard. So those
seven throw without a `<ServicesProvider>`, GameCard, StandingsTable and RoundLeaderboard even with
nothing to list. VisibilityPanel reads none itself, but the allow list's UserSearch does (above),
so it throws once it shows the search. The rest need none.

**What a site supplies for them**, beyond the list above:

- **A router** above the cards that link (an `<a href>`): CommunityCsvCard (`csv:community`),
  PublishFromEditorPicker (`csv:editor`), GameCard (`games:game`), StandingsTable and RoundLeaderboard
  (`games:player`), their paths from `services.link` (the recorded ones on the mock); and OverviewCard,
  SeasonCard and Hero's back link, at the `href` the page passes.
- **`storage` is `localStorage`**: Collapsible keeps `"1"` (open) or `"0"` under the page's
  `storageKey` itself, no prefix, so people keep their folds. Anything else stored reads as closed.
- **The browser**: `navigator.share`, the clipboard (`@tpg-kit/browser`'s
  `copyToClipboard`) and `window.location.href`; `matchMedia` and `requestAnimationFrame` (the
  count-up); `Date.now()` (the CSV card's times, the live rounds).
- **Tailwind's content glob** finds CommunityCsvCard's ring: it is an arbitrary value over
  a token now, `shadow-[0_0_0_1px_rgb(var(--tpg-accent-green)_/_0.1)]` (below).

**Tests.** `cards.equivalence.test.tsx` plays the 141 cases in `cards.cases.test-utils.tsx` on the
components and requires the recordings (`__fixtures__/cards-goldens.json`, 170 distinct
frames): the visibility panel (each saved state folded; choosing, saving and back; the search with
the mouse and the keyboard; pasting ids, good, short, padded, repeated, into a full list; removing;
saving and a failed save; a save the parent adopts; an allow list kept while public) and its badge;
the CSV card (its server signed out, in it, by its label, not in it, unknown, without the servers
scope, following a sign-in; yours with both buttons; the times on a frozen clock; the Details link;
a new meta); the server picker (signed out and in, each kind of value, a none choice, disabled,
choosing, the parent storing the choice, the servers arriving after a sign-in); the publish picker
(the list, none and its link, the highlight, picking, a dataset without a location, one that won't
open, one the check refuses, a slow one, the 2 s poll, the old editor's files copied in, unmounting); the
share button (with and without `navigator.share`, backing out, refused, a refused copy, the props,
the 2 s "Link copied", still there at 1.9 s); and every Games card's states (live, pre-game, a podium with medals, ties and
a place past them, no podium, many rows, the round chips live and stale, pending submissions, the
links, count-up frame by frame, a new target, zero, reduced motion, Collapsible's stored states and
a storage that throws). `cards.services.test.tsx` checks which cards need a provider and that each
reads the nearest one, pins Collapsible's keys and values in `services.storage` (never
localStorage) against what the goldens stored, checks the ring against the recorded shadow once
the token resolves (D38), and the entry's exports; `cards.types.test.ts` pins the props and
`useCountUp` (a type-level test).

## The map widgets

A round's spectator map, a community CSV's points on a map, and the same full screen: GamesMap
(with the folder's barrel, `index.ts`), CommunityMap and MapPreviewModal. They draw with
`@tpg-kit/map`'s components. Defaults in brackets.

| Export | What |
|---|---|
| `GamesMap` | `target` (a `Coordinate`, or null), `field?` (`MapField[]`), `arcsForTop?` (great-circle arcs from the best N scored submissions to the target), `class?` [w-full h-full]. Read-only: the target in accent red, the submissions grouped by colour (gold, silver and bronze for the podium, accent blue past it, accent orange while pending, or a pin's own colour), the camera fitted to them all (at most zoom 6), on a world view at zoom 2 without world copies. Right-clicking a pin opens the map's context menu with whose it is, its place, points and distance, or "Pending (not scored)" |
| `MapField` | a submission on the map: `coord`, `place`, `pending?`, `color?` (a pin colour of its own, e.g. one per game on a profile), `name?` (the menu's title; "Submission" without one), `points?`, `distanceKm?` |
| `CommunityMap` | `points`, `class?` (the wrapper's size, e.g. "h-72 w-full"), `showCountBadge?` ("4 points" in the bottom-left corner, D54), `fitToBounds?` (fit the camera to the points, one point padded by 0.1°; otherwise a world view centred on Europe at zoom 1.5). The points in the user's map theme: list A's colour, the point size, borders or none. "No points to preview." without points |
| `MapPreviewModal` | `isOpen`, `onClose()` (×, Escape, the backdrop), `title`, `points`: CommunityMap full screen in a Modal, with the count badge, fitted to the points. Under 768 px the map fills the Modal's scroll body and no more (D55) |

**What they read**, at their setup: CommunityMap the map theme, `settings.mapTheme`, from
`useServices()` (D45); the ui/map components inside all three (`<Map>` and its context menu) their
own settings from `useMapSettings()` (D46). So:

- GamesMap needs a `<MapSettingsProvider>`, not the services;
- CommunityMap needs a `<ServicesProvider>` always, and a `<MapSettingsProvider>` once it has points;
- MapPreviewModal needs neither while closed, and what CommunityMap needs when it's open.

**A page gives both providers.** The shell builds them from the same functions (D46): the map
settings' `mapTheme` is the services' `settings.mapTheme`, the same accessor, and so are the four
distance functions, so CommunityMap's points and the context menu read one theme and one unit. The
shell pins that; the cases here build their map settings that way (`mapSettingsFor` in
`maps.cases.test-utils.tsx`):

```tsx
<ServicesProvider services={services}>
  <MapSettingsProvider settings={mapSettings /* mapTheme: services.settings.mapTheme */}>
    <GamesMap target={target()} field={field()} arcsForTop={3} />
    <CommunityMap points={points()} class="h-72 w-full" showCountBadge />
  </MapSettingsProvider>
</ServicesProvider>
```

**`MapTheme` is `@tpg-kit/map`'s type** (D46: the map's settings own it). The services re-export it
under the same name, so anything importing `MapTheme` from widgets keeps working; its shape is
pinned in `services.types.test.ts`.

**What a site supplies for them**, beyond the list above: what `@tpg-kit/map`'s README lists for
`<Map>` ([ui/map](../map/README.md#what-a-site-supplies): MapLibre and its CSS, `map.css`, the
`<MapSettingsProvider>`, and the geocoder's platform, for the context menu's place labels).

**Tests.** `maps.equivalence.test.tsx` plays the 31 cases in `maps.cases.test-utils.tsx` on the
components and requires the recordings (`__fixtures__/maps-goldens.json`, 21 distinct
frames). Two decisions are also pinned on their own, in the cases that show them (six for the
badge, five for the map). D54: CommunityMap's count badge sits at the bottom left, clear of the map's
buttons. D55: under 768 px MapPreviewModal's map is the Modal's scroll body's height, so it doesn't
run below a phone's screen; from md up it is `md:h-[calc(95vh-4rem)]`. A map canvas is ui/map's recording fake of MapLibre (`ui/map/src/fake-maplibre.test-utils.ts`,
D46's model), not pixels: every call the components make of it goes into the case's log as it
happens, so a golden says which sources and layers were added, with what paint and data, in what
order, and the camera, the listeners and what goes on unmount. GamesMap: no target and no field, the
target alone, a scored field (the podium in the medal colours, a place past them in blue, a pending
submission in orange), the field before the map loads, no target, the arcs (the top three, more
than there are, pending ones left out), pins with colours of their own and a tie, the wrapper's
class, right-clicking pins (the winner, a place past the medals, the pending one, a pin with
nothing but a place) and the map off them, the menu closed by Escape and by a press outside, and the
props changing (submissions arriving, the target moving and going, the field emptying). CommunityMap:
points in each map theme variant (list A's colour, the point size, no borders, all three), no
points, the count badge, fitted to many points and to one, the theme changing live, and the points
changing (fewer, one, none, back). MapPreviewModal: closed, open and closed with ×, Escape and the
backdrop, open with no points, opened later and again. `maps.services.test.tsx` checks which widget
needs which provider, that CommunityMap paints with the services' map theme (not the map settings'
own, when they differ) and the nearest provider's, that the cases' map settings share the
services' accessors, the D38 constants, that `MapTheme` is map's and not a copy, and the entry
through the Games barrel; `maps.types.test.ts` pins the props (a type-level test).

## The tools' shared pieces

The pieces two tools shared, which D11 keeps them from importing from each other (D47, D59). None
reads the services: they render, and `createTargetStore` runs, without a `<ServicesProvider>`.

| Export | What |
|---|---|
| `createTargetStore(storagePrefix, storage)` | A page's targets, beside TargetCard (D47): the targets (`TargetEntry[]`, a Solid store), `targetMode` and `circleRadius` (km) [point, 500], the round they came from (`provenance`), `validTargets`, `firstTargetCoord`, and the actions (`addTarget`, `removeTarget` (never the last one), `clearTargets`, `updateTargetInput`, `updateTargetLineEnd`, `setTargetCoord`, `setTargetLineEndCoord`, `bulkImportTargets`, `saveTargets`, `saveTargetModeSettings`, `loadTargets`, `loadTargetModeSettings`, the raw setters). `storage` is where it keeps them (a page passes `localStorage`); make it in a root of its own (`createRoot(() => createTargetStore('tpg_closest', localStorage))`) |
| `PlayerCombobox` | The public board's and the Games pages' player picker: `options: ComboOption[]` (`{ key, label, hint?, aliases? }`), `value` (a key), `onChange(key)`, `color?` (the trigger's text), `large?`, `ariaLabel?`. Sorted by romanized name; typing filters by name, alias or a Latin spelling (`@tpg-kit/board`'s `nameMatches`); ↑/↓, Enter and Escape are `@tpg-kit/base`'s `listKey` with `PICKER_KEYS`; a mousedown outside closes it. Its look is the board's CSS (`lb-combo-*`, `./leaderboard.css`) |
| `TerritoryMap` | A canvas world map, a 3-pixel square per seed: `seeds: Accessor<Coordinate[]>`, `colors: Accessor<string[] | null>` (null: the background only), `bounds?: Accessor<[minLng, minLat, maxLng, maxLat] | null>` (zoomed to them, 5% padding, equal scale) |
| `fmtPct(p, decimals = 1)`, `fmtStrength(s)` | A probability as "12.3%" ("—" at or under 0, "<0.1%", "100%" from 0.9995), and a 0..1 strength as a 0–100 rating ("61.2") |

**The keys `createTargetStore` keeps** (so people keep their targets):
`<prefix>_targets` (JSON `[{ id, input, lineEndInput }]`, saved a microtask after each change: the
list as the newest write left it, kept beside the store, so an edit made while Solid holds the tick
is saved although the store doesn't show it yet),
`<prefix>_target_mode` (`{ mode, circleRadius }`, saved by `saveTargetModeSettings`) and
`<prefix>_target_prov` (the `RoundProvenance`, removed with null and by `clearTargets`). With no
readable list under `<prefix>_targets`, `tpg_closest` migrates `tpg_target_coords` and
`tpg_closest_line_end`, and `tpg_midpoint` the shared `tpg_targets` (line ends dropped), never
deleting them; the mode falls back to `tpg_closest_target_mode` for `tpg_closest` (the same key).
An unreadable value is warned about (`console.warn`) or, for the provenance, ignored; a refused write
is warned about, the provenance's silently.

**Tests.**

- `target-store.equivalence.test.tsx` plays the 18 cases of `target-store.cases.test-utils.tsx` on
  a storage that forwards to localStorage (`target-store.kit.test-utils.ts`), against the recordings
  (`__fixtures__/target-store-goldens.json`): a probe renders the store's
  state after every step, and every step logs localStorage once the queued saves have run. They cover
  every key, the stored format, each legacy migration (and the prefixes that read none), unreadable and
  non-list saves, the mode settings it takes and refuses, the provenance, and a storage that refuses
  writes; ids are counted (`uuid-1` …). The test also reads the goldens as a statement of the format.
  `target-store.test.ts` checks it reads and writes only the storage it's given, legacy keys too, and
  that two removes in one tick leave one target and that `addTarget` returns the entry it added (a
  coordinate set by its id lands on it before the list shows it). `held-saves.test.tsx` holds the tick the way a page
  with a `<Loading>` over its targets would (an on-screen async memo that asks again for each change)
  and edits, adds, removes and saves meanwhile: each edit is in the storage before the answer lands.
- `board.equivalence.test.tsx` plays `board.cases.test-utils.tsx`: 8 PlayerCombobox cases (the
  trigger, typing by name, alias and Latin spelling, the keyboard with the keys it takes and passes
  on, outside and inside mousedowns, hover, options and a value that change, no options) against
  `__fixtures__/combobox-goldens.json`, and 10 for TerritoryMap, `fmtPct` and `fmtStrength` (the
  world, no colours, more seeds than colours and the reverse, bounds of a point, a line and past the
  poles, redraws, no 2D context; every edge of both formats) against
  `__fixtures__/territory-goldens.json`. jsdom has no `scrollIntoView` and no 2D canvas, so the cases
  give each a stand-in that logs what it was asked.

## The board's CSS (`./leaderboard.css`)

The public board's look (`lb-`-prefixed, scoped: nothing leaks into the rest of a site). The boards
tool and the games tool's season pages import it, so it lives here rather than in either. Its
colours are the board's own look, exempt from the tokens for now (D38) and listed as light-theme
work (57 of its 390 colour literals equal a theme value). It needs the Big Shoulders Display font
(above).

## Colours (D38)

The components hold no colour literal that equals a theme value (`src/hard-coded.test.ts`, over
every runtime `.ts`/`.tsx`; the CSS is exempt). A theme-valued colour is a token reference
that keeps the value:

- in a class or a style string: the preset's class, or `rgb(var(--tpg-<token>))` (with
  `/ <alpha>` for an rgba). jsdom keeps `var()` in inline styles, and the harness resolves both
  spellings to the same channels, so the goldens still compare;
- where a CSS variable can't go (MapLibre paint, a value with an alpha appended as `${hex}24`): the
  tokens' TS constant, `THEMES[DEFAULT_THEME]['<token>']`. It doesn't follow a live theme switch;
  that's light-theme work.

Literals that aren't theme values, Tailwind's palette classes and data palettes (`getColor` in
`@tpg-kit/base`) are exempt for now. The only URLs a runtime file may hold are the public drand relays
(`@tpg-kit/fairdraw`'s `DEFAULT_RELAYS`), which are protocol constants.

**Known limits of the no-URL check:** it finds URLs written with a scheme (`https://…`), so a
protocol-relative one (`'//host/path'`) or one assembled from parts (`'https:' + '//' + host`)
gets past it. Review catches those; the check is for the accidental literal.

## Tests

Every test runs in vitest's **jsdom** environment on Solid's **browser** build, through the ui
packages' shared preset (`tooling/vitest/solid.ts`), as in `@tpg-kit/ui` (D44).

- **`pilots.equivalence.test.tsx`: each component against its golden.**
  `pilots.cases.test-utils.tsx` holds 42 cases: 41 over the pilots (every prop that changes
  what shows, the phone layout for the modals, scripts of clicks, typing and keys), and one over
  `useVoronoiGate` itself at its threshold (50,000 points switch on freely, 50,001 ask first).
  `equiv.test-utils.ts` (the ui packages' shared harness, `tooling/vitest/equiv.test-utils.ts`, which
  this file points at, as `@tpg-kit/ui`'s and `@tpg-kit/map`'s do) plays a case and records the whole
  `<body>` after mounting, after every step and after unmounting, the body's style, every callback
  call and localStorage. Each component must record exactly what the golden holds
  (`__fixtures__/pilots-goldens.json`). No number a component shows with `toLocaleString()` reaches
  1,000, so the recordings don't depend on the machine's locale.
- **`attribution.test.tsx`**: the cases that drew a diagnostic from Solid's attribution engine, with
  the engine on (the file switches it on itself:
  [tooling/vitest](../../tooling/vitest/README.md#solids-diagnostics-in-a-test-run)), and none may draw
  one. It looks at the rows themselves too: PublishFromEditorPicker keeps its datasets' buttons, and the
  focus on one, when the list is read again (a dataset is kept by its id); UserSearch keeps its rows
  when a query gives the same results again (a row is its place in the list). And at the two effects:
  DataSourcePicker takes each requested user once, and TargetCard tells the page once to forget a
  cleared card's round, its bar already gone when it does. And the roster cards' matching: four lists
  pasted one after another into DatasetsPlayers, and into DatasetsTeams (the engine speaks of state an
  effect writes a flush late once it has seen it three times, and no case pastes that often): the
  "matching" mark is read off the paste, not written by the effect that starts the matching.
- **`fairdraw/ManualBeacon.test.tsx`** (D62): a one-round draw's paste of the right round is
  read, of another round refused with the round it needs (Verify stays off), and without a round tag
  (a bare signature or randomness, or a JSON block whose round isn't a number) read; in a draw of
  several rounds a bare value is refused. No pilots case pastes another round's page, so the pilots'
  goldens don't cover it.
- **`hooks/useVoronoiGate.test.ts`**: 7 tests of the gate.
- **`services.types.test.ts`**: every member's signature against its pinned one, and the key
  sets (a type-level test: `pnpm typecheck` compiles it).
- **`services.test.tsx`**: the context: the nearest provider wins, computations under a component
  find it, it throws without one (and outside any component), and the pilots render without one.
- **`mock/mock.test.ts`**: every member of the contract on the mock, its reactivity, the stores' rules it
  re-implements, the controls, and D24 (synthetic names, no long numbers, no URLs).
- **`links.services.test.tsx`**: the nine links, each on its equivalence case played
  up to the link, three times: with the mock's link (the recorded path, as the golden has it), with one
  that answers every target with a path of its own (each anchor goes there, asked for its target with
  the same id, and no anchor holds the recorded path), and with one that answers null (the page reads the
  same, word for word, with no anchor for the link; a row or a card a `div` with the link's class,
  style and title).
- **`entry.test.ts`**: the three entries; `.` reaching no mock, by a relative path or a package name
  (`@tpg-kit/widgets/mock`, `@tpg-kit/client/mock` …), in any workspace package it reaches; the mock
  reaching no test code.
- **`hard-coded.test.ts`**: no theme colour literal and no URL but the drand relays, in exactly the
  files `tsconfig.json` compiles (the test reads the list from it), so every component
  is checked without the test naming them.
- **`browser-build.test.ts`**: one copy of Solid, its browser build (the ui packages' shared checks,
  `tooling/vitest/browser-build.test-utils.ts`). `viewport.test-utils.ts` points at the shared jsdom
  setup too; `pnpm test:tooling` holds the three files to these pointers.

**Changing a case means re-recording** its golden
([tooling/vitest](../../tooling/vitest/README.md#re-recording-the-json-goldens)): a case without a
golden, or a golden without a case, fails the equivalence test.
