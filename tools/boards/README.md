# @tpg-kit/tool-boards

The public leaderboard: a published competition's board.

Its package entry is its manifest, `src/tool.ts` ([D22](../../docs/decisions.md#d22-a-tools-package-entry-is-its-manifest-2026-11-12)):
its route, name and status.

- `boards`: `/leaderboard/:slug/:tab?/:sub?`, standalone (no nav) and unlisted. Route name `board`.

`apps/cellery`'s `src/site.test.ts` checks the manifest against recorded lists: its routes and
redirects, route names, nav, flags and Storage tab rules.

## The board

`src/Leaderboard.tsx`: the frame (masthead, tabs, the live strip, an upcoming draw's banner, the
footer), the loading, not-found, members-only and error states, and the `yaml()` console hatch. Under
`src/leaderboard/` are the files it and its data tabs need: `OverviewTab`, `PlayersTab`, `RoundsTab`,
`TableTab`, `RulesTab` and `SeedsTab`, `ScoreBreakdown` (the breakdowns on every score), `LiveStrip`,
`useLiveBoard`, `UpcomingDrawBanner`, `parts` and `Confetti`. `src/demo-fixtures.ts` holds the
dev-only demo boards (`/leaderboard/demo-*`), and `src/discord-link.ts` is `openInDiscordApp`.

The board's helpers are `@tpg-kit/board`'s (its display and survival halves), and `PlayerCombobox` and
`leaderboard.css` are `@tpg-kit/widgets'`.

The data and the session are the shell's (`@tpg-kit/shell/api`, `/auth`), the engine
`@tpg-kit/board`'s, the widgets `@tpg-kit/widgets'`:

- **The reads go to the site's client:** `siteApi().leaderboards` (`loadSnapshot`, `loadLiveFeed`,
  `loadBoardVersion`, `getKml`) and `siteApi().fairdraw.get`. An upcoming draw's banner reads the drand
  relays with `siteFetch()` (`fetchContractBeacon`'s `fetch`), as verify does.
- **Links to a draw ask `link('verify:verify', …)`** (D45's amendment): the round's "verify draw", the
  countdown's "See the setup", the drawn round's "verify" and "Watch the draw". On a site without the
  verifier each is an `<a>` with no href, which shows its words as text.
- **The round links follow `analysisLinks`:** Analyse, Open and Predict pass the shell's
  `toolLinkOptions()` with the page's origin, and so does the drawn round's map link.
- **The field strength's inputs:** `@tpg-kit/board`'s `computeFieldStrength` takes the player source
  and the WASM's readiness. The page passes the shell's (`fetchPlayers` and `fetchSubmissions` from
  `@tpg-kit/shell/sources`, `initTracker` from `/tracker`, the roster's saved matches from
  `@tpg-kit/browser/players`, read when the run asks) and `prepare: initWasm` (`@tpg-kit/geo-wasm`, a
  dependency for that).
- **The breakdowns' land check is `BOARD_SCORING`** (`src/scoring-options.ts`): every replay passes the
  one object, `{ isLand: isPointOnLand }` from `@tpg-kit/shell/settings` (and the unit the page shows, for
  the breakdowns' words), and so does the page's live
  fold (`foldLiveRound`). `scoring-options.test.ts` checks every call does.
- **Distances are in the reader's unit, else the TPG's, else km** (D87): the page calls `useTpgUnit` with the
  board's `distanceUnit`, and every distance goes through `src/distances.ts` or the scoring package's own words
  with `distanceUnit()`. A round's summary is written in km by the host's engine: `roundSummary` writes its
  distance again. What a host typed as text (a rule's name, the Rules page) stays as typed.
  The masthead's unit chip (`UnitSwitch`) is the main site's setting, which a board has no nav to open.
- **The demo boards** are a dev build's (`installedSite().dev`, the site's `import.meta.env.DEV`; the
  tool's tsconfig has no Vite types).
- **D24.** The big demo field's first extra name is a made-up word, "dusk", and a comment in
  `RulesTab.tsx` writes the maths library `katex`.
- **The tab's title** takes the site's name, as `@tpg-kit/solid`'s `usePageTitle` asks, and so does the
  footer: "Made with … by Cellery's TPG Tools" on Cellery.

## The Scoring tab, the maps, 5K and head-to-head

Under `src/leaderboard/`: `ScoringTab` (how points work, every rule with its picture, the fine print,
and the sandbox) with its map `ScoringSandboxMap`, `MapTab` with its map `LeaderboardMap`, `FiveKTab`
(the 5K tracker) and `HeadToHeadTab`:

- **The land check is `BOARD_SCORING`** there too: the sandbox's `scoreSandbox`, the Map tab's field
  list and the map's point menu (`breakdownFor`). The menu's breakdown lines are the same replay and
  per-round cache as every `BreakdownTrigger` on the board, so a row with no breakdown elsewhere has
  none in the menu (the menu is `@tpg-kit/map`'s ContextMenu, which shows metadata lines and can't hold
  a trigger).
- **The geocoder's readiness** is a Readable in `@tpg-kit/geocoder`: the Scoring tab reads it through
  `@tpg-kit/solid`'s `fromReadable`, made once at the module's top.
- **Links:** the Map tab's "Verify ↗" asks `link('verify:verify', …)` (its words as text on a site
  without the verifier); its "Analyse ↗" and Head to head's coverage link take the shell's
  `toolLinkOptions()` with the page's origin, as the data tabs' round links do.
- **Shared helpers:** `copyToClipboard` from `@tpg-kit/browser`; `TerritoryMap`, `fmtPct` and
  `PlayerCombobox` from `@tpg-kit/widgets`; the matchup maths from `@tpg-kit/worldcup`.
- **What Head to head loads beside the board:** on a board published without pool seeds, the field
  strength samples its land seed pool, which asks for two of the site's own files,
  `geocoding/territories.bin` and `geocoding/countries.json` in its data folder (the shell's OSM maps,
  `ui/shell/src/platform.ts`). Neither leaves the site. The recordings don't show these requests (they
  were made with no site, so the load fails without one and falls back to a uniform pool), and the
  Head to head cases use boards with pool seeds.

### D48: why a score has no breakdown

`src/engine-note.ts`, read round by round (D50): when a round names a scoring engine other than the
running one (its own `engine`, which the host's lock stamps; `engineDiffers`) and some published
score's replay in that round differs (so it shows no breakdown), one line under the tab bar, on every
tab, says so: "Some scores here show no breakdown: round 2 was scored by @tpg-kit/scoring 0.0.1, and
this page replays it with 0.0.0." Several rounds are listed by the engine that scored each ("rounds 1
and 2 were scored by …", "round 1 was scored by … and round 2 by …"; three or more: "rounds 1, 2 and 3
were scored by …", "round 1 was scored by …, round 2 by …, round 3 by …"). (The bare numbers are on
every tab, and the host can hide the Scoring page.) The replay check is D48's. A round's engine is asked
before its replay, so a board whose rounds name none (every board published so far) replays nothing for
the line and shows none. A round without the field is unknown, never the board's own `engine` (which
names the engine that baked it), so it gets no line. `board.engine.test.tsx` pins it: the line on every
tab of a board whose round 2 0.0.1 scored, with a row the host changed by hand; none for a round this
engine scored, none when every replay agrees, none for rounds without the field (also on a board another
engine baked), none on a gauntlet (whose scores never show a breakdown).

**A known limit.** On a board whose formula reads isLand, a replay made before the coastline has loaded
counts every point as land, and the per-round cache keeps that replay (the cache fails open). Opened
before the coastline is known, a board whose round names another engine can show the line,
and miss a breakdown, for a row whose replay would agree once land is known; both stay until a reload.
The same board opened with the coastline in shows neither.

### Stored keys

None of the page's own, as the goldens confirm (localStorage is as each case found it). It reads one:
the roster's saved matches, `tpg_wc_player_overrides` (`@tpg-kit/browser/players`), when the field
strength runs. The field strength's last run is kept per board in IndexedDB by
`@tpg-kit/browser/caches` (`readField`, `writeField`).

### Tests

- **Equivalence** (D44, D60). `board.equivalence.test.tsx` plays 43 cases on the page over the mock's
  synthetic world (`src/boards.world.test-utils.ts`) and compares them with
  `src/__fixtures__/board-goldens.json`, byte for byte, the theme's tokens resolved (`@tpg-kit/tokens`,
  a devDependency for that). The boards: the mock's (spring-cup in play with the bot's live round, its
  server's members only; winter-cup and open-cup finished; hidden-cup private), and the boards the
  cases add, scored with the engine: scored-cup (a finished standard board with a hand-given bonus, one
  row the host changed by hand, Markdown rules, a Fair Draw round), gauntlet-cup (a gauntlet in play,
  rules in a doc), land-cup (a formula that reads isLand, one submission at sea), land-live-cup (that
  formula in play, the bot's post at sea) and matched-cup (scored-cup again, with a saved roster
  match). The cases: each data tab in play and finished; the members-only board signed out,
  signed in, not a member and before the servers scope, and the private one; the live strip, a
  republish and a paused feed; an upcoming draw counting down, drawn on the board from drand, and
  unreadable; breakdowns on a table cell, a season total and a round, by hover, click, key and on a
  touch screen; the row the host changed, which shows none; the land check before and after the
  coastline is known, and in the round in play; the field strength with a saved roster match; hidden pages; the demo boards; the `.kml` link and `yaml()`.
- It also pins: the breakdowns per row from the goldens, the land check's answers (the live fold's too),
  the saved match the field strength reads, the D24 word, no stored keys (each case's storage as seeded), the draw read without the global fetch, and the round links with `analysisLinks` on.
- **The units:** `board.units.test.tsx` and `tabs.units.test.tsx` play the two lists of cases again for a reader
  who picked miles, and no page may have a distance in km or metres left on it, tooltips and labels included.
  So a number with "km" written beside it by hand fails there. The second also has a TPG in miles, and a
  reader of it who picked km.
- **The tabs** (D44, D60): `board.tabs.equivalence.test.tsx` plays `board.tabs.cases.test-utils.tsx`
  on the page over the same world and compares them with `src/__fixtures__/tabs-goldens.json`. The boards:
  scored-cup, gauntlet-cup and land-cup, and atlas-cup (rules changed after round 1, a typed bonus, dense
  ties, a point, a line, a ring and a sea round, a "score as" ruling, 5Ks in three countries and at sea).
  The map is a probe (`map-probe.test-utils.tsx`, the Games pages' with the map's callbacks): it writes
  what a tab hands the map (the camera, the targets, the point menu's `clickedPoint`) and gives the
  layers ui/map's recording MapLibre fake. The 5K tracker's place lookup and the geocoder's load are the
  world's (`@tpg-kit/import` and `@tpg-kit/geocoder` are pinned in their own packages). The cases cover
  each rule's picture, the fine print, the rules' versions, the sandbox (examples explained, ticked,
  typed, placed on and dragged across the map, added, renamed, removed and reset; each real round
  replayed, which equals the board but for the row the host changed by hand, and a ring round's target
  drawn as its ring), the land check before and
  after the coastline is in, the map's rounds, targets, score-as hop, point menus and full screen, the 5K
  tracker's filters and podium, and Head to head's pickers, record, odds and territory. The board's
  cases keep the four tabs at their placeholders (`placeholders.test-utils.tsx`), so its goldens stay
  as recorded.
- **Loading.** Over the mock every request answers within the page's first turn, so a golden's first
  frame is the board already loaded. `loading.test.tsx` gives the mock's network a latency and reads the
  page before the answers, between them and after: the loading line for a board on its way, one that
  isn't there and one that fails, the line again behind Retry and a sign-in, and for another board's
  link followed in place; the round in play folding in, a look that changes nothing (the same rows on
  the page), a post landing, a look that fails and one the Worker refuses, a republish, one that
  can't be read and one that takes the open tab away, and a board that stops being live. It holds the Rules tab's renderer and the 5K
  tracker's place lookup itself: the line or the list without places, then the answer, and a failure
  of each (a warning, and the page stays).
- **Solid's attribution engine.** `attribution.test.tsx` plays, with the engine on (it switches it on
  itself: [tooling/vitest](../../tooling/vitest/README.md#solids-diagnostics-in-a-test-run)), the three
  cases that drew a diagnostic, and none may draw one. It also looks at the rows themselves, on three
  lists whose objects are worked out anew for every snapshot or pick: a player's round history keeps
  its rows when another player is picked, head to head's chips stay when another pair is, and the
  Scoring tab's fine print keeps its items, open as they were and the focus on one, when another
  version of the rules is shown.
- `board.links.test.tsx` plays the draw links on a site without the verifier, and a demo slug off a
  dev build. `scoring-options.test.ts` checks `BOARD_SCORING`. `scoring-tab.geocoder.test.tsx` sets
  the geocoder's readiness, which the cases never load: the sandbox scores again once it's ready.
  `board.site-name.test.tsx`: on a site with another name, the footer names it. Cellery's routes test
  opens the board on the mock.

### Known limits

- The page is made for its slug: a link to another board that the router handles in place (same
  route) starts over with that board. Signing in looks again only after the Worker refused (members
  only), not after "not found". A republished board that can't be read when a look finds it isn't
  asked for again until the next publish.
- The mock's own Fair Draw contract pins the generation algorithm v5 (packages/fairdraw README); the
  reveal case stores the same draw pinned to v4.
