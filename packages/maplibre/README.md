# @tpg-kit/maplibre

The MapLibre adapter: the three protocol clients that serve the toolkit's tiles to a MapLibre map
(maplibre-gl 5.x), whatever framework draws the page. An adapter, not core
([architecture.md § Layers](../../docs/architecture.md#layers-and-dependency-rules)): it uses the
browser's platform (`ImageData`, `createImageBitmap`, `navigator`, `AbortController`), never Solid,
`ui/`, `tools/` or `apps/`.

Each client is a factory that holds its own state ([D43](../../docs/decisions.md)). The work
runs in core: the radius service and its handler in
`@tpg-kit/geo`, the submission tiler and its handler in `@tpg-kit/explorer`, the reverse hash and
its handler in `@tpg-kit/hash`. The app makes the Workers and writes their entries
([D37](../../docs/decisions.md)); a client gets a function that makes one.

## Entry points

One per protocol (D39), so a page that shows submissions doesn't load the hash engine.

| Entry | Holds |
|---|---|
| `.` | the types every client takes: `ProtocolHost`, `ProtocolLoad`, `WorkerLike` |
| `./radius` | `createRadiusClient`, `radiusTileUrl`, `radiusFieldUrl` (`tpgradius://`) |
| `./explorer` | `createSubmissionTileClient` (`tpgexplorer://`) |
| `./hash` | `createHashClient`, `HASH_TILE_SIZE`, `hashFieldMaxZoom` (`tpghash://`) |

## What a site installs

**MapLibre** comes in as a `ProtocolHost`: anything with `addProtocol(name, load)` and
`removeProtocol(name)`. maplibre-gl itself is one, as it is. The protocol registry belongs to that
copy of the library, so a page with two copies passes the one its maps use. The package doesn't
depend on maplibre-gl (a devDependency, for the type check).

**One client per protocol and library:** creating a client claims its protocol on that host, and a
second client for the same protocol there throws ("tpgradius:// is already claimed on this MapLibre
by another client; dispose() that one first"). MapLibre itself would silently let the second take
the first one's tiles over. The protocol is registered at the client's first use.
`dispose()` unregisters it (if it was registered), ends the Workers, fails what is waiting (`…
client disposed`), frees the claim, and makes later calls fail the same way. Make the clients once,
in a module of their own; under Vite's HMR, dispose them in `import.meta.hot.dispose`. The claim
lives in this package's module, so two copies of `@tpg-kit/maplibre` on one page don't see each
other's claims.

**Workers** come in as `spawnWorker: () => WorkerLike` (a DOM `Worker` is one). Each client makes
its Worker or pool at its first call; when making one throws, it warns and does the work on the
main thread from then on.

### `tpgradius://`: outlines, deadzone regions, distance fields

```ts
// workers/radius.worker.ts, a WebWorker program
import { createRadiusHandler, type RadiusRequest } from '@tpg-kit/geo';
const images = typeof createImageBitmap === 'function' ? { createImageBitmap, ImageData } : undefined;
const handle = createRadiusHandler((msg, transfer) => self.postMessage(msg, transfer ?? []), images);
self.onmessage = (event: MessageEvent<RadiusRequest>) => handle(event.data);

// the page
import maplibregl from 'maplibre-gl';
import { createRadiusClient, radiusFieldUrl, radiusTileUrl } from '@tpg-kit/maplibre/radius';
import RadiusWorker from './workers/radius.worker?worker';
export const radius = createRadiusClient(maplibregl, () => new RadiusWorker());

const outline = await radius.computeRadiusOutline(points, 100); // a vector source on radiusTileUrl(outline.tileset)
const field = await radius.computeDistanceField(points); // a raster-dem source on radiusFieldUrl(field.tileset)
```

Without a Worker the service is loaded with `import('@tpg-kit/geo')`. A field tile computed on the
main thread is drawn into an `ImageBitmap` there (`premultiplyAlpha: 'none'`).

### `tpgexplorer://`: the Tracker Explorer's submissions

```ts
// workers/explorer-tiles.worker.ts
import { createTileHandler, type TileRequest } from '@tpg-kit/explorer';
const handle = createTileHandler((msg, transfer) => self.postMessage(msg, transfer ?? []));
self.onmessage = (event: MessageEvent<TileRequest>) => handle(event.data);

// the page
import { createSubmissionTileClient } from '@tpg-kit/maplibre/explorer';
export const submissions = createSubmissionTileClient(maplibregl, () => new ExplorerTilesWorker());
await submissions.setSubmissionPoints(table.lat, table.lng);
await submissions.setSubmissionPaint(version, paint); // then a vector source on submissionTileUrl(version)
```

`submissionTileUrl(version)` registers the protocol: whoever gets a URL can ask for its
tiles. Without a Worker the tiler is loaded with `import('@tpg-kit/explorer')`.

### `tpghash://`: the reverse hash's field, and its searches

```ts
// workers/hash.worker.ts
import { createHashHandler, type HashRequest } from '@tpg-kit/hash';
const images = typeof createImageBitmap === 'function' ? { createImageBitmap, ImageData } : undefined;
const handle = createHashHandler((msg, transfer) => self.postMessage(msg, transfer ?? []), images);
self.onmessage = (event: MessageEvent<HashRequest>) => handle(event.data);

// the page
import { createHashClient, HASH_TILE_SIZE, hashFieldMaxZoom } from '@tpg-kit/maplibre/hash';
export const hash = createHashClient(maplibregl, () => new HashWorker());
const urls = hash.hashFieldUrls({ targets, withinKm, fudgeKm, detail }); // two raster sources: urls.wash, urls.marks
const spot = await hash.findBestSpot(targets, regions);
```

The pool is one Worker fewer than `navigator.hardwareConcurrency`, 1 to 4 (2 cores without a
`navigator`), read when the client is made; or
`createHashClient(maplibregl, spawn, { poolSize })`, which must be a whole number of at least 1
(anything else throws a `RangeError` at creation). A tile is one computation for its two sources;
a request MapLibre gives up on leaves the queue before it costs anything. `hashSpeed()` is the
speed readout. The searches and tiles on the main thread run the engine the page imports anyway.

## Known limits

- A radius or explorer Worker that falls over (an `error` event) fails what was waiting and is kept:
  later calls go to it again, and it is never replaced.
- A hash Worker that falls over frees its slot at once, but a reply it still sends later answers the
  next job in that slot ("hash worker sent no count").
- A hash pool that fails partway (the second Worker can't be made) runs the call that tried on the
  main thread, then uses the Workers it got.
- A `navigator` without `hardwareConcurrency` makes a pool of no Workers: calls wait forever.
- From `@tpg-kit/hash`: a failed bitmap is answered with `String(err)` ("Error: …"). From
  `@tpg-kit/geo`: a radius tile whose features all encode to nothing is a 15-byte layer, not empty.
- The fallback's dynamic import is of the core package's whole entry, which the page loads anyway
  for its constants.

## Tests

- **Golden digests** (`src/golden.test-utils.ts` says how they're recorded): each client over a
  recording MapLibre and fake Workers in this thread, its Workers running an app-style entry
  around the core handler (for hash, a fresh copy of `@tpg-kit/hash` per Worker). Every protocol
  registration, Worker made, message each way with its transfer list, answer (bytes digested),
  error, warning and fallback, in order, on a stepped clock.
  - `radius/client.golden.test.ts`: 4 scripts, 272 trace lines (Workers with and without bitmaps,
    no Worker, a Worker that falls over).
  - `explorer/client.golden.test.ts`: 3 scripts, 209 lines (paint versions kept, evicted and never
    made; no Worker; a Worker that falls over).
  - `hash/client.golden.test.ts`: 11 scripts, 2,100 lines (pools of 1 to 4 from the cores and
    without a navigator, both parts of a tile, searches that jump the queue, aborts while queued,
    while computing and of one part of two, the readout, 262 tiles past the 256 kept with the
    marks closed, no Workers, a pool that fails partway, Workers that fall over, a navigator
    without a core count).
- **The new code's own behaviour:** `protocol.test.ts` (the claim, and maplibre-gl and a DOM
  Worker fitting the types) and `clients.test.ts` (one client per protocol and host, `dispose()`,
  the Workers and the pool size passed in).

MapLibre, Workers, `ImageData` and `createImageBitmap` are faked here; no test runs them in a real browser
yet.
