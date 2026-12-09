# @tpg-kit/tool-proximity

Proximity, the default tool (Closest and Midpoint on one map, with named setups), the classic pages it replaced, and the Hashed TPG (D59).

Its package entry is its manifest, `src/tool.ts` ([D22](../../docs/decisions.md#d22-a-tools-package-entry-is-its-manifest-2026-11-12)):
every route, name, redirect, nav entry, status, flag, slot and Storage tab rule of its two tools.

- `proximity`: Analysis → Proximity (`/analysis/proximity`, the site's home), and the classic Closest and Midpoint pages at their URLs, which published links point at, under the section's Classic menu (Contours unlisted). `/analysis`, `/labs/analysis`, `/poc/closest` and `/midpoint/tools` redirect. Route names `analysis`, `closest-single` … `midpoint-contours`. Storage tab rules `labs-analysis` (30), `closest` (70) and `midpoint` (80). `start()` restores the polygon filter and the KML overlay (`src/start.ts`); the nav's Share button opens `src/ShareModal.tsx` on a page without its own share (`shareFallback`).
- `hash`: the Hashed TPG, `/analysis/hash` (unlisted).

`apps/cellery`'s `src/site.test.ts` checks the manifest against recorded lists: its routes and
redirects, route names, nav, flags and Storage tab rules.

## The base

The modules the pages stand on:

| Here | What |
|---|---|
| `src/stores/closest.ts` | the classic Closest's players, groups, my group and antipode; `getAntipode` is `@tpg-kit/geo`'s (D59), re-exported |
| `src/stores/analysis.ts` | Midpoint's teams |
| `src/stores/polygon-filter.ts`, `src/stores/kml-overlay.ts` | the polygon filter and the KML overlay (D47: Proximity's) |
| `src/stores/targets.ts` | `closestTargets` and `midpointTargets`, on `@tpg-kit/widgets`' `createTargetStore` over `localStorage` |
| `src/analysis/setups.ts`, `roster.ts`, `share.ts`, `link-import.ts` and their three tests | Analysis' model: named setups, the roster, `?s=` shares and the classic link format |
| `src/ShareModal.tsx` | the nav's Share dialog (the `shareFallback` slot: the default export) |
| `src/share-sections.ts` | `getShareableSections` and its helpers |
| `src/saved-target.ts` | `saveTarget`, `loadTarget` |
| `src/cities.ts` | the city data |
| `src/types.ts` | `GroupLeaderboardResult`, `MemberLeaderboardResult` |

A page imports them from inside the package. The stores are the shapes the lower packages take in
their place: ui/map's `KmlOverlayState` and `PolygonFilterState`, the widgets' `PlayersRoster`,
`GroupsRoster`, `TeamsRoster` and `PlayersPolygonFilter` (a page passes the module, `roster={closest}`).

- **The restore at start is `start()`** (D47): `src/start.ts` calls `restorePolygonFilter()` then
  `restoreKmlOverlay()`; the shell runs it once, at the site's start, after the site's API is installed.
- **My Maps is read with the site's fetch** (`siteFetch()`, as the tracker's maps are).
  `src/stores/my-maps.ts` gives the two stores what they import for My Maps links, with
  `fetchMyMapsGeoJson(url)` passing `@tpg-kit/browser/datasets`' its fetch. On a Worker site it is the
  global fetch (`fetch(<kml export>)`, no options); on a mock site it is the mock's network, which serves
  its synthetic maps: the trackers' (points only) and `mock-area-1`, a map of two simple shapes and a
  marker (`MOCK_AREA_MAP`, for the polygon filter), and nothing leaves the mock.
- **The city data comes from the site's data folder** (`site.platform.dataUrl`, D58: the files are
  `@tpg-kit/geodata`'s, flagged "source unknown"), read at each call: `<dataUrl>city-data/` and
  `<dataUrl>city-data-full/`. **A site without a data folder has no city data:** nothing is fetched, and
  `loadCityData` returns `false`, as an unreachable fetch does.
- **The share modal's short link** is the site's client's (`siteApi().shortLinks.shorten`). Its button's
  tooltip names where the site's short links live (`shortLinkOrigin()`).

### Stored keys

`proximity.storage.test.ts` pins each one and the rule that covers it, on the recorded list and the
site's:

- the closest store's `tpg_closest_players`, `_groups`, `_my_group` and `_antipode` (rule `closest`);
- the analysis store's `tpg_compare_teams` (`midpoint`);
- the overlays' `tpg_kml_overlay_url`, `tpg_polygon_filter_mode` and `_url` (no rule: "Other", as on the
  recorded list);
- Analysis' setups: `tpg_labs_analysis_setups`, `_last`, `_active` (sessionStorage), the pre-setups
  roster slot `tpg_labs_analysis_roster`, and each setup's slots under `tpg_labs_analysis` (or
  `tpg_labs_analysis@<id>`), its pickers' `tpg_selection_labs_analysis…` and `tpg_csv_labs_analysis…`
  (`labs-analysis`), and its roster in IndexedDB (`tpg-kv`, `labs_analysis_roster:<id>`);
- the target stores' `tpg_closest_*` and `tpg_midpoint_*` (`_targets`, `_target_mode`: `targets`;
  `tpg_midpoint_target_prov`: `midpoint`; `tpg_closest_target_prov`: "Other"), with the legacy keys
  `createTargetStore` reads: `tpg_target_coords` and `tpg_closest_line_end` (Closest), `tpg_targets`
  (Midpoint) (`targets`);
- the saved target's `tpg_target_coords` (`targets`).

### Tests

- `stores.equivalence.test.ts`: the stores, the restore, Analysis' model and the saved target against
  their recording (`src/__fixtures__/stores-goldens.json`). `stores.cases.test-utils.ts` plays 24 cases,
  each from a page load (fresh modules, read from what the case stored): players and groups edited, my
  group, the antipode, single mode's points, teams, the polygon filter set by link, by file and by mode,
  the KML overlay, the restore at start (and stored links that no longer load), the targets in each mode,
  setups created, switched, renamed, duplicated and deleted, rosters saved and loaded, a share link made
  and read, a classic link read and written, and every legacy shape the stores read (players without
  points or a source, members without a flag or points, teams without players, indexes without numbers or
  names, flat rosters, the pre-setups roster slot, the targets' legacy keys) or refuse (not JSON, not
  lists, a full storage). Each logs every storage read and write as it happens, every fetch, the console,
  and what is stored after each step (localStorage, sessionStorage, IndexedDB).
- `share-modal.equivalence.test.tsx`: ShareModal against its recording
  (`src/__fixtures__/share-modal-goldens.json`), 7 cases (every section on each page kind, by name or by
  points, unchecked, shortened, a failed short link, copied, the clipboard's fallback, a phone). The
  Shorten button's tooltip names where the site's short links live (`shortLinkOrigin()`): the test's site
  has Cellery's origin, where it reads as recorded; `share-modal.site-origin.test.tsx` has another.
- `start.worker-site.test.ts`, `start.mock-site.test.ts`: the restore through the real shell, on each
  kind of site: the recorded requests on a Worker site, only the mock's network on a mock site.
- `analysis/{setups,roster,link-import}.test.ts`: the model's unit tests. They run in the node
  environment (`src/dom.setup.test-utils.ts` loads the jsdom setup only where there's a window).
- `held-saves.test.tsx`: the saves while Solid holds the tick (docs/solid.md, "held"), the way a page
  with a `<Loading>` over the players, the groups, the teams or a roster would hold it. Each edit, and a
  page's own list with its own save, is in the storage before the answer lands, and with nothing held
  in the turn of its write, as before. The stores keep each list as their newest write left it, in the
  form it is saved in, and their saves store that: the store itself shows a held write only once the
  answer lands.
- `proximity.storage.test.ts`: the keys and their rules. `stores.types.test.ts`: the stores as the lower
  packages' interfaces. `cities.test.ts`: the city data's folder, with and without one.
- `attribution.test.tsx`: the four families of pages with Solid's attribution engine on, which reports
  what only a running graph shows (state set from an effect a flush late, a list whose rows are built
  again for the same records). It plays the golden cases that drew a diagnostic and expects none, and
  looks at the rows themselves (the same elements after a ranking is worked out anew). Each family gets a
  module registry of its own, its mocks declared from its `mocks`.
- Each family's golden test shares its set-up with the family's other tests: `<family>.mocks.test-utils.ts`
  (the mock factories, by module) and `<family>.kit.test-utils.tsx` (the pages, the Frame, the test site).

ShareModal is the tool's slot, not exported from a package entry, so it has no gallery entry.

## The classic Closest

`src/Closest.tsx` is the page (`/closest/single`, `/closest/multi`, `/closest/group`; the default export is
the route's page), with its modes and modals in `src/closest/` (`ClosestMap.tsx`, `GroupMode.tsx`,
`MultiMode.tsx`, `SingleMode.tsx`, `StrategyDetailsModal.tsx`, `StrategyExplanationModal.tsx`, `index.ts`;
`ClosestMap.tsx` exports `AntipodeZoneCircle` for Analysis and the Hashed TPG). `src/analysis/ClassicNote.tsx`
is the note the classic pages show, the Midpoint ones too.

- **The widgets take the page's state:** `PolygonFilter` gets the polygon filter, `DatasetsPlayers` the
  players and the filter, `TeamManagementModal` the groups, each the store module itself. ui/map's two
  layer options take the KML overlay and the polygon filter (D46).
- **The user's distance format** goes to the leaderboards' Discord and TSV formatters and to the threshold
  contours (`distanceFormat()`).
- **The geocoder's readiness** is a Readable, read once after the load; the page title names the installed
  site.
- **The strategy runs in the tool's own Worker** (D37, D60). `closest/strategy.worker.ts` installs
  `@tpg-kit/geo-wasm` in that thread (its thread pool with `navigator.hardwareConcurrency ?? 4` threads, one
  where it can't start, D35) and routes messages to `@tpg-kit/strategy`'s handler;
  `closest/strategy-client.ts` is `createStrategyClient` around it, the Worker made as an ES module on the
  first hand-off. The precompute runs on the page's thread, with the geo backend the site installed there.

### Stored keys

`closest.storage.test.ts` pins the names in the files and the rule that covers each, on the recorded list
and the site's:

- the page's: the shared link's `tpg_import_view`, `tpg_map_tile_style` and `tpg_map_projection` (the map reads
  them at start), the display toggles and settings (`closest_show_*`, `closest_voronoi_opacity`,
  `closest_contour_*`, `closest_group_view`), the strategy's `closest_strategy_max_iterations` and
  `_algorithm`, group mode's `closest_group_team_expanded` (rule `map-display`);
- the classic note's `tpg_classic_note_dismissed` (no rule: "Other", as on the recorded list);
- what the widgets keep under the page's storage keys: `tpg_sidebar_closest`, `tpg_collapse_closest_*`,
  `tpg_lb_height_closest_*` (`layout`);
- the stores' (`tpg_closest_*`, the overlays'): the base's, above.

### Tests

- `closest.equivalence.test.tsx`: the page against its recording (`src/__fixtures__/closest-goldens.json`),
  15 cases (each mode; rows selected; the map's layers, their menu and settings; the context menu's
  actions; points ignored and back; line, circle and several targets; a target picked on the map; a
  strategy run on the real kernel, its two modals and the algorithm's settings; shared links with targets,
  players by name and by points, the view, style, projection, filter and overlay; a link dismissed; every
  display key read back from storage, the classic note's dismissal among them; a phone; Single's and
  Multi's Discord copy and TSV in km and then in miles). `closest.cases.test-utils.tsx` drives it;
  `closest.world.test-utils.ts` is what the page reads beside its stores (the settings, the player
  directory, the geocoder, the location labels, the land seed pool, My Maps, the strategy's Worker on
  geo-wasm's kernel); `closest.probes.test-utils.tsx` stands in for the map, its layers and menu, and the
  five widgets the page hands its state to, writing what they're handed into the DOM (they have goldens of
  their own).
- `closest.worker.test.ts`, `closest.worker-init-fails.test.ts`: the Worker entry and the page's client
  against the recorded worker and client, by the digests `@tpg-kit/strategy`'s golden tests hold: every
  worker case through the entry with `self` a Worker's scope, the threads it asks for, a kernel that can't
  load, and the client script with the global Worker the scripts' fake.
- `closest.storage.test.ts`: the keys and their rules.

### Known limits

- **A link's filter or overlay races a stored one.** `start()` isn't awaited before the page mounts, so a
  filter or overlay a link applies (from the import dialog) can be in flight while the restore of the
  stored one is; whichever answers last is the one shown.
- The cases never run the multi mode's simulations (`@tpg-kit/geo`'s, goldened in packages/geo), and the
  probes don't compare which state the page hands ui/map's layer options (typechecked against
  `KmlOverlayState` and `PolygonFilterState`); the widgets' state props are checked to be the store modules.
- The map writes DEBUG lines to the console (`ClosestMap.tsx`, "trace reactivity chain").

## The classic Midpoint pages

`/midpoint/single` (and `/midpoint/tools`, which redirects there), `/midpoint/multi`, `/midpoint/cities`,
`/midpoint/egg` and `/midpoint/contours` (unlisted): `src/MidpointSingle.tsx`, `MidpointMulti.tsx`,
`MidpointCities.tsx`, `MidpointEgg.tsx` and `MidpointContours.tsx`, each its route's default export beside its named one (`tool.ts`
imports it), with their modes in `src/midpoint/` (`single/`, `multi/`, `cities/`, `tools/` and their index
files). They show `src/analysis/ClassicNote.tsx`, as Closest does.

- **The page title** names the site: `usePageTitle(title, installedSite().name)` (ui/solid).
- **The stores go in as props** (D47): `PolygonFilter` gets `filter={polygonFilter}`, `DatasetsTeams` gets
  `roster={analysis}` and `polygonFilter={polygonFilter}`, and the Layers panel's entries are
  `getKmlLayerOption(kmlOverlay)` and `getPolygonFilterLayerOption(polygonFilter)`.
- **The user's distance format** goes to Single's and Multi's Discord and TSV formatters
  (`distanceFormat()`), so someone who has set miles gets miles.

**The city files** are `@tpg-kit/geodata`'s `data/city-data/` and `data/city-data-full/` (D58, flagged
"source unknown" there). The site serves them at `<dataUrl>city-data/…`, where `cities.ts` reads them.
`cities.ts` reads the folder inside its `try`, so before a site is installed a load fails (logged,
`false`) instead of throwing.

### Stored keys

`midpoint.storage.test.ts` pins each one and the rule that covers it, on the recorded list and the site's:
Cities' `tpg_cities_target` (`targets`); Single's `tpg_list_a_name`, `tpg_list_b_name` and
`tpg_midpoint_single_layers`; Multi's `tpg_midpoint_multi_min_dist`, `analysis_show_target`, `_points`,
`_paths`, `_voronoi` and `analysis_voronoi_opacity`; Egg's `egg_show_target`, `_source`, `_heatmap` and
`_contours`; Contours' `contours_show_target`, `_sources` and `_lines` (all `midpoint`); and what Single and
Multi write from a shared link for the map to read, `tpg_import_view`, `tpg_map_tile_style` and
`tpg_map_projection` (`map-display`). Egg and Contours keep their target under the saved target's
`tpg_target_coords`, Single and Multi in the Midpoint target store (`tpg_midpoint_*`).

### Known limits

- **The restore at start isn't awaited** (`start()`). Single applies a shared link's polygon filter and KML
  overlay when the person applies the import modal; if the site's start is still restoring the stored
  filter or overlay from My Maps then, whichever answers last wins.
- **The city files' source is unknown** (D58).
- Cities searches twice when its data and its target arrive together (its two effects), so each grid cell
  near the target is fetched twice the first time.

### Tests

- `midpoint.equivalence.test.tsx`: the five pages against their recording
  (`src/__fixtures__/midpoint-goldens.json`), 17 cases (`midpoint.cases.test-utils.tsx`): Single's best
  midpoints on each path it takes (WASM's top N, all midpoints, the JavaScript fallback, a filter by one
  point, two targets), its lists, ignored and added points, settings, layers, coverage measure, add-point
  modal and a shared link; Multi's comparison of stored teams, its settings, each simulation and a shared
  link's players paired into teams; Single's and Multi's Discord copy and TSV in miles, and in km and in
  miles with fixed precision (a case that gives a precision gets `@tpg-kit/geo`'s own distances in km too,
  where the others keep the world's short km stand-ins); Cities' best pairs from the city files (both
  datasets, set by a stored target, typing, the map and its menu); Egg's heatmap and contours; Contours'
  merged contours. Every frame of the body, the log (the calls into WASM, the geocoder, the places and the
  simulations, the city files fetched, the warnings) and the storage at the end. The map's components and
  the widgets the pages open are probes (`midpoint.probes.test-utils.tsx`; ui/map and ui/widgets pin the
  real ones); the rest runs for real, over `midpoint.world.test-utils.ts`. The pages read the city files
  in the site's data folder, which the test pins.
- `midpoint.page.test.tsx`: what no golden case plays: Single's minimum distance shown as a whole number
  after a switch of unit.
- `midpoint.storage.test.ts`: the keys and their rules. `cities.test.ts`: also before a site is
  installed. apps/cellery's `routes.test.ts`: each Midpoint route by the text it shows first, Cities with
  the served city files.

## Analysis, the default tool

`src/Analysis.tsx` is the page (`/analysis/proximity`, the site's home; the default export is the route's
page), with `src/analysis/Deadzones.tsx` (`createDeadzones`, the model the page makes beside its layer
row, and `DeadzonesLayer`, which draws it on the map), `SetupSwitcher.tsx` and `AddPointDialog.tsx`
(exported: the Hashed TPG opens it), `useRadiusContours.ts`, `panels.ts` (when the setup panel, the
results and the phone's sheet open and fold by themselves; the Hashed TPG uses it too), and the radius
Worker's entry and client (`radius.worker.ts`, `radius-client.ts`).

The page imports the model (`setups`, `roster`, `share`, `link-import`), `ClassicNote`,
`AntipodeZoneCircle` (`closest/ClosestMap.tsx`) and `generateMergedContours` (`midpoint/tools`) from
inside the package. `/`, `/analysis`, `/labs/analysis` and `/poc/closest` reach it through the shell's
redirects (the site's home and the manifest's), which keep the query, so a `?s=` share or a classic link
sent to an old address still opens.

- **The radius Worker is the tool's own** (D37, D43, D60). `analysis/radius.worker.ts` routes messages to
  `@tpg-kit/geo`'s handler, with the Worker's `createImageBitmap` and `ImageData` where it has them;
  `analysis/radius-client.ts` is `createRadiusClient` on maplibre-gl's protocol registry (`tpgradius://`,
  which ui/map's RadiusLayer and DistanceFieldLayer draw from), its Worker made as an ES module. The
  client, and its claim on the protocol, is made at the first call. The package depends on `maplibre-gl`
  for that.
- **The roster's smart input:** its single-line search is `@tpg-kit/import`'s `searchDatasetSources` over
  three sources (the tracker's players, the community CSVs, the CSV editor's files), and so is the "no
  matches" hint; the paste is `classifyRosterPaste`, with the page's two-column "teams" step between the
  thread and the name list.
- **The site's API:** the community CSVs are `siteApi().community`, the short link is
  `siteApi().shortLinks.shorten`, and the round lookups (`newerFollowedRound`, `resolveRoundPayload`) take
  `siteApi()`.
- **The site's settings and sources go in as parameters:** the user's distance format to the leaderboard
  formatters and the closest contours (`distanceFormat()`), the players facade to the excel parser's
  matches (`{ fetchUserList, fetchUserPoints }`), `localStorage` to `createTargetStore`, and the polygon
  filter to PolygonFilter (`filter={polygonFilter}`).

### Stored keys

`analysis.storage.test.ts` pins the names in the files and the rule that covers each, on the recorded list
and the site's: the page's `tpg_labs_analysis_ignored` and `tpg_labs_analysis_display`, each setup's
`…_hidden` (`labs-analysis`); the pickers' `tpg_selection_*` selections it reads
(`tpg_selection_labs_analysis_dataset` and `_b`, or with `@<id>`: `labs-analysis`); the live filter's
`tpg_polygon_filter_url` ("Other"); the classic pages' rosters it offers to import, read only
(`tpg_closest_players`, `_groups`: `closest`; `tpg_compare_teams`: `midpoint`); and the PoC era's
`tpg_poc_closest_*` keys (targets, target mode and provenance, display, the two pickers' selections and
CSVs), which the module copies once, as it loads, to the `tpg_labs_analysis` ones, leaving one already
there alone (the test plays it). The setups', the roster's and the target store's keys are the base's,
above.

### Known limits

- **A link's filter races the setup's own.** `start()` isn't awaited before the page mounts: the setup
  re-applies its recorded filter as it mounts and a classic link applies the filter it carries, each a My
  Maps fetch, while the site's start may still be restoring the stored one; whichever answers last is the
  one shown.
- **WASM is started without a catch** (`void initWasm().then(…)`): where it can't load, the page carries on
  on the plain-JS path and the rejection goes unhandled. apps/cellery's `routes.test.ts` answers false for
  it on the page's routes, as it does for the CSV editor's.
- **The page reads a link as it opens**, then strips the query and the hash; visiting another link while
  it's open changes nothing.
- The golden cases never look a round up (a share's round reference, a followed game's newest round);
  the widgets' tests pin `resolveRoundPayload` and `newerFollowedRound`, and `analysis.page.test.tsx`
  plays a setup that follows a game as it opens.

### Tests

- `analysis.equivalence.test.tsx`: the page against its recording (`src/__fixtures__/analysis-goldens.json`),
  17 cases (`analysis.cases.test-utils.tsx`): Closest on a dataset and Midpoint on two lists (rows, the
  layers and their settings, points ignored and back, added from the menu and typed into AddPointDialog, the
  pairs' settings, a point inspected); rosters built every way the smart input offers (the search over the
  players, a community CSV and a file, a query with no hits and one with a single source's, a thread, a
  name list, two columns for teams, the classic pages' stored rosters), a player edited into a team; named
  setups (new, renamed, switched, duplicated, deleted, opened in Classic); a `?s=` share opened as a new
  setup, replacing this one and put off, one shared back, copied and shortened; classic links (a round with
  a missing name, its filter, view and Voronoi; a target only, with its undo; a name the directory lacks);
  Radius and Deadzones through the radius Worker in every style, in both modes and for a roster's selected
  player, and superseded deadzones that never land; every stored choice read back; a phone, in miles. Four
  cases arrive through the old addresses (`/`, `/analysis`, `/labs/analysis`, `/poc/closest`), through the
  shell's redirect (the test holds it to ShellApp.tsx's). The map, its context (a recording map), menu and
  layers, TargetCard, DataSourcePicker and PolygonFilter are probes (`analysis.probes.test-utils.tsx`); the
  rest runs for real, over `analysis.world.test-utils.ts`.
- `analysis.radius-worker.test.ts`: the Worker entry and the page's client against the recorded worker and
  client, by the digests `@tpg-kit/geo`'s and `@tpg-kit/maplibre`'s golden tests hold: every handler script
  through the entry with `self` a Worker's scope, every client script through the module with the global
  Worker the scripts' fakes, and the Worker it makes.
- `analysis.page.test.tsx`: what no golden case plays, over the same set-up: a setup that follows a game
  opening on the game's newest round (asked once, after the stored targets are read, and not when a link
  put its own target in), a removed competitor's selection let go, and a loaded dataset keeping its colour
  as players join it.
- `analysis/Deadzones.test.tsx`: where the deadzones' layers stack among the page's, the ranked list's
  fold (the screen's until its header is pressed), a pick let go by a change of style, and the row's line
  while the Worker works. `analysis/useRadiusContours.test.ts`: only the newest outline lands.
  `analysis/AddPointDialog.test.tsx`: where a typed point goes. `analysis/panels.test.ts`: the panels'
  rules, each in the flush of its reason.
- `analysis.storage.test.ts`: the keys and their rules, and the PoC era's copy. apps/cellery's
  `routes.test.ts`: the page at its URL and the four old ones, by the text it shows first.

## The Hashed TPG

`/analysis/hash`, unlisted (the `hash` manifest): Proximity's Closest scored on where each submission's
hash lands, with the reverse hashing on top. `src/HashProximity.tsx` is the page (the default export is the
route's page), with `src/hash/HashFieldLayer.tsx`, `HashSpeed.tsx`, and the hash Worker's entry and client
(`hash.worker.ts`, `hash-client.ts`).

The page uses Proximity's pieces from inside the package (D59): `AddPointDialog`, `AntipodeZoneCircle`
(`closest/ClosestMap.tsx`) and `roster.ts`; and `getAntipode`, which is `@tpg-kit/geo`'s. The hash engine
(scoring, the hash check, the perfect spots, the fudge) is `@tpg-kit/hash`.

- **The hash Worker is the tool's own** (D37, D43, D60). `hash/hash.worker.ts` routes messages to
  `@tpg-kit/hash`'s handler, with the Worker's `createImageBitmap` and `ImageData` where it has them (a tile
  goes back as two bitmaps, else as its pixels); `hash/hash-client.ts` is `createHashClient` on
  maplibre-gl's protocol registry (`tpghash://`, which HashFieldLayer's two raster sources draw from), a
  pool of those Workers made as ES modules. The client, and its claim on the protocol, is made at the first
  call; the pool's size is one fewer than the cores, 1 to 4, read from `navigator` when the client is made.
- **The roster's smart input:** its single-line search and its "no matches" hint are `@tpg-kit/import`'s
  `searchDatasetSources` over the same three sources as Analysis'; the paste is `classifyRosterPaste`, with
  the page's two-column "teams" step between the thread and the name list.
- **The site's API:** the community CSVs are `siteApi().community`.
- **The site's settings and sources go in as parameters:** the user's distance format to the contours
  (`distanceFormat()`), the players facade to the excel parser's matches
  (`{ fetchUserList, fetchUserPoints }`), `localStorage` to `createTargetStore`, the site's name to
  `usePageTitle`. The small unit (metres or feet) is the shell's `getSmallDistanceUnit`.

### Stored keys

`hash.storage.test.ts` pins the names in the files and the rule that covers each, on the recorded list and
the site's (the manifest adds no rule, and the recorded list has none for it): the page's
`tpg_hash_ignored` and `tpg_hash_display` (the Storage tab's "Other"); the target store's
`createTargetStore('tpg_hash')`, so `tpg_hash_targets` and `_target_prov` ("Other") and `_target_mode`
(`targets`); the picker's `tpg_selection_hash_dataset` (`layout`), which the page reads too, and its upload
`tpg_csv_hash_dataset` (`csv`); the roster, `createLabRoster('tpg_hash_roster')`, a record in IndexedDB's
`tpg-kv` (the test round-trips it there), or localStorage under the same name where there's no IndexedDB
(the KV layer's fallback, where the equivalence cases find it).

### Known limits

- **The readout's numbers are the page's clock.** Times and rates on the hash-speed readout come from
  `performance.now`, which the cases step a quarter of a millisecond a call, so the page shows the
  recorded figures only because it calls it in the recorded order; the work counters behind them are exact.
- **One thread in the cases.** The cases' hash Worker runs in the page's thread, on the page's copy of
  `@tpg-kit/hash`, where a browser's has its own: the page only reads the counters' differences around
  work it does synchronously, so the figures are the same. `hash.worker.test.ts` runs each Worker on a copy
  of its own, as the packages' golden tests do.
- The cases never look a round up (TargetCard's round import is a probe); the widgets' tests pin it.

### Tests

- `hash.equivalence.test.tsx`: the page against its recording (`src/__fixtures__/hash-goldens.json`, long
  digit runs in groups of six), 10 cases (`hash.cases.test-utils.tsx`): photos scored (the standings, a
  row's submissions at 6, 7 and 8 places and its copy, the menu's lines on a photo and on the map, a photo
  ignored and back, points added from the menu and typed into AddPointDialog, the exports); the game's
  rules (the max-points radius, the fudge and the precision, from their chips and boxes), two targets and
  every layer's settings; the reverse hashing (the perfect spots, max-points spots near the photos, a spot
  focused and cleared, the best spot on screen and near a click, the nearest max-points spot to a click and
  to a photo); the good spots' field tiles through the hash Worker (wash and marks, at street level and
  zoomed out, over a perfect spot, after each setting), the hash-speed readout collapsed and open as it
  ticks, and every cell in reach counted; rosters built by the search and by pastes (a thread, a name list,
  two columns); the hash check; a reload restoring the stored targets, roster, choices and ignored points; a
  phone, in miles; the readout's Scoring, one batch for rankings less than 50 ms apart and a new one 50 ms
  later. The map, its context (a recording map that serves the field's tiles through the registered
  protocol), its layers, TargetCard and DataSourcePicker are probes (`hash.probes.test-utils.tsx`); the
  rest runs for real, over `hash.world.test-utils.ts` (Analysis' world, with the hash Worker, a stepped
  clock a case can move on, held intervals and downloads).
- `hash.page.test.tsx`: what no golden case plays: the fudge's box saying what was taken as the change is
  handled, a found spot let go by a change of target, and a late answer of the search near the photos
  left undrawn.
- `hash.worker.test.ts`: the Worker entry and the page's client against the recorded worker and client, by
  the digests `@tpg-kit/hash`'s and `@tpg-kit/maplibre`'s golden tests hold: every handler script through
  the entry with `self` a Worker's scope, every client script through the module with the global Worker the
  scripts' fakes, the Workers it makes, and its claim on `tpghash://` at the first call.
- `hash.storage.test.ts`: the keys, their rules and the roster's IndexedDB record. apps/cellery's
  `routes.test.ts`: the page at its URL, by the text it shows first.
