# Architecture

This is the target shape of the repo and the rules that hold it in place. The contracts here
(`defineTool`, `defineSite`, services) are first drafts. They get refined in the milestone that
builds them, and the refinements land back in this file.

## Repository layout

```
<repo root>
├── packages/              framework-free, published as @tpg-kit/<folder>
│   ├── base               Readable, distance units, perf timers, ids, seeded rng (only things ≥2 packages need)
│   ├── geo  geocoder  geodata
│   ├── import  tracker  game-state  kml
│   ├── targets  scoring  format  board  links  fairdraw  host-db
│   ├── pinpoint  sky  bracket  worldcup  hash  line-heat  explorer  connections  strategy
│   ├── maplibre  client  browser  geo-gpu  geo-wasm   adapters (platform-bound, still no framework)
│   └── tokens                                 colours, spacing, type: CSS variables + Tailwind preset
├── ui/                    Solid, published as @tpg-kit/<folder>
│   ├── solid              bindings: Readable → signal, host-db → store
│   ├── ui                 primitives (Button, Card, Modal, Tabs, …)
│   ├── map                <Map>, layers, popups, context menu
│   ├── widgets            TPG components (TargetCard, DataSourcePicker, leaderboard items, …)
│   └── shell              app frame, tool registry, nav, settings, auth, services
├── tools/                 one folder per tool, package @tpg-kit/tool-<id>
├── apps/
│   ├── cellery            Cellery's TPG Tools: site.config, index.html, public/, functions/, sw
│   ├── worker             the Cloudflare Worker (community backend)
│   ├── verify             the single-file offline Fair Draw verifier
│   └── template           the starter site (also published as a GitHub template repo)
├── tooling/               tsconfig bases, dependency rules, scripts shared by packages, and
│                          vitest/ (@tpg-kit/vitest, private): the ui packages' Solid test preset and the
│                          harness their goldens are recorded and replayed with
├── docs/
├── private/               gitignored: a checkout of the private repo (see "The private/ checkout")
└── pnpm-workspace.yaml
```

`packages/` and `ui/` are separate top-level folders on purpose. The folder tells you whether
Solid is allowed, so the dependency rules can be written as path rules.

## Layers and dependency rules

| Layer | May import | Never imports |
|---|---|---|
| `packages/tokens` | nothing | anything |
| core `packages/*` | other core packages; framework-free npm libraries (turf, d3-delaunay, yaml, fast-xml-parser, exifr, astronomy-engine, @noble/hashes …) | `solid-js`, `maplibre-gl`, the DOM, `ui/`, `tools/`, `apps/` |
| adapters (`maplibre`, `client`, `browser`, `geo-gpu`, `geo-wasm`) | core; their own platform (MapLibre, `fetch`, IndexedDB, Worker, WebGPU) | `solid-js`, `ui/`, `tools/`, `apps/` |
| `ui/*` | packages; lower `ui/` packages (solid → ui → map → widgets → shell) | `tools/`, `apps/` |
| `tools/*` | everything above | **another tool** (shared code moves down a layer; cross-tool links go through `link()`) |
| `apps/*` | everything | nothing in `private/` (except a labs build) |
| `private/tools/*` | the same as `tools/*` | n/a: nothing public may import it |

There are no cycles at any level, packages included.

### How the rules are enforced

1. **TypeScript `lib` per layer.** `tooling/tsconfig` ships four bases:
   - `core.json`: `lib: ["ES2022"]` with **no `DOM`**, plus `universal.d.ts`. That file declares
     only the globals every JS runtime has: `console`, `setTimeout`/`clearTimeout`,
     `queueMicrotask`, `structuredClone`, `TextEncoder`/`TextDecoder`, `URL`/`URLSearchParams`,
     `performance.now`, `crypto.getRandomValues`, `crypto.randomUUID` (in browsers only on secure
     pages, so keep a fallback), `crypto.subtle` for HMAC only (a raw-key `importKey` and `sign`; also secure-pages-only in browsers), `Blob` (without `stream()`/`bytes()`; D29), `atob`/`btoa`. A stray `window` or
     `localStorage` in a core package then fails the typecheck.
   - `adapter.json`: `ES2022` + `DOM` + `DOM.Iterable`.
   - `worker.json`: `ES2022` + `WebWorker`, for worker entry files. They compile as their own
     project, because `DOM` and `WebWorker` can't share one program.
   - `ui.json`: the adapter base plus Solid's JSX settings.
2. **dependency-cruiser** (`tooling/depcruise.cjs`) encodes the table above, from one layer
   list (`tooling/layers.cjs`, which `check:core-types` shares). It forbids:
   - core importing `solid-js`, `maplibre-gl`, an adapter, or a Node built-in (in `src/`,
     tests exempt);
   - adapters importing Solid, or another adapter ([D39](decisions.md));
   - a core package's `src/` importing its own files outside `src/` (`core-src-stays-in-src`;
     tests exempt);
   - `tools/` importing `apps/` or another tool;
   - imports up the `ui/` order;
   - any public file importing `private/`;
   - unresolvable imports;
   - runtime code importing test code (`*.test.*`, `*.spec.*`, `*.test-utils.*`, `__fixtures__/`,
     `vitest.config.*`, `test-setup.*`). The layer rules exempt test code by name, so without
     this a runtime file could leave its layer through a test-named file it imports;
   - cycles.

   Query imports (`?worker`, `?url` …) are checked by package name.
2b. **`check:core-types`** lists each core package's program (and each adapter's runtime and
   Worker programs, which may have DOM or WebWorker libs but never `@types/node`) (`tsc --listFilesOnly`) and fails
   if `@types/node` or a DOM/WebWorker lib got in, even through a dependency's
   `/// <reference types="node" />`.
   - Core packages have `tsconfig.json` (runtime files) and `tsconfig.test.json` (tests:
     `core-test.json`, which has Node types and never DOM; [D20](decisions.md)).
2c. **`check:packages`** enforces the package conventions below. **`check:privacy`** sweeps every
   git object ([D18](decisions.md)).
3. **pnpm's strict dependencies.** A package can only import what its own `package.json`
   declares, so an undeclared import fails at install or at runtime instead of silently using
   something hoisted.
4. **Core tests run in vitest's `node` environment.** That's the runtime proof that a core
   package needs no browser.
5. **The private-code build guard** (see "The private/ checkout").

## Package conventions

- **Name:** `@tpg-kit/<folder>`, all lower case. Tools are `@tpg-kit/tool-<id>`.
- **Consumed as source.** In the workspace, `exports` points at `./src/index.ts` (for a tool,
  `./src/tool.ts`, its manifest; [D22](decisions.md)), so there's no
  build step between editing a package and seeing it in the app. Vite, vitest and TypeScript all
  read the source directly ([D7](decisions.md)).
- **Published as built ESM.** To publish a package, TypeScript writes its `dist/` (ES modules with
  their `.d.ts` files, `tooling/scripts/build-packages.mjs`), and `publishConfig` points `exports` at
  it. pnpm applies `publishConfig` when it packs.
- **`"private": true` until it's public** ([D10](decisions.md), [D85](decisions.md)).
- **Entry points:**
  - `.`: universal. Runs anywhere and needs no DOM.
  - `./browser`: needs DOM, IndexedDB or canvas. Allowed in adapters only. If a core package has
    browser-only parts, those parts belong in an adapter instead.
  - There's no `./worker` entry: a package exports its worker's message handler from `.`, and the
    app writes the Worker's entry file ([D37](decisions.md)).
  - `./data/*`: static assets (data packages only).
- **Settings and I/O come in; they're never read.** Functions take options, for example
  `computeLeaderboard(…, { isLand })` and `formatDistance(km, { unit, precision })`. Per-thread
  platform services go in a capability slot the app installs ([D31](decisions.md)), for example
  `setGeocoderPlatform({ baseUrl, fetch })`. Packages have no module-level singletons that read config,
  no hard-coded URLs and no `localStorage`.
- **Reactivity goes through `Readable`.** When a package has state that changes over time (WASM
  ready, geocoder loaded, host-db view), it exposes it as a `Readable`:

  ```ts
  // @tpg-kit/base
  export interface Readable<T> {
    get(): T;
    subscribe(fn: (value: T) => void): () => void; // returns unsubscribe
  }
  ```

  `@tpg-kit/solid` turns one into a signal with `fromReadable(r)`. A React fork would write the
  same three lines with `useSyncExternalStore`.
- **The app owns threads.** A package exposes pure functions, its worker's message handler and a
  `createXClient(worker: WorkerLike)` that takes a Worker the app created. The package never
  constructs a Worker itself, because `new URL('./worker', import.meta.url)` isn't portable across
  bundlers. The app writes each Worker's entry: it installs that thread's capabilities (slots,
  adapters), then routes messages to the handler ([D37](decisions.md)). In Vite the app imports
  its own entry with `?worker`.
- **Nothing happens on import.** Every core package declares `"sideEffects": false`, so a page
  bundles only the modules it reaches. A module's top level may build tables and caches that only
  its own exports read, but it never registers anything, writes a global, fills another module's
  cache or starts a Worker. A core module that has to drops its package's declaration.
- **WASM is an optional accelerator.** `@tpg-kit/geo-wasm` is an **adapter** ([D19](decisions.md)): its
  generated loader uses `fetch`, `Response` and `WebAssembly.instantiateStreaming`. It exports `init(source?)`, where the
  source can be a URL, a `Response` or bytes, plus the kernels. `@tpg-kit/geo` takes a `backend`
  option and falls back to JS. Rust stays in `packages/geo-wasm/crate`, and the built output is
  committed (contributors who only write JS never need Rust).
- **Data isn't code.** Large datasets live in data packages (`geodata`), with their own `LICENSE`
  (ODbL for OSM-derived data). Apps copy or serve them; they're never inlined into a JS bundle.
  The scripts that rebuild them live in the data package.
- **Tests** sit beside the code as `*.test.ts`, and the vitest workspace runs one project per
  package. Core **runtime** files may see neither DOM nor Node types; core **test** files may
  use Node types (they run in vitest's `node` environment), never DOM ([D20](decisions.md)). Fixtures are synthetic: no real Discord ids, names or attachment links.

## Headless logic

Behaviour that isn't rendering belongs in a package, as plain functions or small state objects.
Examples: search ranking in the omnibox, coordinate detection while typing, a list's selection
and keyboard model, import column detection. The Solid component wires that logic to the DOM
and stays thin. The test is simple: could a React fork reuse this behaviour without rewriting
it? If not, too much of it is in the component.

## UI packages

| Package | Holds | Rule |
|---|---|---|
| `@tpg-kit/tokens` | colour scheme, spacing, radii, type scale as CSS variables (`tokens.css`), a Tailwind preset, and the same values as TS constants | no framework. This is what a React fork reuses to look the same |
| `@tpg-kit/solid` | `fromReadable`, the host-db store adapter, small hooks (`usePageTitle`, `appMemo`) | bindings only |
| `@tpg-kit/ui` | primitives: Button, Card, Modal, Tabs, Switch, Input, Badge, VirtualList, CollapsibleSidebar, MobileSearchOverlay, SmartInput, ImagePreview, ViewModeToggle | props in, events out. No services, no stores |
| `@tpg-kit/map` | `<Map>`, `MapContext`, every layer, DraggableMarker, InfoPopup, ContextMenu, MapDisplayOptions, MapTools | settings arrive through `<MapProvider settings=…>`, never from a store |
| `@tpg-kit/widgets` | TPG components: TargetCard, CoordinateInput, FlagText, DataSourcePicker, Datasets*, TeamManagementModal, leaderboard items, Games cards, Simulator, PolygonFilter, UserSearch, community cards, Fair Draw badges | services through `useServices()`, never a direct store import |
| `@tpg-kit/shell` | `defineTool`, `defineSite`, the tool registry, the app frame, Nav, SettingsModal (+ Storage tab), RequireAuth, UserChip, the mock login, `/auth/callback`, `/s/:code`, and the site-wide services | the only UI package that owns state |

### Services (owned by the shell, read by widgets and tools)

```ts
interface Services {
  settings: SettingsService; // playerSource, mapTheme, distanceFormat and the four distance functions
  auth: AuthService;         // accessToken, isInServer, myTpgServers, ensureGuilds, login
  api: ApiClient;            // @tpg-kit/client: the Worker, or the mock
  sources: PlayerSources;    // the players, the tracker's state, the CSV editor's datasets, a picker's upload
  aliases: AliasService;     // ensureAliasMap, allNamesFor
  servers: ServerRegistry;   // the site's servers: resolveServer, serverOptionText
  storage: WidgetStorage;    // getItem, setItem, removeItem (the shell passes localStorage)
  link(target: string, params?: Record<string, string | number>): string | null;
}
```

`@tpg-kit/widgets` declares it, and widgets read it with `useServices()` ([D45](decisions.md)). The shell
builds it from its stores (`createServices()`, D47) and
provides it. `@tpg-kit/widgets/mock` serves the gallery and the tests.

`link` is the shell's `link('<tool>:<route name>', params)` (D45's amendment). It returns the path of
another tool's page, or null when the site doesn't ship that tool, in which case the widget shows the
same content without the link. The widgets ask for `tracker:settings`, `csv:editor`, `csv:community`,
`games:game` and `games:player`, so those tools' manifests declare those route names.

Not in it:
- target recents (TargetCard keeps them through `storage`);
- flags (tools read `@tpg-kit/shell/flags`);
- a tool's own state, which comes in as props.

The map's settings have their own provider (`MapSettings`, D46). A tool's own stores (`closest`,
`analysis`, `host*` …) move with the tool.

### Component docs: a gallery tool

Components are documented in `tools/gallery`, an unlisted tool in our own shell, rather than in
Storybook ([D4](decisions.md)). Each UI package exports its entries from
`src/gallery.tsx` at a `./gallery` subpath that its main entry never imports, so a site's bundle
doesn't carry them. A no-ship test and depcruise's `gallery-only-from-the-gallery` rule both enforce
that. The entry type, `GalleryEntry`, is a type-only export of `@tpg-kit/ui`:

```ts
export const gallery: GalleryEntry[] = [
  {
    id: 'ui/button', title: 'Button', covers: ['Button'], frame: 'block',
    notes: 'Four variants in three sizes.',
    states: [
      { id: 'variants', title: 'every variant × size', golden: 'Button primary md',
        render: () => <Button variant="primary">Save</Button> },
    ],
  },
];
```

- **`covers`** names the exported components an entry shows. A component appears in exactly one
  entry, the package's gallery file must import it, and an entry has at most three states per component
  it covers.
- **`golden`** names the golden case a state mirrors. States are written in the gallery file and never
  imported from test code.
- **`setup`, `play` and `widths`** let a state stub its environment, act once it has mounted, or pick
  its widths.

A coverage test per package fails on any exported component without an entry. Exempt are the
providers and ShellApp, which render nothing of their own, each with a written reason.

The gallery runs in `apps/gallery`: always on the mock backend (D40) and never deployed, with the
real tokens, `base.css`, map settings, geodata, the geocoder Worker and WASM. Each state has a page of
its own, and the component pages show those pages in iframes at 1280 and 390 px.

`tools/gallery/scripts/shoot.mjs` is the browser run. It's a phase gate outside `ci:local`, run against
the dev server (Orchestrator's `tpg-kit-gallery`, port 4116). It stops if Chromium lands on
SwiftShader. It fails a state on a console error, on a missing dark theme, or on sideways overflow at
390 px, and it checks MapLibre's controls. Screenshots are artefacts, not goldens. The gallery
doubles as the template's example tool.

## The tool contract

A tool is a package that default-exports one manifest or a list of them. A list lets one tool
package carry several route groups that share stores, as Proximity and the classic pages do.

```ts
// tools/pinpoint/src/tool.ts
import { defineTool } from '@tpg-kit/shell';

export default defineTool({
  id: 'pinpoint',                    // stable kebab-case; used by link(), storage keys, telemetry
  title: 'Pinpoint',
  description: 'Find where a photo was taken from its landmarks.', // one plain sentence
  section: 'analysis',               // nav section; omit to keep it unlisted
  routes: [{ path: '/analysis/pinpoint', component: () => import('./Pinpoint') }],
  redirects: { '/pinpoint': '/analysis/pinpoint' },   // the query string is kept
  status: 'beta',                    // 'stable' | 'beta' | 'unlisted' | 'parked'
  requiresAuth: false,               // RequireAuth wraps it; nav hides it when signed out
  flag: undefined,                   // a FlagId from the flags registry
  classic: false,                    // nav: Analysis → Classic
  icon: undefined,                   // SVG path for the mobile nav
});
```

The registry checks at startup (and in a unit test) that ids and paths are unique, that every
redirect lands on a real route, and that `flag` names a real flag.

Cross-tool links use `link('proximity', { s })` from the services. The `analysisLinks` choke
point that `toolPath()` provides today lives there.

## The site contract

```ts
// apps/cellery/site.config.ts
import { defineSite } from '@tpg-kit/shell';
import { servers } from './servers';
import tools from './tools';

export default defineSite({
  name: "Cellery's TPG Tools",
  description: 'Geospatial tools for TPG',
  origin: 'https://tpg.odder.dev',                 // share links, OG tags, canonical URLs
  backend: { kind: 'worker', url: 'https://tpg-csv.odder.dev', discordClientId: '<discord-oauth-client-id>' },
  //        or { kind: 'mock' }: what the template and a fresh fork start with
  bot: { url: 'https://tpgbot.odder.dev' },
  shortLinks: { origin: 'https://tpg.odder.dev' }, // /s/CODE
  contact: 'the TPG Tools channel on Discord',     // "See a problem with this CSV? Hit up …" (D61)
  servers,                                          // the community Discord servers
  home: '/analysis/proximity',
  nav: [
    { id: 'analysis', label: 'Analysis' },
    { id: 'tracker', label: 'Tracker' },
    { id: 'csv', label: 'CSV' },
    { id: 'games', label: 'Games' },
    { id: 'host', label: 'Host', requiresAuth: true },
  ],
  tools,                                            // the manifests this site ships, in nav order
  theme: undefined,                                 // token overrides
});
```

Everything Cellery-specific lives here or next to it: the name in `index.html` (written by a
Vite `transformIndexHtml` hook from the config), the 57 `odder.dev` URLs that are spread over 37
files today, and the servers registry. The Worker imports the same `servers` module. Its own
domains, CORS allowlist and buckets stay in `wrangler.toml`, which a fork edits.

## The private/ checkout

`private/` is a clone of a separate private repo, checked out inside the public repo and listed
in `.gitignore` ([D3](decisions.md)).

```
private/                       (the private repo)
├── pnpm-workspace.yaml        its OWN workspace and lockfile
├── package.json
├── tsconfig.json              extends ../tooling/tsconfig bases
├── tools/<id>/                same contract as tools/*
├── packages/<name>/           experimental packages, if any
├── data/                      real fixtures, season data, anything with player data
└── docs/                      private notes (the phase 0 audit lives here)
```

### How it plugs in

- **The two workspaces stay separate.** The public `pnpm-workspace.yaml` never lists `private/`,
  so the public `pnpm-lock.yaml` never mentions private packages and CI's `--frozen-lockfile`
  works the same with or without a checkout. `private/` installs separately (`pnpm -C private
  install`) and depends on public packages through `link:` (for example
  `"@tpg-kit/geo": "link:../packages/geo"`). It declares `solid-js`, `@solidjs/web` and
  `@solidjs/router` as **peer** dependencies.
- **There's one copy of Solid.** `apps/cellery`'s Vite config sets
  `resolve.dedupe: ['solid-js', '@solidjs/web', '@solidjs/router']`, so private tools share the app's Solid. Two
  copies of Solid break reactivity without a clear error.
- **Discovery.** The app imports `virtual:tpg-private-tools`, served by
  `apps/cellery/vite/private-tools.ts`. In dev and in labs builds that module is an
  `import.meta.glob` over `<repo>/private/tools/*/src/tool.ts`; in a public build it's an empty
  list. Without a checkout the glob matches nothing, so a fresh clone just works.
- **The guard** (in `apps/cellery/vite/`) treats everything under `private/` as private. A public
  build fails if private code or data could reach it, through any of these layers:
  - a **source scan** before any transform: JS/TS imports including dead `import()`s (esbuild
    strips those before Rollup sees them), `new URL(…, import.meta.url)`, `import.meta.glob`;
    CSS through postcss plus Vite's own url/image-set/srcset patterns; HTML attributes and inline
    blocks;
  - a **resolve-time** check;
  - an **output** check (chunks' modules and assets' original file names);
  - an **inline** check (Vite's `assetsInlineLimit` is asked about every asset, plus a base64
    backstop, exempt only when git tracks the same bytes publicly);
  - a **watch-file** check;
  - **links** resolved (`realpath`) and **file identity** (dev + ino) for hard links;
  - a **`publicDir` walk** (links and Windows shortcuts refused).

  Worker bundles get the same plugin. Public code may not use CSS modules
  ([D25](decisions.md)). `vite build --mode labs` includes the private tools and writes
  **`dist-labs/`** only; it fails for any other output folder, junctions included. The guard
  defends against accidents ([D26](decisions.md)), and its header lists the known limits.
- **Labs deploy (optional).** A labs build may go to a separate Cloudflare Pages project behind
  Cloudflare Access. It never goes to the public project.
- **Private extensions of a tool** ([D65](decisions.md)) may import that tool's modules by path, as the
  Rig reads the host's store; such a tool is never promoted.

### Promoting a tool

1. Move `private/tools/<id>` to `tools/<id>`: commit it in the public repo, then delete it in the
   private repo. The experiment's history stays in the private repo, so squash it into one
   commit.
2. Change its `link:` dependencies to `workspace:^` ([D83](decisions.md)).
3. Add its manifest to `apps/cellery/tools.ts`, usually as `status: 'beta'` or `'unlisted'` first.
4. Run the promotion checklist:
   - nothing imports from `private/`;
   - fixtures are synthetic (no real ids, names or attachment links);
   - tests pass under the layer rules;
   - anything copied in from elsewhere has its licence noted;
   - the tool has a short README (what it's for, what it reads, what it stores).
5. Open a PR.

No imports change, because the tool already imported `@tpg-kit/*` by name.

## Versioning and publishing

- **Changesets** record version bumps per package. Apps and tools aren't published, except
  `ui/*` and `tools/gallery` once the template needs them.
- **Packages stay on `0.x`** until their API has had a real outside consumer. Breaking changes
  bump the minor version while on `0.x`.
- **Publishing** is `pnpm release:publish`: by hand for a package's first version, then from GitHub
  Actions, with npm provenance and no stored token ([D85](decisions.md)).
- **First publishes:** `base`, `geo`, `geocoder`, `tracker`, `import`, `targets` and `scoring`; the rest
  one at a time, when someone needs them.
- **Scoring compatibility.** Inside this repo the engine, the boards and the Worker always change
  together, so a replayed round always matches its published board. For outside consumers,
  `@tpg-kit/scoring` exports its engine's name and version, and new snapshots record it
  ([D48](decisions.md)), as locked rounds do ([D50](decisions.md)).

## Same-origin constraint

IndexedDB, `localStorage` and the sign-in are tied to the origin. The Host tool keeps living at
`<site origin>/host` ([D8](decisions.md)). Moving it to another origin would leave every host's
contexts behind, unless it shipped a migration. Forks start fresh, so it doesn't apply to them.
