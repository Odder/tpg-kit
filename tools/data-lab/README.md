# @tpg-kit/tool-data-lab

The Data Lab: a fairness audit of the official rounds (is the draw random?).

Its package entry is its manifest, `src/tool.ts` ([D22](../../docs/decisions.md#d22-a-tools-package-entry-is-its-manifest-2026-11-12)):
its route, name and status.

- `data-lab`: `/labs/data` (unlisted). No Storage tab rule.

## The page

`src/DataLab.tsx`, `audit.ts`, `continents.ts`, `rules.ts` and `simulate.ts`, and `src/stats/tests.ts`
(the statistics only this tool uses).

- **The games come from the site's API** (D60): `siteApi().games.fetchGames()`, `.fetchRounds(id)` and
  `.fetchRoundSubmissions(…)`, members of the site's client.
- **The land model** is `@tpg-kit/targets`' country list (`loadCountryAreas`), over the geocoder's maps
  the site installs; `formatDistance` is the shell's settings', `formatCoordinate` and `distance`
  `@tpg-kit/geo`'s, the map and its layers `@tpg-kit/map`'s.
- **`AuditRound` has a module of its own** (`src/audit-round.ts`, re-exported by `audit.ts`):
  `rules.ts` takes it, and `audit.ts` imports `rules.ts`, so it can't live in `audit.ts` without a cycle.
- **The tab's title** takes the site's name, as `@tpg-kit/solid`'s `usePageTitle` asks.

The stored keys: `tpg_labs_data_continent_model`, `tpg_labs_data_null_model` and
`tpg_labs_data_game`. No Storage tab rule claims them (they show under "Other").

## Tests

- The engine's tests: `audit.test.ts`, `continents.test.ts` (against the real country list,
  `@tpg-kit/geodata`'s files read off disk), `rules.test.ts`, `simulate.test.ts` and
  `stats/tests.test.ts`.
- `data-lab.equivalence.test.tsx`: the page against its golden, `src/__fixtures__/data-lab-goldens.json`
  (D44, D60). `data-lab.cases.test-utils.tsx` has the cases: the verdict with the simulation run in
  full, the null and continent models, the seasons, a continent focused, the map's layers and a round
  clicked, the other games, stored choices, failed reads and the phone layout. The world
  (`data-lab.world.test-utils.ts`) is the mock's synthetic games read through `@tpg-kit/client`'s
  official API, with a synthetic World TPG for game-1, the country list off disk and a stand-in
  `formatDistance`; the map is a probe (`map-probe.test-utils.tsx`) that writes what the page hands it
  into the DOM.
- `data-lab.loading.test.tsx`: what the page shows while its reads are on their way, which the golden
  can't say (over the world every read answers within the page's first turn). The world holds answers
  back (`hold`, `release`): the loading line until the land and the rounds are in, the last game's
  verdict while another game's rounds load (and not its failure), the loading line while the other
  land model loads, and the simulation's progress, gone with what it was simulating. The file holds a
  land model back too, and counts the simulation's stages: a finished simulation isn't used for
  another question of as many rounds (the other land model), and a run asked while another samples
  the land shows from its start in the flush it's asked, its answer the one that stands once every
  run has ended.
- `data-lab.storage.test.ts`: the three keys, and that no rule (the recorded list's, the site's) claims
  them.
- `attribution.test.tsx`: the layers case with Solid's attribution engine on (the file switches it on
  itself: [tooling/vitest](../../tooling/vitest/README.md#solids-diagnostics-in-a-test-run)), and no Solid
  diagnostic. It looks at the layer menu's rows too: the page makes the menu's three layers once (the
  menu keeps a row by the object it's handed), so a switch leaves the three rows the elements they
  were, and the one switched says so.

`apps/cellery`'s `src/site.test.ts` checks the manifest against recorded lists: its routes and
redirects, route names, nav, flags and Storage tab rules.
