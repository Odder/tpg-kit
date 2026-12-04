# @tpg-kit/sky

Where a night-sky photo was taken, read off its stars: the core of Star Pinpoint. A core package:
it runs anywhere, with no DOM and no Node
([architecture.md § Package conventions](../../docs/architecture.md#package-conventions)).

- **Detection** (`src/detect.ts`): the photo's RGBA pixels, fed in strips, become a binned linear
  luminance image; `detectStars` finds the stars in it (centroid, flux, width, SNR).
- **Plate solving** (`src/identify.ts`): lost-in-space identification against the Hipparcos
  catalogue (`src/catalog.ts` reads the packed `stars.bin`), with a false-alarm score.
  `solvePlate` returns the sky → camera rotation, the lens, and which detection is which star.
- **Astronomy** (`src/astro.ts`): sidereal time, precession and nutation, aberration, apparent
  star places, the planets, refraction and the horizon's dip, through
  [astronomy-engine](https://github.com/cosinekitty/astronomy).
- **The fix** (`src/fix.ts`): one maximum-likelihood model (pointing, lens, refraction and the
  observer's zenith) over every clue: the stars, the phone's accelerometer, drawn verticals, a sea
  horizon, a tilt set by hand, or "held level". `solveFix` returns the position with its error
  ellipse, or the line it lies on when the clues only fix a line.
- **Metadata** (`src/sky-exif.ts`): the photo's instant with its time zone, and an iPhone's
  gravity vector from Apple's MakerNote, read through `@tpg-kit/pinpoint`'s EXIF routing.
- Small helpers: `src/vec.ts` (3-vectors, 3×3 matrices, Wahba's problem), `src/lm.ts`
  (Levenberg–Marquardt), `src/camera.ts` (the lens model), `src/geometry.ts` (curves on the
  globe), `src/tilt.ts`, `src/overlay.ts` (constellation figures in image pixels), and
  `src/sky-protocol.ts` (the message types between a page and its star worker).

- **The star worker** (D37, D39), its three parts here and its entry the app's:
  - `createSkyHandler(post, { loadCatalog, constellations, decode })` (`src/sky-worker.ts`), the
    Worker's message handler: an `analyze` request decodes the photo, finds the stars and solves the
    plate, reporting each stage; a `fix` request runs the fix on the last analysis, so only the
    clues cross over. It keeps the catalogue once loaded and the last analysis: one handler per
    Worker. Decoding is the caller's, because it needs a canvas: in a browser Worker,
    `@tpg-kit/browser/workers`' `decodeLuminance`.
  - `new SkyClient(spawnWorker)` (`src/sky-client.ts`), the page's side: one Worker, made at the
    first call and again after a crash; every call is latest-wins (a superseded one resolves
    `null`); `dispose()`.
  - `createStarCatalogLoader({ starsUrl, names, fetch })` (`src/catalog-load.ts`): `stars.bin`
    fetched and parsed once, shared by every call; a failed load ("Star catalogue: HTTP <status>",
    or the fetch's own error) is forgotten, so the next call tries again.

  `@tpg-kit/browser`'s README shows the two Worker entries and the page.

Entry points:

- `.` (`src/index.ts`): the code.
- `./data/*`: the star data, as files: `stars.bin`, `star-names.json` and `constellations.json`.
  The app serves or bundles them; they're never inlined into code.

```ts
import {
  accumulateLuminance,
  apparentStars,
  createLumImage,
  detectStars,
  parseStarCatalog,
  solvePlate,
} from '@tpg-kit/sky';

// stars.bin as an ArrayBuffer, and star-names.json's [index, name] pairs, however the app loads them.
const catalog = parseStarCatalog(starsBin, starNames);

// The photo's RGBA pixels (here all rows in one strip) → linear luminance → stars.
const lum = createLumImage(width, height);
accumulateLuminance(lum, rgba, width, 0, height);
const detections = detectStars(lum);

// Which stars they are: the sky as it looked at the photo's instant.
const date = new Date('2025-03-01T22:00:00Z');
const sky = { dirs: apparentStars(catalog, date), mags: catalog.mag, count: catalog.count };
const plate = solvePlate(detections, width, height, sky, { hfovDeg: 70 }); // null: no match
```

## The data and its licences

`data/README.md` has the full table, how to rebuild the files, and the BSD notice.

| File | Source | Licence |
|---|---|---|
| `stars.bin` | Hipparcos, the New Reduction (van Leeuwen 2007), CDS catalogue I/311 | ESA / CDS, free for use with acknowledgement |
| `star-names.json` | IAU Catalog of Star Names (WGSN) | CC BY 4.0 |
| `constellations.json` | d3-celestial 0.7.35 by Olaf Frohn | BSD-3-Clause |

astronomy-engine (a dependency, not bundled data) is MIT, by Don Cross.

## Tests

The tests sit beside the code. `test/synthetic.ts` builds synthetic night skies for them (the
real catalogue, seen from a known place at a known moment through a known camera). It reads
the data with Node's `fs`, so it lives outside `src/`: `tsconfig.test.json` includes `test/`,
and the runtime program never sees it.
