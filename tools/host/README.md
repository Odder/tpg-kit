# @tpg-kit/tool-host

The Host tool: run a competition, from its setup and generators to the rounds, submissions, leaderboard and announcements.

Its package entry is its manifest, `src/tool.ts` ([D22](../../docs/decisions.md#d22-a-tools-package-entry-is-its-manifest-2026-11-12)):
every route, name, redirect, nav entry, status, flag, slot and Storage tab rule. `src/Host.tsx` renders every
mode from the path.

- `host`: Host → Setup, Generators, Round, Communications, Submissions, Leaderboard, Standings and Contexts (`/host/*`), every route for signed-in users only. `/host` and `/host/generate` redirect to Round. The flags `fairDraw`, `pairingFormats` and `botHook` (each off by default, with a note on what it gates). The slots: the context menu in the sub-nav (`src/HostContextMenu.tsx`) and the backup status line in the user chip (`src/BackupStatus.tsx`, which `tool.ts` imports eagerly, so it stays tiny). Storage tab rule `host` (order 60).

`apps/cellery`'s `src/site.test.ts` checks the manifest against recorded lists: its routes and
redirects, route names, nav, flags and Storage tab rules.

## The frame, Setup and Generators

`src/Host.tsx` is the frame and `src/HostContextMenu.tsx` the context menu (the section's sub-nav, D47).
Every `/host/*` route renders the frame, behind the shell's sign-in gate (`requiresAuth`: the shell wraps
each route in `RequireAuth`). The frame opens the host database, keeps the tab's context in `?ctx=`, picks
the mode from the path, shows the store's notices and the onboarding on a brand-new browser, and starts the
cloud backup, the bot sync and the alias backfill. Its leaderboard passes `HOST_SCORING`, the land check,
as the store's scoring calls do.

In `src/host/`: `SetupMode.tsx` with `ContextInfoCard.tsx` and `CompetitionCard.tsx`, `GeneratorsMode.tsx`
with `GeneratorPicker.tsx`, `NewContextWizard.tsx` and `HostOnboarding.tsx`. The `pairingFormats` flag
gates the Competition picker's three pairing formats at one choke point, CompetitionCard's
`isFormatActive(…, { pairingFormats })`; a context already playing one keeps it selectable.

The Rig is a private tool (D56), never in the public build: the Round page shows the site's `roundAction`
slot (below).

### Tests

- `frame.equivalence.test.tsx`: the frame, the gate, the context menu, Setup and Generators, the wizard
  and the onboarding against their recording (`frame.cases.test-utils.ts`: the gate signed out, in and out
  again; the onboarding's cloud backups, a restore, a file import; a new context through the wizard; the
  context menu; Setup's cards with `pairingFormats` off and on, and a tournament a context already plays
  with it off; the generator library, and a generator set up in miles; every `/host/*` page). Each case runs on the site cases' platform and
  mock site, the frame mounted in a router (`frame.mount.test-utils.tsx`); after each step: the URL, the
  title, the whole `<body>`, the form controls, every record of the host database, the requests and the
  console. The site's stand-ins are `frame.site.test-utils.ts`' (the sign-in, no alias map, three made-up
  countries), and the other host pages are placeholders (`frame.placeholders.test-utils.tsx`), so the
  frame's cases stay about the frame. The test also pins what the goldens show: the gate, the flag both
  ways (and a format already played kept), the library's steps, the menu's switch and the pages' titles.
  One case of its own, off the recording: the wizard opened again after a run that was left starts clean
  (that run's start time and cut aren't in the next one).
- `loading.test.tsx`: what the pages show while a request is on its way, when one fails, and after an
  action that asks a list again. The goldens can't say (over the mock a request answers in the page's
  first turn), so here the mock's network holds a route until the case lets it go, on the frame cases'
  platform and mount: the cloud backup card ("Loading backups…", after "Back up now" and after a delete
  with the list still out, a list that never answers, the list that couldn't be loaded and "Try again"),
  the onboarding's backups, Setup's TPG bot card and the Generators page's countries.
- `diagnostics.test.tsx`: the pages draw no Solid diagnostic and no error. The other suites can't say, for
  two reasons. Their flags and settings are plain stand-ins, so a read of one where nothing tracks it (a
  component's body, an effect's second half) touches no signal. And Solid's attribution engine, which
  finds a list that builds its rows again for the same records, an effect that writes what it reads and
  state relayed through an effect, is switched on by the dev server in a browser and never under vitest.
  So here the pages run over the shell's own flags, settings and platform (`startFlags`, `startSettings`,
  `installPlatform`), with the engine on as the dev server has it, on the frame cases' mount: Setup with
  `botHook` on and a game linked, Submissions on the bot's posts, Review asked for twice and stepped
  through, the Contexts page and the context menu while contexts change under them, then every page.
  The Round page and the map beside the pages are placeholders here, so for those a browser run is the
  witness.
- `frame.storage.test.ts`: the frame's and these pages' keys (`tpg_sidebar_host`, the cards'
  `tpg_collapse_host_*`), each under the same Storage tab rule on the recorded list and the site's.
- `stores/scoring-options.test.ts` also checks the frame's leaderboard passes `HOST_SCORING`.

## The round

In `src/host/`: the Round page's sidebar (`RoundMode.tsx`), the map beside the Generators, Round and
Submissions sidebars (`HostMap.tsx`), the round bar (`NextStepBar.tsx`) and its confirm
(`ConfirmDialog.tsx`), and Setup's Players & teams card (`PlayerRoster.tsx`); and the round's pieces other
pages show: `CsvImportModal.tsx` and `ScoreAsControl.tsx` (Submissions and Review), `KmlTrackerModal.tsx`,
`FormulaModal.tsx`, `EliminationsCard.tsx` and `PairingsCard.tsx` (Leaderboard) and `TokenInput.tsx` (the
template editor). What the round bar's board links read from the site is the site client's
(`siteApi().bot.siteUrl`, `siteApi().leaderboards.kmlUrl`); the map link takes the `analysisLinks` option
(`toolLinkOptions()`); Fair Draw's beacon is fetched through `siteFetch()`.

- **Fair Draw:** `fairOn()` (RoundMode's `fairAvailable`/`fairOn`) is the `fairDraw` flag's one choke
  point: the card, the Generate button's draw mode, the auto-fire and the verify links. With the flag off,
  a round's stored draw is kept as it was; the round generates by hand.
- **The Rig:** the Round page shows the site's round action (`installedRegistry().slots.roundAction`, D65)
  under `<Show when={RoundAction && isLocalhost()}>`, loaded lazily in its own `<Suspense>`, with `busy` (a
  draw is running) and `onApply` (apply, fly, look up the places). The private Rig (`private/tools/rig`)
  gives it, button and dialog both, so a public build has no Rig code and no Rig button.

### Tests

- `round.equivalence.test.tsx`: the Round page (generated, locked with the land check, unlocked, the next
  round, the Rig), the round bar's states and menu, Fair Draw with the flag off and on for a round that has
  a draw, Fair Draw drawn at its time (committed at the host's own algorithm and at an older one, v4), a
  Generate the host switched away from, a draw over land, and a lock with a round set up after it; Setup's
  roster (add, paste, a team, pings, lock, rebuild, clear), and the pieces on benches (the CSV import, the
  KML note, the token editor, the formula editor, "score as", the eliminations and matchups cards), against
  their recording (`round.cases.test-utils.ts`, mounted by `round.mount.test-utils.tsx`). The map, its
  layers and TargetCard are probes (`round.probes.test-utils.tsx`); the settings, the trackers sheet and the
  location identifier stand-ins (`round.site.test-utils.ts`). Each tab's mocked modules are made fresh
  (`resetMockedModules`): vitest keeps them, and a page made under the first tab's would stop updating. It
  reaches into vitest 4.0.16's internals, so it checks that version and that it reset some of each, rather
  than doing nothing on another vitest. The drand relays answer from the mock's network, asked through
  `siteFetch()` (mocked to it); the global fetch reaches nothing. A commitment at the host's own algorithm is
  compared with its fingerprint, algorithm and derived seed written by their names (the case's `own`), over
  a spot so small that the draw lands on one coordinate whatever the seed, and the case checks its targets
  are its own `runContract`'s; the v4 commitment draws the recording's targets. A draw over land reads the
  cases' made-up world (`round.osm.test-utils.ts`): the cases' three countries, which the real country map
  can't hold. The test also pins the land check at every lock, the bar's steps, the flag both ways, the map
  link's option, the Rig, the draws and the cases' records, every engine stamp on a locked round (an unlock
  takes it off), and the round action shown only on a local address (the same page played with
  `isLocalhost()` false shows no Rig button). The Rig there is `round.rig.test-utils.tsx`: a stand-in round
  action (the recorded Rig button) opening a placeholder modal, so `round-goldens.json` stays as recorded.
  Three cases of its own, off the recording: a generator's preview gone from the map once the host leaves
  Generators, a simulation that plays itself, and a draw that failed at its time (no relay asked and no
  contract built again as the page's clock goes on).
- `round.storage.test.ts`: these files' keys (the cards' `tpg_collapse_host_*`), each under the same
  Storage tab rule on the recorded list and the site's.

## The store

`src/stores/host.ts` is the host's vocabulary on the host database (`@tpg-kit/host-db`, through
`@tpg-kit/solid`'s `createHostDbStore`), with its stored shape and decisions from `@tpg-kit/browser/host`.
The *Host data* rules: every change is an edit addressed by id, applied to the newest record in one
transaction; decisions (lock, start the next round, delete, restore, create, import, duplicate, start a new
season) are commands; a tab owns only what's on screen (`?ctx=`, `tpg_host_tab` in sessionStorage,
`tpg_host_last_ctx`); and an edit whose target is gone is dropped with a notice.

A view reads the database's Solid store (the memos: `rounds`, `viewedRound`, `threadMessages`, `working`),
which shows an edit at Solid's next flush. An action reads the engine, which has the edit as soon as `edit`
returns: the store's own actions through their `…Now` readers, and code outside it (`stores/host-bot`, a
publish, a handler that has just edited, an effect's second half) through `hostNow`. So two actions in one
handler, or a loop over pasted names, each decide from what the one before left. Nothing in `hostNow` is
tracked: it's never what a page renders from.

What the store reads from the site: the servers registry, the client's Fair Draw contracts and short
links, and the site's origin (`@tpg-kit/shell/api`); the distance unit and the land check
(`@tpg-kit/shell/settings`); the flags. Every scoring call passes `HOST_SCORING`
(`src/stores/scoring-options.ts`), the shell's `isPointOnLand`: without it a formula that reads `isLand`
scores a point at sea as land.

Beside it, in `src/lib/`: `next-step.ts`, `next-season.ts`, `context-wizard.ts`, `context-to-standard.ts` and
`competition-export.ts`, and `bot/adapter.ts` (the bot's rows as the store's plan; `BOT_DECISION` is
`@tpg-kit/board`'s).

**A new season** (`startNewSeason`, asked by `src/host/new-season.tsx` from the Contexts page and the context
menu, once a round has been played) is a context of its own beside the old one, which nothing changes. It gets the
settings and the players, and what belongs to the old season stays there: its rounds, its board, its game on the bot,
a closed roster and a frozen seed order. A gauntlet's knocked-out players are back on the roster. The host picks
whether its rounds start at 1 or carry on the count (`firstRoundNumber`), and its name counts the season up
(`lib/next-season.ts`).

D63: an edit to a round's inputs names its round as unlocked, so one made before this tab heard that
another tab locked the round is dropped with the database's notice (`whileUnlocked`).

D50: a lock stamps the round with the engine that scored it (`HostRound.scoredBy`, through
`@tpg-kit/browser/host`'s `lockRoundIn`), and `unlockRound` clears it with the outcome. `liveCurrentRound`
stamps the round in play it scores for a live board the same way (it isn't stored). A board carries it as
each round's `engine`. A round locked before has none (unknown). The field joins the YAML and the backup
as part of the round, left out when unset. The recordings have no such field, so the cases take it off
what they write (`src/engine-stamps.test-utils.ts`: a stored context, a board's snapshot, a downloaded YAML,
and a backup's YAML with the hash of it, wherever that shows), keeping with each its round and whether it
was locked, and a locked round written without one; each golden test checks the stamps are this engine, on
locked rounds (a board's: or its live one), and that none is missing but on the rounds locked before rounds
named one (the backup fixtures' and the mock's seeded backup's). `stores/host-sync.solid.test.ts` pins the
lock, the unlock, a round locked before, and the round in play; `lib/backup/restore-stamp.test.ts` that a
cloud restore keeps the stamp.

## The bot store and the cloud backup

`src/stores/host-bot.ts` keeps the round on screen in step with the TPG bot, sends review decisions back,
links a context to a game, and starts, ends and reports rounds there, under the same Host data rules (a tab
polls what it shows, claims before the first await, never writes to a locked round). Beside it in
`src/lib/bot/`: `rounds.ts` (what the Host tool sends the bot about a round; the targets coming back from
the bot are `@tpg-kit/board`'s, re-exported), `plans.ts` (what starting, ending, finishing or posting
results would do) and `photos.ts` (bot photos, in this tab's memory only). `src/lib/backup/` is the cloud
backup: `blobs.ts` and `manifest.ts` (a context's manifest, its YAML the context-yaml export, every big
string a content-hashed blob), `scheduler.ts` (a tick every 15 minutes under a Web Lock, uploading what
changed, blobs first), `restore.ts` and `status.ts` (the signals of the user chip's status line).

Both talk to the site's Worker and bot through the site's client: `siteApi().bot`, `.backups` and
`.withAuth` (`@tpg-kit/shell/api`), the signed-in user from `@tpg-kit/shell/auth`; on the mock they
reach its fake bot and backup store.

### Tests

- The unit tests: `lib/*.test.ts`, `lib/bot/adapter.test.ts`, and `stores/host-sync.solid.test.ts`
  ([`host-sync.md`](../../docs/design/host-sync.md)'s scenarios against the real store, in several tabs,
  every field; and actions that follow an edit with no flush between: the Nicknames / Handles switch's
  rematch, the round in play asked for straight after an edit, a tab left with no context that opens the
  next one to arrive; a new season started while another tab edits the old one). `*.solid.test.ts` run in
  the host's `solid` project (`vitest.config.solid.ts`, listed in the root config): node, Solid's browser production build. The rest run in the package's project (jsdom).
- `stores/store.golden.test.ts`: the store against its recording (`store.cases.test-utils.ts`: create,
  import and duplicate a context, edits by id in two tabs, lock and start the next round, delete and
  restore, edits whose target is gone, the land check). Every record of the host database after every step,
  each tab's notices, the databases and both storages.
- `stores/host-contract.test.ts`: the store's own names as literals (`tpg_host_tab`,
  `tpg_host_last_ctx`, the `tpg-host` database and its `records` store, the channels `tpg-host` and
  `tpg_host_data`), beside `@tpg-kit/browser/host`'s contract test.
- `stores/host-land.test.ts` and `stores/scoring-options.test.ts`: the land check at the four scoring
  calls; `lib/competition-export.test.ts`: the Standings export's default unit.
- The store cases also hold two-tab races (a lock against a stale preview, deletes racing edits, imports
  in two tabs, a restore while the other tab edits, positions shifting under an edit) and D63's cases, a change
  to a round another tab has just locked: `store.golden.test.ts` pins each one's lines from its race step on
  (the change dropped whole, with a notice).
- `stores/announcement-options.test.ts`: what an announcement reads from the site (D60): the site's
  origin (else this page's), the settings' unit and the analysisLinks flag, at both of
  renderRoundAnnouncement's calls.
- The bot store's and the backup's unit tests: `stores/host-bot.solid.test.ts` (in the solid project),
  `lib/bot/plans.test.ts`, `lib/bot/rounds.test.ts`, `lib/backup/blobs.test.ts` and
  `lib/backup/manifest.test.ts`, with synthetic names and ids (D24).
- `lib/backup/backup.golden.test.ts` and `stores/bot.golden.test.ts`: the backup and the bot store
  against their recordings, on the mock (`src/site-cases.test-utils.ts`: the mock's fake Worker and bot,
  signed in as one of its cast). The backup's manifests and blobs byte for byte, its YAML round trips, a
  scheduled backup, ticks with nothing to upload, Back up now inside and after the Worker's rate limit,
  restores; the bot store linking a context, taking the bot's open round and its posts, a round planned and
  started on the bot, and posts synced in. After each step, every record, request and what the mock holds.

## Submissions, Review and the bot cards

In `src/host/`: `SubmissionsMode.tsx` (the Submissions page's sidebar) with `SubmissionRoster.tsx`,
`BotRoundSource.tsx` and `review-request.ts` (the round bar's Review button asks it, the page opens
Review); `ReviewModal.tsx` (Review) with `ReviewStreetViewCone.tsx` and `ReviewStreetViewPanorama.tsx`;
and Setup's `BotGameCard.tsx`.

- **The paste:** a Discord thread (in parts, deduped by fingerprint) or rows from a spreadsheet (the
  column check is `CsvImportModal`), parsed by `@tpg-kit/import`; the import note; who has submitted and
  who is missing (copied as @mentions, opted-out players left out); the list's filters, chips and Remove.
- **Review:** the decisions (approve, exclude, verify a pair at a time, re-open; on the bot: verify,
  reject or ask to edit with a reason the player sees, not a submission, reopen), the entries' edits
  (a coordinate corrected, reassigned, added, removed), the formula's review marks and amounts,
  immunity in a gauntlet, and "score as" (`ScoreAsControl`, and the map's Score as here). Every change
  goes through the store's edits (`updateThreadMessage`, the bot store's decisions).
- **Review's map** has the other maps' Layers panel: the dataset (the area the map behind shows), the targets,
  the distance lines and the Street View cone, each offered when there is one to show. All but the dataset are on
  until the host says otherwise; the picks stay in localStorage `tpg_host_review_layers`, under the `host` rule.
- **Where a submission is:** under its coordinate, Review names the dataset's shape it's in ("in California": a
  custom GeoJSON's feature, or a country), by the same shapes and names as the Generators page. Outside them all, or
  with no shapes to go by (the whole world, water), it says nothing.
- **Street View** has two modes, decided by the site's Google Maps key (`platform.googleMapsKey`, which
  the shell installs into `@tpg-kit/browser`). Without one, the keyless embed (an iframe from
  `maps.google.com`), which the map's cone re-aims by its URL. With one, the interactive panorama (the
  Maps script), whose heading and place drive the cone. Cellery sets no key. Both are requests to Google a
  host makes on purpose, by opening Review with Street View shown, as are the links Review opens (Maps,
  Street View, Earth, PeakFinder): ui/shell's README lists them with what else leaves a mock site.
  Whether the pane is shown stays in localStorage `tpg_host_review_sv`, under the Storage tab's `host`
  rule.
- **The `botHook` flag** gates the bot cards at two choke points: Setup shows `BotGameCard` only with it
  on, and the Submissions page takes a linked context's posts from the bot (`onBot()`: `BotRoundSource`,
  no paste box) only with it on; off, a linked context pastes its thread.
- The site's bot is `siteApi().bot`.

### Tests

- `submissions.equivalence.test.tsx`: the pages against their recording (`submissions.cases.test-utils.ts`:
  a thread pasted in two parts and a table; the roster and who is missing; Review's decisions, links and
  keys; the entries' edits, marks, bonuses and immunity; score as from the map and the control; the map's
  layers switched and kept, and the shape a coordinate is in; Street View without a key and with one; the
  bot cards with `botHook` off and on; Review on the bot; an excluded submission approved after all, Review
  with `botHook` off since the bot brought the posts (no photo fetched), and Review's guards on a bot post with the second of two coordinates moved), on the frame cases'
  platform, site and mount (`frame.cases.test-utils.ts`' `playFrame`). After each step, what the frame cases
  write, and what Review's map was asked (`review-map.test-utils.tsx`, a probe over ui/map's recording
  MapLibre fake: what each step changed of what the map shows), the links opened, what was copied, what the
  panorama asked of the Google Maps API (`fake-google-maps.test-utils.ts`, installed as `window.google`, so
  nothing is fetched from Google) and any off-site request. The Round sidebar, the round bar, the map, the
  roster card and the live board's button are the frame cases' placeholders. The test also pins what the
  goldens show: the paste's notes, Review's records, both Street View modes, nothing off-site, the flag both
  ways, and with a game linked the server Context & rules shows from the bot (`ContextInfoCard`'s
  `serverLabel`). Two cases of its own, off the recording: a coordinate corrected with Enter in a field
  that has the focus, which it then loses in the same turn (one correction, not two), and Review asked
  for while it's open (it stays on the submission it shows).
- `submissions.storage.test.ts`: `tpg_host_review_sv`, `tpg_host_review_layers` and the cards'
  `tpg_collapse_host_*`, each under the same Storage tab rule on the recorded list and the site's.
- The mock's bot takes Review's decisions (`packages/client`): `submission.verify`, `.reject`, `.ignore`,
  `.reopen`, `.request_edit`, `.accept_edit`, `.dismiss_edit` and `entry.correct`.

## Communications, the announcement and export editors

In `src/host/`: `CommunicationsMode.tsx` (the Communications page), `AnnouncementModal.tsx` (the
announcement editor) with `TemplateEditor.tsx` (the editor engine it shares with the export format editor,
over `TokenInput`), `DiscordPreview.tsx` (a message as Discord draws it, also inside the round's
confirmations) and `ExportFormatModal.tsx` (the export format editor, which the Leaderboard page opens).

- **The vocabularies** are `@tpg-kit/format`'s registries: the announcement tokens (`MESSAGE_VARIABLES`,
  `TARGET_VARIABLES`) and the export's (`exportVariables`). A token whose entry names a flag is offered in
  the palette only while the flag is on (`{verify}`, `fairDraw`), but a message that already has it keeps
  rendering it (CLAUDE.md, *Feature flags*).
- **What a message reads from the site (D60):** the format package takes as options the settings'
  distance unit, the site its links start with (the site's origin, else the page's) and where a map link
  opens (`analysisLinks`). The store renders every message with `announcementOptions()` (exported at the
  end of `stores/host.ts`), and the editor's preview passes the same. The export editor's preview passes
  the unit (`defaultExportContext({ unit: distanceUnit() })`).
- **Through the TPG bot** (the `botHook` flag and a linked context, `linked()`): the round bar sends the
  start, end and results posts; this page posts other messages, sends reminders (pinging who the bot
  can reach) and fixes a post, each after a confirmation. Off, a linked context copies its messages.
- The links in a message, as the preview draws them, open their real hosts when clicked (ui/shell's
  README, the off-site list).

### Tests

- `communications.equivalence.test.tsx`: the pages against their recording
  (`communications.cases.test-utils.ts`: the messages as samples and real, copied, the round's end, a new
  one from each template, deleted; a message too long for one post; a past round; the editor's name,
  Discord's markdown, toolbar, chip formats, line editors, round end, reset and delete; `{verify}` with
  `fairDraw` off and on; `analysisLinks` on and distances in miles; the bot with `botHook` off and on; the
  export format editor on a bench, `communications.mount.test-utils.tsx`), on the frame cases' platform,
  site and mount. After each step, what the frame cases write, and what was copied, what `window.confirm`
  asked, what the mock's bot was sent and any off-site request. The clock (`new Date()` too) and the
  default locale of dates, times and numbers are pinned, so the preview's times don't follow the machine.
  The settings' unit is the case's (`communications.site.test-utils.ts`). The site's origin is
  `https://tpg.odder.dev`, as in the recording; one test plays a case on another origin and holds the
  links to it (D60), and the palette's `{maplink}` hint, which names that address. The export editor
  previews `@tpg-kit/format`'s synthetic sample rows (D24), which the test pins.
- The mock's bot takes what this page sends (`packages/client`): `round.announce`, `round.remind` and
  `round.edit_post`.

## The Leaderboard, Standings and Contexts pages, publishing and the cloud backup card

In `src/host/`: `LeaderboardMode.tsx` (the Leaderboard page), `LeaderboardDriftBar.tsx` (the bar the frame
shows when the published board is out of date), `LiveBoardUpdateButton.tsx`, `PublishModal.tsx` (the
Publish dialog), `ScoreboardMode.tsx` and `standings-views.tsx` (the Standings page),
`ConfigurationsMode.tsx` (the Contexts page), `CloudBackupCard.tsx` and `RestoreDiffDialog.tsx`. In
`src/lib/leaderboard/`, the modules behind them: `republish.ts` (the quick update), `live-setup.ts` (the
live round's key) and `target-locations.ts`. `src/BackupStatus.tsx` is the user chip's backup status line,
the host's `userMenu.status` slot.

- **What a board bakes** is an allow-list: the snapshot's arguments, the frozen copy taken before the
  first await, the board's own settings read from the server first (so an update never makes a private
  board public), the players' names and no Discord id (`@tpg-kit/board`'s public ids), and the scoring
  engine a new board names (D48), from `@tpg-kit/board`.
- **The site's boards and bot** are the site client's (`siteApi().leaderboards`, `.bot`, `.backups`,
  `.withAuth`).
- **Links into other tools (D45's amendment):** the board's address and the Games page go through `link()`
  (`boards:board`, `games:overview`); a site without them shows the words without a link.
- **The scheduled backup includes this tab's own edits (D64):** its change check reads the revision as
  saved (`committedRevisions()`, the index record's, at the end of `stores/host.ts`), not this tab's view,
  whose revision doesn't move when the tab saves its own edit.

### Tests

- `publishing.equivalence.test.tsx`: the pages against their recording (`publishing.cases.test-utils.ts`:
  a round's results, the formula and export editors, the exports, the board's pages, colour and 5K
  distance; a board published from the dialog, updated (the live board's button, the drift bar), listed on
  the Games page, renamed (a taken URL, then a free one), finished and unpublished; an existing board's own
  settings, a board gone, a URL another host has; a game on the TPG bot: its server's board, the live round
  on, off, on and finished; a server the site doesn't know; the standings (standard, gauntlet) and their
  exports; the contexts renamed, switched, duplicated, exported, imported, a round viewed, deleted, a new
  season with its rounds carried on and one from round 1, the wizard; the cloud backup card: Back up now, a
  restore with its diff, undone, a backup deleted), on the frame cases' platform, site and mount. After each step, what the frame cases write, and what was copied,
  asked, said and downloaded, the mock bot's actions and keys, and each board the mock's Worker stores (its
  meta, its snapshot as JSON with the seed pool by its hash, its live setup). The clock, the locale and a
  board salt's random bytes are pinned. Two checks beyond the recording: the engine each new board names
  (D48), and the links on a site without the boards and the Games page. And three cases of its own, off
  the recording: the Publish dialog's form kept as the host entered it while the competition's name and
  the board's pointer change under it, a publish that finishes while the dialog is closed (its panel is
  there on opening, and gone after Done), and the Games row's button back at once after a listing change,
  with the board's state still on its way.
- `stores/bot.golden.test.ts`: its second case publishes a board on the bot: the live round on, the board
  updated as rounds start and finish, the key renewed by the sync, revoked on the bot (a fresh tab switches
  the live round off), on again, and stopped as the host lets go of the game.
- `lib/leaderboard/live-setup.test.ts` and `republish.test.ts`: the two modules, with the bot and the
  boards faked.
- `lib/backup/d64.test.ts`: D64: this tab's own rename goes up at the next tick, even one still queued
  when the change check reads (it saves this tab's edits first), and what ends a skip (Back up now, another
  tab's write, a command, a reload) still does; `backup.golden.test.ts`'s case pins those four against the
  recording.
- `BackupStatus.test.tsx`: the status line's words and colours.
