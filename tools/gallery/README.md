# @tpg-kit/tool-gallery

The component gallery ([D4](../../docs/decisions.md)): every component of `@tpg-kit/ui`,
`@tpg-kit/map`, `@tpg-kit/widgets` and `@tpg-kit/shell` in each of its states, rendered with the real
tokens, theme, services (the mock backend, D40) and map, at desktop and phone width. It runs in its own
site, [`apps/gallery`](../../apps/gallery/README.md), on the mock, and is never deployed.

- **Reads:** each package's `./gallery` entry (`src/gallery.tsx`), loaded on demand; `installedSite()`
  from `@tpg-kit/shell` (the site's Twemoji folder).
- **Stores:** nothing. Each state gets a fresh in-memory UI storage (`setUiPlatform`).
- **Imports:** `@tpg-kit/shell`, `@tpg-kit/ui` (the contract's types and `setUiPlatform`), the four
  packages' `./gallery` entries, the router and Solid.

Its package entry is its manifest, `src/tool.ts`
([D22](../../docs/decisions.md#d22-a-tools-package-entry-is-its-manifest-2026-11-12)). The tool is
`unlisted`: routed, never in the nav.

## The pages

| Route | What |
|---|---|
| `/gallery` | the four packages, each with its entries (title, id, what it covers, notes, number of states), and one search over the entries' ids, titles, covers and notes and their states' ids, titles and golden cases: a plain substring match, grouped by package; `/` focuses it. Once loaded it sets `window.__gallery` (the browser run's list) |
| `/gallery/:pkg/:entry` | one entry: its notes, then each state with its golden case, an "Open alone" link, and the state at each of its widths in an iframe of the solo page, 1280 px (scaled to fit) and 390 px, side by side on a wide screen and stacked on a phone. The iframes load lazily; a block or inline frame's iframe takes the height of what it shows |
| `/gallery/:pkg/:entry/:state` | one state alone in its own document (`standalone`: no nav, no tracker start-up): what the iframes show and the browser run shoots |

Each page sets `data-gallery-ready` on `<html>` once it's on screen, or `data-gallery-error` with the
message. The solo page, in order: lets the document scroll as a whole (ShellApp's frame stops clipping,
so a screenshot and the phone's overflow check see everything), installs a fresh in-memory UI storage
(keeping the site's Twemoji folder), runs the state's `setup`, puts its frame on the page and mounts the
state in it, runs its `play`, waits for the fonts and two frames, and marks the document ready. A render
error (an `<Errored>` around the state), a failing `setup` or `play`, or an unknown package, entry or
state marks it failed. The query string is the page's own, so a state that reads it gets it.

**A state is an app in a box.** The solo page mounts it in a Solid root of its own (`render()` into
the frame, unmounted when the page goes), not as a child of the page:

- It gets nothing from the contexts above the page, and needs nothing: an entry brings its own
  providers (fresh mocks), and the shell's entries read the installed site, which is module state.
- Above all it isn't inside the page's router. A state that shows the frame's parts at an address
  (the shell's Nav, UserChip, AuthCallback, ShortRedirect) has a memory router of its own, and
  `@solidjs/router` takes no router inside another (its development build warns, and the state's
  links would read the page's location).
- Two routers on one page still share the document, where each listens for link clicks, and the one
  mounted first (the page's) would take a click on the demo's link. So those demos take the clicks
  on their own links themselves (`OwnLinks` in `ui/shell/src/gallery.tsx`): a link in the demo moves
  the demo's router, and the page stays at the state's address.
- A root of its own doesn't contain an error: one that nothing catches stops Solid for the whole
  page. The state is rendered inside an `<Errored>`, which is what marks the page failed.

**Why one state per document:** portals (modals) would stack on a shared page, the shell's sign-in and
the UI platform are module-level state, and a phone layout needs a 390 px viewport (`useIsMobile` reads
the window's width). An iframe or a page per state gives all three.

## The entry contract

`GalleryEntry`, `GalleryState`, `GalleryFrame` and `GalleryWidth` are type-only exports of `@tpg-kit/ui`
(`ui/ui/src/gallery-entry.ts`), the lowest ui package all four can import without a cycle. A package
exports `gallery: GalleryEntry[]` from `src/gallery.tsx` at its `./gallery` subpath (it may split the
file into `src/gallery/*.tsx` behind that barrel). Its main entry never imports it.

- **An entry:** `id` (`<package>/<lower-case-dashed>`, unique across the gallery), `title`, `covers`
  (the components it shows: main-entry exports, or the ones the package's gallery test lists as
  `unexported`, like the shell's Nav), `notes`, `frame` and, for `fill`, `height`.
- **A frame:** `inline` (natural size), `block` (the frame's width, natural height), `fill` (a fixed
  height: `height`, else 480 px on a desktop and 560 px on a phone), `overlay` (the whole document).
- **A state:** `id`, `title` (the golden case's words where there is one), `golden` (the case id it
  shows), `setup` (sign in on the mock, seed storage, stub the environment; never the component),
  `render` (with its own providers: fresh mocks each time), `play` (DOM events after the mount; it
  resolves once the state is on screen, a map's at its first idle) and `widths` (default both).
- At most three states per component an entry covers. No controls or knobs.
- Entries are written fresh, mirroring the golden cases' props: a gallery file never imports test code.

## The checks

In `ci:local`:

- **Coverage, per package** (`ui/<pkg>/src/gallery.test.ts`, through
  [`tooling/vitest/gallery.test-utils.ts`](../../tooling/vitest/gallery.test-utils.ts)): a component is a
  capitalised function export that isn't a class (a Solid context is an object, so it isn't one).
  Every component is in some entry's `covers`, or in the package's `exempt` list with a reason, or (for
  now) on its `gaps` list. The components are the main entry's, plus the ones a package doesn't export
  but the gallery must show, on its test's `unexported` list (the shell's Nav, UserChip, AuthCallback
  and ShortRedirect, imported from their modules; the shell's test pins those four). Every covered, exempt or gap name is a real
  component, and an exempt or gap one has no entry. `covers` is checked, not trusted: a component is in
  one entry's `covers` only, and the package's gallery file (`galleryFiles`) imports every name an entry
  covers (with real import syntax: import text in a comment or a string, notes included, doesn't count). An entry's states are well formed: ids, titles, frames, widths, at most three per component
  it covers (so it covers one at least), and every `golden` a case in the package's
  `__fixtures__/*goldens*.json`. Every package's `gaps` list is empty (widgets' isn't given at all).
- **depcruise's `gallery-only-from-the-gallery`:** only gallery files (`ui/<pkg>/src/gallery.*` and
  `src/gallery/`), `tools/gallery` and `apps/gallery` import a package's gallery, by path
  (`src/gallery.tsx`, `src/gallery/`) or by name (`@tpg-kit/<pkg>/gallery`). So no site and no other tool
  reaches it, whatever no-ship's walk covers.
- **This package's tests:** `src/no-ship.test.ts` walks every entry of the four packages but `./gallery`
  (relative and package-name imports, across packages) and finds no gallery file and no `./gallery`
  specifier; `src/entries.test.ts` loads all four packages' entries (ids unique across packages, each in
  its own package, every state in the run's list) and checks the manifest against the shell's registry;
  `src/search.test.ts`; `src/coverage.test.ts` checks that the coverage helper sees what it looks for;
  `src/pages.test.tsx` plays the three pages on a smoke entry list (the solo page's sequence and its
  failures, a state as a root of its own, the entry page's iframes, the index and its search);
  `src/index-loading.test.tsx` holds the index's request: its loading line, then the list, and a
  failed load as the page's own line with the page marked failed, never the shell's error notice;
  `src/routed.test.tsx` mounts the gallery's site and opens the shell's Nav entry alone: no router
  inside the page's, the demo's links (a portaled menu's too) move the demo's router while the page
  stays, and leaving the page unmounts the state.
- `apps/gallery/src/site.test.ts`: the site passes `createSiteRegistry`, and its stylesheet names its nav's classes.

## The browser run (`scripts/shoot.mjs`)

A phase gate that workers and auditors run, outside `ci:local`: it needs the dev server (Orchestrator
runs it; see `apps/gallery`) and the GPU. Plain Playwright (`@playwright/test` 1.61.0, the catalog's),
no test runner:

```bash
node tools/gallery/scripts/shoot.mjs --url http://localhost:<port>
node tools/gallery/scripts/shoot.mjs --url http://localhost:<port> --only map/ --only ui/button --widths phone --out <dir>
```

- **The browser:** Chromium with `--use-angle=d3d11 --enable-gpu --ignore-gpu-blocklist`. It reads the
  WebGL renderer first and stops if it's SwiftShader (headless Chromium's default, which misleads on
  maps), unless `--allow-swiftshader`. The renderer is in the report.
- **The contexts:** desktop 1280 × 800; phone 390 × 844, mobile, touch, device scale 2. All of them
  `colorScheme: 'dark'`, `reducedMotion: 'reduce'`, `locale: 'en-US'` and `timezoneId: 'UTC'`, whatever
  the machine's (a locale with another thousands separator shows `map/map/measuring`'s total as
  "1.146 km", not en-US's "1,146 km", the form the goldens' numbers take). A fresh context per shot
  (its own storage), `--jobs` (default 4) at a time.
- **The list** comes from the app (`window.__gallery` on the index page), so the script imports no Solid
  code. `--only` takes entry or state prefixes (`map/`, `ui/button/variants`); `--no-pages` skips the
  index and entry pages, which are otherwise shot too.
- **A shot fails on** its browser context not being made or its page not opening (the run goes on to
  the next shot), a console error or an uncaught page error (no allowlist), `data-gallery-error`, or not getting ready in its ready window,
  counted from its navigation (30 s; 60 s for a state with a map,
  whatever its frame: a `fill` frame's from the start, any other's once its page shows a
  `.maplibregl-map`, like CommunityMap's block or MapPreviewModal's overlay); not finishing by its
  **deadline**, the ready window plus 30 s (an entry page's window adds its iframes' 60 s), after which
  the shot is recorded as "didn't finish in N s", its context closed and the run moves on, so a page
  stuck in a loop can't hold up the report; a missing dark theme (`:root` without the tokens'
  `--tpg-surface-page`, or a body background other than the tokens' dark `surface-page`, both read from
  `@tpg-kit/tokens`' `THEMES`); and, on the phone, sideways overflow. The phone's width is the layout
  viewport's (`documentElement.clientWidth`, which must be 390): on a mobile context Chromium widens
  `window.innerWidth` to the content's width, so it can't be the yardstick. Overflow is the document or
  the page's own scroller wider than that, or a visible element whose right edge runs past it while no
  box of its own clips it (a table's scroller or a map does; the document, the body and the page's
  scroller don't), which catches a wide box inside a fixed overlay too. On an entry page every iframe in
  view must get ready.
- **MapLibre's controls (D46)**, on `map/map`'s `controls` state at both widths: `maplibre-gl.css` loaded
  (`.maplibregl-map` relative and clipping); on a desktop, the navigation group in the map's top-right
  corner with zoom in, zoom out and the compass, each with its icon; on a phone no such group showing
  (`<Map>` adds none under 768 px, and `map.css` hides one at ≤ 767 px); the attribution in the bottom-right corner with `map.css`'s background, compact
  on a phone, lifted 4.5 rem, and opening on a tap. Crops of each box go next to the screenshot.
- **Output** in `--out` (default `.gallery-shots/` at the repo's root, gitignored; workers pass their
  scratch folder): `<entry id>/<state>.<width>.png` (the full page for inline and block frames, the
  viewport for fill and overlay), `pages/…`, the crops, `report.json` (per shot: failures, theme,
  widths, timings, the controls' boxes) and an `index.html` contact sheet. A previous run's folder is
  replaced; the script refuses a folder that isn't empty and holds no `report.json`.
- Basemaps, Twemoji and Google Fonts load from the network.

## Known visual issues

What the gallery shows that comes from the components themselves, left as it is (the gallery only
renders; a fix is the component's, not an entry's):

- **`shell/settings-modal/styling` at 390 px:** the swatch row covers its label.
- **MapDisplayOptions' sub-settings panel on a desktop** (`map/map-display-options/sub-settings`)
  cuts off its last row at its own max-height.
