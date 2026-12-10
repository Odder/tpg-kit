# cellery

*Cellery's TPG Tools*, the site built from tpg-kit: `ShellApp` from `@tpg-kit/shell` rendering the
site in `src/site.config.ts`, whose tools are every public tool (`src/tools.ts`) plus whatever
`private/tools/*` holds. The dev server and a plain build run on the mock backend (D40); the preview
and production builds talk to the Worker.

```bash
pnpm --filter cellery dev          # dev server on port 4114 (or $PORT); includes private tools
pnpm --filter cellery build        # public build into dist/: no private tools, the guard is on
pnpm --filter cellery build:labs   # labs build (--mode labs) into dist-labs/: private tools, no guard
pnpm --filter cellery build:preview  # the preview build (--mode preview): the preview Worker, no bot, a banner (the runbook in apps/worker/README.md deploys it)
pnpm --filter cellery build:worker   # the production Worker build (--mode production-worker)
pnpm --filter cellery preview      # serve the last public build
pnpm --filter cellery test         # the site's tests and the guard's
```

## What `src/` holds

Only the entry point, the config and the glue; everything else is a tool's or a package's.

- `main.tsx` (renders `ShellApp`) and `main.css` (the gallery's stylesheet: the tokens, Tailwind, the
  shell's base styles, MapLibre's CSS and the map's overrides; a tool's own CSS comes with its pages).
- `site.meta.ts`: the site's name, short name, description, origin, logo and share texts, as plain
  data, so the index.html hook (Node) and the config read the same.
- `site.config.ts`: the site (D47, D60).
  - The nav: Analysis, CSV, Tracker, Games and Host (signed-in only), with their colours, icons,
    default pages and the Classic tooltip. Labs holds the private tools; in a public build it's empty,
    so it isn't shown.
  - The backend, by the build's mode (`src/backend.ts`, D69, D70): the mock and its servers for the dev
    server, the tests and a plain build; for `--mode preview`, the preview Worker (it reads the
    production bucket, read only), no bot and a banner (`main.tsx`) saying nothing there is saved; for
    `--mode production-worker`, the Worker and the bot. A Worker backend has the Worker's address
    (`site.meta.ts`'s `workers`; `vite/backend-check.ts` refuses a build without it) and the Discord
    OAuth app's client id (D18, D73: in `site.config.ts`), and the site's own servers.
  - `origin` (`https://tpg.odder.dev`), which short links default to and the tools write into what
    they hand to other people (D60).
  - `tracker.defaultSheetUrl`: the trackers sheet, from config only.
  - The platform: the map data at `<origin>/data/`, the WASM module, the Google Maps key
    (`VITE_GOOGLE_MAPS_KEY`, from `.env`), the Twemoji folder, and the site's shared Workers.
- The shared Workers' entries (D37, amended by D60; a tool writes its own): `geocoder.worker.ts`,
  `tracker-parse.worker.ts` and `photo-decode.worker.ts`, which brings the site's HEIC decoder,
  `libheif-js` (LGPL-3.0, so the kit leaves it to the site: D41). The shell's `photoDecoder()` spawns one
  per photo.
- `servers.ts`: the community Discord servers (D49). The Worker reads the same
  list through this package's one export, `cellery/servers` (D72). One server's public name is
  also someone's alias, which the owner approved (D49); the privacy sweep doesn't look for names
  (D77). Its guild ids are public infrastructure ids, allowed here by a `numbersInPaths` entry
  (D18). A max counts ids, so it can't see one swapped for another: the sweep's `--range` says
  "allowed file changed" for this file, and its diff is the review's to read.
- `tools.ts`: the public tools, in nav order, then the unlisted ones.

`public/` holds the site's favicon and home-screen icons, and the Guide's one screenshot,
`images/layers.png` (the others would show real names or players' points, D24; `tools/guide`'s
README lists them), and `_headers` (cross-origin isolation everywhere, `/assets/*` immutable for a
year, `/sw.js` always revalidated) and `_redirects` (every path to the shell).

`src/sw.ts` is the service worker: it takes over at once, serves every
navigation the precached shell (then the network, then whatever Cache Storage still holds, then an
offline page), and caches fonts, map styles and tiles, the site's own data files and the Worker's
anonymous GETs (NetworkFirst, 200s only; a request with an `Authorization` header, or any other
method, goes straight to the network). The Worker is the build's (D71: `src/backend.ts` picks it by
the mode, `site.meta.ts`'s `workers` has its address): a preview build caches the preview Worker's
answers, a production Worker build production's, and a mock build none. `vite/pwa.ts` builds it
(VitePWA, `injectManifest`) and writes the web app manifest.

`functions/` holds the site's Pages Functions, deployed with the build
by `wrangler pages deploy` from this folder:

- `assets/[[path]].ts`: a missing `/assets/` file is a 404 (`no-store`), not the shell with a year's
  caching.
- `challonge/[slug].ts`: the same-origin passthrough to Challonge's bracket embed, for the
  tournaments `@tpg-kit/bracket` knows (its `TOURNAMENTS`, D71), 60 s public caching.
- `closest/tournament.ts` and `leaderboard/[[path]].ts`: the link previews Discord's crawler reads,
  their words from `@tpg-kit/bracket` and `@tpg-kit/board`. A board's preview asks the Worker for its
  meta anonymously (1.5 s at most), so it shows only what the board shows a stranger; the Worker is
  the Pages variable `CSV_API_URL`, else `site.meta.ts`'s production one (D71).

`tsconfig.functions.json` typechecks them (the DOM's types: each declares the bits of the Workers
runtime it uses).

## `vite/`

- `site-head.ts`: writes index.html's head from `site.meta.ts` (the title, the icon, the theme colour
  from the tokens, the description, the canonical URL, the Open Graph and Twitter cards, the home-screen
  icons and metas). `index.html` keeps the head's static parts (the viewport, the stale-shell rescue,
  the fonts).
- `geodata.ts`: serves `@tpg-kit/geodata`'s `data/` at `/data/` on the dev and preview servers and
  copies it into the build's `data/` (51 MB).
- `pwa.ts`: the service worker (`src/sw.ts`, built by vite-plugin-pwa with `injectManifest`, never on
  the dev server) and the web app manifest: the site's name, short name and icons, the theme's page
  colour, and the manifest's words.
- `offline-verifier.ts`: the offline Fair Draw verifier, `apps/verify`'s single-file `verify.html`,
  built through that app's own Vite config (by path: one app never imports another) with this build's
  Worker for its `?c=` links (none on the mock). On the dev server the first GET of a path ending in
  `/verify.html` builds it, once per session, into `node_modules/.offline-verifier/` and serves it (500
  with the error on a failed build, retried on the next request). A build writes it beside
  `index.html` after every other plugin, so the service worker doesn't precache it.
- `backend-check.ts`: a Worker build refuses to start without its Worker's address.
- `private-tools.ts`, below.

## The private tools and the guard

A labs build writes `dist-labs/` (gitignored), never `dist/`, so a public deploy can't pick it up.
The plugin fails a labs build that would write anywhere else (`--outDir dist`, say, or a
`dist-labs` that's a link to `dist`).

Public code doesn't use CSS modules (`*.module.css` and the like; D25 in `docs/decisions.md`):
write plain CSS. Private tools may, in labs builds.

`vite/private-tools.ts` is the Vite plugin behind `virtual:tpg-private-tools`, the guard and the
one-copy-of-Solid check ([architecture.md § The private/ checkout](../../docs/architecture.md#the-private-checkout)).
`vite.config.ts` runs it in the app's build and in every Worker bundle (`worker.plugins`).

- **Discovery.** On the dev server and in labs builds it globs `private/tools/*/src/tool.ts`.
  Without a `private/` checkout the list is empty and everything still works.
- **The guard.** Every path is checked with its symlinks and junctions resolved, and every file
  against the identities of `private/`'s files (`vite/files.ts`), so a link or a hard link into
  `private/` counts as `private/`. A public build fails, naming the file, if a public source is a
  CSS module (D25), or refers to anything under `private/`, read as written by `vite/scan.ts`:
  an import (static or dynamic, live or dead), an `import.meta.glob`, a `new URL(…,
  import.meta.url)` (an asset or a Worker), a CSS `@import` (and what it pulls in) or `url()`
  (CSS is parsed by postcss, so strings and comments can't hide one), or an HTML `src`/`href`.
  It also fails if any import resolves under `private/`; if `public/` is, or holds, a link or
  hard link into `private/` or a Windows shortcut (`.lnk`, `.url`); if the build read a file
  there (its watch files, which list every CSS `@import`); and if the output holds anything from
  there: a module in a chunk, an asset whose source file is there, a private file Vite was about
  to inline as a `data:` URI, or the base64 of a small private file (unless git tracks the same
  bytes in a public file: then the build says so and carries on). Tailwind's `content` leaves
  `private/` out for the same reason.
- **One copy of Solid.** `resolve.dedupe` makes private tools use the app's `solid-js`,
  `@solidjs/web` and `@solidjs/router` (which is why the app depends on all three), and every app
  build fails unless `solid-js/dist/solid.js`, `@solidjs/signals/dist/prod/index.js` (the reactive
  graph, under solid-js) and `@solidjs/web/dist/web.js` are in the module graph exactly once.
  The dev server has no such guard: there, `optimizeDeps.include` pre-bundles
  `@solidjs/web/server-functions`, which the router (served unbundled) imports, so it shares the
  pre-bundled Solid's chunks instead of loading a second `@solidjs/signals` of its own (the gallery's
  config does the same).

## Tests

`vitest.config.ts`: node by default, Solid's browser build (`tooling/vitest/solid.ts`), and no private
tools (`virtual:tpg-private-tools` is `src/no-private-tools.test-utils.ts`, as in a public build).

- `src/site.test.ts`: the registry takes the site; its routes (with their names), redirects, nav, slots,
  flags and Storage tab rules are the recorded lists'. The shell's fixture of the tools' rules
  (`ui/shell/src/tool-storage-rules.test-utils.ts`) is what the real manifests carry, word for word, but
  Mystery's (a private tool); with it, the whole list. The config: the mock, the origin, the
  platform, the trackers sheet (by its SHA-256) and the nav's classes in the stylesheet.
- `src/routes.test.ts`: the site rendered in jsdom at each of the recorded 60 routes, with a query and
  a hash: the page, the sign-in gate or the redirect's target, the query and the hash kept, no nav on a
  standalone page, no console error; and the route names the widgets link to, through `link()`.
- `src/servers.test.ts`: the server registry's pins on the site's data, over `servers.ts`, as SHA-256
  digests.
- `vite/site-head.test.ts`: the head equals the recorded one up to the order of its tags, but
  MapLibre's CSS from a CDN (D46).
- `vite/offline-verifier.test.ts`: each build's Worker, the dev server's `/verify.html` and the build's
  copy (on a fake build), and one real build of `apps/verify` through the plugin's build.
- `vite/private-tools.test.ts`: the guard. Each test lays out a small repo with a `private/` folder under
  the OS temp folder and runs a real Vite build on it.
- `test/functions/`: the Pages Functions against their goldens. `fake-context.equivalence.test.ts`
  plays the assets and Challonge Functions on fake contexts. `page-meta.equivalence.test.ts` builds
  `functions/` with `wrangler pages functions build` (metrics, error reports and the update check off)
  and runs it on Miniflare, the static site and the Worker played by the tests, the Worker being the
  mock's world; then a board
  preview shows a board's title exactly when a stranger can open the board, whoever opened the link,
  and the build routes each path to its Function. Miniflare runs in a child process
  (`pages-host.mjs`): vitest runs these tests with the `browser` export condition, which gives
  Miniflare's `ws` its browser stub. The goldens hold no tournament's slug (they're masked).
- `test/sw/`: the service worker against its golden: Workbox's modules and vite-plugin-pwa stood in
  for, it reads the start-up, the routing table on a URL list, activate and the navigation fallback,
  for a production Worker build (the recorded worker exactly), a preview build and
  a mock build; that it never caches a signed-in request, a write, another host's answer or anything
  but a 200 from the Worker; and the VitePWA options.

Port 4114 is reserved for this app by Orchestrator, as `http://tpg-kit.localhost`.
