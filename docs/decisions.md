# Decisions

Decisions are recorded here once they're made, with the reason, so nobody has to re-argue them.
To change one, add a new entry that replaces it. Don't edit the old one.

The numbers have gaps: the missing ones were decisions about building the toolkit from the earlier site, kept in the private repo.

## Made

### D1: Package scope `@tpg-kit/*` (2026-11-12)
The scope is registered on npm. Packages are `@tpg-kit/<folder>` and tools are
`@tpg-kit/tool-<id>`. The toolkit name is neutral on purpose. *Cellery's TPG Tools* is the name
of one site built from it, not of the toolkit.

### D2: pnpm workspaces (2026-11-12)
pnpm's strict dependencies make undeclared imports fail, and that's the package boundary we want
enforced. Workspaces use the `workspace:*` protocol, and `publishConfig` swaps source exports for
built ones when a package is published.

### D3: Private work lives in a nested `private/` checkout (2026-11-12)
A separate private repo is cloned at `private/` and listed in `.gitignore`. It's its own pnpm
workspace with its own lockfile, and depends on public packages through `link:`. The app finds
private tools with a glob in dev and labs builds, and a build guard keeps them out of public
builds. We chose this over a git submodule because submodules are fiddly to keep in step, and
here promoting a tool is moving a folder with no import changes.
See [architecture.md § The private/ checkout](architecture.md#the-private-checkout).

### D4: Components are documented in a gallery tool, not Storybook (2026-11-12)
Decided by Claude when asked to choose. The reasons:

- Storybook's Solid renderer is community-maintained and tends to lag Storybook releases.
- Storybook would be a second build toolchain to keep working.
- The components need the map, the services and the theme, which the shell already provides.
- Gallery entries double as Playwright screenshot targets and as the template's example tool.

**Revisit if** outside contributors ask for Storybook, or if the gallery grows its own
infrastructure such as controls or docs pages.

### D5: Solid components, framework-free tokens, headless logic (2026-11-12)
The site's components are Solid. Design tokens are CSS variables plus a Tailwind preset, so any
framework can use them. Behaviour that isn't rendering lives in packages. We are not building
framework-agnostic components (web components). A fork in another framework reuses the tokens,
the core packages and the headless logic, and writes its own thin components.

### D7: Inside the workspace, packages are consumed as TypeScript source
Inside the repo, `exports` points at `src/index.ts`, with no build step. Vite, vitest and
TypeScript read the source directly, so editing a package shows up in the app immediately, and
workers and WASM keep working exactly as they do now. A package is only built when it's
published.

### D8: The Host tool stays on the site's origin
IndexedDB (`tpg-host`), `localStorage` and the sign-in are tied to the origin. The Host tool keeps
living at `<origin>/host`, because moving it would strand every host's saved contexts.

### D9: Data ships in data packages with its own licence
Large datasets, such as the geocoding maps, sit in data packages with their own `LICENSE` (ODbL
for OSM-derived data). They're never inlined into code packages or bundles. The scripts that
rebuild a dataset live with it.

### D10: Packages stay private until something outside wants them
Every package is `"private": true` until something outside this repo needs it. Then it gets a
README with a real example, a changeset and a first `0.x` publish. Publishing is a promise about
an API, so it's made one package at a time.

### D11: Tools never import other tools
Shared code moves down a layer, into a package or a widget. Links between tools go through
`link(toolId, params)`. Contributions to the nav and the user chip go through slots in the
manifest. That keeps tools movable, so one can be promoted from `private/`, removed or replaced
without touching the others.

### D18: Public infrastructure ids are allowlisted; the privacy sweep has an allowlist (2026-11-12)
17–20-digit Discord ids are banned from the repo. Two kinds are public by design and are allowed,
**only** in these places:

- the Discord OAuth app's client id, in `apps/cellery/site.config.ts` and `apps/worker/wrangler.toml`;
- community server (guild) ids, in the servers registry and its tests (pending a check with the community's moderators).

Anywhere else, including docs, they're written as placeholders (`<discord-oauth-client-id>`).
The privacy sweep has an allowlist in `tooling/privacy-allowlist.json`: the long numbers that are
allowed, and where. Adding to it needs a maintainer's sign-off, recorded with the change. Since D77
the sweep checks no names, so the allowlist holds none.

**D18 addendum (2026-11-12):**
- `privacy-sweep --range <base>..<head>` reads the allowlist from the **base**. A branch that
  adds entries fails unless it's run with `--accept-allowlist-change`. That flag is passed only
  after the added **values** themselves are checked, not only their "why".
- Reviews run **main's** copy of the sweep against the branch, so a branch can't weaken the sweep
  it's checked with.

### D19: `geo-wasm` is an adapter, not core (2026-11-12)
Its generated loader needs `fetch`, `Response` and `WebAssembly.instantiateStreaming`, which are
platform APIs. `@tpg-kit/geo` stays core and takes the WASM backend as an option.

### D20: Core test files may use Node types; runtime files may not (2026-11-12)
Tests read fixtures with Node APIs. Core packages typecheck runtime files under
`core.json` (no DOM, no Node) and test files under a test variant that adds Node types but
never DOM. `check:core-types` proves that no `@types/node` or `lib.dom` reaches a runtime
program, even through a dependency's `/// <reference types="node" />` (as exifr's has).

Amended 2026-11-13: core test files may also import an adapter, for example `geo-wasm`
for an equivalence test against the real kernel, as a devDependency. Runtime files never do.
depcruise's `core-no-adapters` covers runtime files only, like `core-no-node-builtins`.

### D21: Commits use the project identity (2026-11-12, owner)
Both repos set a repo-local `user.email` of `odder.dev@gmail.com`, and every commit's author
and committer uses it. No commit carries any other identity.

### D22: A tool's package entry is its manifest (2026-11-12)
For `tools/*`, `exports["."]` is `./src/tool.ts`: the manifest that `defineTool` returns. Apps
import a tool by its package name, and private discovery globs the same file.
`packages/*` and `ui/*` keep `./src/index.ts`. `check:packages` enforces both.

### D24: Real Discord names stay out of git (2026-11-12, owner)
- **Where real names may live:** leaderboards and the alias map, and only in **R2, served by the
  Worker**, never in git. Published boards live there, and so does the alias map.
  Leaderboard-like data is served from R2 by the Worker or fetched live (the Challonge proxy),
  never bundled. That covers the Mystery Gauntlet season files and the tournament snapshots.
- **Fixtures, tests and examples:** always synthetic names (`player-a`, `player-b` …), **never
  real usernames**. That includes the TPG-STD example games in `/standard-schema`.
- **Code that names specific players** (alias heuristics, identity examples, tracker KML tweaks,
  World Cup matching) is generalised.
- **When a name is strictly necessary for historic reasons,** it goes to R2 data. A
  `namesInPaths` entry in git is the last resort and needs the **owner's** approval, not only a
  maintainer's sign-off. `namesInPaths` is expected to stay empty.
- **Common English words that are also someone's alias** ("them", "user" …) keep
  global allowlist entries with sign-off (D18), because they aren't used as names
  there.
- **Consequences:**
  - the bracket snapshots aren't in git; `bracket`'s tests use a synthetic snapshot with the
    real one's *shape*;
  - the tournament and season pages read their data at runtime;
  - the Worker serves the alias map, the season data and the tournament snapshots from R2 (D68).

### D25: No CSS modules in public code (2026-11-12, orchestrator)
Public code may not use CSS modules (`*.module.css` and the like). A public build fails if one
reaches the graph. Private tools may use them.

Outside a CSS module, `composes` and `@value` load nothing, so the ban removes a reference form
the private-code guard could only check with one layer, a layer reviews found could be bypassed.
Revisit if a public tool really needs them.

### D26: The guard and the sweep defend against accidents (2026-11-12, owner)
The private-code guard and the privacy sweep exist to catch **mistakes**:
- ordinary imports, assets, CSS, Workers and `public/`;
- normal encodings and file operations, including the realistic Windows cases (junctions,
  PowerShell's UTF-16);
- scripts as a person would normally write them.

**Deliberately crafted evasion is out of scope.** Unicode look-alikes, zero-width characters,
contrived encodings, PATH shims and similar tricks need someone who already controls the repo.

In audits:
- a realistic accidental miss is a blocker or a should-fix;
- a bypass that needs deliberate crafting is a **note**, recorded as a known limit in the
  guard's or the sweep's header.

This bounds the hardening work.

### D27: Only esbuild runs an install script (2026-11-12)
The workspace lets exactly one dependency run a build script at install: esbuild's postinstall
(`pnpm-workspace.yaml`, `onlyBuiltDependencies`). Anything else that wants one is a choice to make, not a default.

### D28: Shared geometry types start in `@tpg-kit/base` (2026-11-12, orchestrator)
`Coordinate` lives in `@tpg-kit/base`. The other geometry types, `Point` included, live with the
packages that own them (`Point` is in `@tpg-kit/geo`): `Point` depends on the game registry.

### D29: `Blob` is a universal global (2026-11-12, orchestrator)
Every target runtime has `Blob`: browsers, Workers, Node 18+, Deno, Bun and Cloudflare. It's
declared without `stream()` and `bytes()`, which clash with @types/node's `File`. It lets EXIF and
photo-format logic take photo files and stay core.

### D31: Capability slots (2026-11-12, orchestrator)
A package may hold INJECTED capabilities in a module-level slot that the app installs: kernels,
loaders, platform services. Examples are `setGeoBackend` (the WASM, GPU and accelerator kernels,
plus an app-supplied `computeBackend` function) and `setLandLoader` in `@tpg-kit/geo`;
`setBoundariesLoader` and `setOsmMaps` in `targets`, and `setGeocoderPlatform` (base URL, `fetch`,
the geocoding source, the worker client) in `geocoder`.

- A slot never reads config itself.
- With nothing installed, the package takes its pure-JS path.
- Every Worker that reaches slotted code installs the capabilities in its own entry.
- This is the one exception to "no module-level singletons". It keeps public signatures and call
  sites unchanged where per-call options would thread through dozens of functions.

### D33: The sweep's remaining mixed-encoding gaps are known limits, covered by the owner's manual audit (2026-11-13, owner)
Five rare variants are known that the sweep misses:
- (A) a PowerShell `>>` append later re-saved whole through `Get-Content | Out-File` or `>`;
- (B) UTF-8 read with an explicitly wrong `-Encoding Unicode`;
- (C) a UTF-16 file with a BOM and no NUL byte, followed by UTF-8;
- (D) a UTF-16 `<letter><digits>.<id>` at the start of the text;
- (E) astral characters through `Export-Clixml` escapes.

The owner: "I'll manually audit the ones you don't catch later, don't worry." They're documented
in the sweep's header as known limits, with no further fix rounds. The owner's manual audit
before the repo goes public covers them.

### D34: Geodata lives in git, inside the `geodata` data package (2026-11-13, owner)
The map data (Natural Earth countries, about 11 MB, and the OpenStreetMap geocoding tiles,
about 40 MB) lives in the repo, in the `geodata` package, and is rebuilt rarely.

- Fair Draw contracts pin `COUNTRIES_VERSION`, so every version ever used must stay servable byte
  for byte. Git history guarantees that.
- Forks get everything with a clone.
- Each rebuild adds its size to the history, so rebuilds are deliberate and infrequent.
- `geodata` gets a test that the countries file's sha1 prefix equals targets'
  `COUNTRIES_VERSION`.
- **Before any countries rebuild:** `?v=` only busts caches; the file is served at one path. A
  rebuild would change what an old contract's verifier URL serves. So the rebuild must keep each
  pinned version servable at a version-specific path, and the verifier must request the version
  in `contract.dataset.countriesVersion`. Today only `c5a5a31d` exists: Fair Draw came after the
  last countries change.

### D35: The generated rayon helper may spawn Workers (2026-11-13, orchestrator)
architecture.md's rule is that a package never constructs a Worker: the app owns threads. One
recorded exception: `@tpg-kit/geo-wasm`'s thread pool is started by the generated
wasm-bindgen-rayon helper (`workerHelpers.js`), which spawns its Workers itself. The same helper
ships inside the two Delusional npm packages, which can't be patched.

- The package's own source never calls `new Worker`.
- No pool starts unless the app passes `init(source, { threads })`, so the app still decides
  whether there are threads, how many and when.
- The README states what the app must provide: COOP `same-origin` and COEP `credentialless`
  headers (cross-origin isolation), and ES-module workers in its bundler.
- The alternative, patching the generated helper to take an app-supplied factory, was rejected:
  it changes generated output on every wasm-bindgen-rayon upgrade and can't reach Delusional.

### D36: Built artifacts are reproducible and carry no machine paths (2026-11-13, orchestrator)
A `.wasm` built without care embeds absolute paths under the builder's home directory (Rust
panic locations into the toolchain and the cargo registry); one earlier build carried 67. They
name an OS account. The privacy sweep looks for them too, since D78.

- `geo-wasm`'s `build.sh` remaps those prefixes (`--remap-path-prefix`), so a rebuild's bytes
  don't depend on the machine or the folder it runs in.
- One wrinkle: wasm-bindgen 0.2.106 orders two `__wbindgen_cast_*` imports
  differently from run to run, so a rebuild with the same toolchain gives one of two known
  binaries. The README lists the current pair. A deterministic wasm-bindgen is a later upgrade,
  because it changes the generated JS.
  - The first build: `974b6330` or `adfc751f`, behaving identically (55,616 calls per
    pair, 0 differences).
  - Since the strategy kernel's deep-mode fix (a deliberate behaviour change on inputs that
    trapped): `41fba6be` (committed) or `e7450a22`. Every input the first build answered gives
    bit-identical results on both.
- The committed `.wasm` is such a rebuild.
- A test fails if a committed build artifact contains an absolute home path.
- Any future committed build output follows the same rule.

### D37: Workers: the package exports the handler, the app writes the entry (2026-11-13, orchestrator; proposed to the owner)
The app owns threads. A package whose work runs in a Worker exports two things, both core-safe:

- **its message handler, as a plain function.** It takes the capabilities it needs as parameters
  (a WASM kernel, a fetch) and never touches `self`, `postMessage` or WebWorker types;
- **`createXClient(worker: WorkerLike)`** for the calling side.

The app writes each Worker's entry file, a few lines long. The entry installs what that thread needs
(D31 slots; adapters such as `geo-wasm`), then routes `message` events to the handler and posts its
replies.

- Core packages need no `./worker` program and no WebWorker types. That replaces the
  `./worker` entry convention.
- The hash worker and the geocoder worker follow D37 too.
- A worker that needs an adapter (strategy needs `geo-wasm`) gets it from the app, never from the
  package. Core stays free of adapters.
- Each package keeps its own message protocol. A shared helper in `base` can come later if the
  protocols converge.
- The generated rayon helper inside `geo-wasm` stays the one exception ([D35](#d35-the-generated-rayon-helper-may-spawn-workers-2026-11-13-orchestrator)).

### D38: The dark theme only; tokens are built for a second theme (2026-11-14, owner)
The site is dark-only. Designing a light theme is design work (research, three directions, the
owner picks), so it's a track of its own. So:

- `tokens` carries the dark theme, structured so a second theme can slot in. Semantic
  CSS variables (surface, text, accent…) are set per theme, and nothing hard-codes a colour
  outside the tokens.
- The gallery checks the dark theme and phone width. A light theme is its own design track later,
  following the owner's design process.

**What "no hard-coded colours" means** (orchestrator):
- A literal in `ui/` that equals a theme value becomes a token reference that keeps the value.
- Exempt for now, and listed as light-theme work: Tailwind's own palette classes (white, black and
  the default colours), the non-theme literals, and the pages' own looks (the board, tournament,
  World Cup and maths CSS).
- Data palettes aren't tokens: `lib/colors.ts` (its output is saved into teams and players) and
  core's palettes baked into published snapshots.

### D39: Adapters read their own platform; entry points per area (2026-11-14, orchestrator)
- **An adapter reads its platform's globals directly** (`localStorage`, `indexedDB`,
  `navigator`, `document`, `fetch`). That's what an adapter is for. Only these come in from
  outside: Worker construction (D37), bundler-only syntax (`?url`, `import.meta.env`), config,
  and another adapter's kernel (through a slot, D31). An adapter never imports another adapter.
- **D37 handlers and clients live with the logic they run**, not with the browser code: the
  dataset parse worker in `import`, the KML parse pool in `tracker`, the star worker in `sky`.
- **An adapter may have one entry point per area** (`@tpg-kit/browser/storage`, `/datasets`,
  `/players`, `/caches`, `/photos`). That settles name clashes and keeps import-time side
  effects out of unrelated imports. A `./workers` entry holds code that is safe in a Worker
  program, checked by its own `tsconfig.worker.json`. It exports helpers a handler calls, never a
  Worker entry file (the app still writes those).

### D40: The mock backend is the real client over a fake Worker (2026-11-14, orchestrator)
`@tpg-kit/client`'s mock is the real client running over an in-memory fake of the community
Worker (statuses and bodies transcribed from the handlers, each citing its source), plus fakes for
the bot, the official API, Google Sheets, Challonge, the World Cup CSV and the drand relays. It has
a control API (users, reset, faults, latency) on a seeded clock and random source, and synthetic
data only (D24).
- The gallery then shows the real error texts, and the mock can't drift from the client. One
  contract suite runs against both.
- Consider running the Worker itself over in-memory bindings as the mock's backend; the contract
  suite makes that swap safe.

### D41: The site plugs in the HEIC decoder (2026-11-14, owner)
`libheif-js` is LGPL-3.0, and the toolkit is heading for MIT (the licence is still open). So
`@tpg-kit/browser` doesn't depend on it: the photo decode handler takes the HEIC decoder as an
option, and a site that wants HEIC photos adds `libheif-js` itself, as Cellery does.

### D42: The season data in R2 is public (2026-11-14, owner)
The Mystery Gauntlet season JSON and its download files live in R2 and are readable by anyone,
as the season explorer page always was. The season's tracker KML stays limited to the season's
Discord server.

The tournament snapshots and the World Cup config follow the same rule (orchestrator): both were
already public on the site (bundled into its JavaScript), so the Worker serves them without a
login.

### D43: MapLibre protocol clients live in the adapter; tilers, handlers and the MVT writer in core (2026-11-15, orchestrator)
- **A client that registers a MapLibre protocol** (`tpgradius://`, `tpgexplorer://`, the hash field)
  lives whole in `@tpg-kit/maplibre`, its state in a factory:
  `createRadiusClient(maplibre, spawnWorker)` and the like. Its Worker handler and the logic it runs
  stay in core (geo, explorer, hash, geocoder), as D37 says. That's a reading of D37, not an
  exception: the client is the protocol's, and the protocol is MapLibre's.
- **maplibre-gl is passed in** as a structural `ProtocolHost` (a devDependency only), and the package
  has one entry per protocol (`./radius`, `./explorer`, `./hash`; D39).
- **A protocol is claimed once per host:** a second client for the same protocol on the same host
  throws at creation, and `dispose()` releases it (for HMR and tests). MapLibre itself silently
  replaces an earlier registration.
- **One vector-tile writer**, `Writer` in `@tpg-kit/base`, serves geo's radius tiles and explorer's
  submission tiles: the two copies were textually identical, and the prototype found no byte
  difference over about 19,400 tiles. A library encoder can't replace it (byte-identical on none).
- **Image capabilities come in:** a handler that makes bitmaps takes
  `{ createImageBitmap, ImageData }`; without it, it takes the plain pixels path.

### D44: The UI packages take their platform through one slot; component tests run on jsdom (2026-11-15, orchestrator)
- **`setUiPlatform({ storage, twemojiBaseUrl })`** in `@tpg-kit/ui`, a D31 slot the shell installs.
  `storage` is where Card and CollapsibleSidebar remember collapse state (the shell passes
  `localStorage`; the keys are `tpg_collapse_*` and `tpg_sidebar_*`). `twemojiBaseUrl` is where
  FlagText loads flag images on Windows: Cellery passes a jsDelivr URL, and without one FlagText
  shows the plain flag text. A prop would have touched 76 call sites, and `setCardCollapsed` is
  called outside any component, where a context can't reach.
- **FlagText lives in `ui/ui`**, not in widgets, because SmartInput and the map's context menu use
  it and neither may import widgets. **`useIsMobile`** is in `@tpg-kit/solid`.
- **Component tests** run on vitest's jsdom environment (jsdom 25.0.1, a catalog pin) with
  Solid's browser build through vite-plugin-solid, using Solid's own `render` and plain DOM events;
  no testing library. Committed goldens pin the components' output, and a test checks
  that no colour literal in a ui package equals a theme value (D38). Layout and pixels are the
  gallery's job.

### D45: The Services contract widgets read (2026-11-15, orchestrator)
Widgets read site-wide state only through `useServices()`, a Solid context in `@tpg-kit/widgets`
(the lowest package that can name `ApiClient`). The shell builds the object and provides it; a
tool may use a superset on the same context (flags, `link`, the current user). Without a
provider, `useServices()` throws; widgets that never call it render without one.
- **Members:** `settings`, `auth`, `api` (`@tpg-kit/client`, or the mock), `sources` (players,
  the tracker's state, datasets), `aliases`, `servers` and `storage`. Each member keeps the export
  names and signatures the components call, so a component takes them in one destructuring line
  and its call sites read as plain calls. Reactive members are Solid accessors, or functions that
  read them; where the shell holds an adapter's `Readable`, it wraps it with `fromReadable`.
- **Not in it:** target recents (TargetCard's own format, kept through `storage`), flags (no
  widget reads them), and a tool's own state, which comes in as props (`roster={closest}`, a
  polygon filter).
- **The mock:** `@tpg-kit/widgets/mock`, `createMockServices()` over `createMockApi()` and synthetic
  data, for the gallery and the tests.
- **One addition:** `settings.distanceFormat`, the `{ unit, precision }` the core formatters take
  as options. Every other member is pinned by a type-level test.
- **Amendment (2026-11-19, orchestrator): `Services.link`.** The nine internal links in widgets
  ask `services.link(target, params)` (the shell's `link()`) instead of hard-coding a path.
  It returns the path, or `null` when the site doesn't ship that tool. On `null` the widget renders the
  same content without the link. It keeps the text; it doesn't hide it.
  A link with no text of its own, an icon-only button, has nothing to keep, so it is hidden
  (orchestrator).
  - The targets are route names that the tools' manifests declare: `tracker:settings`,
    `csv:editor`, `csv:community` (`:id`), `games:game` (`:id`) and `games:player` (`:id`).
  - The mock services return the site's paths.


### D46: Map settings come through their own provider; the map context means only the map (2026-11-15, orchestrator)
- **`MapProvider` and `useMapContext` mean only the map** (the map instance and whether it's
  ready; 19 tool callers).
- **Site-wide settings the map components read come through `MapSettingsProvider` /
  `useMapSettings()`** in `@tpg-kit/map`: `settings` (the copy template), `mapTheme`, the four distance
  formatters (`formatDistance`, `convertDistance`, `kmFromDisplay`, `getDistanceUnitLabel`), `storage`
  (the map's four remembered keys) and `onMapCreated` (where the dev `window.__tpgMap` handle
  is set). Export names are the ones the components call, as in D45; it throws without a provider;
  `@tpg-kit/map/mock` serves tests and the gallery. The shell fills it from the same functions it
  gives `Services.settings`. `MapTheme` lives here, and widgets import it from map.
- **Two members are narrower than the settings store:** `settings` is typed as the part the map
  reads (`{ tpgCopyTemplate }`; the full settings accessor still assigns to it), and `onMapCreated`
  runs in every build, so the shell gates the dev handle on its own dev flag.
- **A tool's map state comes in as an argument:** the KML-overlay and polygon-filter layer options take
  the store's state (`getKmlLayerOption(kml)`, `getPolygonFilterLayerOption(filter)`).
- **No protocol clients or WASM in the provider.** The radius layers only use the pure URL builders
  from `@tpg-kit/maplibre/radius`; the tool's client registers the protocol. The Voronoi layers import
  `@tpg-kit/geo-wasm` directly, so a site initialises WASM early, with threads.
- **Colours:** theme-valued paint becomes the tokens' constants (D38); the Voronoi palette is an exempt
  data palette. MapLibre's own CSS is the package's (5.15.0), not a link to a CDN; the gallery's
  browser run checks the controls look right. The map's overrides of it live in
  `@tpg-kit/map/map.css`.

### D47: The shell's shape (2026-11-15, orchestrator)
- **Tools reach the shell's state through module-level stores**, one entry point per area:
  `@tpg-kit/shell/settings`, `/auth`, `/tracker`, `/aliases`, `/flags`, `/sources`. The site is
  installed once at start, and the stores' start-up work runs before the first render.
- **The shell fulfils the lower packages' contracts at start-up**, before the first render: `Services`
  (D45) and `MapSettings` (D46) from the same store functions, `setUiPlatform` (D44), and every D31
  slot (geo's backend and its `init`, the land, boundaries and CSV-bytes loaders, the geocoder
  platform, the OSM maps, the Google Maps key, one tracker importer). A type-level test checks the
  built objects against the packages' interfaces.
- **The site config and the tool manifests only gain optional fields**, so existing apps keep
  compiling. The site has `backend` (or `mock`), `bot`, `servers`, `dev`, `logo`, `shortName`,
  `auth.home`, `tracker.defaultSheetUrl`, `platform`, and per nav section its colour, icon, default
  path and classic title. A tool's routes have `nav`, `requiresAuth`, `standalone` and `name`; a
  manifest has the slots `subNav`, `userMenu` and `shareFallback`, its `flags`, its `storage`
  rules (with a numeric `order` for the storage list) and `start()`.
- **The registry also refuses** route overlaps of equal score, a route's unknown flag, duplicate route
  names and malformed slots, and it reserves `/auth/callback` and `/s/:code`. Every redirect keeps
  the query and the hash.
- **Flags** are declared in manifests (the host's three, the shell's `analysisLinks`) and typed
  through declaration merging. Their registry and parsing are framework-free; `flagEnabled`,
  `setFlagOverride` and `flagSnapshot` are the shell's. The shell's `toolPath` puts the
  `analysisLinks` choke point over links' pure `toolPath`.
- **Auth keeps its flow, keys, lock and backoff.** `@tpg-kit/client` gets `getToken =
  ensureFreshToken` and `refresh = refreshAccessToken`. On the mock (D40) the real session code runs
  against the fake Worker, and only the browser's Discord calls are replaced. The mock login is a
  picker of the mock's cast plus "a new account" (dev and mock only).
- **Dev handles:** `window.__tpgMap` only when `site.dev` is true; `window.__perf` in every build.
- **Homes for shared pieces:** the server registry's logic is in `@tpg-kit/base` as
  `createServerRegistry(servers)` (the Worker bundles it; the data is the site's). The alias index
  is in `@tpg-kit/tracker`, `toGeneratedTargets` in `@tpg-kit/targets`, and `createTargetStore`
  in `@tpg-kit/widgets` beside TargetCard.
- **Proximity owns its polygon filter and KML overlay stores.** Their restore at app start is
  the tool's `start()`.
- **The nine internal links in widgets** go through `Services.link` (required), the shell's `link()`.
  Null means the site doesn't ship that tool (D45's amendment).
- **Colours:** theme-valued literals become the tokens' constants. They are the same strings, so
  stored settings stay byte-identical. Discord's brand colours are exempt, and UserChip's Discord CDN
  avatar URL is a template with no ids, signed off.

### D48: New published snapshots record the scoring engine (2026-11-15, owner)
A newly baked snapshot carries an optional `engine: { name, version }` field: `@tpg-kit/scoring`
and its version. Snapshots already in R2 stay as they are and still read. A board uses the field
only to explain why a replayed total differs from the published one; the replay check itself is
unchanged.

### D49: A server's public name may match a player's name (2026-11-15, owner)
One server in the Discord server registry has a full name that is also a name in the alias map. It
is the server's public name, so it stays in the registry's data file (the site's) under a
`namesInPaths` entry for that one file, which the owner approved here.
*Tightened (orchestrator):* the entry carries `max: 1`, so a second alias-map name in that file
fails the sweep. A max counts distinct names, so it doesn't notice one name swapped for another.

### D50: Rounds record the engine that scored them (2026-11-16, owner)
D48's `engine` names the engine that baked a board. A locked round's rows are scored when the host
locks the round, though, so after a republish the board names the new engine for rows an older one
scored. So rounds record their own engine too:
- the lock command stamps the round (`HostRound.scoredBy`, cleared on unlock), and the bake carries
  it as `SnapshotRound.engine`, with a per-round `engineDiffers`;
- a round locked before this reads as **unknown**, never as the bake's engine;
- the field joins the context YAML (left out when unset, so existing backup hashes stay put),
  `EVERY_FIELD`, the test fixtures and `legacyView`.
- **Rule (orchestrator):** until the packages are published the version stays `0.0.0`, so
  any change that moves a scoring golden digest comes with a version bump of `@tpg-kit/scoring`
  (and `engine.ts`, which a test pins to it).

### D51: No real leaderboard or map links in fixtures (2026-11-19, owner)
Fixtures never carry a real Google Sheets leaderboard link or a real Google Maps short link; they
use synthetic ones, as a test's sample announcement in `packages/geo/src/coord-utils.test.ts` does.
This is D24's rule extended to pointers at real games.

### D52: The mock login form only shows on a mock site (2026-11-19, owner)
On the real site, "Reconnect Discord" in the user menu briefly showed the dev-only mock login form
("Mock login… couldn't load") while the browser left for Discord. The form now
renders only when the site's backend is the mock. On the real site the menu shows nothing in that
moment. It is a visible change, approved here.

### D53: The user menu closes when the session ends (2026-11-19, owner)
On a Worker site, a sign-out while the user menu is open (a refresh rejected with `invalid_grant`)
left the menu as an empty box until a click outside. The open menu now closes when the session
ends. It is a visible change, approved here.

### D54: CommunityMap's count badge moves where it can be read (2026-11-19, owner)
The "N points" badge sat at the map's top left, under the map's own controls, so it couldn't be
seen. It moves to a corner nothing covers. It is a visible change, approved here.

### D55: The preview modal's map fits the modal on phones (2026-11-19, owner)
On a phone, MapPreviewModal's map was taller than the modal's scrolling area (`95vh-4rem` in a
`90vh-4rem` body), and the map takes every touch. Its bottom strip, with D54's badge, couldn't be
reached. Under 768 px the map now fits the modal's scrolling area. It is a visible change,
approved here.

### D56: The host's Rig is a private tool, untested (2026-11-19, owner)
Rig, the host tool's localhost-only power tool (about 1,000 lines), lives in the private repo's
`private/tools/`, as Mystery does (D67), and never ships in the public build. The owner asked for
it without tests, so it has none.

### D58: The city data is rebuilt from GeoNames before going public (2026-11-19, owner)
The city data (`city-data*`, 4,391 files, 20.9 MB) has no recorded source. It is rebuilt from
GeoNames (CC BY 4.0), with its attribution in `@tpg-kit/geodata` and `DATA_LICENSES.md`, before
the repo goes public. Until then the current files sit in `@tpg-kit/geodata` flagged as
"source unknown", so the classic Cities page keeps working.
*Owner sign-off (2026-11-25):* nine place names in the two `cities.json` files coincide with handles in
the alias map. They pass the sweep under two one-file `namesInPaths` entries (max 2 and max 7) until the rebuild.

### D59: Where the tools' shared pieces go (2026-11-19, orchestrator)
D11 keeps tools from importing each other. Where two tools need the same pieces:
- **worldcup and tournament share UI:** one package, `tools/worldcup`, with two manifests.
  TerritoryMap, `fmtPct` and `fmtStrength`, which boards uses too, are in `@tpg-kit/widgets`.
- **hash uses four proximity pieces:** hash is a manifest inside `tools/proximity`. Only
  `getAntipode` moves, to `@tpg-kit/geo`.
- **line-heat reads host contexts:** the host's storage stack (`host-persist`, `host-model`,
  `host-migrate`; about 1,700 lines, no Solid) is in `@tpg-kit/browser/host`. host and
  line-heat both import it.
- **games uses boards' helpers:** the display half of boards' `helpers.ts` is in `@tpg-kit/board`,
  and `PlayerCombobox` is in `@tpg-kit/widgets`.

### D60: The site's origin, Worker entries, games params and the service worker (2026-11-19, orchestrator)
- **`SiteConfig.origin`.** Short links default to it. Format's hard-coded `MAP_SITE` becomes an option
  that the site passes. A theme setting stays out (D38).
- **Worker entries** (amends D37). Each tool writes its own Worker entries. The site keeps the shared
  ones in `SitePlatform.workers`: the geocoder, the tracker parser, and a photo decoder that
  carries the HEIC decoder (D41).
- **games' route params** are `/games/:id` and `/games/players/:id`, so `link()` can fill `{ id }`.
  The URLs stay the same, so published links keep working.
- **The service worker** (`sw.ts` and the PWA plugin) is the site's, in `apps/cellery`.

### D61: The site's contact is site config, and Cellery's names no person (2026-11-20, owner)
The CSV detail page told readers to contact one person's Discord handle about a problem CSV. A site's
contact becomes a `SiteConfig` value the tool reads, so the toolkit hard-codes no contact. Cellery's
value names no personal handle (for example the TPG Tools channel on Discord), so no Discord name enters
git for it (D24).

### D62: A Fair Draw paste from the wrong round is refused (2026-11-20, owner)
For a single-round draw, ManualBeacon (`@tpg-kit/widgets`) accepted a pasted drand page from
another round: its fallback took the signature anyway, and the verify page then showed other targets. It
now takes the fallback only when the paste has no round-tagged block, so a paste that names another round
is refused with a message that says which round it needs. There's a test for each kind of paste.

### D63: An edit to a round another tab has just locked is dropped with a notice (2026-11-25, owner)
Tab A locks a round while tab B, not yet updated, edits that round's submissions. B's edit used to
land in the locked round's snapshot with no notice (the frozen outcome stayed as it was). The Host
data rule says an edit whose target is locked is dropped with a notice, so it is: the edit is
dropped with the "changed in another tab" notice. A test covers the race.

### D64: The scheduled backup includes the tab's own edits (2026-11-26, owner)
The 15-minute backup used to skip edits made in the same tab: its change check read that tab's on-screen copy,
whose revision doesn't move when the tab itself saves, so only "Back up now" uploaded them. The scheduled backup
now compares against the stored record's revision, so every saved edit is backed up. Backups are otherwise
unchanged, byte for byte. A test covers it.

### D65: A private extension of a tool may import that tool's modules by path (2026-11-26, orchestrator)
A private extension of a tool may import that tool's modules by path. It is never promotable, typecheck:private
guards it, and depcruise doesn't see private/. Public code still never imports a tool (D11). The first one is the
Rig (D56): it reads the host's store (`tools/host/src/stores/host.ts`) by relative path, and reaches the Round
page through one optional slot, `ToolSlots.roundAction`, whose props use only types the shell already has.

### D67: Mystery stays on the dev server (2026-11-26, orchestrator)
`/closest/mystery` is local-only: on the dev server, never in a build. It is a private tool
(`private/tools/mystery`) whose manifest exists only when `import.meta.env.DEV`, so neither a
public nor a labs build holds it.

### D68: The private data goes in the site's bucket under `data/` (2026-11-26, owner)
D24's data lives in the site's existing R2 bucket, not in the Worker's bundle, under a `data/` prefix: the alias map, the
season's JSON, manifest and downloads, the tournament snapshots and the World Cup config (12 objects, about 1.2 MB). The
alias map is stored without Discord ids, in its original order, so its version hash and every visitor's cached copy
stayed the same. The Worker filters the season manifest against what R2 holds.

### D69: The preview can't change production data (2026-11-26, owner)
The preview Worker reads the production bucket, behind three layers:
- **A read-only gate:** `READ_ONLY` answers every write 403 before routing, and wraps the bucket so put, delete and
  multipart throw. A test runs every route and method and checks R2 is unchanged.
- **No secrets:** no admin ids, live key, webhook, service keys or Discord client secret.
- **An account that owns nothing**, for checks against the live backend.

A copied bucket was rejected: it would duplicate players' data, go stale, and stop testing the real backend. The preview
site has no bot, because the browser calls the bot directly and its actions post in Discord, and it shows a read-only
banner.

### D70: Deploys name their environment (2026-11-26, owner)
- **Environments:** wrangler.toml's top level is local only, with explicit `preview` and `production` environments.
  Production keeps the existing Worker's name, bucket, domain and route, so its secrets carry over. A script
  refuses a deploy without `--env`: a plain `wrangler deploy` would replace production without its routes.
- **The preview's deploys:** Direct Upload from the owner's machine, since the repo has no remote yet.
- **Sign-in:** the preview's `/auth/callback` is added to the existing Discord app.

### D71: Origins and Worker addresses are config (2026-11-26, owner)
- **Origins:** the CORS and open-redirect allow-list moves from code into an `ALLOWED_ORIGINS` var.
- **Worker addresses:** the Pages Functions and the service worker take the Worker's address from the site's config, and
  the Challonge allow-list from `@tpg-kit/bracket`.

### D72: The Worker, four technical points (2026-11-26, orchestrator)
- **The server list:** the Worker imports Cellery's server list (`apps/cellery/src/servers.ts`, through a `cellery/servers`
  entry), so there is one list. That is the one allowed app-to-app import, and depcruise names it.
- **CSV handling:** the Worker keeps its own CSV canonicaliser and sanitiser, which differ from `@tpg-kit/import`'s, and its
  own types, checked against the client's at compile time. It shares only the allow-list rule.
- **The contract tests:** the suite runs against Miniflare 4, with a fresh instance per scenario.
- **A mock-only change:** patch-meta also accepts ids the registry holds, so the mock's made-up server ids pass.
  Production behaves the same.

### D73: The OAuth client id is in the site's config (2026-11-27, owner)
Production needs the Discord app's OAuth client id, which isn't secret: every sign-in link carries it. It goes into
`apps/cellery/src/site.config.ts` and `apps/worker/wrangler.toml` (the preview's environment too), written in by script and
never printed, under one `numbersInPaths` entry per file, at most 1 each (D18). The deploy guard then lets a production deploy
through.

### D74: A sign-in token must be the site's own app's (2026-11-27, owner)
Where `DISCORD_CLIENT_ID` is set, every signed-in route refuses a Discord token issued to another app, as moderation already
did. Checking the app on moderation only would let a token from another app read a live round (which serves submissions)
or, as a moderator, any server's board. The local Worker sets no client id, so the local dev app still works there.

### D75: An unreadable moderation file is refused, not overwritten (2026-11-27, owner)
If `games-directory/moderation.json` can't be read or parsed, moderation answers 503 and no decision writes until the file is
fixed or restored. Falling back to the seed would let the next decision overwrite every earlier one. A missing file still
starts from the seed; the seed goes once the production bucket is known to hold the file.

### D76: The public repo starts from one fresh commit (2026-11-27, owner)
When the repo goes public, its history starts from a single squashed commit of the cleaned tree. The full history stays
in the owner's private copy. Moving files out of the tree hides nothing from git's history, so this is what keeps the
working docs, machine paths and lines removed in review out of the public repo.

### D77: The privacy sweep checks without names (2026-11-27, owner)
The sweep stops reading the alias map. It runs its name-free checks (long ids, Discord-id shapes, the allowlisted paths)
everywhere, CI and a fresh clone included, and needs no copy of the names. Real names stay only in R2 (D24, D68).

### D78: The privacy sweep also finds home folder paths (2026-11-28, owner)
A name can get in through an absolute path (`C:\Users\<you>\`, `/home/<you>/`), so the sweep looks for home folder paths by their shape,
still without names (D77): in every reading of a file, in commit and tag messages, in paths and ref names, and in
folder names, so a moved or copied folder can't hide one. It never prints the name. The allowlist's `homeFolders`
lists the placeholders it lets through, each with its reason: `<home>`, `<you>`, `<user>`, `USERNAME`, `%USERNAME%`,
`$USER`, `~`, CI's `runner`, and `@me` (Discord's `/users/@me`). Adding one needs `--accept-allowlist-change` (D18).

### D79: The repo's history starts again, here too (2026-11-28, owner)
D76 starts the public repo from one fresh commit. The working repo does the same, now rather than at launch: its old
history held machine paths and an author name the repo doesn't carry any more, and every privacy check reads the whole
history. So the history is one commit, authored by `odder.dev`, the name and address the repo's own git config sets for
every commit from here on. The history before it is kept as a git bundle outside the repo until the owner deletes it.

### D80: MIT, our own code, the TPG name and the repo (2026-12-04, owner)
- The code is MIT-licensed, packages and apps alike: `LICENSE`, and `"license": "MIT"` in every package.
- FairDraw and Delusional (`@delusional/*`) are the owner's own work, so they need no third-party licence or credit.
- Using the TPG name in the project is fine.
- The public repo is `github.com/Odder/tpg-kit`.

### D81: Packages are versioned by `pnpm release`, and a first release is 0.1.0 (2026-12-10, owner)
Adds versioning to D10. Publishing stays D10's: one package at a time, each a promise about its API.
- The packages in `packages/` are versioned with Changesets, through one command, `pnpm release`. It bumps only a
  package whose shipped files changed since its last release, and leaves the rest alone.
- A changeset (`pnpm changeset`) is optional. A changed package without one gets a patch, with the subjects of the
  commits that touched it as its changelog.
- Each package's public API is a committed report, `packages/<name>/api.md`, and it sets the least bump: before 1.0, any
  change to the API is at least a minor; from 1.0, an added export is at least a minor, and a removed or changed one a
  major.
- A package's first release is 0.1.0, whatever its changesets say. A package with no release tag has never been
  released.
- Nothing blocks a commit except an out-of-date API report (`pnpm check:api`; `pnpm api` writes it).
- `ui/`, `tools/`, `apps/` and `tooling/` aren't versioned until the UI packages ship for the template.

### D82: The toolkit's docs are a site in `apps/docs`, at `tpg-kit.odder.dev` (2026-12-10, owner)
- An Astro Starlight site in `apps/docs`. `docs/` stays the contributors' docs: how the repo works, and why.
- Its API reference is built by TypeDoc from every entry point in each package's `exports`, at every build, and never
  committed, so it can't fall behind the code. The guides' code examples are type-checked against the packages, so an
  API change that breaks one fails the gate.
- It's the Cloudflare Pages project `tpg-kit-docs`, on the custom domain `tpg-kit.odder.dev`: one level below
  `odder.dev`, because Cloudflare's free certificate covers `*.odder.dev` but not `*.tpg.odder.dev`. It's deployed with
  `pnpm deploy:docs`, and once packages are published, with each release.

### D83: Workspace dependencies are `workspace:^` (2026-12-10, orchestrator)
Replaces D2's `workspace:*`. With `workspace:*`, Changesets reads a dependency as its exact current version, so a patch to
one package bumped every package that uses it, all the way up (a patch to `@tpg-kit/base` moved 26 of the 30). That
breaks D81's "bumps only a package whose shipped files changed". With `workspace:^`, a patch moves only its own package,
and a minor before 1.0 still bumps its dependents, as semver needs; a publish writes the range as `^<version>`.

### D84: Commits carry no co-author lines (2026-12-16, owner)
Commits are credited to the owner alone: the identity stays D21's, `odder.dev`, and its address is linked to the owner's
GitHub account. Messages carry no co-author or "generated with" lines. The history was rewritten once to take the old
ones out, so every commit hash from before 2026-12-16 changed. What each commit changed, its author and its dates didn't.

### D85: Seven packages go to npm first, and only public packages are released (2026-12-16, owner)
Carries out D10, and narrows D81's "the packages in `packages/`" to the public ones.
- The first on npm are `base`, `geo`, `geocoder`, `tracker`, `import`, `targets` and `scoring`: the smallest set that
  gives people scoring. The rest follow one at a time, when someone needs them.
- A package is public when its `package.json` no longer says `"private": true`. `pnpm release` moves only those, so each
  package's first version on npm is 0.1.0. A public package depends only on public ones.
- Releasing and publishing are two steps. `pnpm release --go` sets versions, commits and tags, which can be undone.
  `pnpm release:publish` puts on npm every tagged version that isn't there yet, which can't.
- The owner does each package's first publish by hand, since npm only trusts a GitHub workflow with a package that
  exists. After that, GitHub's release workflow publishes, with no stored token and with provenance.

### D86: `geo` carries some of Google's code, under its own licence (2026-12-16, orchestrator)
An exception to D80's "every package is MIT". `packages/geo/src/plus-code.ts` is ported from Google's Open Location Code
(Apache 2.0), so `geo` is `MIT AND Apache-2.0`: the file keeps Google's notice, and the package ships the licence as
`LICENSE-APACHE-2.0.txt`. A package that ports someone else's code does the same, and `check:packages` allows the file.

### D87: Distances show in the reader's unit, else the TPG's, else km (2026-12-17, owner)
- The units, their formatting and that order (`pickDistanceUnit`) are `@tpg-kit/base`'s: units need no geometry. `geo`
  still exports the names it had, since it's on npm with them.
- A competition has a unit (`HostConfig.distanceUnit`), which is published with its board
  (`LeaderboardSnapshot.distanceUnit`). Km is stored as nothing, so a board or a backup that never set one is
  unchanged. Distances are kept in km everywhere; the unit is only how they're shown.
- On the site, everything asks `distanceUnit()` in `@tpg-kit/shell/settings` or a function over it, the maps and the
  widgets too. A page about one TPG calls `useTpgUnit()` once, and nothing under it has to know. Unit text is never
  written by hand next to a number.
- What someone types is in the unit shown, and is kept in km (`kmFromDisplay`; `displayFromKm` is the field's number).
  A package that writes a distance in its own words takes the unit as an option (the scoring rules, the generator's errors).
- Numbers are written one way for everyone, `12,345.6` (en-US), never in the browser's own format: most of the site's
  numbers never had it, so a Danish browser got "12.345 km" beside "2.60 km".
- A board has the unit switch in its masthead, as it has no nav to the Settings. It changes the same setting.
- A setting the user never touched isn't a pick. `distanceUnit` used to be saved as km along with any other setting,
  so a saved km says nothing about what someone wants: it's read as "Automatic", and only miles and smoots carry over
  (`Settings.pickedUnit`).
- A file keeps km, and its heading says so (the season tables' CSVs): a file outlives the setting it was made under.
