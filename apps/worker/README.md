# worker

The community Worker: community CSVs, published boards and their live round, the Host tool's cloud
backups, short links, Fair Draw contracts, the official API's and Google Sheets' passthroughs, and the
site's R2 data (D68). One R2 bucket, `CSV_BUCKET`; no KV, D1 or Durable Objects. The client is
`@tpg-kit/client`; the mock it runs on (`@tpg-kit/client/mock`) answers as this Worker does, and the
contract suite holds both to the same scenarios.

The sections below take the Worker part by part; the contract suite and a replay hold it to recorded
answers (below). The runbook near the end has the owner's steps to the preview and to production, and
the last section how production runs now.

```bash
pnpm --filter worker test         # the gate, the config, the router's table, the contract suite and the replay (Miniflare)
pnpm --filter worker typecheck    # src (workers types), test/ (+ the client's wire types), test/miniflare and test/mock (DOM)
pnpm --filter worker build        # wrangler deploy --dry-run --env preview into dist/: builds, deploys nothing
pnpm --filter worker dev          # wrangler dev on the local top level: a local R2 simulation, port 4119
pnpm --filter worker run deploy -- --env preview|production   # the Worker's only way to deploy; the root's pnpm deploy:* runs it (below)
pnpm --filter worker run parity --preview <url> --production <url> --list <file>   # the owner's parity pass
```

## The scaffolding

The entry, the router, the types, CORS, the read-only gate, the config and the harness.

**Layout.** `src/index.ts` (the entry), `src/router.ts`, `src/types.ts` (the wire types) and
`src/lib/cors.ts`. The router has the community routes plus the five R2 routes of D68 (`GET
/tournaments/:slug.json`, `/worldcup/config`, `/seasons/:id/files.json`, `/seasons/:id/files/:name`,
`/seasons/:id.json`), after the season's KML, as the mock has them. The handler modules: `routes/`,
`leaderboard/`, `seasons/`, `short/`, `fairdraw/`, `backup/`, `data/`. `src/lib/read-only.ts` is the
gate, `src/lib/servers.ts` the server list (below).

**Environments (D70).** `wrangler.toml`'s top level is local only: its own name, a local bucket name, no
routes, no secrets. `[env.preview]` and `[env.production]` list their own bindings and vars (wrangler
doesn't inherit those). Production has its Worker's name, bucket, custom domain and the site's
`/s/*` route, so its secrets stay with it. The preview reads the
production bucket, behind `READ_ONLY = "1"`, on workers.dev, with no secrets and no `BOT_API`.
`send_metrics = false`, and `scripts/wrangler.mjs` runs wrangler with metrics and error reports off.
`DISCORD_CLIENT_ID`, the site's public app id, is in production's and the preview's vars
(D73: written in by script, allowed in this file by the privacy allowlist's entry); the local top level
has none. The deploy guard refuses a production or a preview deploy without it, or with one that isn't 17
to 20 digits and nothing else (a blank or padded id: the Worker would refuse every token; none on the
preview: D74's check would be off there), and never shows it.

**The deploy guard.** `scripts/deploy.mjs` is the `deploy` script and the `build` script: it refuses a
deploy without `--env preview|production`, and passes on only `--dry-run`, `--minify`, `--outdir`,
`--message` and `--tag` (a `--var`, `--name` or `--config` could switch the gate off or aim the deploy
at production). `--quiet` is its own: the build lists no bindings in its log. pnpm 10 hands the script
the `--` of `pnpm run deploy -- --env preview`: the one in front is dropped, a `--` anywhere else refused (both
scripts; `test/deploy.test.ts` runs every deploy command this README and the scripts' usage give through
the guard, as written and as a dry run). Both scripts give wrangler `wrangler.toml` by path
(`--config`), so it deploys with the config the guard checked, and start nothing while a stray config is
there: a `wrangler.json` or `wrangler.jsonc` from `apps/worker` up to the checkout's root (wrangler,
left to look, takes those first, walking up) or a `.wrangler/deploy/config.json` redirect. The dev
server takes no `--config` of its own, and runs on this machine only: `--remote` (`-r`, `--remote=…`, in
any environment, the top level's included) is refused, since a remote session runs the Worker on
Cloudflare with that environment's bucket, and no binding in `wrangler.toml` may set `remote`. Never run `wrangler deploy` here directly. It also reads the preview's config as wrangler does and refuses a preview
without `READ_ONLY`, with any var but `ALLOWED_ORIGINS`, `DISCORD_CLIENT_ID` and `READ_ONLY` or any
binding but `CSV_BUCKET`, and (a real deploy) with an empty `ALLOWED_ORIGINS` or without a
`DISCORD_CLIENT_ID` of production's shape; `scripts/wrangler.mjs`'s
command line runs only `dev`, and the scripts test pins every package script.

**The read-only gate (D69).** With `READ_ONLY` set (anything but unset or empty, a JSON
var's boolean or number and `"false"` included), `index.ts` answers every method but GET, HEAD and
OPTIONS 403 `{"code":"read_only"}` (no-store, with the CORS headers) before routing, except
`POST /auth/refresh`, which stores nothing; and the handlers get a bucket whose `put`, `delete`,
`createMultipartUpload` and `resumeMultipartUpload` throw. `test/miniflare/read-only.test.ts` runs every
route with every method on a seeded bucket and checks its keys, etags, sizes and upload times are
unchanged.

**CORS (D71).** The allow-list is the `ALLOWED_ORIGINS` var (comma-separated origins), which `index.ts`
hands to `lib/cors.ts` before routing; any localhost origin is allowed besides. Production's is the
site's one origin; the preview's is empty until the runbook gives the preview its origin.
`test/cors.test.ts` tests it against the var.

**The server list (D72).** `src/lib/servers.ts` binds Cellery's list (`apps/cellery/src/servers.ts`,
through its `cellery/servers` entry) with `@tpg-kit/base`'s `createServerRegistry`, and exports
`TPG_SERVERS`, `serverById` and `resolveServer`. Its importers (guilds, scope, publish, live,
live-config, patch-meta) import it. depcruise allows this one edge from an app to
another (`app-worker-only-cellery-servers`) and no other (`app-no-other-app`).

**The tests.**
- `test/router.equivalence.test.ts`: the router against the recorded dispatch table
  (`test/__fixtures__/router-goldens.json`, 309 cases: every route with every method, the paths near
  them, the origins, the 500 guard), every handler a stand-in, and every one of them reached.
- `test/cors.test.ts`, `test/read-only.test.ts`, `test/deploy.test.ts` (the guard, and wrangler.toml as
  wrangler reads it, compared, never shown), `test/wire-types.test.ts` (D72: the wire types against the
  client's, at compile time).
- `test/miniflare/`: the harness, the contract suite and the gate on a running Worker (below).

**The contract subject (D72).** `test/miniflare/contract.test.ts` runs `@tpg-kit/client/contract` (113
scenarios) on this Worker in Miniflare 5 (workerd), a fresh instance per scenario, on the mock's world:
the bucket seeded with `mockR2Objects`, the Worker's own requests (Discord's API as the cast's accounts,
the official API, Sheets, the bot) answered by the mock's fakes (`control.outbound`), its clock the
mock's (an `x-tpg-clock` header the test build reads), and `cellery/servers` the mock's servers. Every
scenario is judged. `build.test-utils.ts` bundles any entry.
- The cost: a fresh instance is ready in about 0.2-0.45 s; seeding its bucket (55 objects) takes another
  0.45-0.9 s, most of it R2's first access. The suite runs six at a time: about 70 s for 113 scenarios on
  this machine (about 100 s one at a time). Workable; if it needs to be faster, one instance per worker
  restarted between scenarios with `setOptions` (about 0.12 s: a fresh isolate, and the in-memory bucket
  survives, so it would be reset by its listing's etags) would take it to about 0.2 s a scenario.
- Known limits: R2 stamps an object's `uploaded` time itself, so the backups' rate limit
  (`put-manifest.ts:51`) sees the seeding's real time, not the mock's (the test build
  gives the objects the Worker writes the mock clock's time: below); and a Miniflare outbound that
  throws reaches the Worker as a 500, so the harness turns a network failure into a fetch of a closed
  port, which rejects as a lost connection does (workerd logs it; the harness hides that line).

## Auth, scope and the community CSVs

Who a caller is, what server scope allows, and the community CSV routes: `lib/{auth, guilds, admins,
permissions, sanitize, limits, display-name, canonicalize, validate-permissions, service-keys}.ts`,
`leaderboard/{scope, types}.ts`, `routes/{list, get, upload, patch-meta, delete, me, aliases,
auth-refresh}.ts` and `scripts/service-key.mjs`. Unit tests (`lib/{cors, guilds, permissions}.test.ts`,
`routes/auth-refresh.test.ts`) sit beside their files in `src/`; the others are in `test/`.

**Auth.** A request's `Authorization: Bearer` token is resolved at Discord's `/users/@me`
(`lib/auth.ts`) and kept a minute per isolate; a refusal is never kept. D74: where
`DISCORD_CLIENT_ID` is set the token must also be that app's (Discord's `/oauth2/@me`), or it signs
nobody in, on every route; the local top level sets none. A service key (`tpgsk_…`) is
never sent to Discord. Which TPG servers someone is in comes from `/users/@me/guilds` with their own
token (`lib/guilds.ts`), cut to the known servers (`lib/servers.ts`, Cellery's list: D72) and kept five
minutes, in the isolate and the colo's Cache API. The moderators are the `ADMIN_DISCORD_IDS` secret and
nothing else (`lib/admins.ts`). `leaderboard/scope.ts` is the server rule the boards, the live round
and the season KML apply: something in a server is for its members, its owner and
the moderators (401 `sign_in`, 403 `reconnect` / `not_member`, 503 `unavailable`); a label nobody knows
fails closed. `POST /auth/refresh` adds `DISCORD_CLIENT_SECRET` and relays Discord's answer; without
the secret it's a 503 (the preview has none, D69).

**The community CSVs.** One per Discord account, at `csvs/<id>.csv` and `.meta.json`. The Worker
re-canonicalises and sanitises every upload with its own `lib/canonicalize.ts` and `lib/sanitize.ts`
(D72: they differ from `@tpg-kit/import`'s), and `lib/permissions.ts` says who sees what: public (and a
meta older than permissions) for anyone, list for the owner and the allow list, private for the owner;
anyone else gets a 404. The allow list and a server tag are stripped for whoever may not see them.

**The details.**
- `lib/guilds.ts`, `leaderboard/scope.ts`, `routes/patch-meta.ts` import the registry from
  `./servers` / `../lib/servers` (D72).
- `routes/aliases.ts` (D68): the map is read from R2 at `data/aliases.json` (`ALIASES_KEY`), uploaded
  without ids in its original order, so the djb2 version is the one the bundle had. Only
  `canonical_name` and `aliases` come out of an entry, whatever else it holds, in the list form or an
  id-keyed record. It's built once per version of the object (a conditional get on its etag, so an
  upload shows at once), and a missing or unreadable object is a 503 (no-store), never an empty map
  the client would keep for an hour.
- `routes/patch-meta.ts` (D72): a server tag that's an id the registry holds is taken besides a
  snowflake; every real id is one, and the mock's ids pass.
- `lib/validate-permissions.ts`, `lib/limits.ts` (D72): the allow-list rule (`DISCORD_ID_RE`,
  `MAX_ALLOWED_USERS`) is `@tpg-kit/import`'s, through its `@tpg-kit/import/allow-list` entry (the
  package's root brings DOM-typed code this program can't take).
- The unit tests use the mock's server ids, and guilds.test.ts mocks `cellery/servers` with the mock's
  servers; cors.test.ts takes production's `ALLOWED_ORIGINS` (D71).

**Service keys.** `pnpm --filter worker run service-key <name>` (no `--`: pnpm would pass it on)
prints a new key (for the service, handed over privately) and its SHA-256 (for the Worker). The owner
stores the hash with `pnpm exec wrangler secret put SERVICE_KEY_<NAME> --env production` in
`apps/worker`, with `WRANGLER_SEND_METRICS=false` (the script prints `npm`/`npx` forms), and
revokes with `secret delete`.

**The tests.** `test/auth-scope.test.ts` (the token cache, service keys never sent, the moderators from
the secret only, every answer of `checkScope`, on a Discord fake), `test/csv-permissions.test.ts`
(public, list and private; the allow-list rule), `test/miniflare/community.test.ts` (the aliases route
on Miniflare's R2: names only, the version, the etag cache, the 503; the patch's server tag). The
harness sends its requests with
`credentials: 'omit'`: with credentials, Node's fetch turns a 401 to a request whose body was a stream
into a network error (the Fetch standard's step for a browser asking its user).

## Short links, Fair Draw, the passthroughs, backups and the R2 data

Short links, Fair Draw contracts, the two passthroughs, the Host tool's backups and the season KML:
`short/{types, create, resolve}.ts`, `fairdraw/{types, create, get}.ts`, `routes/{official,
sheets}.ts`, `backup/{limits, validate, list, get-manifest, put-manifest, delete, blob}.ts` and
`seasons/get.ts`, with the unit tests `backup/list.test.ts` and `seasons/get.test.ts`. The five R2 data
routes are in `data/`.

**The rules.**
- *Short links* are anonymous: `POST /s` stores a URL only when its origin is the app's
  (`lib/cors.ts`'s `isAllowedAppOrigin`, which reads `ALLOWED_ORIGINS`, D71) or a localhost one, at
  most 4,096 characters, and `GET /s/:code` 302s to it, no-store. With the preview's empty list only
  localhost passes, until it has its origin.
- *Fair Draw* contracts are immutable, by code, served cacheable for a year.
- *The passthroughs*: `GET /official/*` forwards only the official API's read endpoints the app uses
  (numeric ids); `GET /sheets/:sheetId/:gid` only the two official seasons' sheets.
- *Backups* keep every route to the caller's namespace (`backups/<id>/`). The manifest goes last, only
  once its blobs are all up (else 409 with the missing ones). Manifests of a context are 60 s apart,
  timed off the upload time R2 stamped on `latest.json`, never the client's `updatedAt`. The limits:
  20 contexts, 4 MiB a manifest, 8 MiB a blob, 200 MiB of blobs a user, ten versions kept.

**The season KML.**
- `seasons/get.ts` (D68): the season is `data/seasons/<id>.json` in R2, the object `GET
  /seasons/:id.json` serves, and its KML is `@tpg-kit/board`'s `seasonToKML`, through its own entry,
  `@tpg-kit/board/season-kml`. (The package's root reaches DOM-typed code the Worker's program can't
  take, as `@tpg-kit/import`'s does.)
  - It's built once per isolate per etag: a conditional get per request, so an upload shows at once.
  - The id is decoded and must be a plain name (below). An unknown season is a 404; a file that isn't
    a season is a 503 `Season unavailable`, no-store.
  - Scope and service keys apply. For the same synthetic season, the KML is the golden's byte for
    byte (the tests).
- `seasons/get.test.ts`: its env has a bucket holding a synthetic season named as the real one (two
  rounds, the last numbered 53), and it mocks `cellery/servers` with the mock's servers (D24).

**The R2 data routes (D68, D42).** `data/r2.ts` is the layout and the segment rule;
`data/{tournaments, worldcup, seasons}.ts` are the routes.
- *As the mock answers*: public, GET only (the router), `Cache-Control: no-store, max-age=0`, and a plain
  404 `Not found` where the bucket has nothing.
- *What they serve*: JSON as stored (`application/json`), and a download with the type it was
  uploaded with (by its extension otherwise).
- *Keys*: each path segment is decoded and must then be a plain name (letters, digits, `_` and `-`,
  dots too in a download's name; 128 at most) before it becomes a key, so no route reaches another
  prefix. The alias map stays behind `GET /aliases`.
- *The downloads' list* is filtered on every read. An entry stays when R2 holds its `files/<name>`,
  or when it's the season file's own entry (`<id>.json`) and the season is there. A list that
  doesn't read is a 503.

The owner stages the objects with a private script. It drops the alias map's ids and keeps its
order, so the version is the bundle's, and prints only keys, sizes and hashes.

**The tests.**
- `test/short-links.test.ts`: the guard's edges (look-alike hosts, userinfo, scheme, port, other schemes,
  relative URLs, the empty list).
- `test/backups.test.ts`: every route refuses a request without a session; each caller is kept to
  their own namespace; the rate limit's clock; every cap; blobs first; the version prune.
- `test/passthroughs.test.ts`: the allow-lists.
- `test/miniflare/data.test.ts`, on Miniflare:
  - the KML for every caller (service key, member, moderator, signed out, another server, an unknown
    key, an unknown season), and the alias map in D68's form, held byte for byte to the goldens
    (`test/__fixtures__/data-goldens.json`), on the same synthetic season and the same map
    (`test/miniflare/data-cases.test-utils.ts`, beside the Miniflare tests because it reads the mock);
  - the KML following an upload;
  - the data routes' public reads, the list's filter, the types and the segment rule.
- The harness (`build.test-utils.ts`'s wrapper) gives the objects the Worker writes `uploaded` on the
  mock clock, so the backups' rate limit runs on it (the 429 scenario); seeded objects keep R2's stamp,
  in real time, before the mock's.

## The boards

Published boards and the Games page: `leaderboard/{get, publish, delete, rename, listing}.ts`;
`publish.ts` imports the server registry from `../lib/servers` (D72). The unit tests
`leaderboard/{scope, service-key}.test.ts` sit beside their files.

**Who may do what.** A board's slug belongs to whoever published it first: a publish to someone
else's is a 409, the moderators' included, and a meta that won't read is a 503 (fail closed: no
takeover on a bad read). The owner republishes in place, at most every 3 s per slug. Publishing into
a server needs you to be in it, checked with Discord (`publishServer`: 403 not in it or reconnect,
400 unknown, 503 when Discord can't say); the meta stores the registry's label. Only the owner deletes
(four objects and the board's moderation entry) or renames (the snapshot, the KML and the live round's
sealed key move as their bytes, new before old, and the decision follows); a rename never takes a slug
that's in use, the owner's own included. Reading goes through `loadAndAuthorize` (`get.ts`), which the
live round builds on: visibility first (a hidden board is a 404), then the server's scope
(`checkBoardScope`). A service key reads a public board's KML and nothing else.

**Snapshots (D48).** Publish stores `JSON.stringify` of the snapshot the client sent: the JSON the
client baked, its `engine` field included, size-capped and otherwise opaque. The one change the
Worker makes: a board a moderator ended (`admin_final`) stays `final`. A read serves
the object's bytes as R2 holds them, never re-serialised, `no-store`.

**The Games page.** A board is listed when its host asked (`listed`), it's public, it's in a server
and a moderator approved or featured it; the directory shows the caller only their own servers'
boards (none signed out). A decision is bound to the owner it was made for, so a slug someone
reclaims goes back to the queue. The moderators are the `ADMIN_DISCORD_IDS` secret and nothing else
(`lib/admins.ts`), on a token issued to `DISCORD_CLIENT_ID`'s app (every route's check, D74,
`lib/auth.ts`: another app's token is a 401). Decisions live in `games-directory/moderation.json`;
with no file yet, the Worker starts from its seed (`listing.ts`, the five boards `scope.ts` places in
a server), and the first decision writes the seed plus itself. A file that's there but doesn't read or
parse, or isn't a map of decisions, is refused (D75): every decision, the moderators' queue and the
Games page answer 503 (no-store), and nothing writes the file, so a bad read never turns into a seed
that writes over every earlier decision. A board's own routes keep working
meanwhile, the file untouched: a rename or a delete leaves its decision where it is, a listing request
pings the moderators (nothing says it's approved), and the owner's meta says it's on no Games page.
`test/boards.test.ts` holds the file to its bytes after refused decisions. The mock always writes the
file, so the contract scenarios never meet it.

**The listing webhook.** A new listing request that will wait in the queue posts to
`LISTING_WEBHOOK_URL`, a secret, with mentions off and embeds suppressed; a failure never fails the
request. Unset, nothing is sent: the preview has none (D69, `test/deploy.test.ts`). Its message links
to the production site.

**The tests.** `test/boards.test.ts` (through the entry, on an in-memory bucket, Discord a fake): who
may publish, delete and rename, and into which server; the meta built from the token and the checked
payload; the stored and served snapshot; the moderators from the secret only, the app check,
owner-bound decisions, the directory's order and fields, ending a board; listing requests and their
limit; the webhook (none without the secret, once with it, quiet for an approved board, a failure
harmless); the owner's full meta. `test/miniflare/boards.test.ts`, on workerd and its R2: the bytes
stored and served, an object R2 holds served and renamed as it is, and the Worker's own requests
(Discord's only without the secret).

## The live round

The round in play on a published board: `leaderboard/{live, live-bot, live-cache, live-config}.ts`.
The unit test `leaderboard/live.test.ts` sits beside its files.

**Who sees it.** `GET /leaderboards/:slug/live` runs the access rule in its order, before the cache or
the bot is touched: the board's visibility and server scope (`loadAndAuthorize`), a live setup
(404 without one), the board in the game's very server (403 `not_member` once it's republished
elsewhere or to none), and the caller a member of that server by Discord's answer (401 `sign_in`, 403
`reconnect` / `not_member`, 503 `unavailable`). The owner and the moderators get no bypass: a viewer
sees nothing they couldn't see in the thread. Every answer is `no-store`. `PUT` (the bot key and the
board's salt, sealed with AES-GCM under `LIVE_KEY_SECRET` at `leaderboards/<slug>.live.json`, a fresh
IV each save; 503 without the secret) and `DELETE` are the owner's; deleting or renaming the board
takes the setup with it.

**The bot.** Read over HTTP at `BOT_API` (`/v1/guilds/<guild>/…`, the board's key as the bearer, no
redirects), only when someone is looking, and kept field by field to the feed's contract
(`@tpg-kit/board/live-feed`): no Discord id, post text, photo or message id leaves. There's no
default address: with no `BOT_API`, as with no `LIVE_KEY_SECRET`, the round says
`paused: 'bot'` and nothing is asked. The preview has neither (D69); production sets both (`BOT_API`
in wrangler.toml, the secret on the Worker). A key the bot refuses (401, 403) is `paused: 'key'`.

**The cache.** One copy per board in the colo's Cache API, under
`https://tpg-live.invalid/<slug>/<the setup's IV>`, so a new setup never reads an old one's copy and a
board never reads another's, even one holding the same setup byte for byte (a renamed board and a
reclaimed slug read afresh). A copy is fresh for 45 s; after that the bot's event feed (reads it
doesn't log) says whether anything changed. A copy is never served more than 10 minutes past the bot's
last confirmation, and a key that has stopped working ends it at once. Concurrent requests in an
isolate share one refresh. The cache holds no key or salt.

**The imports.** The feed's types and `livePlayerId` come from `@tpg-kit/board/live-feed`, a second
entry of the board package that brings nothing else (the root reaches DOM-typed code a Worker
program can't take), and the server list from `../lib/servers` (D72). The Worker depends on
`@tpg-kit/board`.

**The tests.** `src/leaderboard/live.test.ts` (89: the access rule in its order, setting
it up and switching it off, the key sealed and in no answer or log, the allowlist, reading the round,
the cache and the event feed, the paused states). `test/live.test.ts` (15, through the entry with the
real auth and server code, Discord and the bot fakes, the cache in memory): who sees it, the cache's
keys (per slug and setup, a copied setup, a rename, a reclaimed slug, a warm copy never served to
someone refused), and the paused states without `BOT_API`, without the secret and on the preview's
settings; after each case, every request the Worker made was Discord's or the bot fake's, under the
board's guild, with a key, following no redirect. `test/miniflare/live.test.ts` (6, on workerd and its
own Cache API, the mock's world): the copy kept per board, never served to someone refused, and the
paused states. The contract subject judges all 113 scenarios, the 10 live ones among them.

## Cellery for the deploy

What the Worker side needs to know of Cellery's Pages Functions and service worker (apps/cellery's
README has the rest):
- A board's link preview (`functions/leaderboard/[[path]].ts`) asks the Worker for the board's meta,
  anonymously: at the Pages variable `CSV_API_URL`, else `site.meta.ts`'s `workers.production`. The
  Functions build can't see the Vite mode, so the preview's Pages project sets `CSV_API_URL` to the
  preview Worker (the runbook), or its previews read production's.
- The service worker caches the build's Worker's anonymous GETs (NetworkFirst, 200s only), never a
  request with an `Authorization` header or another method: the preview build's, the preview Worker's.

## The offline verifier

`apps/verify`'s single-file `verify.html` reads a stored draw (`?c=<code>`) from the build's Worker,
`GET /fairdraw/:code` through `@tpg-kit/client` (none on a mock build); the download bakes the draw in, so a
file once saved asks the Worker nothing. `pnpm --filter verify check:offline` opens the built file in
Chromium from disk with the network blocked, every proof included. It isn't part of `ci:local` or the deploy:
run it after any change to the verifier.

## Recorded answers, and the preview

**The contract suite's recording.** `test/miniflare/contract.test.ts` judges all 113 scenarios on the
Worker, and its recording (`test/__fixtures__/contract-goldens.json`) holds each one as expected. A
token issued to another Discord app signs nobody in (D74): `test/miniflare/foreign-app.test.ts` sends
each request a signed-in caller makes with their token from another app, and each is answered as signed
out, the bucket left as it was.

**The replay.** `test/miniflare/replay-cases.test-utils.ts`: 48 seeded sequences of 50 requests over every route,
each signed in as one of the cast, signed out or with a dead token, on a fresh world and Worker per
sequence; a quarter repeat the request before at once (the rate limits), and now and then Discord can't
say who is in which server. The Worker's minted codes and IVs come from a seed in the harness
(`buildWorker({ random })`), so a run mints the same every time. Each request comes to its status, the
headers the contract suite compares and its body (or the body's SHA-256), each sequence to a digest of
the bucket; the golden is `test/__fixtures__/replay-goldens.json` (2,400 requests).
`test/miniflare/replay.test.ts` plays them: every answer and every bucket equal to the recording's. The
sequences never tag a CSV with a registry id (D72): the contract suite's patch scenarios do.

**Deploy safety.** The gate fails closed (`isReadOnly`: anything but unset or empty).
The guard checks the preview (above). The `worker *` faults stay off the mock's Discord routes
(`packages/client/src/mock/outbound.test.ts`). The client id is in production's and the preview's vars
and Cellery's config (D73; `test/deploy.test.ts` holds the three the same). The listing webhook's links take
the site's address from `ALLOWED_ORIGINS`' first origin (`lib/cors.ts` `siteOrigin`), production's
message byte for byte the recorded one. D75: an unreadable moderation file is refused (503, nothing
writes); the suites never meet one (the mock always writes the file), so `test/boards.test.ts` has
it, and the runbook's step 9 checks production's file.

**Small fixes.** A short link redirects to its stored URL's parsed `href`, never the raw string
(`short/resolve.ts`). A two-context backup delete test. The staging script's tests refuse a 17-digit
alias and check every refusal prints nothing (private). The offline file's download puts a `$&` in a
note in as written (`tools/verify` `injectJson`). The boards' cases wait for Web Crypto, so their
republish case no longer flakes under load.

**The parity script** (`scripts/parity.mjs`, `test/mock/parity.test.ts`). For a list of GETs, it asks
the preview and the production Worker each once (no redirect followed) and prints per request only its
number and `equal` or `different` (status and the body's SHA-256), then a count: never a path, a body, a
header or the token, which it takes from `PARITY_TOKEN` only. Tested on two mock worlds; run only by the
owner, or with the owner's go-ahead (the runbook).

**Production's dry run.** `pnpm run deploy -- --env production --dry-run --outdir <dir> --quiet` builds
production with the catalog's wrangler, deploying nothing.

**Production's workers.dev address** answers 404, so `[env.production]` sets `workers_dev = false`
and `preview_urls = false` (pinned in `test/deploy.test.ts`): a wrangler 4 deploy changes neither.

## The runbook: the owner's steps to the preview, then the cut-over

**The owner's plain guide is `private/docs/migration/preview-steps.md`, in the private repo:** the owner
signs wrangler in, adds the Discord redirect, approves, and saves a second account's token to a file. The
orchestrator runs everything below, asking before each command that changes the Cloudflare account. This section
is its detailed version.

Run every wrangler command from `apps/worker` (or `apps/cellery` where it says so) as `pnpm exec wrangler`,
never a bare `wrangler` (the old repo's can be first on the PATH), in Git Bash with
`export WRANGLER_SEND_METRICS=false WRANGLER_HIDE_BANNER=true` first. Names used below: `<preview-project>`
is the preview's Pages project, `<preview origin>` its `https://<preview-project>.pages.dev`, `<preview
Worker>` the preview Worker's address, its custom domain `https://tpg-csv-preview.odder.dev` (`wrangler.toml`'s `[env.preview]` routes; its workers.dev address names the account, so it stays out of the repo), `<production Worker>` `site.meta.ts`'s
`workers.production`, `<bucket>` the production environment's `bucket_name` in `wrangler.toml`.

Two rules for the steps below:
- **A deploy only ever goes through `pnpm run deploy -- --env <preview|production>`** (`scripts/deploy.mjs`, the guard). Never `pnpm exec
  wrangler deploy` or `wrangler deploy` here directly: that skips every check. The direct `pnpm exec wrangler` commands
  below only read, or upload the staged data. In `apps/worker`, give the ones that take `--env` `--config wrangler.toml`
  too, so no other wrangler config above the folder is read instead.
- **A deploy prints its bindings,** the client id and the bucket's name among them. That's fine on your screen; don't paste
  it into a chat or an issue.

1. **The bucket is private.** Dashboard: R2, the bucket, Settings, Public access.
   `pnpm exec wrangler r2 bucket dev-url get <bucket>` and `pnpm exec wrangler r2 bucket domain list <bucket>`.
   *Check:* the r2.dev URL is disabled, and the bucket has no custom domain. Don't go on until it's so:
   Step 4 puts the alias map there.
2. **The preview's Pages project.** In `apps/cellery`:
   `pnpm exec wrangler pages project create <preview-project> --production-branch main --compatibility-date 2025-01-01`
   (the date the Functions' tests run on). It prints `<preview origin>`. Then:
   - put its origin in the preview Worker's vars: `ALLOWED_ORIGINS = "<preview origin>"` in
     `wrangler.toml`'s `[env.preview.vars]`, and commit;
   - once step 5 has given it, the Functions' Worker address: in `apps/cellery`,
     `pnpm exec wrangler pages secret put CSV_API_URL --project-name <preview-project>`, with `<preview Worker>` as
     the value (a secret is in the Functions' `env` as a variable is).

   *Check:* `pnpm --filter worker test` passes (`test/deploy.test.ts` checks the origin is one https
   origin, not production's) and `pnpm --filter worker build` builds.
3. **The preview's sign-in.** Discord developer portal, the site's OAuth app, OAuth2, Redirects: add
   `<preview origin>/auth/callback`. *Check:* the list holds it and production's, unchanged.
4. **The R2 data.** From this checkout's root (the private checkout at `private/`):
   `node private/scripts/r2-data/stage.mjs --out ~/tpg-kit-staging`. *Check:* exit 0, twelve
   lines of key, size and SHA-256 and a total; the sizes against the old files'. Then, from `apps/worker`:
   `BUCKET=<bucket> sh ~/tpg-kit-staging/upload.sh` (twelve `r2 object put … --remote`).
   *Check:* for a key or two, `pnpm exec wrangler r2 object get "<bucket>/<key>" --remote --pipe | sha256sum`
   is `upload.json`'s SHA-256; the production site answers as before (the old Worker never reads `data/`).
5. **The preview Worker.** `pnpm exec wrangler login` (once), `pnpm exec wrangler whoami` (the right
   account), then `pnpm run deploy -- --env preview`. The guard refuses it without step 2's origin, without
   `READ_ONLY`, without the site's client id (step 6), or with any secret, bot or other binding. *Check:*
   - `<preview Worker>` answers (its custom domain and certificate come with the first deploy; give it a
     minute). It's already `apps/cellery/src/site.meta.ts`'s `workers.preview` (`pnpm --filter cellery test` checks
     it's an https hostname, not production's and not a workers.dev address);
     then step 2's `CSV_API_URL`;
   - `pnpm exec wrangler secret list --env preview` lists none;
   - `curl -s -X POST <preview Worker>/s` answers `{"code":"read_only"}` (403), `curl -s -o /dev/null
     -w "%{http_code}\n" <preview Worker>/csvs` 200, and `curl -s -D - -o /dev/null -H "Origin: <preview
     origin>" <preview Worker>/csvs` carries `Access-Control-Allow-Origin: <preview origin>`;
   - the dashboard's preview Worker: variables `ALLOWED_ORIGINS`, `DISCORD_CLIENT_ID` and `READ_ONLY` only, no secrets, the
     one binding `CSV_BUCKET` on the production bucket, the workers.dev route and no other.
6. **The client id (D73).** Nothing to do: the site's app id is in Cellery's config and in
   production's and the preview's vars, written by script from the old Worker's config, under the privacy
   allowlist's two `numbersInPaths` entries; the guard refuses either deploy without it. *Check:* `pnpm --filter worker test` (production's, the
   preview's and Cellery's id the same) and `node tooling/scripts/privacy-sweep.mjs --all` ("Nothing found").
7. **The preview site.** `pnpm --filter cellery build:preview` (it refuses without step 5's address), then
   in `apps/cellery`: `pnpm exec wrangler pages deploy dist --project-name <preview-project> --branch main`
   (its `functions/` go with it). *Check:* `<preview origin>` shows the read-only banner; boards, CSVs and the
   Games page show production's data; signing in works (step 3); a publish or an upload says it can't;
   `<preview origin>/verify.html` loads; `curl -s -o /dev/null -w "%{http_code}\n" <preview
   origin>/assets/missing.js` is 404; a board link pasted in Discord unfurls with its title.
8. **The parity pass.** First `pnpm --filter verify check:offline` (every case passes). Then sign in on
   the preview with the second account (it owns nothing, moderates nothing, and is in the servers whose
   boards you check), copy its token (the preview's console: `copy(JSON.parse(localStorage.tpg_community_session).token)`),
   and save it in `~/tpg-kit-parity/token.txt` (the owner's guide, step 4). The orchestrator
   reads it as `PARITY_TOKEN="$(tr -d '\r\n' < ~/tpg-kit-parity/token.txt)"` in the same command
   as the run (never echoed), and deletes the file after. Write the GETs
   to compare, one path a line, in a file outside the repos (`~/tpg-kit-staging/parity-gets.txt`:
   `/csvs`, `/games-directory`, `/me`, `/aliases`, `/backups/me/contexts`, boards' `/leaderboards/<slug>`,
   `/meta` and `.kml`, `/seasons/<id>.kml`, `/fairdraw/<code>`, the data routes), then
   `pnpm --filter worker run parity --preview <preview Worker> --production <production Worker> --list ~/tpg-kit-staging/parity-gets.txt`,
   once signed in and once after `unset PARITY_TOKEN`. *Check:* every line `equal` but those different by
   design: the data routes until the cut-over (D68: the old Worker has none) and a board's `/live` (the
   preview has no bot, D69). `/aliases` and `/seasons/<id>.kml` equal means step 4's upload is the bundle's.
   Run a `different` one twice before looking into it.
9. **The moderation file (D75), before the cut-over.** The port starts from `SEED_MODERATION` only
   while `games-directory/moderation.json` is missing, and refuses a file it can't read. Check that
   production's bucket holds a readable one, counting its entries without showing them (they name
   owners). From `apps/worker`, download it to a file outside the repos, check it there with
   `scripts/check-moderation.mjs` (only once the download worked), and delete it:
   `pnpm exec wrangler r2 object get "<bucket>/games-directory/moderation.json" --remote --file ~/tpg-kit-staging/moderation.json && node scripts/check-moderation.mjs ~/tpg-kit-staging/moderation.json ; rm -f ~/tpg-kit-staging/moderation.json`.
   The script reads the file as the Worker does and prints one line, `readable, <N> entries` or
   `unreadable`: never an entry, a byte of the file or the parse error (`test/check-moderation.test.ts`).
   *Check:* it prints `readable, <N> entries`. Then a follow-up task drops `SEED_MODERATION` from
   `leaderboard/listing.ts` (and the seed's five boards from `scope.ts`'s legacy map, if the owner
   says so), so a missing file starts empty. If it prints `unreadable`, or wrangler says the key
   doesn't exist (then the check doesn't run), tell the orchestrator before the cut-over: with no file,
   the seed applies; with a bad one, the Games page answers 503 until it's fixed or restored.
10. **Before the cut-over.** `pnpm --filter verify check:offline` again. Then the production Worker in
   the dashboard against `wrangler.toml`'s `[env.production]`: Domains & Routes (the custom domain and the
   one route), the workers.dev route and Preview URLs (write `workers_dev` and `preview_urls` in as they
   are, above), the compatibility date and flags, the variables (`BOT_API`, `DISCORD_CLIENT_ID`; the deploy
   adds `ALLOWED_ORIGINS`), the secrets' names (`ADMIN_DISCORD_IDS`, `DISCORD_CLIENT_SECRET`,
   `LIVE_KEY_SECRET`, `LISTING_WEBHOOK_URL`, `SERVICE_KEY_*`: a deploy keeps them), the binding
   `CSV_BUCKET`, observability. Note the live version (`pnpm exec wrangler deployments list --env
   production`) to go back to (`pnpm exec wrangler rollback <version> --env production`). The deploy is
   `pnpm run deploy -- --env production`.

## After the cut-over (2026-11-27): how production runs now

The cut-over happened on 2026-11-27. The old Pages project (`team-tpg-tools`) is connected to the old repo's Git,
and Cloudflare can't turn a Git project into a direct-upload one, so production moved to a new project instead:
- **The site:** Pages project `tpg-kit` (direct upload), serving `tpg.odder.dev`. The domain moved over from
  `team-tpg-tools`, which keeps running at `team-tpg-tools.pages.dev` as the way back.
- **The backend:** the Worker `tpg-csv`, deployed from here (`pnpm run deploy -- --env production`), at
  `tpg-csv.odder.dev` and on the site's `/s/*` route. The old Worker's last version, `4eb6e29c-0731-448c-84a9-a44db0cb88a0`
  (2026-11-08), is the one to roll back to (`pnpm exec wrangler rollback <version> --env production --config wrangler.toml`).

**Never deploy from the old repo again.** Its `wrangler deploy` would put the old backend back under the same name,
and a push to it only rebuilds the old project, which no longer serves the domain.

**Deploying an update** (the orchestrator, with the owner's go-ahead): from the checkout's root, `pnpm deploy:production`,
or `pnpm deploy:preview`; either with `--dry-run` first (the root `CLAUDE.md`'s *Deploying* says what each check
means). One command refuses production off `main` or with changes, runs the quick checks, builds the site with the maps
key (`VITE_GOOGLE_MAPS_KEY`, or the key file outside the repo, `~/tpg-kit-parity/maps-key.txt` here), deploys
this Worker through the guard (`pnpm run deploy -- --env production --quiet`) and the site (`wrangler pages deploy dist
--project-name tpg-kit --branch main`, from `apps/cellery`), checks both answer, and prints the versions to roll back to.
Visitors' service workers pick the new version up on their next visit.

**The way back:** the Worker, `pnpm deploy:rollback -- --env production --version <id>` (a deploy's summary gives the
id; the old Worker's last version, above, is the cut-over's). The site, the project's Deployments in the dashboard,
"Rollback to this deployment"; or, back past the cut-over, move `tpg.odder.dev` from `tpg-kit` back to `team-tpg-tools`
(each project's Custom domains tab). The backend can stay as it is then, because the old site works on it.
