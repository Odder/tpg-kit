# @tpg-kit/map

The map components over MapLibre (maplibre-gl 6.x)
([architecture.md § UI packages](../../docs/architecture.md#ui-packages)): `<Map>`, its context, every
layer, the draggable marker, the context menu, the popups, the display options and the measuring
tools. Props in, events out. Site-wide settings come through `MapSettingsProvider`, the map itself
through `MapProvider`, and a tool's state through props or arguments
([D46](../../docs/decisions.md)). The equivalence tests below hold how they look and behave to
recorded goldens.

`ui/map` sits above `ui/ui` in the ui order (solid → ui → map → widgets → shell). It may import the
packages (core and adapters), `@tpg-kit/solid` and `@tpg-kit/ui`, never widgets, the shell, a tool or
an app.

## Entry points

| Entry | Holds |
|---|---|
| `.` (`src/index.ts`) | the components, their types, `MapSettingsProvider`/`useMapSettings` and the settings' types, and `createLayerPlace` for a tool's own layer (below) |
| `./mock` (`src/mock/index.ts`) | `createMockMapSettings()` and `DEFAULT_MAP_THEME`, for the gallery and the tests, and the stand-in `createLayerPlace`. `.` never loads it |
| `./map.css` (`src/map.css`) | the site's overrides of MapLibre's own CSS |
| `./gallery` (`src/gallery.tsx`) | the components' gallery entries (`gallery: GalleryEntry[]`), which [`tools/gallery`](../../tools/gallery/README.md) renders: each on a live `<Map>` with fresh mock settings, at most three states a component. ContextMenu and MapTools show through `<Map>`'s states (a right-click, a measurement); the radius states run the radius service on the main thread. `.` never loads it; `src/gallery.test.ts` checks every component has one |

```tsx
import 'maplibre-gl/dist/maplibre-gl.css';
import '@tpg-kit/map/map.css';
import { Map, MapSettingsProvider, BatchedCircleLayer, getKmlLayerOption, MapDisplayOptions } from '@tpg-kit/map';

<MapSettingsProvider settings={mapSettings /* the shell's */}>
  <Map center={{ lat: 20, lng: 0 }} zoom={2} onMapClick={(coord) => …}>
    <BatchedCircleLayer id="players" groups={groups()} />
    <MapDisplayOptions layers={[pointsOption(), getKmlLayerOption(kmlOverlay)]} />
  </Map>
</MapSettingsProvider>;
```

## The settings (`src/settings.tsx`, D46)

One object, `MapSettings`, that the shell builds and provides with `<MapSettingsProvider settings={…}>`.
A component reads it with `useMapSettings()`, never a store. Each member has the name and signature
of the shell's settings export it comes from.

| Member | What | Read by |
|---|---|---|
| `settings` | accessor of `{ tpgCopyTemplate }` (the shell passes its whole settings accessor) | ContextMenu's "Copy TPG string" |
| `mapTheme` | accessor of `MapTheme` (its 12 fields) | ContextMenu's A and B dots and badges |
| `formatDistance(km)`, `convertDistance(km)`, `kmFromDisplay(value)`, `getDistanceUnitLabel()` | reactive; the user's unit and precision | ContextMenu, MapTools, InfoPopup, MapDisplayOptions' distance sub-settings |
| `storage` | `getItem`, `setItem`, `removeItem` | `<Map>`: `tpg_map_projection`, `tpg_map_tile_style`, `tpg_map_labels`, `tpg_import_view` |
| `onMapCreated?(map)` | called with each map `<Map>` makes, in every build | the shell sets its dev handle here, behind its own dev flag |

- **The shell fills it** from the same functions it gives the widgets' `Services.settings` (same names
  and signatures), plus `settings`, `storage: localStorage` and `onMapCreated`.
- **`onMapCreated` runs in every build, production included.** `<Map>` has no build flag of its own
  and calls `onMapCreated` with every map it makes. So the shell gates its dev handle on its own dev
  flag: its `onMapCreated` sets
  `window.__tpgMap` in a dev build only. `settings.test.tsx` pins this, with the build stubbed to
  production.
- **Call `useMapSettings()` once, at a component's setup.** Without a provider it throws, naming the
  provider and the mock. The layers, `DraggableMarker`, `MapZoomProbe` and `RoundsByServer` never call
  it, so they render without one.
- **`MapTheme` lives here.** The widgets' Services contract re-exports it under the same name, and
  the shell's settings store gives it as its `MapTheme`; the shell's `contract.types.test.ts` pins
  the three as one type.
- **Not in it:** protocol clients (the radius layers only build `tpgradius://` URLs; the tool's client
  registers the protocol), WASM (below), and a tool's own map state: `getKmlLayerOption(kml)` and
  `getPolygonFilterLayerOption(filter)` take the KML overlay's and the polygon filter's state
  (`KmlOverlayState`, `PolygonFilterState`) as an argument.

### The mock (`@tpg-kit/map/mock`)

```ts
const { settings, control } = createMockMapSettings({ unit: 'miles', storage: localStorage });
control.setUnit('km'); control.setMapTheme({ colorA: '#101010' }); control.maps();
```

- **Options:** `unit` (`'km'`), `precision` (`'smart'`), `mapTheme` (overrides on `DEFAULT_MAP_THEME`,
  the settings' default; its theme colours read the tokens), `tpgCopyTemplate` (`@tpg-kit/import`'s
  `DEFAULT_TPG_TEMPLATE`), `storage` (a storage of the caller's, or an in-memory one seeded with these
  entries), `onMapCreated`.
- **Controls:** `setUnit`, `setPrecision`, `setMapTheme` (merges), `setTpgCopyTemplate`, `storage()`
  (the in-memory one's entries), `maps()` (the maps `<Map>` made). A setter flushes Solid before it
  returns, so the change is there for the next line of a test (a signal alone would show it a
  microtask later, [docs/solid.md](../../docs/solid.md#a-write-shows-at-the-next-flush)).
- The distance functions are `@tpg-kit/geo`'s with the mock's unit and precision, as the shell's
  are. `src/mock/mock.test.ts` pins every member.
- **`createLayerPlace`** there is the stand-in for the one `.` exports, for a test that puts its
  own module in @tpg-kit/map's place: that module exports it under the same name
  (`export { createLayerPlace } from '@tpg-kit/map/mock'`). It has the same shape and does no
  placing: `add` calls `m.addLayer(layer)`, or `m.addLayer(layer, stayUnder)` when it's given a
  layer to stay under, and asks the map nothing else.

## What a site supplies

1. **The tokens**, as `@tpg-kit/ui`'s README says: `tokens.css`, the tokens' Tailwind preset and
   `setUiPlatform(…)`. Tailwind's `content` glob takes `ui/map/src/**/*.tsx` too.
2. **MapLibre and its CSS.** `maplibre-gl` at the catalog's version (5.15.0). The site loads the
   package's own CSS, `import 'maplibre-gl/dist/maplibre-gl.css'`, then `@tpg-kit/map/map.css` (D46);
   the gallery's browser run checks the controls look right. The protocol clients
   (`@tpg-kit/maplibre`'s `createRadiusClient(maplibregl, …)` and the
   others) take the same copy of `maplibre-gl` that this package imports.
3. **`<MapSettingsProvider>`** around everything that renders `<Map>`, the context menu, the popups,
   the display options or the tools.
4. **The geocoder's platform** (`setGeocoderPlatform` from `@tpg-kit/geocoder`, D31), for the context
   menu's place labels (`identifyLocation` from `@tpg-kit/import`). Without it the labels stay empty.
5. **The radius protocol, through the tool.** `RadiusLayer` and `DistanceFieldLayer` draw tiles from
   `tpgradius://` URLs and hold no client: the tool's radius client registers the protocol when it
   computes what the layer is given.
6. **WASM, early and with threads.** `VoronoiLayer` and `PlayerVoronoiLayer` call geo-wasm's
   `initWasm()` with no arguments when they mount. A site calls `init(source, { threads })` from
   `@tpg-kit/geo-wasm` at start-up, so the layers' call joins that one. Without it, the first layer to
   mount would load the
   module from its default path with no thread pool, for the whole session.
7. **The basemaps** are `<Map>`'s own: CartoDB (Dark, Light, Streets, and the hybrid's
   labels), OpenStreetMap (and a dimmed OSM Dark), OpenTopoMap and Esri imagery, fetched or built in
   the page. Making them configurable is a later task (D46). A basemap whose style can't be fetched
   (offline, or a mock site that blocks its host) gives one `console.warn` and the map without its
   basemap. That empty style isn't cached: the next map, or the next style change, tries again.

## The components

| Component | Does |
|---|---|
| `Map` | the MapLibre map: its basemap and projection (remembered), the label toggle, the style menu, the camera props (`center`, `zoom`, `flyToBounds` across the antimeridian, `flyTo`), the context menu on right-click (a tap or a long-press on touch), and the measuring tools. Provides `MapProvider` to its children |
| `MapProvider`, `useMapContext()` | the map instance and whether its style is ready (`{ map, isReady }`), for every layer. `useMapContext()` throws outside a provider |
| `ContextMenu` | `<Map>`'s menu for a place, a point, a midpoint, a reflection, an editor point, a Voronoi cell or a page's own clickable: its header (the place's label, coordinates, the closest target, metadata and rounds), copying coordinates, a Google Maps URL or the TPG string, and the page's actions |
| `InfoPopup` | a fixed popup for a point, a midpoint, a reflection or a target |
| `MapDisplayOptions`, `LayerIcons` | the Layers panel: layers with sub-settings and members, settings, and a slot of the page's own. A layer, a member and a setting are kept by their `id` (one each within its list), a sub-setting and a select's option by their place: a page can write its lists anew at every change and the rows stay |
| `getKmlLayerOption(kml)`, `getPolygonFilterLayerOption(filter)` | the Geo Overlay and Polygon Filter entries for the Layers panel, over the state they're given |
| `MapTools` (inside `<Map>`) | measuring, radius circles and the lasso |
| `RoundsByServer` | a point's rounds, grouped per server |
| `ArcLayer`, `BatchedArcLayer` | great-circle arcs (one; or many in one source, grouped or styled per arc) |
| `CircleLayer`, `BatchedCircleLayer` | dataset points, zoom-scaled (one colour; or groups, one colour each) |
| `MarkerLayer`, `BatchedMarkerLayer`, `ClusteredMarkerLayer` | highlighted points with a white stroke (one colour; per marker; clustered) |
| `PinLayer` | teardrop pins, one canvas image per colour and height |
| `ContourLayer`, `GeoJsonAreaLayer`, `KmlOverlayLayer`, `PenaltyFillLayer`, `HeatmapLayer` | areas: contours, an outlined area, a simplestyle overlay, a penalty field by opacity, a distance ramp |
| `RadiusLayer`, `DistanceFieldLayer` | a radius outline from vector tiles, a distance field from raster-dem tiles under the labels |
| `VoronoiLayer`, `PlayerVoronoiLayer` | spherical Voronoi cells (WASM), by palette or by player. Also `VORONOI_COLORS` |
| `ShardedPointLayer` | 200k+ editable points over sharded sources fed object URLs (`reset`, `patch` through `ref`) |
| `DraggableMarker` | one DOM marker you can drag |
| `MapZoomProbe` | reports the map's zoom after each move |

On touch devices (`'ontouchstart' in window || navigator.maxTouchPoints > 0`, read when each module
loads) the point layers pad their hit area, a tap opens the menu, a long-press too, and the tools show
Done and Cancel.

### How a layer is written

Every layer has the same shape ([docs/solid.md](../../docs/solid.md#effects-have-two-halves)):

- **One effect, in two halves.** `compute` reads the map (`map()`, `isReady()`) and the props, and
  returns `null` (or `{ m: null }`) while there's no ready map. `apply` talks to MapLibre with what
  `compute` returned and reads no prop or signal itself: it updates the source and the paint when
  the source is there, and makes the source, the layers and their listeners when it isn't (after a
  style change MapLibre has dropped them, and `isReady` going false then true runs the effect again).
- **The data is read in `compute`, and `apply` gets plain data.** A caller's points may be a Solid
  store, store items in a plain array, or plain; `apply` tracks nothing, so a store read there
  would warn and an edit made in place would never reach the map. So a layer that builds GeoJSON
  from points, arcs or markers builds it in `compute` or in a memo, where each field it reads is
  tracked, and one that hands MapLibre a GeoJSON object as it is (`GeoJsonAreaLayer`,
  `HeatmapLayer`, `ContourLayer`, `KmlOverlayLayer`, `PenaltyFillLayer`, and a dash array) passes
  it through `plainOf` (`src/plain.ts`): Solid's `deep()`, which answers a store with a tracked
  plain snapshot and plain data with itself. Plain data costs one property lookup there, whatever
  its size (measured: 0.2 µs for 50,000 points, against 34 ms for `snapshot()`, which walks it), so
  the big layers pay nothing for it; the price is that a store hidden inside a plain GeoJSON
  object isn't found, so GeoJSON is a store from the top or plain all the way down. Coordinates
  (`DraggableMarker`, `<Map>`'s camera props) are copied number by number. `ShardedPointLayer`
  takes plain arrays through its `ref`, not props. A handler gives the caller back its own item,
  store or not. `src/store-data.test.tsx` holds each layer to this.
- **Its MapLibre layers go where the component is written.** MapLibre stacks layers in the order
  they're added, and Solid 2 runs the layers' effects in an order of its own: when the map loads
  or its style changes, plain siblings first and those under a component, a `<For>` or a `<Show>`
  after them, and branches that turn on together in an order that isn't the written one. So a
  layer doesn't count on its turn. Its setup makes a place (`createLayerPlace()`, `src/place.ts`), the
  component returns the place's `mark`, an empty text node that shows nothing and that the
  document keeps where the component is written, and each MapLibre layer is added with
  `place.add(m, layer)`: under the lowest layer of the next component after the mark that has one
  on the map, or on top when there's none. The layers under a `<Map>` therefore stack as they're
  written, whatever `<Show>`, `<For>`, `<Switch>`, fragment, component or expression sits between
  them: when the map loads, after a style change, and for a branch or a row that arrives later (it
  takes its written place, not the top). Nothing is made more often for it. One limit: a layer
  that's on the map is never moved, so rows of a keyed `<For>` that swap places keep their
  stacking until the style next reloads. `src/stacking.test.tsx` holds all of this.
- **A field that belongs under the basemap's labels names them.** `DistanceFieldLayer`, and the
  tools' own fields, pass `place.add` a third argument, the layer to stay under: the style's first
  symbol layer. The field then goes in its written place or under that layer, whichever is lower.
  On a basemap with labels (the CartoDB ones, the hybrid) the labels lie under every layer of the
  page, so the field goes under the labels, below all of them, and no layer takes its place from
  the field. On a basemap without a symbol layer (OSM, OSM Dark, Topo, the imagery) the style's
  first symbol layer is one of the page's own, the target pins as a rule: naming it alone put the
  field right under the pins, over the points and the arcs; with its place the field stays where
  it's written, under them, when the map loads, after a style change and when it turns on later.
- **A tool's own layer takes its place the same way.** A page that only writes this package's
  layers needs nothing. A tool's component that calls `m.addLayer` itself, written among other
  layers, imports `createLayerPlace` from `@tpg-kit/map`: `const place = createLayerPlace()` in its
  setup, `place.add(m, layer)` where it called `m.addLayer(layer)`, and `return place.mark` where
  it returned `null` (among whatever else it returns, where its layers belong). Without it the
  tool's layer goes on top whenever its effect runs, and no layer written before it goes under
  it. Not for HTML markers. A tool's field that belongs under the basemap's labels gives `add` the
  labels as above: `place.add(m, layer, m.getStyle().layers.find((l) => l.type === 'symbol')?.id)`.
  The Host tool's Street View cone is the worked example of the first
  (`tools/host/src/host/ReviewStreetViewCone.tsx`), the Hashed TPG's field of the second
  (`tools/proximity/src/hash/HashFieldLayer.tsx`).
- **What only making the layer uses** (a dash array, whether there's a click handler, an opacity
  that's only in the layer's spec) is read in `compute` only until the layer is made (`make`, behind
  `made.holds(m, id)`), so a later change to it re-runs nothing.
- **What a layer made belongs to the id it was made under** (`createMade`, `src/made.ts`, made in
  the setup beside the place, with the layer's source and layer names for an id). A change of id
  is a remake: `apply` claims the new id (`made.claim`), which takes down what was made under the
  old one (its listeners, its layers, its source) before the run makes it again, in its written
  place. Rows of a `<For>` whose ids come from their index trade ids when a row comes or goes, and
  a row added at the top runs before the row whose id it takes: a run whose id another layer still
  holds waits, and makes its layers when that one lets go. Listeners go on through `made.on` and
  come off when what was made comes down, and also when a run ends with no ready map (a style
  change, the map gone): MapLibre drops a style's layers but keeps their listeners, so after any
  number of basemap or projection changes a click runs its handler once. `src/remake.test.tsx`
  holds all eleven layers that make once to this.
- **The teardown is `onSettled(() => () => made.remove())`**: it takes down what was made, on the
  map and under the id it was made under, whatever the id prop says by then. A cleanup that
  belongs to one run of an effect (a map's listeners in `ShardedPointLayer`, `MapZoomProbe`,
  `DraggableMarker`) is returned from `apply`.
- **MapLibre's events run outside Solid.** A handler reads `props.onClick` and the data when the
  event comes. What only the map shows (the Voronoi layers' clicked cell) is written to the map by
  the handler itself, not through a signal and an effect. `<Map>`'s own `load` handler flushes Solid
  before it flies to a shared link's view, so the camera props and the layers go first.

## Colours (D38, D46)

- **Theme-valued literals read the tokens, with the same values.** In TS, the tokens' constant
  `THEMES[DEFAULT_THEME][…]`: the layers' paint defaults, `HeatmapLayer`'s ramp, `MapTools`' lasso
  colours, the two layer options' colours, the mock's default theme. In a style string or CSS, a
  variable: `DraggableMarker`'s glow and label, and `map.css`'s seven. The constants don't follow a
  live theme switch; that's light-theme work.
- **Exempt for now (D38):** `VORONOI_COLORS` (a data palette), Tailwind's palette classes, and the literals
  that aren't theme values (white strokes, black halos, the tools' amber and sky).
- `src/hard-coded.test.ts` checks that no runtime file holds a theme-valued literal (the palette's four
  pinned) or a URL but the basemaps' and the My Maps example (each list pinned).

## `map.css`

The attribution control's look, and on a phone (up to 767 px) the controls lifted above the bottom
sheet, the zoom buttons hidden and the attribution collapsed to its (i). Plain CSS, mostly
`!important` over MapLibre's own. `src/map-css.test.ts` parses it and a recorded copy
(`__fixtures__/maplibre-overrides.css`, digest pinned) with postcss, resolves the variables from
`tokens.css`'s dark values, and requires the same rules, at-rules and declarations in the same order,
with the seven token replacements the only changed lines.

## Tests

Every test runs in vitest's **jsdom** environment on Solid's **browser** build, through the ui
packages' shared preset (`tooling/vitest/solid.ts`), as in `@tpg-kit/ui` (D44). MapLibre needs WebGL,
so everything is driven over a **recording fake** of it (`src/fake-maplibre.test-utils.ts`): the map's
sources, layers, paint, layout, filters, listeners, canvas, images and camera, `new maplibregl.Map`
with its options, controls (which draw into the container as MapLibre's do), styles and `remove()`, and
the Marker.

- **`layers.equivalence.test.tsx`, `layers-touch.equivalence.test.tsx`: each layer against its
  golden.** 48 cases (37 desktop, 11 touch), 1,567 trace lines: every MapLibre call, every write to an
  event's `originalEvent`, every callback and warning, the canvas drawing, the object URLs, animation
  frames and style reloads; the WASM module faked (`src/fake-wasm.test-utils.ts`).
- **`frame.equivalence.test.tsx`, `frame-touch.equivalence.test.tsx`: the frame against its
  golden.** 37 cases (33 desktop, 4 touch), 1,402 recording entries: the fake’s trace, the whole
  `<body>` after every step (the ui packages' shared harness, `tooling/vitest/equiv.test-utils.ts`),
  every callback, the clipboard's text, `window.open`, prompt and alert, the basemap styles fetched
  (answered with a small synthetic style), vibration, localStorage and the dev handle. The context menu's labels
  come from the real geocoder over `@tpg-kit/geodata`'s maps; its texts are pinned in km and miles,
  with the default and a custom TPG template. `<Map>` and `MapDisplayOptions` are played at 767 and
  768 px. Each timeout is played 1 ms before its threshold and at it, so a shorter one fails as a
  longer one does: the menu's "Copied!" (1,500 ms), its outside-press delay (100 ms) and touch arming
  (350 ms), and the long-press (500 ms). A circle's draft is played in miles too (its unit, placeholder
  and field).
- Both harnesses are deterministic: fake timers (timeouts, animation frames, `Date`, `performance`),
  the clock moved on per case, `toLocaleString` pinned to 'en-US' in the frame's
  (`formatDistance` uses it), touch set before each file loads the components (jsdom has an
  `ontouchstart` on window: the desktop files take it away), colours folded to one spelling.
- **When Solid flushes in a case.** A step ends with the harness's wait, which flushes. Inside a
  step, the frame's map events (`emit`) and the frame cases' clicks, keys and typing flush once
  the event has run, as each is a task of its own in a browser; prop changes (`set`) made in one
  step land together unless the step flushes between them, and the steps that do say why.
- **`attribution.test.tsx`**: the frame's desktop cases with Solid's attribution engine on (the file
  switches it on itself: [tooling/vitest](../../tooling/vitest/README.md#solids-diagnostics-in-a-test-run)),
  and none may draw a Solid diagnostic: the context menu's extra lines are kept by their place, and its
  place lookups are made with the open menu and go with it. It looks at `MapDisplayOptions`' rows too,
  handed its layers and settings as a new list at every change, as a page may write them: a layer, a
  member and a setting are kept by their id, a sub-setting and a select's option by their place, so the
  rows stay the elements they were, the focus where it was and a number being typed still in its box.
- **`load.test.tsx`**: what `<Map>` does when its map loads, in order: the camera props, the layers,
  then a shared link's view.
- **`stacking.test.tsx`**: the layers under a `<Map>` stack as they're written (plain ones, under a
  `<Show>`, a keyed `<For>`, a `<Switch>`, a component that returns two, an expression, and those
  inside one another): when the map loads, after a style change, when a branch or a row arrives
  later, and when a page's data turns several branches on at once; each layer made once; a row
  that moves makes no call at all; two maps on a page, one written in turns with the other, each
  layer placed by the layers of its own map only. And the fields that belong under the basemap's labels
  (`DistanceFieldLayer`, and a tool's own of two layers): under the labels on a basemap that has
  them, where they're written on one that has none, in the same three flows.
- **`remake.test.tsx`**: what a layer made belongs to its id, for the eleven layers that make once
  and update: an id that changes after the layer is made makes it again under the new one and
  leaves nothing of the old; rows of a `<For>` whose ids come from their index keep their own data,
  clicks and written order when a row goes, one comes first and they swap; two style reloads leave
  one of each listener and a click runs its handler once (under a real `<Map>` too); a layer
  unmounted while the style reloads leaves no listener behind; and a click runs the handler the
  layer has when the click comes, not the one it was made with.
- **`context-menu.test.tsx`**: the menu's place lookups never hold it: a menu that moves while open
  moves at once, and keeps the last place name until the new one answers. A menu closed within the
  100 ms before it listens for a press outside leaves nothing listening: a later press closes nothing.
- **`map-tools.test.tsx`**: a circle drawn from the menu and placed by a tap with no pointer move
  before it (a phone has none) takes the radius the tap gives.
- **`store-data.test.tsx`**: a layer's data from a Solid store (a store's array, store items in a
  plain array, GeoJSON, a coordinate): no warning from Solid, and an edit made in place reaches
  MapLibre once. And a plain array of 50,000 points is read only as often as the layer's own
  GeoJSON building reads it, counted with a Proxy.
- **`map-css.test.ts`**: `map.css` against its recorded copy (above).
- **`basemap.test.tsx`**: a basemap style that can't be fetched, when the map is made and on
  a style change: one warning, no error and no unhandled rejection, the map made without its
  basemap, and the next map fetching it afresh.
- **`settings.test.tsx`**, **`mock/mock.test.ts`**: the provider (nearest wins, throws without one,
  layers don't need it, `<Map>` calls `onMapCreated` in a production build too) and every member of
  the mock.
- **`hard-coded.test.ts`**, **`entry.test.ts`** (the three entries, the
  palette's eight values, `.` never loading the mock, a test helper or the CSS: it follows every
  import that names a file, `from`, bare and dynamic, relative or by the package's own name; a
  specifier built at run time is its known limit), **`browser-build.test.ts`** (the ui packages'
  shared checks, `tooling/vitest/browser-build.test-utils.ts`).

**What only a browser shows** (the gallery's browser run, `tools/gallery/scripts/shoot.mjs`, shoots every entry; its checks of the paint are by eye): MapLibre drawing the paint, real hit testing
and cluster expansion, the network basemaps, the globe, the tiles behind `tpgradius://`, the pins'
pixels, the sharded sources loading in MapLibre's worker, real drags and long-presses, the CSS and the
panels' layout (the menu's and popup's clamping to the viewport), and performance.

**Changing a case means re-recording** its golden
([tooling/vitest](../../tooling/vitest/README.md#re-recording-the-json-goldens)): a case without a
golden, or a golden without a case, fails the equivalence tests. With `MAP_TRACE_DIR` set, a case
that differs writes its trace there.

## Known limits

- The layers name `maplibregl.*` and `GeoJSON.*` types through the libraries' global namespaces,
  without importing them. They typecheck in a program that imports `maplibre-gl` somewhere (this
  package's does); one that compiled a layer alone would not.
- A component's touch check is read once, when its module loads; `LayerIcons` are built then too
  (one element per icon, so an icon used twice at once moves to its last place).
- `<Map>`'s basemap styles are cached for the page's life, per tile style.
