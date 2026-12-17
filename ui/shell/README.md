# @tpg-kit/shell

The app frame that tools plug into ([architecture.md § The tool contract](../../docs/architecture.md#the-tool-contract)
and [§ The site contract](../../docs/architecture.md#the-site-contract)), and the one ui package that
owns state ([D47](../../docs/decisions.md)): the contract, the site install, the flags, the platform
and the Storage tab's rules; the Discord sign-in, its token refresh and the site's API client; the
settings, alias map, tracker and player-source stores, and the built Services and MapSettings; the
frame (the nav, the user chip, the sign-in gate, the mock login, the shell's own routes, `link()` and
the base styles); and the Settings modal and its Storage tab.

`ui/shell` is the top of the ui order (solid → ui → map → widgets → shell). It may import every
package and the lower ui packages, never a tool or an app.

## Entry points

One per area (D47). A tool imports a store from its entry.

| Entry | Holds |
|---|---|
| `.` | `defineTool`, `defineSite`, the registry, `ShellApp`, the site install, the Storage tab's rules, the contract's types; `boundariesUrlFor` (the boundaries dataset's URL in a site's data folder, [the platform](#the-platform-srcplatformts)); the frame's exports: `RequireAuth`, `AuthGate`, `MockLoginForm`, `usePageShare`, `pageShareHandler`, `link`, `toolPath`, `toolLinkOptions` ([the frame](#the-frame-srcframe), [links](#links-srclinkts)); `SettingsModal`, `StorageTab` ([the Settings modal](#the-settings-modal-and-its-storage-tab-srcsettings-modal)) |
| `./flags` | `FLAGS`, `flagEnabled`, `setFlagOverride`, `flagSnapshot`, `parseFlagOverrides`, and the `FlagRegistry` / `FlagName` types |
| `./auth` | the Discord sign-in: the `AuthState` type; the signals `authState`, `currentUser`, `accessToken`, `authError`, `userGuilds`, `needsGuildReconnect`, `guildsFetchedAt`, `guildsRefreshing`; `isAuthenticated`, `hasGuildData`, `userGuildIds`, `isInServer`, `memberServerLabel`, `myTpgServers`, `consumeReturnTo`, `refreshGuilds`, `ensureGuilds`, `mockLogin`, `login`, `handleCallback`, `logout`, `ensureFreshToken`, `refreshAccessToken` |
| `./api` | `siteApi()`: the site's one `@tpg-kit/client` (the Worker's or the mock's), which the widgets' `Services.api` is; `siteFetch()`: the site's fetch for an upstream the client doesn't cover (the drand relays, the trackers sheet and its maps), the global `fetch` on the Worker and the mock's network on a mock site; and, for a store that reads them outside a component (the host's), `siteServers()` (the site's servers registry, as Services.servers) and `siteOrigin()` (`site.origin`, the main entry's value, kept beside the client so the entry loads none of the frame) |
| `./settings` | the user's settings: the types (`DistanceUnit`, `DateFormat`, `PrecisionMode`, `ComputeBackend`, `GeocodingSource`, `PlayerSource`, `MapTheme`, `Settings`), `defaultMapTheme`, `settings`, `setSettings`, the eight getters, `mapTheme`, `setMapTheme`, `resetMapTheme`, `formatDistance`, `convertDistance`, `kmFromDisplay`, `getDistanceUnitLabel`, `getSmallDistanceUnit`, `formatDate`, `intervalPresets`, `ringPresets`, `isPointOnLand`, `filterLandOnly`; `distanceFormat` (D45's one addition); and `useTpgUnit` and `displayFromKm` (D87) |
| `./aliases` | the Discord alias map: `aliasIndex`, `aliasMapReady`, `ensureAliasMap`, `clearAliasMap`, `resolveHandle`, `myAliases`, `aliasesFor`, `allNamesFor` |
| `./tracker` | the imported tracker dataset: its 45 exports (the signals, the scope, the selection, the facets, the import and its cancel, the daily auto-update, the alias edits, the search) |
| `./sources` | the players facade (`fetchPlayers`, `fetchSubmissions`, `fetchPlayerData`, `findPlayerByName`, `getPlayerById`, `clearAllUserCache`, `fetchUserList`, `fetchUserPoints`, the fuzzy search it re-exported, `User`), the tracker as a source (`trackerPlayerPoints`, `isTrackerId`, `listTrackerPlayers`, `loadTrackerPlayerPoints`, `trackerIdToName`), a dataset's points (`loadDatasetPoints`, `loadDatasetPointsWithRounds`) and tracker link (`linkedPoints`, `linkedRounds`, `trackerNewerThan`, `syncSavedDataset`), `loadEditorFilePoints`, and the two upload helpers `saveToStorage`, `loadFromStorage` (`@tpg-kit/browser/datasets`') |
| `./photos` | `photoDecoder()`: the site's photo decode, `openPhoto`'s `decode` argument, over the site's decode Worker (D41, D60; [the platform](#the-platform-srcplatformts)) |
| `./env` | `isLocalhost()` |
| `./markdown` | `renderMathMarkdown(md)` (marked, katex and dompurify, loaded on demand) |
| `./tailwind` | `navColorClasses(color)`, `navSafelist(sections)`, `navSourceInline(sections)`, `DEFAULT_NAV_COLOR`: the classes the nav builds from a section's colour, and the `@source inline(…)` line that names them in the site's stylesheet. Imports nothing |
| `./base.css` | the site's base styles, which the site's Tailwind processes |
| `./gallery` | the frame's gallery entries (`gallery: GalleryEntry[]`), which [`tools/gallery`](../../tools/gallery/README.md) renders on its mock-backed site, and the demo nav that site installs (`DEMO_NAV`, `DEMO_TOOLS`: synthetic sections and placeholder pages, which the Nav and UserChip entries show). `.` never loads it; `src/gallery.test.ts` checks every component has one, Nav, UserChip, AuthCallback, ShortRedirect and StorageNotice too |

## The contract (`src/types.ts`)

Everything added since the skeleton is optional, so a manifest or a site written against it still
compiles and behaves as it did (D47).

**A tool's route** may add:

| Field | What |
|---|---|
| `nav` | `{ label, badge?, classic? }`: the route is listed in the nav under its tool's section. When none of a tool's routes has one, the tool is listed once, at its first route, under its title (the skeleton's behaviour). A `beta` tool's pages get the badge "Beta" unless they give their own |
| `requiresAuth` | only for signed-in users (RequireAuth wraps it; the nav hides it when signed out). The tool's `requiresAuth` covers every route |
| `standalone` | a full-bleed page: no nav, the status-bar inset at the root, no tracker start-up (the public board, `/verify`) |
| `name` | the route's name for `link('<tool>:<name>')`, unique within its tool |

**A manifest** may add:

| Field | What |
|---|---|
| `slots.subNav` | a lazily loaded component, at the right of the desktop sub-nav while the tool's section is active (the host's context menu). At most one per section |
| `slots.userMenu` | `{ status?, links? }`: a line under the user's name (the host's cloud-backup status; its module must stay free of the tool's stores) and links above "Sign out" (csv's "My CSV") |
| `slots.shareFallback` | a lazily loaded component with `{ isOpen, onClose }`, opened by the nav's Share button on a page that hasn't taken it over (proximity's ShareModal). At most one per site |
| `slots.roundAction` | a lazily loaded component with `{ busy, onApply }` (`RoundActionProps`), which the host's Round page shows beside Generate on localhost only; `onApply(targets)` puts a target set into the round as a draw would. At most one per site. The private Rig gives it (D56, [D65](../../docs/decisions.md)); a public build has none, so the Round page shows nothing there |
| `flags` | `FlagDefinition[]`: `{ id, default, note }`, the note being the handover note (what it gates, why it's off, what turning it on brings back) |
| `storage` | the tool's Storage tab rules (`@tpg-kit/browser/storage`'s `StorageRule` plus a numeric `order`) |
| `start()` | run once at start-up, before the first render, on every page. A failure is logged with the tool's id, not thrown |
| `icon` | deprecated: the nav's icons are per section now |

**A nav section** may add `color` (a tokens colour name such as `accent-blue`), `icon` (an SVG path for
the mobile nav), `defaultPath` (where the section's link lands; a route) and `classicTitle` (the
tooltip of its "Classic" menu).

**The site** may add:

| Field | What |
|---|---|
| `backend` | `{ kind: 'worker', url, discordClientId, officialBase?, sheetsBase?, challongeBase? }` or `{ kind: 'mock' }` (the default; [the sign-in](#the-sign-in-srcauth)). The OAuth client id is a public id (D18) and lives only in the site's config |
| `bot` | `{ url }`, the TPG bot's API |
| `servers` | the community Discord servers: `@tpg-kit/base`'s `TpgServer` (`{ id, label, name?, aliases }`; `SiteServer` is the same type), which its `createServerRegistry` takes. The sign-in's `isInServer`, `memberServerLabel` and `myTpgServers` and the client's server labels read them. A mock site lists the mock's (`MOCK_SERVERS`) |
| `dev` | a development build (the site passes `import.meta.env.DEV`): `window.__tpgMap` is set |
| `logo`, `shortName` | the nav's logo, and the short name where the full one doesn't fit |
| `auth.home` | where the sign-in lands when it has no page to return to (a route) |
| `tracker.defaultSheetUrl` | the trackers sheet the import reads until the user picks another |
| `origin` | where the site is published, an http(s) origin (no path, no "/" at the end; D60): the links it writes for other people (announcements, index.html's canonical and Open Graph tags). `siteOrigin()` gives it. The CSV pages' share links and Fair Draw's verify link don't: My CSV and a community CSV's page start theirs with the browser's origin (`window.location.origin`) (tools/csv's README, *Known limits*), and so does the client's `fairdraw.verifyUrl` for the `/verify` link (`packages/client/src/fairdraw.ts`) (packages/client's README; D39) |
| `shortLinks.origin` | where the short links (`/s/CODE`) live, an origin; default the site's `origin` (`shortLinkOrigin()`) |
| `contact` | who to tell about a problem with something people shared, as the words that end a sentence ("See a problem with this CSV? Hit up …."): a channel or a team, never one person's handle (D61). Without it, the line isn't shown |
| `platform` | what only the site can supply to the slots (below) |

## The registry (`src/registry.ts`)

`createRegistry(tools)` and `createSiteRegistry(site)` give the routes (each with its `requiresAuth`,
`standalone`, `name` and its tool's `flag`), the redirects and the nav entries (each with its `label`,
`classic` flag, `badge` and `routeName`). For a site they also give every declared flag (the shell's
first), the tools' storage rules, the slots and the start hooks. They throw one `RegistryError` naming
every problem at once. Beyond the skeleton's checks (D47):

- **The shell's own paths:** no route or redirect may take the paths of `/auth/callback` or `/s/:code`,
  which it would with an overlapping shape whose score is at least theirs (`/s/new` and `/:lang/about`
  do; `/:section/:page` scores lower and never takes them).
- **Equal-score overlaps:** two different patterns that match one path with the same router score
  (`@solidjs/router` 0.15's `scoreRoute`: 3 per static segment, 2 per parameter, plus the number of
  segments, minus one for a splat) would resolve by declaration order, so they're refused; `/a/:x` and
  `/:y/b` both match `/a/b`. Overlaps of different scores are fine (`/games/mine` beats `/games/:id`).
  An optional parameter counts as both its paths, and a splat may take nothing.
- **Flags:** each declaration well formed (an id of letters and digits, a boolean default, a note); each
  id declared once (the shell's included); a tool's `flag` names a declared one.
- **Route names:** lower-case letters, digits and dashes; unique within a tool.
- **Nav entries:** a well-formed `nav`, and only on a tool with a section.
- **Slots:** only `subNav`, `userMenu`, `shareFallback` and `roundAction`, each the right shape; a `subNav`
  needs a section, with at most one per section; at most one `shareFallback` and one `roundAction` in a
  site; a `userMenu` link has a label and lands on a route.
- **Storage rules:** each well formed (an id, a label, a description, `reclaimable`, `test`, a finite
  `order`), each id once among the shell's, the tools' and the Storage tab's own `other`.
- **`start`** is a function.
- **The site's fields:** a section's `defaultPath` and `auth.home` are routes, the backend is well
  formed (a worker needs an absolute http(s) `url` and a `discordClientId`), `origin` and
  `shortLinks.origin` are http(s) origins (`new URL(x).origin === x`), and `platform.dataUrl` is
  absolute and ends in "/".

Redirects keep the query string and the hash, all of them (D47).

## The site install (`src/site.ts`)

`installSite(site)` runs once, at start, before the first render. `ShellApp` calls it. It checks the
manifests (a broken one throws and installs nothing), then starts the stores, in order:

1. the flags, over every declaration (the URL's `?flags=` first, then the stored overrides);
2. the platform (below);
3. the sign-in ([below](#the-sign-in-srcauth)): the site's API client, then the session's restore,
   its refresh timer, the `storage` listener and the background guild check. The stores start before
   any tool's, and nothing in the flags' or the platform's start reads the session;
4. the other stores' start ([below](#the-stores)), in this order: the alias map from its cache, the
   stored settings, the tracker's stored sheet and selections. After the sign-in, so no store sees the
   session's restore as a change;
5. each tool's `start()`, in the site's tool order.

Installing the same site again does nothing; another site throws. `installedSite()` and
`installedRegistry()` give them back (and throw before the install), `siteOrigin()` and
`shortLinkOrigin()` the site's origins (or null; D60), and `siteStorageRules()` gives the
Storage tab its rules. ShellApp calls `installSite` in its body, before the first render, with no
owner (`runWithOwner(null, …)`): the install is the page's and outlives the component, and each start
writes its store's first values, which Solid lets nothing under an owner do. They are flushed
(`flush()`) before what reads them next: the flags and the session by their own start (the platform
and the stores start after them), the other three stores once together, at the end of
`startStores` (no start reads another store's signals: what a store asks of itself, it asks
plainly). So a tool's `start()` and the first render read those values, and nothing sees the
start-up as a change. A test that calls `installSite` or a start function itself calls it outside any
owner too.

**Once the frame is on screen** (its `onSettled`), on a
first page that isn't `standalone` (the matched route's `info`), ShellApp runs `startPage()`
(`src/start-stores.ts`): the tracker dataset's load and then the daily background import
(`initTracker().then(maybeAutoUpdateTracker)`), and the copy of the old editor's files when the browser
is idle (`requestIdleCallback`, else 1.5 s later). A standalone first page skips it for the visit.

## The sign-in (`src/auth/`)

`src/auth/community-auth.ts` is the sign-in, module-level (D47), with its flow, keys, lock, backoff
and texts:

- `localStorage` `tpg_community_session` (the session's JSON); `sessionStorage` `tpg_pkce_verifier`,
  `tpg_pkce_state` and `tpg_auth_return_to`; signing out also removes `tpg_alias_map`;
- the sign-in: PKCE S256 (a 32-byte verifier, a 16-byte state), the `identify guilds` scope, the
  `redirect_uri` `<origin>/auth/callback`, `location.assign` to Discord's authorize page;
  `handleCallback(code, state)` exchanges the code, reads `/users/@me` and, non-fatally, the guilds.
  A page at exactly `/auth/callback` calls it. It answers with how it ended (`CallbackOutcome`:
  `signed-in`; `denied`, a 4xx from Discord for the code or the profile; `state-mismatch`;
  `failed`, anything else), and the page goes on by that answer, not by `authState()`, which shows a
  sign-in a flush later and later still while something on screen holds it;
- `accessToken()` is followed like a signal and answers with the token as it is now. Solid holds a
  write back while a request on screen that reads it asks again ("held", below), and a held sign-out
  must not go on handing the dropped token to whoever sends it. `isAuthenticatedNow()` (the file's,
  not the entry's) is the plain "signed in or not" for the shell's own calls, as `computeBackendNow`
  is the settings';
- the renewal: due 10 minutes before expiry; one at a time across tabs under the Web Lock
  `tpg-auth-refresh` (bare without `navigator.locks`); the session re-read under the lock (a renewal
  made elsewhere is adopted) and again before writing (a session signed out meanwhile never comes
  back); a 400 `invalid_grant` signs out, anything else (a rate limit, a 5xx, a network error, bad
  JSON, no token) retries on a backoff from 60 s doubling to 30 minutes, reset by a success and by
  signing out; the proactive timer; the `storage` event keeping tabs in step;
- the guilds: a six-hour TTL, `ensureGuilds` and `refreshGuilds` (deduped).

**Where its inputs come from.** `startAuth` gets them at the site install (`src/auth/start.ts`,
`startSiteAuth(site)`):

- the Discord client id: `site.backend.discordClientId` (a public id, D18; the literal lives only in the
  site's config; tests use `test-client-id`);
- the servers: `createServerRegistry(site.servers)` from `@tpg-kit/base`;
- the renewal's request: the site client's `api.auth.refresh(refreshToken, AbortSignal.timeout(15_000))`;
- the mock: the site's `backend` being `{ kind: 'mock' }` (or none).

**The site's API client** (`src/api/`, the `./api` entry's `siteApi()`): one per site, built at the
install, with the session bound late (the client asks `ensureFreshToken` for a token at each call and
calls `refreshAccessToken` after a 401; the session reads the client when it renews), so neither needs
the other to be built. `Services.api` is this same object. Beside it the install keeps three things, one
per site: the servers registry `createServerRegistry(site.servers)`
that the sign-in reads, which `Services.servers` is (`siteServers()`, `src/api/site-api.ts`, not an
entry), the official TPG API as the
tracker import reads it (`siteOfficialApi()`, likewise: `@tpg-kit/import`'s `OfficialApi`, the client's passthrough
base, `backend.officialBase` or the Worker's `/official`, with the global `fetch` looked up at each call;
on the mock, the fake Worker's `/official` on the mock's fetch), and the site's fetch (`siteFetch()`, the
`./api` entry's) for an upstream a page asks beside the client, such as the drand relays the Fair Draw
verifier asks and the trackers sheet and its maps the tracker import reads: on the Worker
the global `fetch` looked up at each call, on a mock site the mock backend's network (its fake Worker,
relays, Google Sheets and My Maps; a URL nobody there owns fails as a browser's fetch does), so a page on a
mock site never reaches the real network through it. On a mock site the install tells the mock the site's
trackers sheet (`site.tracker.defaultSheetUrl`), and the mock serves its own trackers sheet at that
sheet's CSV export, the URL the tracker asks on either backend.

- On the Worker: `createApiClient({ baseUrl: site.backend.url, getToken, refresh, officialBase?,
  sheetsBase?, challongeBase?, botUrl: site.bot?.url, gamesCache, storage, serverLabel })`, where
  `gamesCache` is `@tpg-kit/browser/caches` (IndexedDB), `storage` is `localStorage` looked up at
  each use (inside the client's own try), and `serverLabel` the registry's.
- On the mock (D40): the same client over the mock backend's fake network (`createMockApi({ origin,
  realTime: true, … }).control.fetch`), with `kind: 'mock'` and the same session, so **the real session
  code runs against the mock**, renewals included (POST /auth/refresh on the fake Worker, whose fake
  Discord renews the token). Like `createMockApi`'s own client it has no Games cache and keeps the
  games directory in memory. Its URLs are the mock's own defaults (`MOCK_URLS`), passed to it.

**The mock session** (D47, `src/auth/mock-discord.ts`). Only the browser's own calls to Discord are the
mock's:

- `mockLogin(user)` (for the mock login form) signs in with
  `control.signIn`: as the account the mock's world has for `user.discord_id` (the cast, or one
  registered earlier on the page), else as a new account under their name (their id if it's a free one
  of the mock's seven synthetic ids, else the next free one; with all seven taken it throws). The
  session is then kept as a Discord sign-in keeps it: the guilds, the refresh token, a 604800 s expiry,
  the proactive timer;
- `/users/@me/guilds` is the servers the token's user is in, in the mock's world: a missing scope for a
  token it doesn't know or a user without the `guilds` scope, a failure to retry while Discord can't
  list servers (`control.discord({ guilds: 'unavailable' })`);
- there's no Discord to go to: `login()` and `handleCallback()` fail (after the state checks) with
  "Disabled while the mock backend is active — use mock login", the sign-in gate's words there;
- the mock's world lives in the page, so a persisted session is signed in again there at start if its
  user is in the mock's cast, and dropped (signed out) otherwise.

The mock is its own entry (D39), which the shell loads on demand (`import()`, on a mock site only), so
a site on the Worker never loads it. Its chunk (about 83 kB) is still built into a Worker site's `dist/`,
because the shell decides which backend at run time; it is never fetched there ([known limits](#known-limits)).
Until it has loaded, the session is signed out, the client's
requests wait for it, and so do `ensureFreshToken`, `refreshAccessToken` and a `mockLogin`. If it can't
load, that's logged ("[shell] the mock backend failed to load:") and the session stays signed out.
`siteMockBackend()` (`src/api/site-api.ts`, not an entry) gives the shell's own mock surfaces the loaded
mock: nothing in the shell may import `@tpg-kit/client/mock` statically.

## The stores

The site's stores, module-level (D47), each with its keys, its stored format, its migrations and its
reactivity. Each store's start-up is a start function the site install runs (`src/start-stores.ts`,
after the sign-in, in a fixed order); until then a store reads as a fresh page's would (the defaults,
no alias map, the tracker empty), so a memo created before the install sees the start as a change.

**A write shows at Solid's next flush** ([docs/solid.md](../../docs/solid.md)), a microtask after the
call: `setSettings(…)`, `setFlagOverride(…)`, `toggleServer(…)`, `mockLogin(…)` and `logout()` return
before `settings()`, `flagEnabled(…)` or `isAuthenticated()` show what they did. A caller that needs
the new value has it in hand (it just passed it), and a test flushes before it reads. Inside the
stores nothing reads back what it wrote:

- a change made from the value before it (a flag's override, the map theme, a tracker selection, an
  alias group) is made in the setter's own updater, which has every write so far, so two changes in one
  tick both count. `setSettings` takes a function for the same reason;
- what a store's own functions ask about themselves is kept plainly beside the signal (`@tpg-kit/solid`'s `cell`:
  the signal for what renders it, the same value for the store): the session's state and servers
  (`ensureGuilds`, the refresh), the tracker's sheet, rows and games (`loadFacets`, `startImport`), and
  whether a load or an import is running, and `ensureAliasMap`'s two questions (is anyone signed in:
  the sign-in's `isAuthenticatedNow()`; is a map loaded). Those functions are called from effects and
  straight after a write, where a signal is a flush behind and Solid warns about reading it, and a
  signal is further behind still while something on screen holds the write;
- `startImport` selects from the rows and the games it has just loaded, not from the signals it has
  just set.

- **The settings** (`src/settings/settings.ts`): `localStorage` `tpg_settings` (the JSON of the whole
  object) and `tpg_force_wasm_off_delusional` (the one-time switch off the Delusional backend). The
  migrations: a unit saved as `distanceUnit` becomes `pickedUnit`, but for km, which was saved for everyone
  (D87); an unknown player source becomes `tracker`, any geocoding source but
  `delusional` becomes `openstreetmap`, the theme is the defaults under what's stored. `startSettings()`
  loads them. The four distance functions and `getSmallDistanceUnit` are `@tpg-kit/base`'s formatters,
  called with `distanceFormat()`: the unit to show and the settings' precision (an unknown one reads as
  smart). The unit is `distanceUnit()`: the user's pick, else the unit of the TPG the page is about, else km.
  A page about one TPG calls `useTpgUnit(() => itsUnit)` once it has loaded, and everything on the page
  follows, the map's menu and the widgets too, until the page is left. The geocoder's ready flag and the land check's version are
  `@tpg-kit/geocoder`'s Readables, read through `fromReadable` (made once, at the module's top, outside
  any owner), so `isPointOnLand` re-runs when the map or the coastline arrives. `MapTheme`
  is `@tpg-kit/map`'s type, and `defaultMapTheme`'s theme colours are the tokens' (the same strings, D47).
- **The alias map** (`src/aliases/aliases.ts`): `localStorage` `tpg_alias_map`. `startAliases()` warms
  the index from the cache. The map comes from the site's client, `siteApi().community.getAliases(token)`,
  with the token from `./auth`, at most every 12 hours; the index is `@tpg-kit/tracker`'s alias index.
  Signing out drops the cache by key (the sign-in's); the index in memory stays until `clearAliasMap()`.
- **The tracker** (`src/tracker/tracker.ts`): `localStorage`
  `tpg_tracker_sheet_url`, `tpg_tracker_excluded_servers`, `tpg_tracker_excluded_games` and
  `tpg_official_excluded_games`; IndexedDB `tpg-tracker` (`@tpg-kit/browser/players`' store).
  `startTracker()` reads the site's default sheet (`site.tracker.defaultSheetUrl`, in the site's
  config), our Worker's origin (the site client's `baseUrl`: the only host a tracker link may be sent
  the Discord token) and the stored sheet and selections. The stored sheet is read outside a `try`, so
  where `localStorage` throws the install throws. Its library comes through two modules, which the
  store's test (`tracker-scope.test.ts`) mocks:
  - `src/tracker/tracker-lib.ts`: the tracker library's names, from `@tpg-kit/tracker` and
    `@tpg-kit/browser/players`, with `runImport` on the site's one importer (`trackerImporter()`, made on
    first use). `fetchTrackers` and `runImport` read the sheet and the maps with the site's fetch
    (`siteFetch()`): on a Worker site the global `fetch`, on a mock site
    the mock's network, which serves the mock's trackers sheet and maps, so an import there (and the
    sheet Tracker Settings reads as it opens) never leaves the mock;
  - `src/tracker/official-import.ts`: `fetchOfficialGames(signal?)` and `fetchOfficialRows(opts,
    onProgress?)` over `@tpg-kit/import`'s, with the site's official API.
- **The sources** (`src/sources/`): the players facade routes `local:` ids to the local folder and
  `tracker:` ids to the tracker (loading it first), and lists the players of the `playerSource` setting;
  any other id has no points. The tracker source, a dataset's points with its tracker rounds,
  `loadEditorFilePoints` (the old editor's files copied first) and a dataset's tracker link are built
  over `@tpg-kit/import` and `@tpg-kit/browser`.

## The built contracts (`src/services.ts`)

ShellApp builds both once, after the install, and provides them around the routes (D45, D46), so every
page has both:

```tsx
<ServicesProvider services={createServices()}>
  <MapSettingsProvider settings={createMapSettings()}>
    <Router>{Frame}</Router>
  </MapSettingsProvider>
</ServicesProvider>
```

- **`createServices()`**, the widgets' `Services`: `settings` (`playerSource`, `mapTheme`,
  `distanceFormat` and the four distance functions), `auth` (`accessToken`, `isInServer`, `myTpgServers`,
  `ensureGuilds`, `login` from `./auth`), `api` (`siteApi()`), `sources` (the players facade, the tracker's
  `trackerReady`, `trackerUpdatesPaused` and `trackerAgeLabel`, the datasets' functions from
  `@tpg-kit/browser/datasets` with the shell's `loadEditorFilePoints` and `loadDatasetPoints`, the upload
  helpers), `aliases` (`ensureAliasMap`, `allNamesFor`), `servers` (the registry the sign-in reads),
  `storage`, and `link` (the shell's `link()`, D45's amendment: the widgets' nine links to other tools'
  pages). Every member is the store's own export: the same function objects.
- **`createMapSettings()`**, the map's `MapSettings`: the settings accessor, the same `mapTheme` and
  four distance functions as `Services.settings`, the same storage, and the platform's `onMapCreated`
  (the dev handle, in a dev build only).
- **The storage** of both is `localStorage` looked up at each call, inside the caller's own `try`:
  where it's blocked, the call throws there.
- Both return what they build, checked against the packages' interfaces with `satisfies`;
  `contract.types.test.ts` pins it member by member.

## The flags (`src/flags/`)

The flags, split as the package map says (D47):

- **`registry.ts`, framework-free:** `createFlagRegistry(definitions)` gives, over the declared list,
  `FLAGS` (each flag's shipped value), `parseFlagOverrides`, `readStored` and `persist`. The storage
  is passed as a getter, called inside their `try`, so blocked or missing storage is caught there.
- **`state.ts` and the `./flags` entry, reactive:** one signal of overrides. `startFlags` (part of the
  install) resolves the overrides once: the URL wins over what's stored and is then stored itself.
  `flagEnabled(name)` is reactive and reads off for a name nothing declares.
- **The declarations:** the shell declares `analysisLinks`; the host tool declares `fairDraw`,
  `pairingFormats` and `botHook` in its manifest. Until a manifest declares a flag, it reads off.
- **The types:** `FlagName` is the keys of `FlagRegistry`, which a tool extends by declaration merging:

  ```ts
  declare module '@tpg-kit/shell/flags' {
    interface FlagRegistry { fairDraw: true; botHook: true }
  }
  ```

- **`tpg_flags`** is the key, and its value is JSON.
- **Names are tested with `in`** over a plain object when parsing and reading, so names like
  `toString` or `constructor` count as known (they can't be typed as a `FlagName`, but a URL can carry
  them, and they are stored).

## The platform (`src/platform.ts`)

Every slot the lower packages hold (D31, D44), filled from the site at the install:

| Slot | What the shell passes |
|---|---|
| `setUiPlatform` (`@tpg-kit/ui`) | `{ storage: localStorage, twemojiBaseUrl, onStorageError }`. `onStorageError` is the storage notice's `reportStorageFailure` (`src/storage-notice.ts`): a call the storage refuses is what the frame's notice tells the person about. Where the browser won't hand `localStorage` over at all (site data blocked) the storage is one that refuses every call with the browser's own error (`refusedStorage()`), so the first Card that asks is reported; no storage where there's no browser. Installed first: the primitives read it when they mount |
| `setGeoBackend` (`@tpg-kit/geo`) | the WebGPU kernels, the site's WASM and Delusional kernels, and `computeBackend` asked on every call; then the WASM module's `init(source, { threads })`, threads defaulting to `navigator.hardwareConcurrency \|\| 4`, warning "[Geo] WASM not available, using JS fallback" when it fails |
| `setLandLoader` (`@tpg-kit/geo`) | `loadLandCheck` from `@tpg-kit/geocoder` |
| `setGeocoderPlatform` (`@tpg-kit/geocoder`) | the data folder, the global `fetch` (looked up per call), `geocodingSource` asked as each load starts, and a client on the site's geocoder Worker (made when the first map loads). Not installed without `platform.dataUrl` |
| `setOsmMaps` (`@tpg-kit/targets`) | `osmMaps` from `@tpg-kit/geocoder` |
| `setBoundariesLoader` (`@tpg-kit/targets`) | the loader: the offline verifier's embedded `#fairdraw-dataset`, the refusal on a `file:` page, then `<dataUrl>countries-10m.geojson?v=<COUNTRIES_VERSION>` with "Failed to load country boundaries (n)". Not installed without `platform.dataUrl`. The URL is `boundariesUrlFor(site)` (null without a data folder), which the root entry exports: the verify page bakes the same file into its offline verifier |
| `setCsvBytesParser` (`@tpg-kit/browser/datasets`) | the WASM module's `isWasmReady` and `wasmParseCSVBytes`. Not installed without the module |
| `setGoogleMapsKey` (`@tpg-kit/browser`) | `platform.googleMapsKey` |
| the photo decoder (`@tpg-kit/browser/photos`) | `photoDecoder()` (`./photos`, `src/photos.ts`): `createDecodeClient(platform.workers.photoDecode)`'s `decodeInWorker`, one Worker per photo, its module loaded at the first decode; undefined without the site's Worker (D41, D60) |
| one tracker importer (`@tpg-kit/browser/players`) | `createTrackerImporter(platform.workers.trackerParse)`, for the tracker store (`trackerImporter()`, `src/tracker/importer.ts`). Made on first use: its module (the import, the parse pool, the index build) is its own chunk, loaded then; a failed load is tried again on the next call |

The site supplies:

- **`platform.dataUrl`**: where `@tpg-kit/geodata`'s `data/` folder is served. It must be absolute
  and end in "/", for example `${import.meta.env.BASE_URL}data/` against `location.href`.
- **`platform.workers`**: factories for the site's shared Workers: the geocoder's, the tracker's parse
  Worker and the photo decoder's, whose entry carries the site's HEIC decoder (D41). The site writes
  each entry file; a tool writes the entries of its own Workers (D37, amended by D60).
- **`platform.wasm`**: `{ module, source?, threads? }`, where `module` is `@tpg-kit/geo-wasm` as the
  site imports it. It comes from the site, not from an import in the shell, because its thread pool
  spawns ES-module Workers (D35). An app that has `@tpg-kit/geo-wasm` anywhere in its graph needs
  `worker: { format: 'es' }` in its Vite config; without it the build fails at Delusional's
  `workerHelpers.js`.
- **`platform.googleMapsKey`** and **`platform.twemojiBaseUrl`**.

Two slots read user settings: the compute backend and the geocoding source. The install passes the
settings store's plain readers (`computeBackendNow`, `geocodingSourceNow`, in `settings/settings.ts`),
asked on every call, so they read the user's stored settings once those are loaded (the stores'
start, after the platform's) and follow every change. Plain, not the store's reactive getters: a slot
is asked from wherever a kernel or the geocoder was called, an effect's second half or a promise,
where nothing tracks a signal and Solid warns of one read there (`platform.test.ts` asks them from an
effect and expects no warning).

**The dev handles:**

- `window.__perf` (`{ config, getStats, printSummary, clear }`, `@tpg-kit/base`'s perf exports) is set
  in every build.
- `window.__tpgMap` is set by `onMapCreated(map)`, which the map settings call with each map, only when
  `site.dev` is true.

## The Settings modal and its Storage tab (`src/settings-modal/`)

`SettingsModal` and `StorageTab`, exported from the root entry. The Nav's Settings buttons open the
modal (`frame/settings-modal.ts` points at it), and so does a request for one of its tabs: the
modal's `request` prop (`{ tab }`, a new object each time) shows that tab until the person picks
another, which is how the storage notice's "Check storage" lands on Storage. The frame's ask for
that is an event, not a value the nav keeps finding: the frame counts its asks (`SettingsAsk`, the
tab and a count that only goes up), and the nav opens the modal once per count, keeping the count it
took beside the modal's state. A nav made anew (back from a standalone page) starts at the count it
finds, so an ask from before it opens nothing. What they read:

- **`SettingsModal`**: the settings store, the players facade's `clearAllUserCache` and the tracker's
  `trackerMeta` are the shell's stores'; `isGpuAvailable` is `@tpg-kit/geo-gpu`'s, `Tabs` `@tpg-kit/ui`'s,
  `useIsMobile` `@tpg-kit/solid`'s. The local folder is `@tpg-kit/browser/players`': its name and status are
  Readables there, read through `fromReadable`, made once at the module's top (outside any owner, so they
  live as long as the page). The Portal is on `document.body`. The
  seven swatches that are theme values are the tokens' constants, the same strings (D38, D47).
- **`StorageTab`**: `scanStorage(siteStorageRules())`, the site's rules (the shell's and its tools', in
  order, below); `storageEstimate` is `@tpg-kit/browser/storage`'s. Where the browser refuses the
  read (site data blocked) the tab says so instead of throwing.

## The Storage tab's rules (`src/storage-rules.ts`)

`scanStorage(rules)` (`@tpg-kit/browser/storage`) tries the rules in order and the first match wins,
and the order matters:

- labs-analysis before csv and layout;
- targets before host and midpoint;
- map-display before settings, so `tpg_map_theme*` lands in "Map & display": a quirk, kept.

So every rule has a numeric `order`, and `assembleStorageRules(contributed)` sorts the shell's and the
tools' by it. Among equal orders the shell's come first, then the tools' in the site's order.

- **The shell's nine** are the site-wide categories, each with its place in the
  list ×10: games-cache 10, dev-mock 20, targets 40, csv 50, tracker 120, community 140,
  map-display 160, layout 170, settings 180.
- **The tools carry the rest**: labs-analysis 30, closest 70 and midpoint 80 for proximity; host
  60; mystery 90; worldcup 100; tournament 110; connections 130 for the tracker tool; pinpoint 150.

## The frame (`src/frame/`)

ShellApp's layout and what's on it, built from the installed site (D47).

- **The layout** (`ShellApp.tsx`): a root `h-full flex flex-col`
  with the nav and `<main class="flex-1 overflow-hidden">`. On a standalone page (a route's `standalone`,
  and `/s/:code`) there's no nav and the root takes the status-bar inset (`pt-safe`). A route that
  requires a sign-in (its own `requiresAuth` or its tool's) is wrapped in `RequireAuth`, so its page
  isn't loaded until signed in. Under the gate the page has a `<Loading>` of its own: its code starts
  loading at the sign-in, and under the frame's boundary alone Solid would hold the sign-in itself
  for it (the gate staying, the nav not yet showing who signed in). A tool whose `flag` is off keeps its routes (a
  direct link still works, as for an unlisted tool); only its nav entries go.
- **The router** (`@solidjs/router` 2): ShellApp builds the routes as config objects from the registry
  and makes the router once, in its body (`createRouter({ routes })`, which only compiles the table;
  the session starts where the instance renders), with the layout as its root. A page has one
  ShellApp, so one router: the router's link handling and link state are the document's. Every page
  is `lazy()` under one `<Loading on={location.pathname}>` around the page's area: while a page's
  code loads the nav stays and the area is empty, on the first page and on each later one. Around
  it, one `<Errored>` (below: a page's error notice). The
  redirects (`/` to the site's home, the tools') are routes whose component navigates in its setup
  with `replace` and renders nothing, keeping the query string and the hash (`redirect.ts`).
- **Links** are plain `<a href>`: the router takes same-origin clicks, and marks the anchor for this
  exact page `aria-current="page"` and those for this page or one above it `data-active`. The nav
  styles neither: its active classes come from the registry's entries and the location.
- **The storage notice** (`StorageNotice.tsx`, `src/storage-notice.ts`): one small row under the nav
  (`role="status"`), once the browser's storage has refused a call this session, however many do,
  until it's dismissed (in memory: storage is what's broken). "Check storage" opens the Settings
  modal on its Storage tab, once per press. Never on a standalone page.
- **A page's error notice** (`PageError.tsx`, and `PageFailed` in `ShellApp.tsx`): the frame's last
  line of defence. Since Solid 2, an error thrown while rendering or in an effect that nothing
  catches stops every update on the page for good
  ([docs/solid.md](../../docs/solid.md#an-error-nobody-catches-stops-solid)). So the page's area
  sits under one `<Errored>`, over its `<Loading>`: a page that throws as it renders, in a later
  update, in an effect, from a request, or whose code fails to load, leaves the nav working and
  shows a small row in the storage notice's look (`role="alert"`): "This page ran into an error and
  stopped.", "Try again, or reload the page if it keeps happening.", **Try again** (the boundary's
  reset: what failed runs once more, on the same page), **Reload**, and the error's message under
  a closed **Details**. The error goes to `console.error` too. Going to another page clears it, and
  so does the same route at another address (the reset is asked for: the page stays mounted there).
  A standalone page has it as well. It is for what nobody expected: a tool still catches what it
  can explain better (a request that failed, a file it can't read), where it happens or under an
  `<Errored>` of its own. The nav itself, the storage notice and the providers are outside it: the
  next two are for those.
- **A tool's slot** (`ToolSlot.tsx`): what a manifest hands the nav is another package's component,
  shown outside the page's area, so each one sits under an `<Errored>` and a `<Loading>` of its
  own: a section's `subNav`, the `shareFallback`, each `userMenu.status`. One that throws (as it
  renders, in a later update, in an effect) or whose code fails to load shows nothing, is said once
  on `console.error` with the tool's id and the slot's name, and leaves the nav, the page and
  Settings working. One that is still loading shows nothing and holds nothing.
  - The two lazy ones are asked for again on the next page: the boundary resets when the path
    changes, and `lazy()` forgets a load that was rejected, so the reset asks for the code again. A
    status line is made again each time the menu opens.
  - While the Share fallback has failed, the Share button shows only for a page with its own share,
    as on a site with no fallback, and a fallback that failed while open comes back closed.
  - `userMenu.links` are data the registry has checked. `roundAction` isn't the frame's to show:
    the Host's Round page renders it, under the page's boundary.
- **The frame's own error notice** (`FrameError` in `PageError.tsx`, `FrameFailed` in
  `ShellApp.tsx`): the last boundary, one `<Errored>` around the providers, the router and the
  layout. What throws outside the page's area with nothing to catch it (the nav reading a stored
  session of a shape it can't read is one way) would leave a blank page, or one that looks alive and
  answers nothing. The whole frame gives way to the page notice's row instead: "The site ran into an
  error and stopped.", "Reload the page to get it going again.", **Reload**, and the error's message
  under **Details**. No "Try again": the nav, the router and the page would all be made anew over the
  state that threw, which a reload does properly. The error goes to `console.error` too. A manifest
  the registry refuses still stops the app at start-up, before any of this.
- **The shell's own routes**, which the registry reserves: `/auth/callback` (`AuthCallback`, with the
  nav) and `/s/:code` (`ShortRedirect`, standalone).
- **`Nav`**: the sections are the registry's (`site.nav` with each
  section's entries), each with its colour, icon, default path and Classic tooltip (`classicTitle`); a
  page is a route's nav entry, its badge the route's or "Beta" for a beta tool. The gating fields: an
  entry whose tool's flag is off isn't listed (reactively), one that requires a sign-in is hidden while
  signed out, and so is a section that requires one; a section with nothing left
  to show isn't shown. The slots, each under a boundary of its own (above): the active section's `subNav` at the right of
  the sub-nav row (loaded lazily), the `shareFallback` the Share button opens where the page hasn't
  taken it over (without a fallback the button shows only while a page has its own share), the user
  chip's `userMenu`. The logo
  and the names are the site's (`logo`, `name`; the drawer's alt text `shortName`). The Settings
  buttons open `frame/settings-modal.ts`'s `SettingsModal`.
- **`UserChip`**: each tool's `userMenu.status` under the user's name and its `links` above "Sign out",
  in the site's tool order. The CDN avatar template stays (D47).
- **The session, as the frame shows it** (`session.ts`): the chip, its menu, the drawer's sign-in row
  and the nav's entries that need a sign-in read who is signed in through `latest()`, Solid's read of
  a value that is on its way. Solid holds a write back while a request on screen that reads it asks
  again ([docs/solid.md](../../docs/solid.md#async-is-a-computation-and-loading-is-a-boundary)), so a
  page whose request follows the session, under a `<Loading>` without `on`, would hold a sign-out:
  read plainly, the chip would go on showing who was signed in, its menu open, until that request
  came back. The frame isn't part of that page, so it shows the session as it is; "Sign out" closes
  the menu and the drawer from `onFlush`, an update of their own; and `accessToken()` answers with
  no token at once (above). No page holds the session today. What a page that did would still owe is
  its own content: the signed-in list stays until its request answers unless the page gives its
  `<Loading>` an `on` that reads the session, or asks through `createDeferred`; and a request
  takes its token from `ensureFreshToken()` (or `accessToken()`), never from a value it kept. A
  route behind the sign-in gate can't hold a sign-out at all: the write that signs out takes the
  page from under `RequireAuth`, so it never asks again.
- **`RequireAuth` and `AuthGate`**, exported.
- **`MockLoginForm`**, exported (D47): a picker of the mock's cast (`CAST`, from the mock as it
  loads: `siteMockBackend()`, never a static import) plus "a new account" (a username and an optional
  display name; the mock gives it its next synthetic id). A sign-in waits for the mock before calling
  `mockLogin`, so a failure (the mock's seven ids all taken) shows in the form, and `onLogin` runs once
  signed in. On a Worker site it says the mock couldn't load.
- **The mock check** everywhere is the site's client (`siteApi().kind === 'mock'`). On a mock site no
  sign-in calls `login()`, which fails there with the gate's text: the user chip and the gate open the
  mock login (the gate's Discord button stays disabled, with its tooltip), the drawer's "Sign in"
  opens it in the drawer, and the user chip's "Reconnect Discord" opens it in the menu.
- **`AuthCallback`**: with no page to return to it lands on the site's `auth.home`, else its home.
- **`ShortRedirect`**: `location.replace(siteApi().shortLinks.redirectUrl(code))`. On a mock site that is
  the mock's fake Worker.
- **The page's share**: `usePageShare` and `pageShareHandler` are `@tpg-kit/solid`'s, re-exported from
  the root: one signal, which the nav reads.
- **Colours (D38)**: the nav's section colours are the five classes `navColorClasses` builds (`./tailwind`;
  a section without a colour is `accent-blue`), which the site's stylesheet names with the line
  `navSourceInline(site.nav)` writes;
  RequireAuth's artwork takes the tokens' constants (accent blue and purple, the same strings). Discord's
  brand colours (the sign-in buttons, the callback's spinner) and the keyhole's dark are no theme values.
- **`base.css`** (`./base.css`): the base styles under a header. The site's
  main stylesheet imports it after `@import 'tailwindcss'`, so its `@apply` classes are the tokens
  preset's. Its element styles are in Tailwind's base layer (a utility class on the same element wins)
  and its three classes (`.glass`, `.pt-safe`, `.pb-safe`) are utilities (`@utility`). The map's overrides are `@tpg-kit/map/map.css`.

## Links (`src/link.ts`)

- **`link('<tool>:<route name>', params)`** (D11, D47): the path of another tool's route, named by its
  `name`. It fills the route's `:params` (URI-encoded; an optional one not given is left out; a splat
  takes its value's segments) and puts the rest in the query string, in their order, leaving out null
  and undefined. `'<tool>'` alone is the tool's first route. It returns null when the site doesn't ship
  the tool, and throws on a route name the tool doesn't have (naming the ones it has) or a parameter the
  route needs and wasn't given. It reads the installed site, so it throws before the install.
- **`toolPath(state, shape)`**: the `analysisLinks` choke point, @tpg-kit/links'
  pure `toolPath` with `toolLinkOptions()`, which is `{ analysisLinks: flagEnabled('analysisLinks') }` and
  serves the format, board and games deep links the same way. Both are reactive.
- **`Services.link`** (D45's amendment) is this `link()`: the widgets' nine internal links ask it
  for `tracker:settings`, `csv:editor`, `csv:community`, `games:game` and `games:player` (the last three
  with `{ id }`), so the tools' manifests declare those route names. Where the site doesn't ship a
  tool, its targets are null and the widget shows the link's content without it.
  `services-link.test.ts` resolves the five on a test site that declares them, and gets null without
  the tools.

## Tests

The tests run on the ui packages' shared preset (`vitest.config.ts`; `tooling/vitest/solid.ts`), in vitest's
jsdom environment on Solid's browser development build (`src/browser-build.test.ts` checks it's the
browser's), where Solid's checks are on: a write from a scope throws, and a read nothing tracks warns.
The tests that silence `console.warn` keep those warnings and expect none (`quietWarnings()`,
`src/shell-app.test-utils.ts`). The ShellApp tests render in a fresh module graph per test, with a
Solid of its own that the shared check of Solid's diagnostics doesn't hear
([tooling/vitest](../../tooling/vitest/README.md#solids-diagnostics-in-a-test-run)), so `renderShell`
switches the attribution engine on in that graph and `quietWarnings()` reads back what either tier
says; `src/shell-app.diagnostics.test.ts` checks that both are heard (a signal read in a page's body,
an effect that writes what it reads) and that the frame with a plain page draws neither.
`@solidjs/vite-plugin` compiles the frame's components and the ui
packages' under them. A test that needs a page in a router mounts one of its own
(`createRouter({ routes, history: memoryHistory('/start') })`, as `frame.cases.test-utils.tsx`'s
`routed` does). Two files run in
the node environment
(`@vitest-environment node` at their top): `stores-equiv/stores.equivalence.test.ts`, whose page defines
its own globals, and `auth/mock-session.test.ts`, which checks the mock's default origin where there's
no location. So the preset's jsdom setup (`tooling/vitest/jsdom.test-utils.ts`: `matchMedia`,
`ResizeObserver`) comes through `src/dom.setup.test-utils.ts`, which loads it where there's a window.
The cases import the harness as the other ui packages do, from `src/equiv.test-utils.ts`.

- **The flags' unit tests:** `flags/flags.test.ts` (4): `createFlagRegistry` over four flags gives
  the `parseFlagOverrides` and `FLAGS` it uses.
- **The flags against their goldens:** `flags/flags.equivalence.test.ts` plays the 157 cases in
  `flags.cases.test-utils.ts` on a fresh copy and requires the recordings
  (`__fixtures__/flags-goldens.json`).
  - The cases cover each URL form (with a space after the minus), each stored value (bad JSON, arrays, `constructor`, `__proto__`,
    unknown names), storage that's missing, refuses to be read or is full, no `window`, and 120 seeded
    runs of overrides.
  - Each case logs what the module answers, what it leaves under `tpg_flags`, and how often a memo over
    `flagEnabled` re-ran, after the load and after every step.
- **The flags entry:** `flags/flags.entry.test.ts`: its names, a live `FLAGS`, undeclared names off,
  `FlagName` widened by declaration merging through `@tpg-kit/shell/flags`, and two flips made in one
  tick (both show after the flush, both are stored).
- **The registry:**
  - `registry.test.ts`: the skeleton's 37 tests. Their exact expectations gained the new fields
    (`requiresAuth` and `standalone` on routes; `label`, `classic` and the beta `badge` on nav
    entries); nothing was removed.
  - `registry.checks.test.ts`: every new check, with controls (23): the known limit below pinned, and
    the nav entries carrying their tool's flag.
- **The storage rules:** `storage-rules.test.ts`.
  - The assembled list equals the recorded one rule for rule. The tools' recorded rules sit in
    fixture manifests (`tool-storage-rules.test-utils.ts`); the recorded list is `@tpg-kit/browser`'s
    copy, `storage-rules.test-utils.ts`.
  - Every key classifies as the recorded list classifies it.
  - **The 25 recorded inventory corpora give the same digests**
    (`storage-rules.golden.test-utils.ts` is `@tpg-kit/browser`'s case code, copied).
  - The order holds whatever the site's tool order; ties go shell first; malformed and duplicate rules
    are refused.
- **The platform:**
  - `platform.test.ts`: what each slot receives (the setters spied on, the packages otherwise real),
    with and without the site's config. Also the WASM threads and its warning, every branch of the
    boundaries loader with its fixed texts, the ui platform first, and the dev handles.
  - `platform.types.test.ts`: a type-level pin of `setUiPlatform`'s argument and every slot setter's,
    and that what the shell builds fits each.
- **The site install:** `site.test.ts`: once only, nothing installed from a broken site, the flags'
  start (URL and storage), the platform, the sign-in's start (after the platform, before the tools),
  and the tools' `start()` in order with failures logged.
- **The sign-in:**
  - **The sign-in's unit tests:** `auth/community-auth.test.ts` (9). It stubs `fetch`, `localStorage`,
    `window` and the locks and re-imports the store for each tab; its tab is
    `community-auth.tab.test-utils.ts`, which starts the fresh copy as `installSite` does, on a Worker
    site at the default Worker. Its fixture's username is synthetic (D24).
  - **Against the goldens:** `auth/auth.equivalence.test.ts` plays the 223 cases of
    `auth.cases.test-utils.ts` on fresh tabs and requires the recordings
    (`__fixtures__/auth-goldens.json`). After loading and after every step a case logs what the call
    returned or threw; every fetch (URL, the init's keys, method, headers, body, credentials, signal);
    every lock request, timer set, cleared or fired (fake clock), `AbortSignal.timeout`,
    `location.assign` and console line; each tab's eight signals, what's derived from them (the server
    lookups over nine labels) and how often a memo over each re-ran; and both storages byte for byte.
    The cases: every kind of persisted session at load (18, from none to malformed); the sign-in
    (the PKCE values come from seeded random bytes); every callback branch; every refresh branch,
    including the whole backoff ladder twice and an `invalid_grant` with a 401 or a 403 (kept and retried:
    only a 400 signs out); two tabs (seven cases); the
    guilds' TTL, `ensureGuilds` and `refreshGuilds`; storage that's full or throws, no Web Locks, no
    navigator; and 120 seeded runs over all of it.
  - **The mock session:** `auth/mock-session.test.ts`: a cast member signs in, renews after a 401 and on
    the timer, and signs out; a revoked session signs out; a persisted cast session is signed in again
    and a non-cast one dropped; new accounts; the guilds from the world; no Discord on the mock; a
    sign-in before the mock has loaded; a mock that can't load; the mock's URLs are `MOCK_URLS`.
- **The API client:** `api/site-api.test.ts`: `siteApi()` before and after the install; what
  `createApiClient` gets on the Worker (spied), with and without the site's passthroughs and bot;
  `withAuth`'s 401 retry through the session's refresh on a recording fetch (the call, the lock, POST
  /auth/refresh with the stored refresh token, the call again with the new token), a renewal before the
  call when the token is due, and both failures; and on a mock site the client contract suite's six
  session scenarios (`withAuth` ×3, `auth refresh` ×3, from `packages/client/src/contract.test-utils.ts`)
  through the shell's session, with the suite's outcomes and its scripts' requests, plus the renewal the
  shell's session sends. `siteFetch()` before the install, on the Worker (the global fetch at the call,
  the arguments as given) and on a mock site (the fake Worker and the fake relays answer, before and after
  the mock has loaded; a URL nobody owns fails; the global fetch is never asked).
- **The tracker on a mock site**: `tracker/tracker.site.test.ts` installs a mock site with a
  made-up trackers sheet, signs the owner in and runs a full import (the facets, the official API, the
  maps): it finds the mock's cast, the mock's network answers every request (the sheet, the three My
  Maps maps and the board's KML in the owner's scope, nothing out of it), and the global fetch, which
  fails any request off the page's origin, is never asked. `auth/mock-session.test.ts` checks the
  install passes the site's sheet to the mock. On a Worker site the requests are the recorded ones, byte for
  byte: the stores' equivalence run replays the store's imports against its recorded fetches.
- **The stores:**
  - **The tracker's scope tests:** `tracker/tracker-scope.test.ts` (17). It mocks `./tracker-lib`,
    `./official-import` and `@tpg-kit/tracker`, and imports `./tracker.tab.test-utils`, which starts the
    fresh store as the install does. Beside the scoping: what the store asks of itself in the tick of
    a write. Two selections and two alias changes in one tick both count; two `startImport` calls run
    one import; `setTrackerSheetUrl` then `loadFacets` asks for the new sheet; `setTrackerSheetUrl`
    then `startImport` loads the new sheet and selects from its rows.
  - **The settings' and the alias map's own tests:** `settings/settings.test.ts` (two writes, and two
    theme changes, in one tick: all show and all are stored) and `aliases/aliases.test.ts`, on the
    real sign-in over the mock: `ensureAliasMap` signed out asks for nothing; straight after a
    sign-in, in the same tick, it fetches the map; called again while the loaded map's write is held
    by a request on screen, it doesn't fetch again.
  - **Against the goldens:** `stores-equiv/stores.equivalence.test.ts` plays the 194 cases of
    `stores-equiv/cases.test-utils.ts` on fresh copies of the stores, started as the install starts them,
    and requires the recordings (`__fixtures__/stores-goldens.json`). After loading and after
    every step a case logs what the step returned or threw; every fetch (URL, the init's keys, headers,
    credentials, body) and console line; the stores' exports and how often a memo over each re-ran;
    `localStorage` byte for byte; and every IndexedDB database (fake-indexeddb). The page
    (`stores-equiv/page.test-utils.ts`) runs on a fake clock (timers, `Date`, `performance`), UTC and en-US,
    with one seeded `Math.random`, and answers each fetch from the case's script after 1 ms of fake time.
    The cases: every shape of stored `tpg_settings` and each migration (30 shapes, with storage full or
    blocked), a tour through every setter, the geocoder's and the coastline's arrival, the clock; the alias
    map's cache at load, its refresh (stale, the same version, a new one, 401/403, 500, a network error, bad
    JSON, concurrent calls), sign-out and the lookups; the tracker's load (stored sheet and selections,
    a saved dataset, no IndexedDB), its facets, the selection, the import (the first one with its
    auto-merged aliases, a re-import, a map retried and given up, the board link that gets the token,
    cancelled mid-fetch, the sheet failing, nothing in scope, official games only) and the daily auto-update;
    the players facade's routing (`local:`, `tracker:`, any other id), datasets, their tracker rounds and
    link, and an old editor's file copied and read by its old id; and 78 seeded runs over all of it. The
    stores read fakes for what other tests pin: the session (`fake-auth`), the geocoder and the
    land check (`fake-geo`), the local folder (`fake-local-folder`). The importer is made before a
    case starts (its chunk's load would otherwise let the official API's requests run ahead of the maps').
  - **The last 19 cases** (at the end, so the first 175 goldens keep their bytes): a stored geocoding
    source that isn't one (5 shapes); the alias map's exact 12-hour edge
    (only a 1 ms step moves the clock, so the cache is fresh at 12 h less 1 ms and stale at 12 h); the
    tracker's selections stored unsorted and toggled; the auto-update at 23.5 h then 24.5 h, paused
    between 23.5 h and 24 h signed out, and asked again after a failed background refresh; `tracker:` ids
    under the `local` player source; the session's token calls counted (a case's `tokens` logs
    `fake-auth`'s count after every step); and the origin gate (`startTracker`'s Worker origin from the
    site client's base URL) with a backend URL that ends in "/", has a path, has a path ending in "/", or
    is another origin (a case's `worker`: the site's backend).
  - **A cancel while the importer loads** (`tracker/import-cancel.test.ts`, node): the importer's promise
    held at a gate (the real `importer.ts` and importer, over no parse Worker); the store's first import
    waits on it after the sheet, the official games and the token, and a cancel there ends "Import
    cancelled.", fetches no map and saves nothing. The control opens the same gate without the cancel,
    and the import finishes.
- **The start-up and the providers** (jsdom, ShellApp rendered):
  - `start-up.test.ts`: the order (the flags, the platform, the sign-in, then the alias map, the settings
    and the tracker, then the tools' `start()`, before the first render; the page's start once the frame
    is on screen: the tracker's load, the idle copy, the auto-update), all inside ShellApp's owner; the
    session restored before any store starts (a memo made in a tool's `start()` runs once, one made before
    the install sees the restore); what the stores loaded read once by a memo made in a tool's
    `start()` (the stored settings, the cached alias map, the tracker's sheet and selections: never the
    defaults first); a standalone first page skips the page's start for the visit; the 1.5 s
    fallback without `requestIdleCallback`.
  - `providers.test.ts`: a real widget (ImportModal) and a real map component (InfoPopup) on one page
    read one unit, two probes the same theme, through the two providers; every member is the store's own
    export, `api`, `servers` and `storage` are the site's, and `link` is the shell's `link()`.
  - `contract.types.test.ts`: the built `Services` satisfies the widgets' member by member, with `auth`
    exactly `AuthService`; the built `MapSettings` the map's; the UI platform D44's; `MapTheme` one type in
    the shell, the map and the widgets. Every built member is pinned with `toEqualTypeOf`
    (`satisfies` lets a narrower wrapper through: methods are bivariant). Three are wider than the
    contract on purpose and are pinned to what they are: `MapSettings.settings` is the settings store's
    own accessor (D46), `onMapCreated` takes `unknown` (the dev handle), and `servers` is
    `@tpg-kit/base`'s registry, its two contract members exactly the widgets'. A fourth:
    `Services.link` is the shell's `link()`, whose parameters also take booleans, null and undefined.
- **The Settings modal and the Storage tab** (jsdom):
  - `settings-modal/settings.equivalence.test.ts` plays the 39 cases of `settings.cases.test-utils.ts` on
    the components and requires the recordings (`__fixtures__/settings-goldens.json`). Each case loads
    them fresh (`vi.resetModules`) over the case's localStorage and IndexedDB, as a site loads them
    (`installSite`, with the recorded list's tool rules
    in its tools' manifests); the shared harness records the `<body>`, its style, the log (`onClose`, every
    local-folder call, `tpg_settings` byte for byte after every control) and localStorage at the end.
  - The cases: opening, the three tabs and both ways of closing; every General control (units, the date
    format, the precision, the compute backend with and without a GPU, a stored GPU backend on either, the
    geocoding source, and a stored `autoUpdateTracker: false` kept through the modal's writes: the
    auto-update control itself is on the Tracker page, not in the modal); the player source with the
    tracker's meta and without, and the local folder disconnected, connected, needing permission (granted
    and denied), forgotten, its picker failing, cancelled or held (the busy state), its listing failing,
    and unsupported; clearing the cache and its 2 s return; every Styling row, every swatch, the custom
    colour and the reset; the Storage tab empty, seeded across the Storage tab's groups, the estimate
    present, absent, without a quota and throwing, expanding, removing a key, clearing a safe group,
    confirming a clear, a confirm running out after 3 s, freeing the safe groups at once, the meter
    orange and red; and phone width (the modal as a bottom sheet, the Styling and Storage tabs).
  - Only the platform is stubbed: the session (`stores-equiv/fake-auth`), the geocoder world
    (`stores-equiv/fake-geo`), the local folder (`settings-modal/fake-local-folder`: the stores' fake
    plus the name and status Readables and the three actions), `navigator.gpu` and
    `navigator.storage.estimate`. Only `Date` is faked; the two timers run in real time, checked half a
    second either side of the 2 s and 3 s. No `tpg_games_cache_*` key is seeded: the install loads
    `@tpg-kit/browser/caches`, which frees them on load.
  - `settings-modal/nav-opens.test.ts`: `frame/settings-modal.ts` is the Settings modal, and in ShellApp the Nav's
    desktop Settings button and the phone drawer's entry each open the modal, which closes itself.
  - `storage-rules.test.ts`, *each rule's own test*: every assembled rule's `test` against the recorded rule of
    its id over a corpus built from the recorded rules' tests (each string they name and its neighbours, the keys
    their two regular expressions take and just miss, `KEYS`); a broadened rule (`tpg_lb_height_` read as
    `tpg_lb_`) and a narrowed one fail it.
- **The rest:**
  - `entry.test.ts`: the entries and their names (each store's entry holds its store's value exports
    and nothing else), and that no runtime file imports the mock statically (only `auth/mock-discord.ts`,
    with `import()`).
  - `hard-coded.test.ts`: no theme colour literal and no URL in the runtime files (as in the other ui
    packages) but the allowed ones, each with its reason, each used: Discord's four sign-in endpoints,
    the CDN avatar template (UserChip; D47) and the mock's three `example.invalid` defaults.
  - `redirect.test.ts`: `redirectHref` keeps the query string and the hash.
- **The frame**:
  - **Against the goldens (D44):** `frame/frame.equivalence.test.tsx` plays the 68 Worker cases of
    `frame/frame.cases.test-utils.tsx` on the recorded nav as a test site
    (`frame/frame.site.test-utils.tsx`, on the Worker), and requires the recordings
    (`__fixtures__/frame-goldens.json`): the same `<body>` after every step, the same body style, the same
    log (where the router went, every fetch to Discord, where the browser was sent with the PKCE values
    blanked, console warnings, the page's own share) and the same localStorage. The cases: the nav signed
    out and in, on a desktop and a phone, at every section's pages, the section links, the tabs and their
    badges, the Classic menu, Share with and without a page's own, Settings, the drawer and its sign-in
    and sign-out, the host's sub-nav and backup line; the user chip in each state of the servers
    (in one, in none, unreadable, no scope, refreshing) and the backup line's; RequireAuth and AuthGate
    signed out, signed in, servers needed, authenticating, in error; every branch of the callback; the
    short links; the storage notice, the page's error notice and the frame's own. Each case signs out
    first and gets its state the way a person does: signed in through the sign-in's return over a
    fake Discord (the platform's fetch), authenticating while the fake holds its answers back.
    `location` is a fake that logs `assign` and `replace`. Date is frozen at the mock's epoch. No
    Worker case shows the mock login form (D52).
  - **On the mock:** `frame/frame.mock.equivalence.test.tsx` plays the 6 mock cases on a mock site against
    their recordings, the mock login form and the drawer's way to it among them. The recordings hold
    the form as it opens before the mock has loaded ("Loading the mock…"; a test pins that they do),
    so the file holds the mock's chunk for good: left to load, the cases passed only while the chunk
    was slower than they were, and failed on a second run in a warm vitest (watch mode).
  - **Where the goldens don't reach:** `frame/frame.test.tsx` renders ShellApp in a fresh module graph per test:
    the site installed before any child (the order install, services, nav, page; the page reads the
    installed site), the layout (the nav and main, a standalone page's inset), `/s/:code` and
    `/auth/callback`, a route and a tool behind the sign-in gate (the page not loaded until signed in; a
    sign-in on the page takes the gate away at once, however long the page's code takes),
    the nav's gating fields (a flag-gated tool, reactively; entries and sections that need a sign-in; a
    section left empty; the default colour) and slots (no fallback, a page's own share, a section's
    sub-nav, several tools' user-menu lines and links in order, the logo). `frame/mock-login.test.tsx`
    pins the mock login on a mock site: the cast once loaded, a cast member's and a new account's
    sign-in, the ids running out, a sign-in before the mock has loaded (onLogin only once signed in, no
    unhandled rejection), a Worker site's form; and the drawer's, the user chip's (closing its menu clears
    the mock login a reconnect opened) and the gate's way to it.
  - **A page that throws:** `frame/page-error.test.ts`, in ShellApp, a fresh module graph per test: a
    page that throws as it first renders, in a later update, in an effect's second half and from an
    async memo each shows the notice, word for word, in the page's area, logs the error once, and
    leaves the nav taking clicks (the next page renders, the notice gone); "Try again" keeps the
    notice while the cause stays and brings the page back once it's gone (the same page after an
    effect threw); navigating away clears it, and back on a page that still throws it shows again;
    the same route at another address is another try, and so is the same path at another query; a
    page whose code fails to load shows it and
    loads on "Try again"; a standalone page has it, and a thrown string shows as it is. No test sees
    `[REACTIVITY_HALTED]` or a Solid diagnostic. "Reload" is a call of `location.reload()`, which
    jsdom can't observe: the golden case holds the button's click, and a browser the reload.
  - **The storage notice:** `frame/storage-notice.test.ts`, in ShellApp the same way: not there while
    the storage works; shown once a write fails, under the nav, word for word, once for many
    failures; put away by Dismiss for the session; never on a standalone page; shown where the
    browser hands no storage over at all. "Check storage" opens the Settings modal on Storage each
    time it's pressed, and only then: closed, the modal stays closed when the nav is made again after
    a standalone page (the ask was an event, taken once), the new nav's Settings button opens a modal
    on General, and the notice asks again.
  - **A session a page holds:** `frame/held-session.test.ts`, in ShellApp the same way, with a page
    whose list is asked for with the token under a `<Loading>` without `on`. A sign-out from the
    user menu: at once, with the page's request still out, the chip is signed out, the menu closed,
    the members' entries gone from the nav, `accessToken()` null and the storage cleared, while the
    page's own list and a plain `isAuthenticated()` wait for the answer. From the phone's drawer: the
    drawer closes and its row offers the sign-in. From another tab, the menu open: it closes (D53).
    On a route behind the gate nothing is held. And a sign-in that something on screen holds: the
    sign-in's return still goes on to the page it started from, and the chip shows who signed in.
  - **A slot that fails:** `frame/slots.test.ts`, in ShellApp the same way: a sub-nav control and a
    Share fallback whose code fails to load, that throw as they render, in a later update and in an
    effect's second half, and a status line that throws the last three ways. Each shows nothing, is
    said once on the console with the tool's id and the slot's name, and leaves the nav taking
    clicks, the page on screen and Settings opening. A lazy slot that failed is asked for again on
    the next page and shows once its code arrives (and isn't asked for again after that); a control
    that failed in one section doesn't take the next section's with it; a failed fallback leaves the
    Share button to a page's own share, comes back closed if it failed while open, and is asked for
    again by a nav made anew after a standalone page; a status line is made again at the menu's next
    opening. The control case: with nothing failing, all three show.
  - **The frame's last boundary:** `frame/frame-error.test.ts`: a stored session whose name isn't
    text (the nav throws as it first renders) and one whose server list isn't a list (the user menu
    throws as it opens) each end in the frame's notice, word for word, with "Reload" alone, the error
    under Details and on the console once, and no `[REACTIVITY_HALTED]`; "Reload" calls
    `location.reload()`; a page that throws still gets the page's notice under a working nav.
- **Links:** `link.test.ts`: `link()`'s cases (the parameters filled, the rest in the
  query, null for a tool the site doesn't ship, the throws), optional parameters, splats, encoding, a bare
  tool id, before the install; and `toolPath` against its golden, the flag off and on, on the 10 cases
  of `tool-link.cases.test-utils.ts` (`__fixtures__/tool-link-goldens.json`), and reactively.
- **Tailwind and the base styles:** `tailwind.test.ts`: the nav's five classes per colour, the safelist
  (each class once; the fixed safelist's for the colours the sections still have), that the nav builds
  no colour class another way, the stylesheet line for them (`navSourceInline`), and all of it under
  Tailwind 4 with the tokens preset (the safelist's classes as the colour variables; `base.css`
  compiling to the page's colours, the scrollbar, the safe areas and `.glass`); `base.css` is the
  recorded base styles (`__fixtures__/base-styles.css`, digest pinned) under its header, the element
  styles in the base layer and the three classes as utilities.

## Known limits

- A redirect with a parameter is still refused (none is needed yet).
- **A third route that covers a whole overlap isn't considered**: `/k/a/:x` and `/k/:y/b`
  are refused as a tie on `/k/a/b` even when `/k/a/b` is a route of its own, which the router would take
  there, so the two never tie. Conservative; `registry.checks.test.ts` pins it.
- **Not shown without a real browser**: Tailwind's output for the frame in a real build, the
  pixels, the real tools in the nav and as `link()` targets, a real Discord round trip.
- An app that has `@tpg-kit/geo-wasm` in its graph (directly, or through `@tpg-kit/map`'s Voronoi
  layers, which the shell's providers bring in) needs `worker: { format: 'es' }` in its Vite config, and
  the cross-origin isolation headers for the WASM threads. `apps/cellery`'s has both.
- **The mock's world is per page.** A session signed in on the mock in one tab reaches the others through
  the `storage` event, but its tokens are only known to that tab's world: another tab's next
  401 renews against its own world, which doesn't know the refresh token, and signs everyone out. A
  reload signs a cast member in again.
- **What still leaves a mock site**. The site's data reaches only the mock: the client, the
  official API, the drand relays, the trackers sheet and its maps all go through the mock's network, and
  the sign-in's Discord calls are the mock's (D47); short links resolve through its fake Worker.
  What a mock site still asks of other hosts, and why:
  - **Static assets, the same on both backends:** the fonts (Google Fonts, the app's `index.html`), the
    basemap (CARTO's style, sprites, glyphs and tiles; the other map styles' OpenStreetMap,
    OpenTopoMap and Esri tiles) and the emoji flags (`platform.twemojiBaseUrl`, jsDelivr). The site's
    own files (the data folder's geocoding, boundaries and `stars.bin`, the WASM, the Worker chunks)
    come from its origin.
  - **Images of a real account:** the user chip shows a Discord avatar from `cdn.discordapp.com` only
    for an account with one; the mock's cast have none.
  - **A point whose description is an image URL** loads that image from its host when its map menu
    opens (`@tpg-kit/map`'s ContextMenu, through `ImagePreview`); the mock's data has none.
  - **Street View in the host's Review**, which a host opens on purpose, in one of two modes the
    site's `platform.googleMapsKey` decides. Without a key (Cellery has none), the pane is Google's
    keyless Street View embed, an iframe from `maps.google.com` (`…&output=svembed`, aimed by its URL).
    With one, `@tpg-kit/browser`'s loader adds the Google Maps script (`maps.googleapis.com`) and the
    pane is the interactive panorama, which fetches Google's imagery. Neither loads until a host opens
    Review on a submission with Street View shown; "Hide Street View" turns the pane off (remembered in
    `tpg_host_review_sv`). No other page loads the script.
  - **A pasted thread's images:** a host who pastes a thread copied from Discord in the browser brings its
    attachments' URLs (Discord's CDN), which the Submissions list and Review show; a plain-text paste has
    none. A bot post's photo comes from the site's bot, never from Discord.
  - **Routed by the tools that call them:** `@tpg-kit/browser/datasets`' `fetchMyMapsGeoJson` (a My
    Maps link in the KML overlay or the polygon filter) gets `siteFetch()` from Proximity's stores
    and `refreshSavedFromSheet` (a dataset's Google Sheet link) from My CSV. Called
    without one, each uses the global `fetch`.
  - **Only the site's own trackers sheet is the mock's.** Another sheet pasted into Tracker Settings is
    nobody's on the mock, so it fails as an unreachable URL does ("Failed to fetch"); the mock's maps
    hold the cast only.
  - Links a page shows (a tracker's My Maps link, a board's Discord thread, Review's Maps, Street View,
    Earth and PeakFinder links and keys, the links in a host's message as the Discord preview draws it
    on Communications) open their real hosts when clicked: that's the user leaving, not a
    request the page makes.
- **The mock's chunk is built into a Worker site's `dist/` too** (about 83 kB), never fetched there: the
  shell chooses the backend at run time. Leaving it out needs the site to pass the mock's loader.
- **The providers' packages are tree-shaken since 4bb11b3.** `@tpg-kit/map` and `@tpg-kit/widgets`
  declare `"sideEffects": ["**/*.css"]`, so importing one provider keeps only the modules it reaches, not
  its whole barrel (MapLibre and `@tpg-kit/geo-wasm` included). Cellery's main chunk measured
  1,268 kB without the declaration and 243 kB with it, against 203 kB before the providers. Every core
  package declares `"sideEffects": false` (Cellery's main chunk 259 → 244 kB).
- **A store read before the install sees the start as a change.** The stores start at the install;
  a memo made at a module's top before that re-runs once.
- **The tracker importer's first use waits for its chunk** (55 kB in Cellery, the XML parser included):
  the first import's maps start a moment later. `@tpg-kit/tracker`'s `kml.ts`
  and `@tpg-kit/import`'s `import.ts` make their parsers on first use, so fast-xml-parser is in
  that chunk, not the main one (Cellery's main chunk 307 → 259 kB).
- On a mock site the session is restored a moment after the install, once the mock's chunk has loaded,
  not before the first render: a page that needs a session shows its sign-in gate briefly.
- At exactly ten minutes before expiry the proactive timer finds the token not
  yet due (`isDue` is strict), adopts it and re-arms at 0 ms; the renewal goes out a millisecond later.
