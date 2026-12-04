# @tpg-kit/hash

The engine behind Hashed TPG: a round scored on where each submission's **hash** lands. A host's
Google Sheet turns the submitted coordinate into another one, and the distance from that one to
the target is what counts. A core package: it runs anywhere, with no DOM and no Node
([architecture.md § Package conventions](../../docs/architecture.md#package-conventions)).

- **The sheet's hash, cell for cell** (`src/sheet.ts`). `hashCoord(lat, lng)` is the hashed
  coordinate exactly as the sheet computes it, and `sheetOutput` writes it the way the sheet
  shows it. `hashReference` is the slow, literal copy of the sheet that the fast path is tested
  against. **Never round the input:** the lowest input digits (about 0.4 m of latitude) feed the
  highest output digits, so a few centimetres move the hash by thousands of kilometres.
  `decimalsNeeded` says how far a coordinate can be rounded and still hash the same, and
  `digitMargin` how far it sits from the edge of its cell.
- **Reverse hashing** (`src/invert.ts`). Every output bit is the XOR of four input bits, so the
  hash is linear over GF(2) and inverts exactly: every output has 8 preimage cells
  (`preimages`), each one east and west of the prime meridian. `bestInBox` finds, by branch and
  bound, the exact best output any box of input cells reaches. `cellPlace` and
  `cellCoordinates` turn a cell back into a place and into text that hashes there.
- **Counting** (`src/count.ts`). `countWithin(targets, km)` counts every cell on Earth whose
  hash lands within `km` of a target, exactly.
- **Searches** (`src/search.ts`, `src/near.ts`). `bestInRegion` is the best submission inside a
  region of the map. `nearestWinningSpots` finds the max-points cells nearest a set of photos
  (a `PhotoIndex`), nearest first.
- **The fudge** (`src/fudge.ts`). The rules let a submission sit a couple of metres from its
  photo, which at this scale is some 30 cells, each its own hash. `cellsWithin` finds every cell
  in that reach, and `bestWithin` writes the best one as text that lands in its cell and stays
  within the allowance.
- **The field** (`src/field.ts`). For each pixel of a Web Mercator tile, the best hash a photo
  taken inside it can be submitted as (`fieldValues`), and the tile as RGBA pixels: the wash and
  the marks (`colourField`, `colourMarks`, or both at once with `fieldTile`).
- **Work counters** (`src/work.ts`). `work` keeps running totals of what the engine has done
  (cells hashed, searches, nodes), and `since` gives a job's share, for a speed readout.
- **The field tile on the map** (`src/tile-size.ts`). `HASH_TILE_SIZE` (512) is the screen pixels a
  field tile spans, and `hashFieldMaxZoom(detail)` (27 − detail) the deepest zoom it's drawn at.
- **The Worker's handler** (`src/worker.ts`). `createHashHandler(post, images?)` runs tiles, best
  spots, nearest spots and counts off the main thread (see below).

The engine keeps module-level state: the branch and bound's scratch in `invert.ts`, and the
`work` counters. Every call is synchronous, so that's safe on one thread, and each Worker keeps
its own.

Entry point: `.` (`src/index.ts`).

```ts
import { bestInRegion, hashCoord, prepareTargets, sheetOutput } from '@tpg-kit/hash';

// where the sheet sends a submission at 10.5, 20.25
sheetOutput(hashCoord(10.5, 20.25)); // '7.69028476487365,34.0849113464355'

// the best submission anywhere in a 1° box next to the target, and the text to submit
const target = { lat: 10, lng: 20 };
const box = { latMin: 10, latMax: 11, lngMin: 20, lngMax: 21 };
const spot = bestInRegion(prepareTargets([target]), [target], [box]);
spot?.text; // { lat: '10.410451', lng: '20.879983' }: it hashes to 86 m from the target (spot.km)
```

## The hash Worker ([D37](../../docs/decisions.md))

The package never makes a Worker and never touches `self`. The app writes the entry, a WebWorker
program, and passes the image calls where the platform has them (D43):

```ts
// The app's Worker entry, e.g. src/workers/hash.worker.ts.
import { createHashHandler, type HashRequest } from '@tpg-kit/hash';

const images = typeof createImageBitmap === 'function' ? { createImageBitmap, ImageData } : undefined;
const handle = createHashHandler((msg, transfer) => self.postMessage(msg, transfer ?? []), images);
self.onmessage = (event: MessageEvent<HashRequest>) => handle(event.data);
```

- The messages are `HashRequest`, `HashResponse<Image>` and `JobStats`. `Image` is
  the platform's `ImageBitmap`; core has no DOM types.
- One handler keeps the last targets prepared. The engine's own module state (the work counters,
  the search scratch) is per thread, so every Worker has its own.
- A tile goes back as two `ImageBitmap`s, the wash and the marks (premultiplied, as MapLibre
  blends rasters), when `images` is given, and as their pixels otherwise. Either way they're
  handed over.
- The entry checks `typeof createImageBitmap` once, when it makes the handler. The handler calls
  the two functions unbound, so passing the globals as they are works.

The client, with the `tpghash://` protocol that serves field tiles to MapLibre, the pool of Workers
and the speed readout, is `@tpg-kit/maplibre`'s (D43).

## Known limits

- A bitmap that fails is answered with `String(err)`, so an `Error` arrives as "Error: …". An
  `ImageData` that throws is answered with its message alone (it throws before the promise).
- A request with an op it doesn't know is taken for a best-spot search, and answered with the
  error that search hits ("regions is not iterable").

## Tests

The tests sit beside their files. Besides them:

- `worker.golden.test.ts`: the handler, by golden digests (`src/worker.golden.test-utils.ts` says
  how they're recorded), through 8 scripts of
  94 replies: tiles at every detail and many zooms, best spots, nearest spots and counts, as
  pixels and as bitmaps; bitmaps that finish out of order, fail, fail with a string or whose
  ImageData refuses; odd requests. Every reply (what each cost, on a stepped clock), its transfer
  list and the order. Each script runs on a fresh copy of the package, as each Worker had its own
  engine.
- `worker.test.ts`: the handler's own behaviour (one prepared-targets cache per handler, the
  transfer lists, a global `createImageBitmap` left alone, the image calls made unbound), and
  the tile's size and depth.
