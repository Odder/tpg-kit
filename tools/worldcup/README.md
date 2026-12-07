# @tpg-kit/tool-worldcup

The World Cup forecast and the TPG Tournament's bracket: two tools in one package, because they share their pages' pieces and tools never import each other (D59).

Its package entry is its manifest, `src/tool.ts` ([D22](../../docs/decisions.md#d22-a-tools-package-entry-is-its-manifest-2026-11-12)):
its two tools' routes, names, statuses and Storage tab rules.

- `worldcup`: `/closest/worldcup` (unlisted). Storage tab rule `worldcup` (order 100).
- `tournament`: `/closest/tournament` (unlisted; `?t=<challonge-slug>` picks the season). Storage tab rule `tournament` (order 110).

## The World Cup

`src/WorldCup.tsx` and the 12 files under `src/worldcup/`. The engine is `@tpg-kit/worldcup`, the
settings, the tracker store, the player data and the API are the shell's (`@tpg-kit/shell/settings`,
`/tracker`, `/sources`, `/api`):

- **The cup's config comes from the site's Worker.** The organiser's page, the schedule CSV and the
  organiser's name name a person, so they're in R2, never in the code:
  `siteApi().worldcup.fetchConfig()`, asked once when the page opens (and again by a forecast after
  a failure, which it reports). The masthead's "official dashboard" links to the config's page; the
  forecast reads the CSV with `siteApi().worldcup.fetchData(config)`; the Bribe Tracker™ hands
  `computeBribeTracker` the config's organiser, whom its eight verdicts name. A config without an
  organiser says "the organiser".
- **The compute Worker is the tool's** (D37, D60): `src/worldcup.worker.ts` is the entry
  (`createWorldCupHandler`), and `src/client.ts` the page's one client (`createWorldCupClient` around
  `new Worker(new URL('./worldcup.worker.ts', import.meta.url), { type: 'module' })`), exporting the
  page's three jobs.
- **The two links into the tracker ask `link('tracker:settings')`** (D45's amendment). On a site
  without the tracker the words stay: the import gate's "Tracker settings →" as text, and the setup's
  "Tracker page" in an `<a>` with neither href nor class, which shows as plain text.
- **TerritoryMap, `fmtPct` and `fmtStrength`** are `@tpg-kit/widgets'` (D59): `shared.tsx`
  imports and re-exports them, so the tabs import them from there. Its `Badge` stays its own:
  `@tpg-kit/ui`'s `Badge` is another component (a variant prop, other classes).
- **The tab's title** takes the site's name, as `@tpg-kit/solid`'s `usePageTitle` asks.

The stored keys: `tpg_wc_iterations`, `tpg_wc_poolsize` and `tpg_wc_lottery` (the
three settings), and `tpg_wc_player_overrides`, the roster matches made by hand, which
`@tpg-kit/browser/players` keeps. All four fall under the manifest's `worldcup` rule.

### What the Tournament shares

`src/pieces.ts` exports what the Tournament's page uses of the World Cup's: everything in
`worldcup/shared.tsx`, the first-run `ImportGate` (whose title and blurb a page can override), and the
look (`worldcup/worldcup.css`, loaded with the module). It is a module inside the package, not an
entry: the package's one entry is its manifest.

## The Tournament

`src/Tournament.tsx` and the 10 files under `src/tournament/`. The engine is `@tpg-kit/bracket` (with
`@tpg-kit/worldcup`'s coverage model), the settings, the tracker store, the player data, the sign-in,
the alias map and the API are the shell's (`@tpg-kit/shell/settings`, `/tracker`, `/sources`,
`/auth`, `/aliases`, `/api`):

- **The bracket comes from the site:** `siteApi().tournaments.load(slug)` (`@tpg-kit/client`'s) reads
  it live through the site's passthrough, or else the Worker's snapshot, which the page shows as an
  offline copy. The snapshots are real tournaments with real players' names, so they're in R2, never
  in the code.
- **The compute Worker is the tool's** (D37, D60): `src/bracket.worker.ts` is the entry
  (`createBracketHandler`), and `src/bracket-client.ts` the page's one client (`createBracketClient`
  around `new Worker(new URL('./bracket.worker.ts', import.meta.url), { type: 'module' })`), exporting
  the page's two jobs.
- **Who you are** (`src/bracket-me.ts`): the storage half of finding you in the draw. `saveMe` keeps
  the pick per season under `tpg_tt_me`, and `findMe` hands `@tpg-kit/bracket`'s `findMe` the stored
  picks.
- **The World Cup's pieces** come from `src/pieces.ts`: the shared bits, `ImportGate` and the look.
- **The link into the tracker asks `link('tracker:settings')`** (D45's amendment): on a site without
  the tracker, the setup's "Tracker page" is an `<a>` with neither href nor class (plain text), and the
  import gate's "Tracker settings →" is the words alone.
- **D24.** The setup's help text and two comments give an example of two spellings with nothing in
  common, one in Latin letters and one in Cyrillic: the synthetic Vorn and Брык.
- **The tab's title** takes the site's name, as `@tpg-kit/solid`'s `usePageTitle` asks.

The stored keys: `tpg_tt_poolsize` and `tpg_tt_redraws` (the two settings),
`tpg_tt_slug` (the season), `tpg_tt_me` (who you are, per season), all under the manifest's
`tournament` rule. The roster overrides are the World Cup's (`tpg_wc_player_overrides`, in
`@tpg-kit/browser/players`), shared on purpose, as the setup says.

## Tests

- `worldcup.equivalence.test.tsx`: the page against its golden, `src/__fixtures__/worldcup-goldens.json`.
  `worldcup.cases.test-utils.tsx` has the cases (the import gate, the forecast, every tab and its
  controls and links, the setup and the matching by hand, failures and stored settings), over the
  world of `worldcup.world.test-utils.ts`: the shell's modules as stand-ins (their own goldens pin
  what they stand for) and a Worker that runs the handler on the test's thread. Then what the
  recording doesn't hold: the config asked once, the organiser handed on, a config that can't be read.
- `worldcup.links.test.tsx`: the same gate and setup on a site without the tracker: the recorded
  frames, less the two links.
- `worldcup.worker.test.ts`: the tool's Worker entry and client against the recorded worker and
  client, by the digests `packages/worldcup`'s golden tests pin: three worker scripts through the
  entry, the client script through the client.
- `worldcup.storage.test.ts`: the keys and the Storage tab rule.
- `tournament.equivalence.test.tsx`, `tournament.links.test.tsx`, `tournament.worker.test.ts` and
  `tournament.storage.test.ts`: the same for the Tournament. `tournament.cases.test-utils.tsx` has the
  cases (the import gate, the analysis, every tab and its controls and links into the others, your
  run signed out, signed in and found, and not in the draw, the setup and the matching by hand, the
  settings, the offline copy, a failure, and the season from the switcher, the URL and the store),
  over `tournament.world.test-utils.ts`; the golden, `src/__fixtures__/tournament-goldens.json`,
  holds the synthetic D24 pair, never the real one. The worker test runs `@tpg-kit/bracket`'s five
  worker scripts and its client script through the tool's entry and client.
- `tournament.seasons.test.tsx`: a season switched on each of the six tabs, and back. The switch takes
  the bracket away until the other season's is in, so each tab passes through "no bracket" with its
  pieces mounted: nothing is thrown, and each switch reads the season switched to (the goldens switch
  on the Overview only).
- `worldcup.attribution.test.tsx` and `tournament.attribution.test.tsx` (their shared parts in
  `attribution.test-utils.ts`): the pages with Solid's attribution engine on (each file switches it on
  itself: [tooling/vitest](../../tooling/vitest/README.md#solids-diagnostics-in-a-test-run)), and no
  Solid diagnostic. They play the cases that drew one, then what the cases don't: each of the
  Tournament's six tabs while the bracket is read again from Challonge, and the World Cup's Overview and
  Players tabs, at both stages, while the live data is read again. Every pass of a simulation makes a
  list's entries anew, so a list keeps a row by its record (a player, a match, a stage). The tests
  look at the rows themselves too: the odds table through a sort and a search, the overviews' lists
  through a pass, the Tournament's field table and its selects of players through a read of the
  bracket, and the matchup's two rows when another player is picked.

The data is synthetic (D24, D60): the mock's World Cup config and CSV (a whole cup in its group
stage, 17 groups of four, `player-a` to `player-bp`) and its two Challonge brackets
(`@tpg-kit/client`'s mock), its cast and alias map for who is signed in; two more whole cups of 17
groups of four (`player-a` to `player-bp`) from `@tpg-kit/worldcup`'s golden generator, and three brackets
(23 entrants a third played, 12 all played, 16 none played) from `@tpg-kit/bracket`'s. The page reads
the registry's two seasons, so the tests answer those slugs with these brackets. The players'
submissions and the land seeds are made up from a seeded generator, the simulations and the draw-luck
lottery draw from a seeded `Math.random`, and Date is frozen (the World Cup's at 2026-06-20 16:30 UTC,
the Tournament's at 2026-11-19 18:45 UTC). Both pages' tests also write numbers and times in en-US
and UTC, so their goldens don't depend on the machine's locale.

`apps/cellery`'s `src/site.test.ts` checks the manifest against recorded lists: its routes and
redirects, route names, nav, flags and Storage tab rules; `src/routes.test.ts` opens the page.

## On the mock backend

Cellery's dev server runs both pages on `@tpg-kit/client`'s mock: the World Cup forecasts the
mock's whole cup, and the Tournament analyses the mock's brackets for the registry's two seasons
(`tpgtournament3` underway with 23 entrants, `tpgtournament2` complete with 12), once the mock's
trackers are imported. That import is the mock's own on a mock site: "Import trackers" (on
either page's gate, or on Tracker Settings) reads the mock's trackers sheet and My Maps maps through the
site's fetch, so nothing leaves the mock, and its players are the cast (`player-a` to `player-f`; the
rest of the cup and the brackets have no tracker data, as players without coverage). The tests don't
read those: they answer the same slugs with their own brackets.
