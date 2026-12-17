# @tpg-kit/tool-tracker

The Tracker section: import the community trackers, then explore every tracked submission, the connections, game states and aliases.

Its package entry is its manifest, `src/tool.ts` ([D22](../../docs/decisions.md#d22-a-tools-package-entry-is-its-manifest-2026-11-12)):
its routes, names, redirects, nav entries, status and Storage tab rule.

- `tracker`: Tracker → Explore (`/tracker/explore`), Connections, Game State, Aliases and Settings (`/tracker/settings`, where the section lands). `/tracker` and the Explorer's trial URL `/poc/explorer` redirect. Route names `explore`, `connections`, `game`, `aliases` and `settings` (`tracker:settings` is what the widgets link to, D45). Storage tab rule `connections` (order 130).

## Settings, Aliases, Game State and the Explorer

`src/TrackerSettings.tsx`, `src/TrackerAliases.tsx`, `src/TrackerGameState.tsx` and the 11 files
under `src/explorer/`. `src/TrackerExplorer.tsx` is the Explorer's route: it re-exports
`explorer/Explorer.tsx`'s `TrackerExplorer`, loaded lazily as its own chunk by the manifest's
`import()`. The engines are `@tpg-kit/explorer`, `@tpg-kit/game-state` and `@tpg-kit/tracker`; the
dataset, its import and the aliases are the shell's tracker store (`@tpg-kit/shell/tracker`), the
settings `@tpg-kit/shell/settings`, the countries `@tpg-kit/geocoder`, the map `@tpg-kit/map`:

- **Settings is the `tracker:settings` route** (D45) the World Cup, the Tournament and the widgets
  link to. Its actions (import, re-import, cancel, clear, the selection, the exports) call the
  shell's tracker store. The community trackers wait behind the shell's `RequireAuth` (inline,
  `needsServers`): signed out it asks you to sign in, signed in without the servers scope to
  reconnect, and with your servers it shows them. The paused-refresh notice is `@tpg-kit/widgets`'
  `TrackerPausedNotice`, which reads the site's services.
- **Aliases has no gate:** it reads the tracker's own aliases (handles merged into one person) and
  nothing of the sign-in or the Discord alias map.
- **The Explorer's tile Worker is the tool's** (D37, D43, D60): `src/explorer/tiles.worker.ts` is the
  entry (`@tpg-kit/explorer`'s `createTileHandler`), and `src/explorer/tile-client.ts` the page's one
  client: `@tpg-kit/maplibre/explorer`'s `createSubmissionTileClient` on maplibre-gl (the
  `tpgexplorer://` protocol's host) around `new Worker(new URL('./tiles.worker.ts', import.meta.url), {
  type: 'module' })`, exporting the page's three calls. The client, and its claim on
  `tpgexplorer://`, is made on the first call, so loading the module claims nothing. The package
  lists maplibre-gl for that.
- **The hand-offs to Proximity ask `link('proximity:analysis')`** (D45's amendment,
  `explorer/links.ts`). On a site without Proximity they are null and the views show no "Open in
  Proximity" button: not on the round's standings, the player's card or the pair's. The Explorer's
  two links to `/tracker/settings` stay: they are this tool's own route.
- **D24.** The doc comment on `explorer/Search.tsx`'s `queryWords` gives the synthetic "Player A" as
  its example.
- **The tab's title** takes the site's name, as `@tpg-kit/solid`'s `usePageTitle` asks.

The pages keep no stored keys of their own: the Game State sidebar's and cards' collapse states
(`tpg_sidebar_tracker-game-state`, `tpg_collapse_tgs-*`) are `@tpg-kit/ui`'s.

### Tests

- `settings.equivalence.test.tsx`, `aliases.equivalence.test.tsx`, `game-state.equivalence.test.tsx`
  and `explorer.equivalence.test.tsx`: each page against its golden, `src/__fixtures__/*-goldens.json`.
  The case files (`settings.cases.test-utils.tsx` and the like, sharing `cases.test-utils.tsx`) play
  over the world of `tracker.world.test-utils.ts` (the site's modules as stand-ins): Settings before
  an import (the servers and games loading, the gate in its three states and
  its sign-in, the selection), during one (every phase, a cancel, a failure), after one (the dataset,
  the exports, the player source, the background refresh) and cleared; Aliases signed out and signed
  in (the same page), its scan, merges and removals; Game State on the standard's four `EXAMPLES` and
  pasted documents (the game picker, a document that can't be read, warnings); the Explorer by
  player, by game and by area, its cards for one round, one player, a pair and a spot, its lists, the
  map's dots and menu, a CSV download, the phone's sheet, and the countries loading or unavailable.
  The map is a probe (`map-probe.test-utils.tsx`): its props go into the frames, the layers' calls (on
  ui/map's recording MapLibre fake) into the log. Game State's examples are `@tpg-kit/game-state`'s,
  with synthetic people (D24).
- `explorer.links.test.tsx`: the Explorer's three hand-offs on a site without Proximity: the recorded
  frames, less the buttons.
- `explorer.behaviour.test.tsx` and `game-state.behaviour.test.tsx`: state that starts over when what
  it follows changes, and only then, which no golden shows. The Explorer: the submission picked ends
  with another import (its rows numbered anew), the camera frames a new import as the page opens on
  it, a highlight ends when the query changes under it, and the countries are worked out again,
  "working out" meanwhile, for a new index but not for an alias change. Game State: the game picked
  stays while the documents rendered again still hold it, and the first shows once they don't.
- `lists.test.tsx`: the lists keep their rows when the data is built anew (an alias change builds the
  Explorer's table and Connections' people again; the alias map that arrives after the page opens is
  the common path). With Solid's attribution engine on, every Explorer view with its lists open, and
  My list, through an alias change that brings nothing new (every row the element it was) and one
  that merges two players (the page still standing), and no Solid diagnostic; and the players list's
  rows through an alias change, the same element for the same person, with the name the person's
  group now goes by.
- `tiles.worker.test.ts`: the Worker entry and the client against the recorded worker and client, by
  the digests `packages/explorer`'s and `packages/maplibre`'s golden tests pin: the worker script
  through the entry, the three client scripts through the client. It runs in the node environment,
  where those were recorded (`src/dom.setup.test-utils.ts` loads the jsdom setup only where there's a
  window).
- `tile-client.test.ts`: the client claims `tpgexplorer://` on its first call, not when its
  module loads, and a second evaluation of the module (a dev server's hot reload) loads.
- `layers.test.tsx`: the four layers that call MapLibre themselves (the Explorer's `SubmissionLayer`
  and `HighlightLayer`, Connections' `PeopleLayer` and `ChainLayer`) stand where they are written
  among `@tpg-kit/map`'s layers, through its `createLayerPlace`: one that arrives late goes under
  the layers written after it, and a layer written before it goes under it. On the pages every layer
  arrives in the written order, so the goldens show no placing; this test makes them arrive out of it.
  And they keep ui/map's rules for what they make (`src/made.ts`): after two style reloads (a basemap
  or projection change) one click runs the handler once, a layer unmounted while the style reloads
  leaves no listener, and what a layer made comes down under the id it was made under.

The data is synthetic (D24, D60): tracker indexes from `@tpg-kit/explorer`'s golden generator
(players `player-<letters>`, games "Game <LETTERS>") and one of made-up handles for the alias scan,
the mock's servers (SERVER-A to SERVER-C), made-up official games, and `@tpg-kit/explorer`'s made-up
country lookup. Date is frozen at 2026-11-20 12:00 UTC, numbers and times are written in en-US and
UTC, and the default locale is pinned, so the goldens don't depend on the machine.

`apps/cellery`'s `src/site.test.ts` checks the manifest against recorded lists: its routes and
redirects, route names, nav, flags and Storage tab rules; `src/routes.test.ts` opens every page, and
`/poc/explorer` with a query and a hash lands on `/tracker/explore` with both kept.

### Known limits

- **On a mock site the trackers are the mock's.** Settings reads the trackers sheet as soon as it
  opens (`TrackerSettings.tsx`'s `onSettled` → `loadFacets`), and Import reads it and every map. Both
  go through the site's fetch (`siteFetch()`), so on Cellery's dev server (the mock backend) they reach
  only the mock's network: its synthetic trackers sheet, served at the site's sheet URL, and its My Maps
  maps, which hold the mock's cast (`player-a` to `player-f`). Only that sheet is the mock's: another
  sheet pasted into Settings fails there ("Failed to fetch"). On a Worker site both read the real sheet
  and maps. The tests never fetch: they stand in for the tracker store.

## Connections

`src/TrackerConnections.tsx` and the 18 files under `src/connections/`. Two players are linked when
they've each submitted within N metres
of the same spot; the page finds the shortest chains between two players, the islands, the
furthest-apart pairs and the key connectors, on the map or on a force-laid network. The engine is
`@tpg-kit/connections`; the dataset, its aliases and the tracker search are the shell's tracker
store (`@tpg-kit/shell/tracker`), My list's players `@tpg-kit/shell/sources`, its picker
`@tpg-kit/widgets`' DataSourcePicker, the map `@tpg-kit/map`, the layout `d3-force`:

- **The engine's Worker is the tool's** (D37, D60): `src/connections/connections.worker.ts` is the
  entry (`@tpg-kit/connections`' `createConnectionsHandler`, each message handed over as it comes, so
  a cancel gets in while a connectors stream runs), and `src/connections/client.ts` the page's one
  client: `createConnectionsClient` around `new Worker(new URL('./connections.worker.ts',
  import.meta.url), { type: 'module' })`, made on the first call, with the engine on the page's thread
  where no Worker can be made. It exports the page's five calls.
- **My list's pasted names** are matched against the shell's player source: `@tpg-kit/import`'s
  `matchRosterNames` takes it (`fetchUserList`, `fetchUserPoints` from `@tpg-kit/shell/sources`). A
  tracker player in the list keeps only its handle, and its points come from the tracker
  (`trackerPlayerPoints`).
- **The tab's title** takes the site's name, as `@tpg-kit/solid`'s `usePageTitle` asks.

The import card's link to `/tracker/settings` stays: it's this tool's own route.

### Stored keys

The page keeps five keys in localStorage:
`tpg_connections_workspace` (map or network), `tpg_connections_roster` (My list: a tracker player as
its id and name, anyone else with their points too), `tpg_connections_scope` (everyone or My list),
`tpg_connections_within` (5 m to 10 km, in metres to the centimetre: its steps and presets are round in the reader's unit) and `tpg_connections_min_points` (1 to 1,000); a stored
value out of range falls back to the default. The manifest's Storage tab rule `connections` (order
130) claims exactly those five. The sidebar's and the cards' states
(`tpg_sidebar_tracker-connections`, `tpg_collapse_connections-players`, `-loners`, `-centre`) are
`@tpg-kit/ui`'s, under the shell's layout rule.

### Tests

- `connections.equivalence.test.tsx`: the page against its golden, `src/__fixtures__/connections-goldens.json`.
  `connections.cases.test-utils.tsx` plays over the world of `tracker.world.test-utils.ts`: an empty page; everyone at
  100 m; the network (a ripple, a chain, a click on a player, the wheel, a drag, Fit); a path (the
  ripple, every shortest chain, pins, paging, swap, Surprise me) and no chain at all; links that
  open on a view, in range and out of it; the islands, longest-chain and connectors tabs; "within"
  and the minimum points changed (10 m splits the continent, 500 m joins an island); My list (names
  pasted, one matching nobody, players from the picker, one removed, cleared); and reloads that
  restore the workspace, the list, the radius and the minimum from storage, or fall back from what's
  out of range. Each case's localStorage at the end is in the golden, so the five keys are checked
  case by case. Five more: My list kept (a tracker player, an alias and a local player pasted, a CSV
  picked), so the golden holds the list as the page writes it (tracker players by handle alone,
  anyone else's points to 6 decimals); and reloads at the bounds' edges (within 5 m with at least
  1000 points; 10000 m and 1 point, written 1e4 and 1.0) and one past each (4 m and 1001; 10001 m and
  0), which fall back to the defaults. The map and the picker are probes
  (`map-probe.test-utils.tsx`, `picker-probe.test-utils.tsx`): what the page hands them goes into the
  frames, the map layers' calls into the log; the network's canvas draws go into the log as digests
  with the labels drawn. The engine runs on the page's thread (jsdom has no Worker).
- `attribution.test.tsx`: the Connections and Aliases pages with Solid's attribution engine on (the
  file switches it on itself: [tooling/vitest](../../tooling/vitest/README.md#solids-diagnostics-in-a-test-run)),
  on the cases that drew a diagnostic, and none may draw one: five of Connections' (one that opens
  without a link, the two that open on one, the path's and the connectors') and Aliases' removals. A
  link's view and players are still what the page opens on and what its URL keeps. It looks at the rows
  themselves too: a pin leaves the chain explorer's chips the elements they were, the focus on the
  one pinned (a chip is kept by its person, a chain's row by its rank); an alias removed leaves every
  group's card, and a scan that finds the same suggestions again their cards and handles (kept by
  their primary handle, a handle by itself).
- `connections.link.test.tsx`: a shared Connections link opened before the tracker data is in, as on a
  fresh tab, where the page mounts before the stored data loads: a link with a view only, one with
  the radius, the minimum and both players (kept through an alias change after), the data and an alias
  change in one tick, players the data doesn't have, and a tab picked before the data lands (My list
  with tracker players shows the tabs that early). Each logs every address the page has, so the link's
  players are never written over, and none may draw a Solid diagnostic.
- `connections.behaviour.test.tsx`: Connections' state that starts over when what it follows
  changes, and only then: a pin dropped when everyone is numbered anew, the analysis tabs on the
  island of the player explored, a hover ended by a change of tab, the connector taken out ended by
  a new ranking (and the network not focused on it again when only who it strands is worked out
  anew), the chains' list paged to the chain on show, a hop's place named only by its own lookup
  (on the page and handed straight a new hop), and the minimum's field showing what's typed, then
  the value taken, also when that is the value it had.
- `connections.worker.test.ts`: the Worker entry and the client against the recorded worker and
  client, by the digests `packages/connections`' golden tests pin, over the same
  synthetic people: people loaded, graphs built, meetings, distance statistics and the connector
  stream (in full, cancelled, stopped by a rebuild), through the entry's `self.onmessage`, and the
  client's calls through a Worker and without one. It runs in the node environment, where those were
  recorded.
- `connections.storage.test.ts`: the five keys and where they're named, the ui's keys, and rule 130
  against the recorded list (`ui/shell/src/tool-storage-rules.test-utils.ts`) and on the site's rules.

For Connections the world adds a tracker player's points, the player list My list matches against
(the index's players and two local ones), and where two players met (`@tpg-kit/explorer`'s made-up
countries); a case with `connections` set also gets the page's
platform: `performance.now` on the cases' clock (still but for 16 ms a frame), `Math.random`
seeded (Surprise me, shuffle), the network's canvas 800 × 600 with pointer capture, and `settle`
stops the network's frame loop once it has drawn nothing for a few frames. The data is synthetic
(D24, D60): an index of players Player-A to Player-X (handles `player-a` …), games "Game A" to
"Game C", meeting spots laid out so that at 100 m there's a continent of 15 with a nine-hop
diameter, an island of three, an island of two, two loners, two players below the default minimum
and an alias.

`apps/cellery`'s `src/routes.test.ts` opens the real page on the mock backend (no tracker data:
the import card).

### Known limits

- **jsdom has no PointerEvent.** The network's cases send mouse events of the pointer types (Solid
  takes them the same), and pointer capture is a no-op there.
