# @tpg-kit/tool-line-heat

Line Heat: where a lines TPG's lines go, over thousands of rounds drawn with the real generator.

Its package entry is its manifest, `src/tool.ts` ([D22](../../docs/decisions.md#d22-a-tools-package-entry-is-its-manifest-2026-11-12)):
its route, name and status.

- `line-heat`: `/analysis/lines` (unlisted). No Storage tab rule.

## The page

`src/LineHeat.tsx` and `src/HeatGridLayer.tsx`. The engine is `@tpg-kit/line-heat` (the grid, the
statistics, the presets, the Worker's handler and the client).

- **The Worker is the tool's** (D37, D60). `src/line-heat.worker.ts` is the entry: `self.onmessage`
  to `createLineHeatHandler`, its replies posted with their transfer lists. `src/client.ts` is the
  page's one client, `createLineHeatClient` around
  `new Worker(new URL('./line-heat.worker.ts', import.meta.url), { type: 'module' })`, a pool of one
  fewer than `navigator.hardwareConcurrency` (1 to 6).
- **The Worker is told the site's data folder.** The generator's land and country draws (European
  Lines) read the geocoder's maps, which a Worker installs for itself (D31). The client's first
  message to each Worker is `{ type: 'install', dataUrl }`, the site's `platform.dataUrl`; the entry
  installs the geocoder's platform (the global fetch) and targets' maps from it. A site without a data
  folder installs nothing, and a draw that needs the maps fails as an unreachable fetch does.
- **The host's contexts** come from `readKvState` (`@tpg-kit/browser/host`, D59): the host database
  (`tpg-host`) once it has taken over, the v1 store (`tpg-kv`) before that. It writes no record. It
  reads through the fail-soft storage layer, so an IndexedDB error reads as nothing stored, and opening
  a store can create it empty (`tpg-kv` on a browser without one, `tpg-host` when the marker is set
  but the database is missing).
- **A board's real rounds** come from `siteApi().leaderboards.loadSnapshot(slug)`.
- **The tab's title** takes the site's name, as `@tpg-kit/solid`'s `usePageTitle` asks.

The stored key is `tpg_lineheat` (under no Storage tab rule: "Other"), and the sidebar keeps its state
under `tpg_sidebar_line-heat` (the shell's "Panels & layout").

## Tests

- `line-heat.equivalence.test.tsx`: the page against its golden, `src/__fixtures__/line-heat-goldens.json`
  (D44, D60). `line-heat.cases.test-utils.tsx` has the cases: European Lines run, hovered and shown in
  each view, its sample and its board's real rounds; the line generators of three synthetic host
  contexts read from a synthetic host database (fake-indexeddb), and from the v1 store alone; context
  files; lines typed, a run stopped, a run that fails, boards that refuse, and stored settings. The
  world (`line-heat.world.test-utils.ts`) writes the host data, answers runs with a canned run added up
  by the package's own `addRound`, and gives the map a fake that logs what the heat layer draws
  (`map-probe.test-utils.tsx`); it checks that the page's read left the host data as it was.
- `line-heat.behaviour.test.tsx`: what the golden can't show, over the same world: with the real
  rounds on, another TPG's aren't shown as this one's while its board loads (held), and the cursor
  probe's listeners come off the map when the page goes.
- `line-heat.worker.test.ts`: the tool's entry and client against the recorded worker and client,
  through the digests `packages/line-heat`'s `worker.golden.test.ts` and `client.golden.test.ts` pin:
  every worker case through a fresh entry, its maps read from the data folder it was told, and the
  client script through `src/client.ts`.
- `line-heat.storage.test.ts`: the two keys, and where the Storage tab's rules put them.

`apps/cellery`'s `src/site.test.ts` checks the manifest against recorded lists: its routes and
redirects, route names, nav, flags and Storage tab rules.
