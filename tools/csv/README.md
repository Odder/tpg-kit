# @tpg-kit/tool-csv

The CSV section: the dataset editor, your published CSV and the community's.

Its package entry is its manifest, `src/tool.ts` ([D22](../../docs/decisions.md#d22-a-tools-package-entry-is-its-manifest-2026-11-12)):
its routes, names, redirects, nav entries, status and user-menu link.

- `csv`: CSV → Editor (`/csv/editor`), My CSV (`/csv/mine`, signed-in only) and Community (`/csv/community`), and a community CSV (`/csv/community/:id`). `/editor` and `/poc/csv` redirect to the editor. Route names `editor`, `mine`, `library` and `community` (`csv:editor` and `csv:community` with `{ id }` are what the widgets link to, D45). The user chip's menu links to My CSV (`userMenu.links`).

`apps/cellery`'s `src/site.test.ts` checks the manifest against recorded lists: its routes and
redirects, route names, nav, flags and Storage tab rules; `src/routes.test.ts` opens every page.

## The editor

`src/CsvEditor.tsx` (the `csv:editor` route, D45) and the 11 files under `src/csv-editor/`;
`src/handoff.ts` (what My CSV hands the editor: a file, a sheet to link, or published points) and
`src/live-link.ts` (which dataset My CSV publishes, key `tpg_community_link`). My CSV imports both from
inside the package. The engine is `@tpg-kit/import` (the lossless datasets, the sheet and tracker
links), the saved datasets `@tpg-kit/browser/datasets`, the tracker and the link's sync the shell's
(`@tpg-kit/shell/tracker`, `/sources`), the settings `@tpg-kit/shell/settings`, the map `@tpg-kit/map`,
the two pickers `@tpg-kit/widgets`:

- **The parse Worker is the tool's** (D37, D60): `src/parse.worker.ts` is the entry
  (`@tpg-kit/import`'s `createParseHandler`), and `src/parse-client.ts` the page's one client
  (`createParseClient` around `new Worker(new URL('./parse.worker.ts', import.meta.url), { type:
  'module' })`, made at the first parse), exporting `parseInBackground`. Where there are no Workers it
  parses on the main thread.
- **The Google Sheet link reads through the site's fetch** (`siteFetch()`, as the tracker's import
  does): `fetchSheet(url, siteFetch())` in `csv-editor/editor.ts`. On a Worker site that is the global
  fetch (the CSV export's URL, `{ credentials: 'omit', cache: 'no-store' }`); on a mock site it is the
  mock's network, which serves its made-up sheet (`MOCK_DATASET_SHEET`) at Google's export and nothing
  else.
- **The player link's way into the tracker asks `link('tracker:settings')`** (D45's amendment,
  `PlayerLinkPanel.tsx`): on a site without the tracker, "Import it on Tracker → Settings" keeps its
  words without the link. My CSV's links (`/csv/mine…`) are this tool's own routes and stay.
- **The tab's title** takes the site's name, as `@tpg-kit/solid`'s `usePageTitle` asks.
- **The views read signals, the actions plain values.** `csv-editor/editor.ts` holds the open dataset
  and saves it; what its actions ask about (the open dataset, the index, the selection) is kept as a
  cell (`@tpg-kit/solid`'s: a signal and the value as it is now), since Solid shows a write at its next
  flush ([docs/solid.md](../../docs/solid.md#a-write-shows-at-the-next-flush)). A dataset is saved
  only by an edit to it: nothing is written as the editor opens.

The editor keeps `tpg_datasets_open` (the dataset it last had
open) and reads `tpg_community_link`; `@tpg-kit/browser/datasets` keeps the old editor's files
(`tpg_editor_files`, read and copied once, never written), its copies (`tpg_datasets_legacy`), the
migration's marker (`tpg_datasets_legacy_seen`), the index (`tpg_datasets_index`) and each dataset in
IndexedDB (`tpg-kv`, `tpg_dataset:<id>`). The manifest has no Storage tab rule: the shell's "CSV
files" rule (`csv`) covers every key but the live link, which falls under "Sign-in & community"
(`community`).

### Tests

- `editor.equivalence.test.tsx`: the editor against its golden, `src/__fixtures__/editor-goldens.json`.
  `editor.cases.test-utils.tsx` (on `cases.test-utils.tsx`) plays over the world of
  `editor.world.test-utils.ts` (the site's modules as stand-ins): an empty editor on a desktop and a phone, a CSV and a
  pasted list imported, columns and roles edited and rows added to another dataset, a point added,
  named, moved, dragged, deleted and back, the points browser's filters, searches and order, the old
  editor's files copied and pasted in, the player link (no tracker, then a player kept in sync), the
  sheet link (linked, refreshed, unshared, unlinked), what My CSV hands over (a file with the
  column check and the publish button, a sheet, published points that go live), and the editor left
  and opened again (the dataset that was open comes back, `tpg_datasets_open`; a handoff is taken
  once; `leave` and `comeBack` in `cases.test-utils.tsx` unmount and mount the page, module state
  kept). After every step the log has what the map was asked and each IndexedDB record and
  localStorage key that changed, in full: the saved datasets are real (`@tpg-kit/browser/datasets`,
  over fake-indexeddb). The map is a probe (`probes.test-utils.tsx`), and so are the two pickers.
- `editor.links.test.tsx`: the player link on a site without the tracker: the recorded frames, less
  the link. `editor.mock-site.test.tsx`: the sheet link on a mock site, read from the mock's sheet
  through its network, frame for frame as recorded.
- `parse.worker.test.ts`: the Worker entry and the client together against the recorded worker and
  client, by the digests `@tpg-kit/import`'s `parse.golden.test.ts` pins. It runs in
  the node environment, where those were recorded (`src/dom.setup.test-utils.ts` loads the jsdom setup
  only where there's a window).
- `csv.storage.test.ts`: the keys, and the Storage tab rule that covers each, on the recorded list and
  the site's.
- `handoff.test.ts`: a handoff is taken once (the cases show each kind taken as the editor opens).
- `editor.stored.test.tsx`: the editor over datasets already saved: opening it writes nothing (but
  which dataset is open, when that changed), the first edit saves the edited dataset whole, and
  leaving writes nothing more.
- `editor.fields.test.tsx`: what a golden can't hold. Which field has the focus when the page asks (a
  new point's name, E, P, through a panel that only mounts with the request), and that a box being
  typed in keeps its text when something beside it changes.
- `attribution.test.tsx`: the editor with Solid's attribution engine on (the file switches it on
  itself: [tooling/vitest](../../tooling/vitest/README.md#solids-diagnostics-in-a-test-run)), on the two
  cases that drew a diagnostic, and none may draw one. It looks at the rows themselves too: the Columns
  panel keeps its rows, and the focus on the select just changed, when a column is given a part (a
  column is its place in the file); the points browser's filter chips stay the buttons they were when
  the counts change (a chip is kept by its filter).

The data is synthetic (D24, D60): made-up spots ("Spot A" …), players `player-a` and `player-b`, made-up
countries, the mock's made-up sheet. Date is frozen at 2026-11-20 12:00 UTC, Math.random is seeded per
case, numbers and dates are written in en-US and UTC, and the default locale is pinned, so the goldens
don't depend on the machine.

### Known limits

- **The old editor's files are copied over once per page load** (`migrateLegacyFiles`, one shared run,
  which the layout or the editor starts). The tests run it with nothing to copy before the cases, so the
  copy on opening ("Brought over N files from the old editor") isn't in the goldens; the legacy panel's
  copies, and old files pasted in from another address, are. `@tpg-kit/browser` tests the migration.
- **The legacy panel's help names one address** (`tpg.odder.dev`, `LegacyPanel.tsx`): the old
  editor's files are only on that address, whatever site the toolkit runs on.
- **WASM starts as the page opens, without waiting** (`void initWasm()`): where it can't
  load, that rejection goes unhandled. `apps/cellery`'s `routes.test.ts` makes jsdom's answer false on
  the editor's routes (`/csv/editor` and its two old addresses), and only there.

## My CSV and the community pages

`src/MyCsv.tsx` (`/csv/mine`, behind the shell's sign-in gate: `requiresAuth`),
`src/CommunityLibrary.tsx` (`/csv/community`) and `src/CommunityCsvDetail.tsx` (`csv:community`,
`/csv/community/:id`, D45), and `src/compute-stats.ts` (a CSV's countries and continents, from the
places). My CSV hands files, sheets and its published points to the editor through `src/handoff.ts`,
and keeps the dataset it follows in `src/live-link.ts`:

- **The community Worker is the site's client.** Each page takes `siteApi().community`
  (`@tpg-kit/client`'s), and My CSV makes its signed-in calls through `siteApi().withAuth` (bound to
  the site's session: a fresh token, and one renewal after a 401). Who may publish, share, change or
  delete what is the Worker's to decide.
- **My CSV re-reads a sheet through the site's fetch** (`refreshSavedFromSheet(id, siteFetch())`, from
  `@tpg-kit/browser/datasets`), as the editor's sheet link does: the global fetch on a Worker site, the
  mock's network on a mock site.
- **A CSV's page names the site's contact** (D61). "See a problem with this CSV? Hit up …" ends with
  `SiteConfig.contact`; a site without a contact doesn't show the line. Cellery's is "the TPG Tools
  channel on Discord".
- **D24:** no comment gives a real handle as an example, and My CSV's badge colours are `toneStyles`.
- **The tab's title** takes the site's name. The sign-in, the alias map, the tracker and a dataset's
  points are the shell's (`@tpg-kit/shell/auth`, `/aliases`, `/tracker`, `/sources`); the widgets
  (`CommunityCsvCard`, `CommunityMap`, `VisibilityPanel` …) `@tpg-kit/widgets`'.

My CSV keeps the dataset it follows under `tpg_community_link`
and reads the editor's datasets (the index and each record).

### Tests

- `community.equivalence.test.tsx`: the three pages against their golden,
  `__fixtures__/community-goldens.json`, 24 cases in
  `community.cases.test-utils.tsx`: My CSV signed out (the gate) and signed in with nothing published
  (each way into the editor), with a CSV (the card, the map and preview, sharing, the server, into the
  editor), publishing what the editor sent back and an edit published after the pause, a picked
  dataset, who can see it (a list, private, a failed save) and its server, the live link (the Worker's
  429 with Retry-After, a token that ran out and is renewed, a revoked session that signs out), a sheet
  re-read and published, a tracker player synced first, deleting and wiping, a save and a delete
  whose token ran out (renewed through `siteApi().withAuth`, once) and a save after the session was
  revoked, a publish and a wipe whose token ran out (renewed) and a delete after the session was
  revoked (signed out, the CSV and the live link kept), a publish after the session was revoked
  (signed out, nothing published); the library signed out (searched by name and by
  another spelling, three orders, a preview), signed in (a list-only CSV of one's own, one's server
  first, signed out again) and empty or failing; a CSV's page public, list-only (signed out, shared, not
  shared) and private (its owner, someone else). Each case is the section's routes in a router, My CSV
  in the sign-in gate (the shell's RequireAuth), on a Worker site whose client the world
  answers from the mock's fake Worker and synthetic community (`community.install.test-utils.ts`; D40,
  D60). The sign-in, alias map, tracker link and places are stand-ins (`community.world.test-utils.ts`),
  and the seven widgets that read the site's services or draw a map are probes
  (`community.probes.test-utils.tsx`; ui/widgets has their goldens). After every step the log has each
  request (URL and init) and its answer's status, the sign-in's calls, and every IndexedDB record and
  localStorage key that changed. The golden holds the pages' own words on the D24 lines (the contact
  line on the test site's contact, which a test pins in the golden).
- `community.contact.test.tsx`: on a site without a contact, a CSV's page is as recorded, less the
  line.
- `mycsv.mock-site.test.tsx`: on a mock site, My CSV's sheet reads go to the mock's network, never the
  global fetch.
- `loading.test.tsx`: the library and a CSV's page while their requests are on their way (the mock's
  network slowed) and when one fails: "Loading…" where the cards or the page go, again for a new
  sign-in; a preview that opens empty and fills in; the line a failure leaves. And My CSV's actions
  with their request held: a publish, a save and a delete each show what they write when they write
  it, also while the page's own read of the CSV is still on its way.

The data is synthetic (D24, D60): the mock's cast (player-a …) and servers, its CSVs (public
landmarks), its sheet, made-up spots and spellings. Date is frozen at the mock's epoch (2030-03-14
12:00 UTC); My CSV's 2 s poll runs only when a case says so.

### Known limits

- **The sign-in and the widgets are stand-ins here.** The shell's sign-in (ui/shell's auth goldens)
  and the widgets (ui/widgets' cards and maps goldens) are pinned elsewhere; these tests pin what the
  pages ask of them and do with their answers.
- **The share links start with the page's own origin** (`window.location.origin`), not the
  site's `origin` (D60): a CSV's page is shared from wherever it was opened.
