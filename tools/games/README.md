# @tpg-kit/tool-games

The Games section: the official TPG games and the community boards, by game, season and player.

Its package entry is its manifest, `src/tool.ts` ([D22](../../docs/decisions.md#d22-a-tools-package-entry-is-its-manifest-2026-11-12)):
its routes, route names, nav entry and status.

- `games`: Games → Overview (`/games`); `/games/mine` (the overview, filtered to your games), `/games/players/:id`, `/games/:id`, `/games/:id/seasons/:season`, the finished mystery-gauntlet season's explorer and stats, and `/admin` (the directory's moderation). The params are `:id` (D60), so `games:game` and `games:player` take `{ id }` (D45).

`apps/cellery`'s `src/site.test.ts` checks the manifest against recorded lists: its routes and
redirects, route names, nav, flags and Storage tab rules.

## The pages

`src/GamesOverview.tsx`, `GamePage.tsx`, `SeasonPage.tsx`, `PlayerPage.tsx` and `Admin.tsx`, and the 17
files under `src/season/`. `SeasonExplorerPage.tsx` and `SeasonStatsPage.tsx` are two routes: the
explorer and its stats for the season `mystery-gauntlet-season-1`. The data and the session are the
shell's (`@tpg-kit/shell/api`, `/auth`, `/aliases`), the widgets `@tpg-kit/widgets'` and the season's
derivations `@tpg-kit/board's`:

- **The reads go to the site's client:** the games' fetchers, loaders and community boards are
  `siteApi().games`, the season's load is `siteApi().seasons`, the boards' API and load are
  `siteApi().leaderboards`, and the mock backend is `siteApi().kind === 'mock'`.
- **The season comes from the site's Worker** (D24). The real season file names real players; it's in
  R2, never in git. The mock serves a synthetic season under the explorer's id: the cast's six players
  over five rounds, with its five downloads (`@tpg-kit/client/mock`'s `MOCK_EXPLORER_SEASON`).
- **The params are `:id`** (D60): the game's, the season page's and the player's `params.id`.
- **Links into the board ask `link('boards:board', { slug })`** (D45's amendment). On a site without the
  boards, the overview's community card is the same card without its link, and /admin's row title an
  `<a>` with no href, which shows as plain text.
- **The Analyse links follow the `analysisLinks` flag:** the builders take it as an option, so the
  season page's two links and the player page's "View in TPG Tools" pass the shell's
  `toolLinkOptions()`.
- **"Download everything" reads the files with `siteFetch()`:** the global fetch on a Worker site, the
  mock's network on a mock site.
- **D24.** /admin's dev-only mock sign-in signs in as the mock cast's admin (`player-d`), as the
  shell's mock sign-in gives it. The stat book's Speed column's tooltip says "the host".
- **The tab's title** takes the site's name, as `@tpg-kit/solid`'s `usePageTitle` asks.

/admin reads who is an admin from the Worker: the page renders the queue, the Worker refuses anyone
else (403, "isn't on the admin list").

### Loading and failing

Every request is an async memo ([docs/solid.md](../../docs/solid.md#async-is-a-computation-and-loading-is-a-boundary)),
and where a page shows something while it waits, a `<Loading>` covers exactly that piece:

- **The overview.** The official cards are one boundary (three skeletons) for the games and every card's
  summary, player count and submission status. A community card is a skeleton until its snapshot is in;
  the list of boards is the last directory answer at once, then the fresh one. My games is one boundary
  around its whole list (the official group with its skeletons) for everything it filters by.
- **A game, a player.** One boundary a page, "Loading game…" and "Loading player…", shown again for another
  game or player. The live map's field, the names, a player's rounds and the sheets' points fill in.
  (No link leads from a game to another game, or from a season or a player to another. The history
  does, with an entry more than one step away, and the router then hands the same page its new params:
  that is what each `<Loading on={…}>` on these pages is for. /games and /games/mine are two routes,
  and the overview is made anew from one to the other, so its boundaries name nothing.)
- **A season.** The page opens at once with what it has, and its names, rounds and live strip fill in. Two
  boundaries in the list: the standings behind their progress, a round behind "Loading round…", each shown
  again when its input changes. The map keeps the last round's field until the next lands.
- **The explorer and the stat book.** "Loading the season…" around the page, "Loading the file list…"
  under the Downloads' head.
- **/admin.** Nothing under the header until the queue is in. The queue is a request that holds nothing
  (`createDeferred`): after an action it is asked again and the list stays meanwhile, and what the action
  itself did shows when its own request answers. A row's buttons are back, the next row's busy mark and
  its failure show, whether the queue is slow or never answers. (Asked again as a plain async memo, it
  held all of that back until it answered.)

A request that fails never breaks its page. Where a line is written for it, the line shows: "Couldn't load
games right now. Try again in a moment.", "This season could not be loaded.", "The file list didn't load.",
/admin's two. Everywhere else the failure is caught where the request is made, warned about in the console
(`[games] …`) and read as nothing loaded: a game or a player that fails leaves its page empty, standings
read as "No standings yet for this season.", a round as "No submissions for this round yet.", and a card
stays a skeleton.

### Stored keys

None of the pages' own, as the goldens confirm. Two kinds of keys are written on their behalf: the
player page's folds (`gp_g<game>` and
`gp_g<game>_s<season>`, `@tpg-kit/widgets`' Collapsible, in the site's storage) and the overview's
last directory answer (`tpg_games_directory_cache`, `@tpg-kit/client`'s). The Games cache
(`tpg_games_cache_*`) is the shell's rule.

### Tests

- **Equivalence** (D44, D60). `pages.equivalence.test.tsx` and `season.equivalence.test.tsx` play
  their cases on the pages over the mock's synthetic world (`src/games.world.test-utils.ts`: the mock's
  official games, boards, directory, season and cast, signed in or not) and compare them with
  `src/__fixtures__/*-goldens.json`, byte for byte, the theme's tokens resolved with the dark theme's
  channels (`@tpg-kit/tokens`, a devDependency for the tests): the
  overview signed out, signed in, `/games/mine`, without the servers scope and in none; a game, its
  live round and season cards; a season (the sheet's standings, the API's, a live round); a player and
  their folds; the explorer's round, player and season views, its timeline and play; the stat book's
  sections, sorting, filters, CSVs and downloads; /admin signed out (on the Worker and on the mock), as
  a non-admin, as the admin with the directory's requests and each action, and when a call fails. The
  map is a probe (`src/map-probe.test-utils.tsx`) over ui/map's recording MapLibre fake: the layers are
  @tpg-kit/map's own, so the recordings hold the order they're added in, which is how they stack.
- **Loading.** Over the mock every request answers within the page's first turn, so a golden's first
  frame is the page already loaded. `loading.test.tsx` gives the mock's network a latency and reads each
  page before the answers, between them and after: the skeletons, lines and progress above, what stays
  on screen while a new answer loads, and what a failure leaves. It also holds what a handler writes to
  its own answer: on /admin with the queue slow or never answering again, a row's buttons, the next row's
  busy mark and its failure show when the action answers. And what only a path through the pages shows:
  the history leading back to another game, season or player on the same page, Back after the
  single-season redirect, the explorer's play stopped on leaving, the tab's title while a request is out.
- **Solid's attribution engine.** `attribution.test.tsx` plays both sets of cases with the engine on (it
  switches it on itself: [tooling/vitest](../../tooling/vitest/README.md#solids-diagnostics-in-a-test-run)),
  and no case may draw a Solid diagnostic. It also looks at the rows themselves: /admin's rows stay through
  a reload of the queue (kept by the board's slug), and the timeline's columns stay, with the focus on
  one, when the view or the player changes (kept by the round). One diagnostic stays, in the loading
  test's run with the engine on: the player page's `ASYNC_WATERFALL`. Its three requests each need the
  answer before (the player, the rounds of the games played, the sheets of the seasons those rounds are
  in), as `PlayerPage.tsx` says.
- **D24.** The tests pin the dev sign-in as the cast's admin and the Speed tooltip's "the host".
- **Links.** `pages.links.test.tsx` plays the board's links on a site without the boards. The flag's
  test opens the Analyse links with `analysisLinks` on.
- Cellery's routes test opens every real page on the mock.

### Known limits

- On a mock site the season's single-file download links point at the mock's Worker
  (`https://api.example.invalid/…`), which a browser can't open; "Download everything" works there.
- A game, a player, a season's standings or a round that fails to load has no line of its own: the
  console has the warning, the page reads as empty (Loading and failing, above).
