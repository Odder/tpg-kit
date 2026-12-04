# @tpg-kit/client

One typed client for the community Worker's API (the Cloudflare Worker behind community CSVs,
published boards, cloud backups, Fair Draw contracts and short links), and for what the site reads
beside it: the games (the official TPG API and its leaderboard sheets, through the Worker's
passthroughs), the TPG bot, tournaments (Challonge, through the site's own passthrough), the World
Cup's CSV, and the data the Worker serves from R2 (tournament snapshots, the World Cup's config,
the seasons). An adapter: it reaches the network through `fetch` and reads no store, no env and no
config of its own ([architecture.md § Layers](../../docs/architecture.md#layers-and-dependency-rules)).
Its mock backend, for the gallery, the tests and a site without a backend, is a second entry:
`@tpg-kit/client/mock` ([below](#the-mock-tpg-kitclientmock)).

```ts
import * as gamesCache from '@tpg-kit/browser/caches';
import { createApiClient } from '@tpg-kit/client';

const api = createApiClient({
  baseUrl: site.backend.url,   // the community Worker
  getToken: ensureFreshToken,  // the session's token, renewed first if it's near expiry; null: signed out
  refresh: refreshAccessToken, // renew after a 401 (the shell keeps the cross-tab Web Lock)
  // fetch,                    // optional: default is the global fetch, looked up at each call
  botUrl: site.bot.url,        // the TPG bot
  gamesCache,                  // the Games cache, kept in IndexedDB
  storage: localStorage,       // where the games directory's last good answer is kept
  serverLabel,                 // the servers registry's labels
});

const csvs = await api.community.listCsvs(token);          // the library, as this user may see it
const board = await api.leaderboards.loadSnapshot('spring-cup'); // { status: 'ok' | 'notFound' | 'denied' | 'error', … }
const meta = await api.withAuth((t) => api.community.patchMeta({ visibility: 'private' }, t)); // null: sign in again

const { standings, source } = await api.games.loadStandings(1, 5, (p) => progress(p)); // 'sheet' or 'api'
const me = await api.bot.me();                              // a bot session of this client's own
const bracket = await api.tournaments.load('spring-cup');  // live off Challonge, else the Worker's snapshot
const cup = await api.worldcup.fetchData(await api.worldcup.fetchConfig());
const season = await api.seasons.load('spring-gauntlet-season-1');
```

## What's in it

| Namespace | Calls | Was |
|---|---|---|
| `community` | `listCsvs`, `getMeta`, `getCsv`, `getCurrentUser`, `uploadCsv`, `patchMeta`, `deleteCsv`, `getAliases` | `communityBackend` |
| `leaderboards` | `publish`, `setLive`, `clearLive`, `get`, `getMeta`, `getKml`, `rename`, `remove`, `directory`, `setListed`, `adminListing`, `moderate`, `adminSetStatus`; `kmlUrl`, `loadSnapshot`, `loadLiveFeed`, `loadBoardVersion`, `readPublishedBoard` | `leaderboardBackend`, `leaderboardKmlUrl`, load.ts, board-settings.ts |
| `backups` | `list`, `getManifest`, `putManifest`, `hasBlob`, `putBlob`, `getBlob`, `deleteBackup` | `backupBackend` |
| `fairdraw` | `put`, `get`, `verifyUrl` | `contractBackend`, `putContract`, `getContract`, `verifyUrl` |
| `shortLinks` | `create`, `shorten`, `redirectUrl` | `shortLinkBackend`, `shortenUrl`, the `/s/:code` page's link |
| `auth` | `refresh(refreshToken, signal)`: the request only; the shell reads the answer | the auth store's fetch |
| `withAuth(op)` | a fresh token, renewed and retried once on a 401 | auth-fetch.ts |
| `games` | the official API: `fetchGames`, `fetchPlayerNames`, `fetchRounds`, `fetchRoundSubmissions`, `fetchUserSubmissions`, `fetchPending`; its sheets: `loadSheetSeason`, `loadPlayerSheetResults`; the pages' loaders: `loadGameSummary`, `loadSeasonStandings`, `loadStandings`, `loadWinner`, `loadSeasonWinner`, `loadRoundField`, `loadActiveRound`, `loadPlayerCount`, `loadPlayerProfile`, `prefetchGamesData` (once per client); the community boards: `fetchCommunityBoards`, `cachedCommunityBoards`; `invalidateGamesCache(key)` | lib/games' barrel (api, sheets, aggregate, community) |
| `bot` | `me`, `game`, `season`, `round`, `roundPosts`, `submissions` (every page, at most 50), `photo` (a Blob), `createGameKey`, `gameKeys`, `revokeKey`, `action`; `baseUrl`, `siteUrl`, `forgetSession` | `botApi`, `BOT_API`, `botSiteUrl`, `forgetBotSession` |
| `tournaments` | `fetchTournament(slug)` (Challonge), `loadSnapshot(slug)` (the Worker), `load(slug)` (the first, else the second) | challonge.ts' `fetchTournament`, `loadSnapshot` (a bundled glob), `loadTournament` |
| `worldcup` | `fetchConfig()` → `{ pageUrl, csvUrl, organiser? }`, `fetchData({ csvUrl })` | `fetchWorldCupData()`, `WC_PAGE_URL` |
| `seasons` | `load(id)`, `downloads(id)`, `kmlUrl(id)` | season/load.ts' `loadSeason`, `loadDownloads` (bundled) |

Every call keeps its old signature. The games' and the bot's state is per client: the Games cache
you pass, the bot session, `prefetchGamesData`'s "already started". So a mock client and a real
one can live side by side.

Also exported: the error classes (`CommunityApiError`, `BoardDeniedError`, `BackupApiError`,
`GamesApiError`, `BotApiError`, with their `status`, `retryAfterMs`, `reason`, `code` and
`retryAfterSeconds`); the wire types (`CommunityCsvMeta`, `LeaderboardMeta`, `BackupManifest`,
`AliasMapPayload`, the bot's `BotMe`, `BotSubmission` … (its `BotRoundTarget` is
`@tpg-kit/board`'s), `WorldCupConfig`, `SeasonDownload`); the pure parts (`slugify`, `isValidSlug`,
`seededVisibility`, `runPool`, `seasonsOf`, `roundsInSeason`, `isLiveRound`, `ongoingRound`,
`communityBoardsByServer`, `SEASON_SHEETS`, `hasSeasonSheet`, `discordPostUrl`); `GamesCache` and
`NO_GAMES_CACHE`; and each part's factory (`createCommunityBackend(baseUrl, fetch)`,
`createOfficialApi(API, fetch, cache)`, `createBotApi(BOT_API, fetch, getToken)` …) for a test or a
second Worker.

The mock, `createMockApi`, is this client over an in-memory fake Worker: `@tpg-kit/client/mock`
([below](#the-mock-tpg-kitclientmock)).

## What the site passes in

- **`baseUrl`**: the community Worker. A trailing slash is fine.
- **`getToken`**: the session's token for a request, renewed if it's near expiry. The board
  loaders, `withAuth`, the games directory and the bot's sign-in use it. Every other call takes its
  token as an argument, because the call sites pass different tokens (a page's current
  `accessToken()`, or a freshly renewed one).
- **`refresh(rejectedToken)`**: what `withAuth` calls after a 401. True once a usable token is
  there.
- **`fetch`** (optional): called as a plain function (`fetch(url)` stays one argument), so a
  browser's fetch works as it is.
- **`kind`** (optional): what `api.kind` reports, `'worker'` by default.
- **`officialBase`**, **`sheetsBase`** (optional): the official API's and its sheets'
  passthroughs. Default: the Worker's `/official` and `/sheets`.
- **`challongeBase`** (optional): the Challonge passthrough. Default `/challonge`, the site's own
  Pages Function (same origin).
- **`botUrl`** (optional): the TPG bot's API. Without one the bot can't be
  reached and nothing goes out: a signed-in call fails as `BotApiError(0, 'offline')`, a signed-out
  one as `BotApiError(401, 'signed_out')`. `getToken` is still asked first, so the shell's token
  refresh may run.
- **`gamesCache`** (optional): the Games cache, `@tpg-kit/browser/caches` as it is (`{ cached,
  invalidate, TTL }`, called as plain functions). Its TTLs are the one definition; the client builds
  the keys (`games`, `players`, `rounds:<game>`, `subs:<game>:<round>`, `user:<id>`,
  `pending:<game>`, `sheet:<sheet>:<gid>`), because they're kept in IndexedDB
  between visits. Without one, every read goes out.
- **`storage`** (optional): where the games directory's last good answer is kept
  (`tpg_games_directory_cache`, as JSON): a browser's `localStorage`. Without
  one it's kept nowhere, and `cachedCommunityBoards()` gives the built-in first-visit list.
- **`serverLabel`** (optional): the servers registry's display label for a stored server value
  (the registry's `serverLabel`). Without one, the value as stored, trimmed.

The client reads `window.location.origin` for a Fair Draw verify link (the verify page is on the
site's own origin), and `crypto.randomUUID()` for a bot action's `Idempotency-Key`, as an adapter
reads its platform (D39).

### How a 401 reaches the shell

Only `withAuth` renews. It takes a token from `getToken`, runs the call, and on an error whose
`status` is 401 calls `refresh(token)`, takes a fresh token and runs the call once more. A 403
(the Worker knows you, and the answer is no) goes through untouched. It gives null when nobody is
signed in or the renewal failed. Every other call reports a 401 as it always did: a
`CommunityApiError` or `BackupApiError` with status 401, a `BoardDeniedError('sign_in')`, null
(`getCurrentUser`, `getAliases`) or `{ status: 'refused' }` (`loadLiveFeed`). Nothing else retries,
except the bot, which swaps the Discord token for a session of its own and, on a 401, swaps it
again once.

## The Worker's endpoints

What the client calls, with the Worker's handler (in `apps/worker/src`).
Every call sends `credentials: 'omit'`, and `Authorization: Bearer <token>` only when there is a
token. No call sets a cache mode: the Worker answers `Cache-Control: no-store` where it matters.

| Calls | Worker |
|---|---|
| `GET /csvs`, `GET /csvs/:id/meta`, `GET /csvs/:id`, `PUT`/`PATCH`/`DELETE /csvs/me`, `GET /me`, `GET /aliases` | `routes/{list, get, upload, patch-meta, delete, me, aliases}.ts` |
| `PUT`/`GET`/`DELETE /leaderboards/:slug`, `GET …/meta`, `GET /leaderboards/:slug.kml`, `POST …/rename`, `POST …/listing`, `PUT`/`GET`/`DELETE …/live` | `leaderboard/{publish, get, delete, rename, listing, live}.ts`, denials in `leaderboard/scope.ts` |
| `GET /games-directory`, `GET /admin/listing`, `POST /admin/listing/:slug`, `POST /admin/leaderboards/:slug/status` | `leaderboard/listing.ts` |
| `GET`/`PUT`/`DELETE /backups/me/contexts[/:ctx]`, `HEAD`/`GET`/`PUT /backups/me/blobs/:hash` | `backup/{list, get-manifest, put-manifest, delete, blob}.ts` |
| `POST /fairdraw`, `GET /fairdraw/:code` | `fairdraw/{create, get}.ts` |
| `POST /s` (and `GET /s/:code`, which the browser follows) | `short/{create, resolve}.ts` |
| `POST /auth/refresh` | `routes/auth-refresh.ts` |

The passthroughs are the exception: they send `fetch(url, { signal })`
for the official API and `fetch(url)` for a sheet, with no credentials option and no token.

| Calls | Worker |
|---|---|
| `GET /official/{games, players, rounds/:game, submissions/game/:game/round/:n, submissions/user/:id, pending/:game}` | `routes/official.ts`: an allowlist of paths, the upstream's status and body relayed (502 when it can't be reached). Three tries: a network failure waits 150·n ms, a 429 or 5xx 600·n ms, any other status is `HTTP <n> for <path>` |
| `GET /sheets/:sheetId/:gid` | `routes/sheets.ts`: the public sheet's CSV. Not OK is `sheet <id>/<gid> → HTTP <n>` |

Not the Worker:
- **The TPG bot** at `botUrl`: `POST /v1/auth/discord-token` `{ token }` for a session, then
  `/v1/me`, `/v1/guilds/:guild/{games, seasons, rounds}/:id`, `…/games/:game/round-posts?…`,
  `…/rounds/:round/submissions?cursor=`, `…/photos/:photo?v=`, `…/games/:game/keys`,
  `…/keys/:key/revoke` and `POST …/actions/:name` (with an `Idempotency-Key`), each with the session
  as `Authorization`. Its errors are `{ error: { code, message } }`. Its contract lives with the bot,
  in its own repository.
- **Challonge**, through the site's own `/challonge/:slug` Pages Function:
  `GET /challonge/:slug?_=<now>` with `cache: 'no-store'`. Not OK is `Challonge fetch failed (HTTP <n>)`.
- **The World Cup's CSV**, wherever the config says: `GET <csvUrl>?_=<now>` with
  `cache: 'no-store'`. Not OK is `World Cup data fetch failed (HTTP <n>)`.

### The R2 routes

The data that holds real players' names is kept out of git, in R2, served by the Worker (D24,
D68). The client reads it from these routes, all `GET`, all with
`credentials: 'omit'` and no `Authorization` (the data is public, [D42](../../docs/decisions.md)),
each id URL-encoded. `sources.golden.test.ts` pins every request and what the client makes of
every answer (its `m5.*` groups), and `sources.test.ts` spells them out.

1. `GET /tournaments/:slug.json`: a tournament snapshot (`TournamentSnapshot`, `@tpg-kit/bracket`),
   the fallback when Challonge can't be reached. 200 with the
   snapshot; anything else (404 for none) or a body that isn't one means no snapshot, and
   `tournaments.load` then throws Challonge's error.
2. `GET /worldcup/config`: `{ pageUrl, csvUrl, organiser }` for the World Cup forecast.
   Not OK is `World Cup config fetch failed (HTTP <n>)`; no string
   `pageUrl` or `csvUrl` is `World Cup config is malformed`. `organiser` is optional (a fork's cup
   says "the organiser").
3. `GET /seasons/:id.json`: a season file (`SeasonFile`, `@tpg-kit/board`). 404 is
   `Unknown season: <id>`; another failure is `Season load failed: <n>`.
4. `GET /seasons/:id/files.json`: a season's downloads manifest, `{ files: [{ name, title, about,
   rows, bytes, columns }] }`. 404 is no downloads; another failure is
   `Season files failed: <n>`. **The manifest lists only files present in R2:** the client goes by
   the name alone, so the Worker (or the upload) must not list a file it doesn't hold.
5. `GET /seasons/:id/files/:name`: each CSV and read-me the manifest lists (the page links to them
   and zips them). The manifest's entry for the season file itself (`<id>.json`) links to route 3.
   Any other entry is left out.
6. `GET /seasons/:id.kml` (`seasons.kmlUrl`; built from the R2 season, and only for the season's
   server, D42) and `GET /aliases` (the map from R2).

Each needs the Worker's CORS headers and `Cache-Control: no-store, max-age=0` like the other
name-bearing answers.

## Known differences from the Worker

The client and the Worker disagree in these places; each is a follow-up:

- **A 503 `unavailable` board denial isn't recognised.** `leaderboard/scope.ts` answers 503
  `{ code: 'unavailable', message }` with `Retry-After: 5` when it couldn't ask Discord; `get`,
  `getMeta` and `getKml` throw `Load failed: 503` (`Meta …`, `KML …`) and drop the message and the
  wait. `BoardDenial` has no `unavailable`.
- **Retry-After is ignored** by `setListed` (the Worker sends one with its 429) and `patchMeta`
  (with its 503).
- `fairdraw.put` expects `{ code, spec_hash }` (its header says so), but the Worker returns
  `{ code }`; the hash is always computed here, which is the same value.
- A blob hash that isn't 64 lowercase hex never reaches the blob handler: the router answers 404,
  so `hasBlob` says false, `getBlob` null, and `putBlob` throws `Blob upload failed: 404 — Not found`.
- `getCsv` and `getMeta` for the id `me` meet the router's `/csvs/me` first and get a 405.
- `getCurrentUser` (`GET /me`) has no caller.
- The games, the bot and Challonge put ids into paths as they are, unencoded (a user id, a guild,
  a round, a slug). The R2 routes encode theirs.
- The bot reads a `Retry-After` in seconds only (a date gives none), and an exchange answer that
  isn't JSON reads as the bot being out of reach.

## The mock (`@tpg-kit/client/mock`)

The gallery, the tests and a site without a backend run on the mock: **this same client over an
in-memory fake of the community Worker** ([D40](../../docs/decisions.md)), with fakes for what the
client reads beside it. It's its own entry ([D39](../../docs/decisions.md)), so a site's production
bundle never carries it: nothing under `@tpg-kit/client` imports it (`entry.test.ts` walks both
graphs).

```ts
import { createMockApi } from '@tpg-kit/client/mock';

const { api, control } = createMockApi({ signedInAs: 'member' }); // api.kind === 'mock'
await api.leaderboards.loadSnapshot('spring-cup');                // { status: 'ok', … }
control.signIn('outsider');
await api.leaderboards.loadSnapshot('spring-cup');                // { status: 'denied', reason: 'not_member' }
control.fail('PUT /csvs/me', { status: 429, body: 'Too many uploads — slow down', headers: { 'Retry-After': '9' } });
```

### `createMockApi(options?)` → `{ api, control }`

| Option | Default | |
|---|---|---|
| `seed` | `'world'` | `'world'`, everything below; `'empty'`, nothing published (the cast still has its accounts) |
| `signedInAs` | nobody | a cast key (`'owner'`, `'member'`, `'outsider'`, `'admin'`, `'noScope'`, `'host'`) or an id |
| `origin` | `location.origin`, else `https://site.example.invalid` | the site's origin. The Worker builds a short link from the page's `Origin` header, which a fetch-level fake never sees, so the mock sends this one; the Worker's CORS allows it |
| `baseUrl` | `https://api.example.invalid` | the fake Worker |
| `botUrl` | `https://bot.example.invalid` | the fake bot; `null` for a site without one (the client then has none) |
| `challongeBase` | `<origin>/challonge` | absolute: the client's own default is a relative `/challonge` |
| `trackersSheetUrl` | `MOCK_TRACKERS_SHEET` (a made-up sheet) | the site's trackers sheet (`site.tracker.defaultSheetUrl`, a Google Sheets link): the fake Google Sheets serves the mock's trackers sheet at its CSV export, the URL the tracker asks. The shell passes the site's |
| `startTime`, `realTime` | 2030-03-14T12:00:00Z, false | the fakes' clock: it moves only with `control.advance`, or with real time from `startTime` |
| `randomSeed` | 1 | the seeded source behind codes and tokens |
| `gamesCache`, `storage`, `serverLabel` | none, in memory, the mock's registry | as `createApiClient`'s. Per-client state lives in these, the bot session and prefetch-once |
| `refreshConfigured`, `liveKeys` | true, true | the Worker has its Discord client secret (POST /auth/refresh) and its live-key secret (boards' live round) |

Same steps, same answers: a run is reproducible (`mock.test.ts` runs one twice and compares the
state, the codes and the tokens).

### The control API

- **People.** `cast` (the six synthetic accounts); `registerUser({ username, global_name?, guilds?,
  guildsScope?, admin?, id? })` adds one, only ever with an allowlisted id (`100000000000000001` to
  `…007`; the cast uses six, so one is free) and never a numeric guild id; `updateUser(who, patch)`;
  `signIn(who, { foreignApp? })` gives the client a fresh Discord session (`foreignApp`: issued to
  another app, which signs nobody in: D74); `tokenFor(who)` is a token without signing in;
  `signOut()`, `session()`; `expireSession()` (the token stops working, its refresh token renews it:
  `withAuth` recovers through POST /auth/refresh); `revokeSession()` (neither works: signed out);
  `discord({ guilds: 'unavailable', tokens: 'unreachable' })`: Discord can't list servers (the
  Worker's 503 `unavailable` and friends), or its token endpoint is down (the refresh's 502).
  `getToken` and `refresh` are the session as the client uses it.
- **The world.** `reset(seed?)` (also signs out and clears faults, latency and the request log);
  `edit((state) => …)` changes it directly; `setBotEvents(gameId, events)` sets a bot game's event
  feed (empty by default); `advance(ms)` moves the clock (rate limits, bot sessions, key expiry).
- **Faults.** `fail(route, fault, { times? })`: `fault` is `{ status, body?, headers? }` (any status;
  an object body goes as JSON), `'network'` (a TypeError, as fetch rejects) or `'malformed'` (a 200
  that isn't JSON). `route` is a route's name (the tables below, e.g. `'PUT /csvs/me'`,
  `'bot GET /v1/me'`, `'official GET /rounds/:game'`), a service (`'worker *'`, `'bot *'`,
  `'official *'` …) or `'*'`. Until `clearFaults(route?)`, or `times` requests. A fault on the
  official API or the bot reaches the Worker's own reads too: the passthrough relays it, a board's
  live round pauses.
- **Latency.** `latency(ms | 'never', route = '*')`, `clearLatency()`. `'never'` waits until the
  request is aborted.
- **Reading.** `state()` (the world as plain data), `requests()` (every request: who sent it, the
  URL, the route, the status or `'network'`/`'aborted'`, whether a fault answered), `clock`,
  `origin`, `urls` (with `trackersSheet`), and `fetch`, the fake network itself, for what the client
  doesn't cover: `fetchContractBeacon(contract, { fetch: control.fetch })` verifies a draw on the fake
  relays, and the tracker import reads its sheet and maps with it on a mock site (`siteFetch()`).

### The world

All synthetic ([D24](../../docs/decisions.md)): `player-a`…, `SERVER-A`…, `game-1`…,
`example.invalid` URLs, public landmarks for coordinates. `mock.test.ts` checks that the state holds
no 17-20-digit number but the allowlisted ids and links nowhere else (bar the drand relays, the
namespaces a KML names, and the trackers sheet's My Maps links, each to one of the mock's own maps). The seeds copy the golden tests' synthetic cases (`sources.golden.test-utils.ts`:
the official API's world, its sheet, the tournament, the World Cup's config, the bot's shapes) into
`src/mock/seed.ts`; runtime code never imports test code. The World Cup's CSV is a whole cup made there,
and so are the trackers sheet and its maps.

- **The cast.** `owner` (player-a; SERVER-A and SERVER-B; publishes most of it), `member`
  (player-b; SERVER-A), `outsider` (player-c; no TPG server), `admin` (player-d; moderates the Games
  page; SERVER-B), `noScope` (player-e; signed in without the `guilds` scope), `host` (player-f;
  SERVER-A; boards of their own).
- **Servers.** `guild-a` SERVER-A (alias `server-a-cord`), `guild-b` SERVER-B, `guild-c` SERVER-C:
  non-numeric ids, so none can be a real server's.
- **CSVs**: public with a server tag, list-only, private, public in another server. **Boards**:
  `spring-cup` (SERVER-A, approved, with the live round), `autumn-cup` (SERVER-B, featured),
  `open-cup` (no server), `hidden-cup` (private), `list-cup` (the member's allow list),
  `pending-cup`, `muted-cup` (hidden by a moderator) and `winter-cup` (ended by an admin). A backup
  with its blob (`MOCK_BACKUP`, "Spring Cup": a real context file, `src/mock/backup-seed.ts`, so it restores),
  a Fair Draw contract (`MockDraw1`) and a short link (`MockLnk1`), the alias map,
  two tournaments (one only the Worker has) and the registry's two seasons (`tpgtournament3` underway, 23
  entrants; `tpgtournament2` complete, 12; each on Challonge and in the Worker:
  `MOCK_SEASON_TOURNAMENTS`), the World Cup's config and a whole cup's CSV (17 groups
  of four, `player-a` to `player-bp`, in its group stage: `MOCK_WORLDCUP`), two seasons with their
  downloads (`synthetic-season-a`, and the Season Explorer's under its id, `mystery-gauntlet-season-1`:
  the cast's six over five rounds, `MOCK_EXPLORER_SEASON`), the official API's games and one sheet, and the bot's game, season, rounds,
  submissions, a photo and the live round's key.
- **The trackers sheet** (`MOCK_TRACKERS`), in the columns the tracker reads: Alpha TPG's
  seasons 1 and 2 on SERVER-A and Beta TPG on SERVER-B (My Maps maps, `mid` `mock-alpha-1` …),
  spring-cup's published KML on SERVER-A (a direct `.kml` link to the fake Worker, which the import
  sends signed in), Gamma TPG on SERVER-C (nobody in the cast is there) and Delta TPG with no server,
  so those two are in nobody's scope. Hosts are the cast's. Each My Maps map is the boards' generator
  over the whole cast (`boardSnapshot`, the points a little way off the landmarks the boards use),
  written by `snapshotToKML` (`trackerMaps()`), so an import there finds the cast, `player-a` to
  `player-f`. The `empty` world has no sheet (a 404) and no maps.
- **A dataset's Google Sheet** (`MOCK_DATASET_SHEET`): the one sheet the CSV editor can
  link, five made-up spots. The `empty` world has none.
- **A My Maps map of areas** (`MOCK_AREA_MAP`, `mid` `mock-area-1`): what Proximity's polygon
  filter and KML overlay load (the trackers' maps are points only): two simple shapes, a box and a
  triangle with no real place's boundary, and one marker. It's served beside the trackers' maps and
  isn't on the trackers sheet. The `empty` world has none.
- **drand.** The relays serve quicknet round 29168212, a real, public round copied from
  `@tpg-kit/fairdraw`'s tests (`src/mock/drand-rounds.ts`); the seeded contract is drawn at that
  round's time, so a draw verifies on real randomness. Any other round is a 404.

The exports `MOCK_CSVS`, `mockBoard`, `MOCK_BACKUP`, `MOCK_LIVE`, `MOCK_SEASON` … are that world,
for a test's expectations or for seeding the Worker's R2. `MOCK_UNREADABLE_BACKUP` (a manifest whose
YAML is no context) and `storeBackup` let a test put a backup the restore refuses
in its place.

### What the fake Worker serves

Each answer (status, body, `Retry-After` and the other headers) follows the Worker's handler for it,
named per route below (the files are in `apps/worker/src`). The routes are matched in `router.ts`'s
order, every answer gets its CORS headers (`lib/cors.ts`) and a throw is a 500 `Internal error`
(`index.ts`). The canonical CSV is `@tpg-kit/import`'s
`buildCanonicalCsv`, whose code is the Worker's `lib/canonicalize.ts` (they differ only in comments).

| Route (its fault name) | Worker |
|---|---|
| `OPTIONS *` | `router.ts`, `lib/cors.ts` |
| `POST /auth/refresh` | `routes/auth-refresh.ts`, the fake Discord's token endpoint behind it |
| `GET /me`, `GET /aliases` | `routes/me.ts`, `routes/aliases.ts` (the mock's synthetic map, djb2-versioned) |
| `GET /csvs`, `GET /csvs/:id/meta`, `GET /csvs/:id` | `routes/list.ts`, `routes/get.ts`, `lib/permissions.ts` |
| `PUT`, `PATCH`, `DELETE /csvs/me` (else 405) | `routes/upload.ts`, `routes/patch-meta.ts`, `routes/delete.ts`, `router.ts`, `lib/validate-permissions.ts`, `lib/display-name.ts` |
| `POST /s`, `GET /s/:code` | `short/create.ts`, `short/resolve.ts`, `short/types.ts` |
| `POST /fairdraw`, `GET /fairdraw/:code` | `fairdraw/create.ts`, `fairdraw/get.ts`, `fairdraw/types.ts` |
| `GET /official/*`, `GET /sheets/:sheetId/:gid` | `routes/official.ts`, `routes/sheets.ts` (the fake upstreams behind them: `official GET /<path>`, `sheets GET /:sheetId/:gid`) |
| `GET`, `PUT`, `DELETE /backups/me/contexts/:ctx`, `GET /backups/me/contexts` | `backup/list.ts`, `backup/get-manifest.ts`, `backup/put-manifest.ts`, `backup/delete.ts`, `backup/validate.ts`, `backup/limits.ts` |
| `HEAD`, `GET`, `PUT /backups/me/blobs/:hash` | `backup/blob.ts`; `router.ts` takes only 64 lowercase hex |
| `GET /seasons/:id.kml` | `seasons/get.ts` (for the season's server; built from the R2 season) |
| `GET /games-directory`, `GET /admin/listing`, `POST /admin/listing/:slug`, `POST /admin/leaderboards/:slug/status`, `POST /leaderboards/:slug/listing` | `leaderboard/listing.ts` |
| `GET`, `PUT`, `DELETE /leaderboards/:slug`, `GET …/meta`, `GET /leaderboards/:slug.kml`, `POST …/rename` | `leaderboard/get.ts`, `publish.ts`, `delete.ts`, `rename.ts`, `scope.ts` |
| `GET`, `PUT`, `DELETE /leaderboards/:slug/live` | `leaderboard/live.ts`, `live-config.ts`; the round is read off the fake bot with the board's key, as `live-bot.ts` reads it |
| anything else | `router.ts`: 404 `Not found` |
| `GET /tournaments/:slug.json`, `/worldcup/config`, `/seasons/:id.json`, `/seasons/:id/files.json`, `/seasons/:id/files/:name` | the R2 routes above (public, `no-store, max-age=0`, 404 when R2 has nothing) |

The other fakes:
- **The official API and Google Sheets**, behind the passthroughs: the seed's answers; 404
  `Not found` for what they don't hold (what the real services say then isn't recorded), but for a
  player the official API knows (in its `players`, the cast) with no submissions: an empty list, as
  the official API answers a player with none. An id it doesn't know is its 404.
- **Challonge** (`challonge GET /:slug`): the seeded tournaments' module pages (`synthetic-cup-1` and the
  registry's two seasons); 404 otherwise.
- **The World Cup's CSV** (`worldcup GET csv`), at the URL the config gives.
- **The drand relays** (`drand GET /v2/chains/:chain/rounds/:round`), at fairdraw's
  `DEFAULT_RELAYS`.
- **Google Sheets, to the browser** (`sheets GET /spreadsheets/d/:id/export`): the mock's trackers
  sheet at the CSV export of `trackersSheetUrl` (the same sheet and tab, as `@tpg-kit/tracker`'s
  `sheetCsvUrl` builds it), `text/csv`. Any other sheet or tab is nobody's here (a TypeError).
- **Google Sheets a dataset follows** (`sheets GET /spreadsheets/d/:id/export?gid`): the CSV
  editor's "Google Sheet, kept in sync" reads a tab's CSV export. The world holds one shared sheet,
  `MOCK_DATASET_SHEET` (a made-up id, tab 0, "Mock spots": five made-up spots, the last without a
  location), `text/csv` with the file name Google gives it (`<title> - Sheet1.csv`). Another sheet or
  tab isn't shared with anyone here: a TypeError, as a browser gets for a sheet that isn't.
- **My Maps** (`mymaps GET /maps/d/kml`): each map's KML (the trackers' and the map of areas) at `https://www.google.com/maps/d/kml?mid=<mid>`;
  a `mid` it hasn't got is a 404. `'worker *'` doesn't cover it; `'sheets *'` covers the three sheets routes.
- **The TPG bot** (`bot <METHOD> <path>`). **Its contract lives in the bot's own repository. The
  actions below follow its list of them** (its `src/http/actions.ts` and `action-docs.ts`: the
  fields each requires and what each answers, where those files say); **the rest is
  modelled on what the client expects** (`bot.ts`, `bot-types.ts`) and on what the Worker's live round
  reads. The exchange
  (`POST /v1/auth/discord-token`) swaps a Discord token for a session; every other call takes the
  session (or a `tpgb_` game key) as Bearer; refusals are `{ error: { code, message } }` in the
  fake's own words, a 429 with `Retry-After` in seconds; submissions come two to a page; actions need
  an `Idempotency-Key`, and a retry gets the first answer. It knows `round.open` and `round.close`
  for a round by id, and without one, as the host tool's bot store sends them: `round.open`
  with a `gameId` opens a new round in the game's running season with the title, targets and length
  sent (`{ roundId, title, posted }`, `posted` 'ok' when a start post would go up), refused while a
  round is open there; `round.close` with a `gameId` closes the open one (`{ outcome }`, 'posted'
  with words of the host's or the game's own). Also `season.create` and `submission.review`, and a
  host's decisions on a post as the host tool's Review sends them: `submission.verify` (a post
  with a coordinate), `.reject` and `.request_edit` (with a reason of 3 to 200 characters, kept as the
  reason the player is told), `.ignore`, `.reopen`, `.accept_edit` (the player's held edit applied: what
  `heldEdits` holds for the post, empty unless set) and `.dismiss_edit` (a held edit settled) and
  `entry.correct` (a coordinate moved, or a first one added). Each needs `expected_version` (a 400
  `invalid` without it) and is refused with a 409 `stale` unless it is the post's version, which it then
  moves on by one (`{ version }`). And what the host tool's Communications page and round bar send,
  each with a `gameId`: `round.announce` (a message in the thread, `{ posted: 'ok' }`),
  `round.remind` (its `text` optional, the `userIds` pinged, `{ pinged, pingedRole, posted }`, refused
  with a 409 `no_open_round` unless a round is open), `round.post_results` (a closed round's, by
  `roundId`, once, `{ posted: 'ok' }`) and `round.edit_post` (a `kind` of start, end or results, the
  bot's post about the round named, else the latest, `{}`); no text where one is required is a 400
  `invalid`. And the bot card's `game.create` (a `thread`, its link or id, and a `title`: a game there with
  its season 1, the person asking its host, `{ gameId, title, seasonId, seasonNumber, threadId }`) and
  `game.rename` (by one of the game's hosts, `{ gameId, title }`: the bot's own answer isn't in the files
  read), people only, a title 1 to 100 characters. The 409s' codes and these refusals' words are the
  fake's own; the bot documents only the statuses. Any other action is a 404. A game's event feed
  (`GET /v1/guilds/:guild/games/:game/events?limit=&after=`, `{ events, cursor }`) is empty unless
  `setBotEvents` fills it; the Worker's live read pages it first, as `live-cache.ts:92` →
  `live-bot.ts:104-123` does, so the real Worker over this bot reads a round rather than pausing.

### Where the mock differs from the Worker

- **Guild ids aren't numbers** (D18). The Worker takes a CSV's server tag only as a Discord
  snowflake (`patch-meta.ts:118-131`) and answers anything else 400 at `:41-44`; the mock also takes
  one of its registry's own ids, and goes on to the membership checks (`:80-96`). Three contract
  scenarios depend on this, and their citations say so.
- **No caches.** The Worker keeps a resolved token for 60 s, a server list for five minutes and a
  live round for 45 s (its last good copy for ten minutes while the bot is down), and with a copy it
  reads the round only when the bot's event feed has moved on. The mock asks every time (the feed,
  then the round), so an expired token, a changed membership or a downed bot shows at once, and a
  downed bot has no last good copy.
- **No legacy boards, no seeded moderation, no service keys.** `scope.ts:27-34` and
  `listing.ts:58-64` name five real boards; the mock's moderation starts from its own seed. With no
  `SERVICE_KEY_*` secrets, a `tpgsk_` key is always an unknown one (401).
- Unreachable here: the Worker's 503 when R2 can't be read, and its 409/500 for an unreadable stored
  meta. The webhook ping for a listing request isn't sent.

### Gallery states

| State | How |
|---|---|
| signed out | `createMockApi()` (the default), or `control.signOut()` |
| signed in: owner, member, non-member, admin, no `guilds` scope | `signedInAs:` / `control.signIn('owner' \| 'member' \| 'outsider' \| 'admin' \| 'noScope')` |
| a token issued to another app | `control.signIn('admin', { foreignApp: true })`: no sign-in on any route, the admin pages' 401 (D74) |
| a session that ran out / was revoked | `control.expireSession()` (renewed on the next 401) / `control.revokeSession()` (signed out) |
| empty | `createMockApi({ seed: 'empty' })`, or `control.reset('empty')` |
| seeded | the default, or `control.reset()` |
| a board: ok, not found, denied (sign in, reconnect, not a member) | `spring-cup` as a member; `no-such-cup`; `spring-cup` signed out, as `noScope`, as `outsider` |
| a board, a CSV: hidden (404) | `hidden-cup`, the outsider's CSV, as anyone else |
| the live round: on, refused, unreachable, paused | `spring-cup` as a member; as `outsider`; `discord({ guilds: 'unavailable' })`; `fail('bot *', 'network')` (paused `bot`), or revoke `key-1` on the bot (paused `key`) |
| Discord can't say who's in which server | `control.discord({ guilds: 'unavailable' })`: the 503s (`Directory failed: 503`, `Load failed: 503`, `Patch failed: 503 — …`) |
| rate limits (429 with `Retry-After`) | do it twice: upload, publish, a backup, a listing toggle (`advance(ms)` waits it out) |
| conflicts and refusals (400, 403, 404, 409, 413) | the world gives them: someone else's slug (`pending-cup`), a private board listed, missing blobs, a 4 KB short link … (the contract suite has one of each) |
| any other answer: 500, 502, 503, any status | `control.fail(route, { status, body?, headers? })` |
| a network failure, malformed JSON | `control.fail(route, 'network')`, `control.fail(route, 'malformed')`; the whole site offline: `control.fail('*', 'network')` |
| slow, or never answering | `control.latency(ms, route?)`, `control.latency('never', route?)` |
| the bot down / refusing | `control.fail('bot *', 'network')` / as `member`, a host's call (`not_host`) |
| no bot at all | `createMockApi({ botUrl: null })` |

### The contract suite

`contract.test-utils.ts` holds the scenarios (113: every Worker route the client calls, and the bot,
the passthroughs and the R2 routes); `contract.test.ts` runs them against two subjects, which must
give the same outcome (the value, or the error's class, message, status, `Retry-After`, denial
reason and bot code):

1. **the real client over a scripted Worker double**, whose every answer is the Worker's,
   from the catalogue there (each entry cites the handler it follows; the generic ones are
   `golden.test-utils.ts`' RESPONSES, with the Worker's CORS headers on every Worker answer). The
   double checks each request's method, path and query only; the request-equivalence goldens
   (`client.golden.test.ts`, `sources.golden.test.ts`) pin its headers, body and credentials;
2. **the mock**, which works the answers out from its world. Each of its raw answers is also held
   against the script's: the same requests in the same order, the same statuses, and the headers
   the Worker sets (`Retry-After`, and a `Retry-After` where the Worker sends none,
   `Cache-Control`, `Content-Type`, `Content-Disposition`, `Location`, the CORS ones). That sees what
   the client discards (a `Retry-After` it never reads, a cache header).

So, in what the suite compares (the client's outcome, and each answer's status and those headers),
the mock can't drift from the Worker nor from the client. What the client never reads of a body
isn't compared. A **mutation check** in the same file changes one of the mock's answers at a time away from
the Worker's (a text, a status, a `Retry-After`, a cache or CORS header, a field a non-owner
mustn't see, an order) and requires the suite to fail. The bot's scenarios follow what the client
expects of the bot, and the R2 routes' the list above. `apps/worker`'s
`test/miniflare/contract.test.ts` runs the same 113 scenarios on the Worker itself (Miniflare, on
the mock's world).

## Tests

- `auth-fetch.test.ts` (3), `board-settings.test.ts` (8) and `games/community.test.ts` (5). The
  session, the board backend and the servers registry come in as arguments; `board-settings`'s
  allow-list fixture uses two digit runs that no alias holds.
- **Golden digests, the Worker's own API** (`client.golden.test.ts`): 5,934 cases in
  39 groups, one per call. Each call runs on generated inputs (tokens absent, null, empty or set;
  ids and slugs that need encoding; both Worker URLs, with and without a trailing slash) against 27
  canned answers (200 in each body kind, 204, 400, 401 plain and as a denial, 403 in each denial,
  404, 409 plain and with `missingBlobs`, 413, 429 with Retry-After in seconds, as a date and none,
  500, 502, 503, malformed JSON and a network failure), plus the live feed's own shapes,
  `withAuth`'s retry flows and the pure helpers. Each case records every request (URL, method,
  headers in order, credentials, cache, body, signal), when the session was asked for a token or a
  renewal, and the result or the error (class, name, message, status, Retry-After, reason).
  `golden.test-utils.ts` says how the digests are recorded; a second run goes through the global
  fetch instead of an injected one.
- **Golden digests, everything else** (`sources.golden.test.ts`): 1,859 cases in 42
  groups. 31 groups (1,495 cases) are the games (each fetcher against eleven answer scripts: 429 then
  OK, three 5xx, three network failures, a failure then OK, 400, 401, 403, 404, malformed JSON, an
  abort; each loader over a synthetic world with one route at a time failing; the prefetch; the
  community boards against six directory answers and five storage states), the bot (reads, the
  exchange and its failures, the 401 re-exchange, an expiring, forgotten and shared session, paging
  to the 50-page cap, photos, keys, actions), Challonge and the World Cup's CSV, in both Worker URLs
  and the `/tpg-*` passthrough paths. Each case records every request (and how many arguments fetch
  got), every Games cache call (key, TTL, hit), every storage read and write, every retry's wait,
  every warning, the session's token asks, and the result or the error. 4 groups (156 cases) read
  tournament snapshots, `load`'s fallback, seasons and downloads from the Worker, and 7 groups (208
  cases) pin the R2 routes. `sources.golden.test-utils.ts` says how the digests are recorded; a
  second run goes through the global fetch.
- **The contract suite** (`contract.test.ts`, with the mutation check) and **the mock's own
  behaviour** (`mock/mock.test.ts`: the control API, faults, latency, the clock, the relays, the
  trackers sheet and its maps with a whole import over them (`@tpg-kit/browser`'s importer), every
  gallery state, D24), and the entries kept apart (`entry.test.ts`): see [the mock](#the-mock-tpg-kitclientmock).
- **The new code's own behaviour** (`client.test.ts`, `sources.test.ts`): the options, fetch called
  as a plain function with its arguments and looked up at call time, the session's two
  functions, one backend under the board loaders, the refresh's signal, the verify link's origin,
  the short-link helpers; the passthroughs' defaults, no bot, a bot session per client, no Games
  cache and `@tpg-kit/browser/caches` as one, the directory's storage, the server labels and the
  palette, `prefetchGamesData` once per client, and the R2 routes spelled out.
