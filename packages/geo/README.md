# @tpg-kit/geo

The geographic maths for TPG: distances, midpoints, reading coordinates however people write them, and the geometry of circles and areas on a globe.

```bash
npm install @tpg-kit/geo
```

```ts
import { formatDistance, getDistance, parseCoordinate } from '@tpg-kit/geo';

const target = { lat: 55.6761, lng: 12.5683 };
const submission = parseCoordinate('59°19\'46"N 18°04\'07"E'); // null when it can't read it

if (submission) {
  console.log(formatDistance(getDistance(submission, target))); // 522 km
}
```

The whole API is in [the reference](https://tpg-kit.odder.dev/reference/geo/). The guide is [Parsing coordinates](https://tpg-kit.odder.dev/guides/parsing-coordinates/).

## What it has

The geographic maths behind the tools: distances, midpoints and reflections, distances to point,
line and circle targets, coordinate parsing, great-circle arcs and spherical polygons, the radius
and deadzone geometry, distance formatting, and the Monte Carlo simulations. A core package: it
runs anywhere, with no DOM and no Node
([architecture.md § Package conventions](https://github.com/Odder/tpg-kit/blob/main/docs/architecture.md#package-conventions)).

- **Distances and midpoints** (`src/calculations.ts`). `getDistance`, `getMidpoint`, `getBearing`,
  `getDestination`; the best and the top midpoint pairs between two lists (`findBestPair`,
  `findTopMidpoints`, `findTopMidpointsAsync`); reflections (`calculateReflection`,
  `calculateAllReflections`, `findNearestReflection`); the distance to a point, line or circle
  target (`getDistanceToTarget`, `getDistanceToTargets`, `getDistanceToLineSegment`), and for many
  points at once (`batchClosestDistances`).
- **Coordinates** (`src/coord-utils.ts`, `src/plus-code.ts`). `parseCoordinate` reads one
  coordinate from decimal, DMS, map links or a plus code; `extractCoordinates` finds every one in
  a text; `isValidCoordinate`, `normalizeLng`, `formatCoordinate`, and links to Google Maps,
  Street View, Google Earth and PeakFinder.
- **Points** (`src/points.ts`). Keys, de-duplication, grouping, bounds.
- **Countries** (`src/country-names.ts`, `src/continent-map.ts`). A country's short name and flag
  from its ISO 3166-1 code (`getCountryName`, `countryCodeToFlag`), and its continent
  (`continentForCountry`, `CONTINENT_NAMES`). Import-free, so the target generator and Fair
  Draw's offline verifier can use them without the geocoder.
- **Distance formatting** (`src/distance-format.ts`). `formatDistance(km, { unit, precision })`,
  `convertDistance`, `kmFromDisplay`, `getDistanceUnitLabel`, `getSmallDistanceUnit`, in km,
  miles or smoots. The unit and the precision are options (default km and smart); the app passes
  the user's.
- **On the sphere** (`src/great-circle.ts`, `src/sphere-polygon.ts`, `src/polygon-fix.ts`,
  `src/polygon-utils.ts`, `src/voronoi-render.ts`, `src/frame.ts`, `src/contour-closest.ts`).
  Great-circle arcs split at the antimeridian, polygons that wrap a pole, Voronoi cells as
  GeoJSON, point-in-polygon filters, the frame a map opens on, and the contours around targets.
- **The antipode** (`src/antipode.ts`). `getAntipode(coord)`, the point on the opposite side
  of the Earth, which the Closest pages' antipode zone and Hashed TPG's start from (D59).
- **Circles on the map** (`src/circle-ring.ts`). `circleRing(center, radiusKm)` is a
  circle as `circleSegments(radiusKm)` great-circle chords (8 per 50 km, 64 to 256), for
  MapTools' circles and the circle targets; the map layer colours them.
- **Radius and deadzones** (`src/radius/`). The exact union of circles around every point, the
  deadzones ranked by persistence, and the distance field as elevation tiles.
  - `RadiusService` keeps the point sets' graphs, cuts outlines and deadzone regions into
    vector tiles (geojson-vt), and draws distance-field tiles. Each is asked for by an opaque
    tileset id, and the least recently used are dropped.
  - `encodeTile(tile, layer, extent)` writes a geojson-vt tile as a one-layer Mapbox Vector Tile,
    with `@tpg-kit/base`'s `Writer`.
  - `createRadiusHandler(post, images?)` is the radius Worker's message handler (see below).
  - The MapLibre side, the `tpgradius://` protocol and its client, is `@tpg-kit/maplibre/radius`'s
    `createRadiusClient(maplibre, spawnWorker)` (D43). Its Worker's entry is the one below.
- **Simulations** (`src/simulation.ts`). Coverage, distance, TPG and Gauntlet simulations over
  random points on the globe.

Entry point: `.` (`src/index.ts`).

```ts
import { formatDistance, getDistance, getMidpoint, parseCoordinate } from '@tpg-kit/geo';

const a = parseCoordinate('48.8566, 2.3522'); // { lat: 48.8566, lng: 2.3522 }
const b = parseCoordinate('41.9028N 12.4964E');
if (a && b) {
  getMidpoint(a, b); // the great-circle midpoint, about 45.49, 7.74
  formatDistance(getDistance(a, b), { unit: 'miles' }); // '687 mi'
}
```

## What the app installs

Two things are injected capabilities (decision D31): the package holds them in a module-level
slot that the app fills, and it never reads config itself.

- **The accelerators.** Everything in `calculations.ts` runs in plain JS until the app installs
  kernels with `setGeoBackend({ wasm, gpu, delusional, computeBackend })`: WASM and Delusional
  from `@tpg-kit/geo-wasm`, WebGPU from `@tpg-kit/geo-gpu`, and the user's compute-backend
  choice as a function (default `'wasm'`). A kernel is asked for only while its `isReady()` says
  so, so the app can install them at start-up and they take over once loaded. Each Worker that
  uses these functions installs its own.
- **Land for the simulations.** `setLandLoader(load)` gives the simulations their coastline (the
  geocoder's land check). Without one, land is unknown: no sample counts as land.

## The radius Worker ([D37](https://github.com/Odder/tpg-kit/blob/main/docs/decisions.md))

The package never makes a Worker and never touches `self`. The app writes the entry, a WebWorker
program, and passes the image calls where the platform has them (D43):

```ts
// The app's Worker entry, e.g. src/workers/radius.worker.ts.
import { createRadiusHandler, type RadiusRequest } from '@tpg-kit/geo';

const images = typeof createImageBitmap === 'function' ? { createImageBitmap, ImageData } : undefined;
const handle = createRadiusHandler((msg, transfer) => self.postMessage(msg, transfer ?? []), images);
self.onmessage = (event: MessageEvent<RadiusRequest>) => handle(event.data);
```

- The messages are `RadiusRequest` and `RadiusResponse<Image>`. `Image` is the
  platform's `ImageBitmap`; core has no DOM types.
- One handler holds one `RadiusService`. A request with an op it
  doesn't know gets no reply.
- A tile's reply hands its buffer over. A field tile goes back as an `ImageBitmap` (made with
  `premultiplyAlpha: 'none'`, `colorSpaceConversion: 'none'`) when `images` is given, as its
  pixels otherwise.
- The entry checks `typeof createImageBitmap` once, when it makes the handler. The handler calls
  the two functions unbound, so passing the globals as they are works.
- A bitmap that fails is answered with its error's message.

## Known limits

- A tile whose geojson-vt features all encode to nothing (rings collapsed below three points,
  lines below two, points) comes back as a 15-byte layer with no features, not as null. The
  service only checks that geojson-vt gave it features. MapLibre draws such a tile as empty.
- Tile indexes are dropped past 8 tilesets or 4 million outline vertices, graphs past 4 point
  sets, fields past 2: a tile of a dropped tileset is null, a field tile of a dropped field an error.

## Tests

The tests sit beside their files. The radius tiler's, besides `radius/service.test.ts` (4 tests)
and the service test in `radius/field.test.ts`:

- **Golden digests** (`src/radius/radius.golden.test-utils.ts` says how they're recorded):
  - `radius/tiles.golden.test.ts`: one service through 14 generated point sets (on the sphere, in
    clusters, across the antimeridian, near the poles, on a ring, repeated, on a grid) at 6 radii,
    with their deadzones and regions: 96 tilesets and 23,460 tiles asked for (14,386 of them
    there, 3.2 MB), byte for byte; `encodeTile` on 3,000 synthetic geojson-vt tiles (every
    branch, up to 258 KB); and the tile indexes' vertex budget: 10 outlines of 20,000
    points, about 530,000 vertices each, so the 8th drops the oldest for crossing 4 million
    vertices while the count of 8 still allows it, and the 9th and 10th drop the next (about 7 s).
  - `radius/worker.golden.test.ts`: the handler through 8 scripts of
    167 replies: outlines, fields, deadzones and regions as pixels and as bitmaps, bitmaps that
    finish out of order, fail, fail with a string or whose ImageData refuses, tilesets past 8 and
    fields past 2, odd inputs. Every reply, its transfer list and the order.
- **The new code's own behaviour** (`radius/worker.test.ts`): one service per handler, the transfer
  lists, a global `createImageBitmap` left alone, the image calls made unbound.

## Licence

MIT, but for the plus codes (`src/plus-code.ts`): they're Google's code, ported and changed, under Apache 2.0 (`LICENSE-APACHE-2.0.txt`).
