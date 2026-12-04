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
  map is a probe (`src/map-probe.test-utils.tsx`) over ui/map's recording MapLibre fake.
- **D24.** The tests pin the dev sign-in as the cast's admin and the Speed tooltip's "the host".
- **Links.** `pages.links.test.tsx` plays the board's links on a site without the boards. The flag's
  test opens the Analyse links with `analysisLinks` on.
- Cellery's routes test opens every real page on the mock.

### Known limits

- On a mock site the season's single-file download links point at the mock's Worker
  (`https://api.example.invalid/…`), which a browser can't open; "Download everything" works there.
- An errored read the pages don't catch (the official API down on the overview, an unreadable round's
  submissions) breaks the page; the tests show it in their own boundary.
