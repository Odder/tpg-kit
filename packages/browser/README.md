# @tpg-kit/browser

The browser adapter: what needs `localStorage`, IndexedDB, the DOM, the clipboard or File System
Access. An adapter, not core ([architecture.md § Layers](../../docs/architecture.md#layers-and-dependency-rules)):
it may use the browser's platform, never Solid, `ui/`, `tools/` or `apps/`.

It reads its platform's globals directly ([D39](../../docs/decisions.md)). Only these come in
from outside: Worker construction (D37),
bundler-only syntax (`?url`, `import.meta.env`), config, and another adapter's kernel, through a
slot ([D31](../../docs/decisions.md)). It never imports another adapter.

## Entry points

One per area (D39), so name clashes and import-time side effects stay out of unrelated imports.

| Entry | Holds |
|---|---|
| `.` | downloads, the clipboard, `clearURLParams`, the Google Maps loader, the Discord HTML-paste parser |
| `./storage` | the fail-soft key-value store (`kv`), the Storage tab's localStorage inventory |
| `./host` | the host's storage stack: the stored shape and its decisions, the v1 store's readers, the move to the host database |
| `./datasets` | the CSV editor's saved datasets, the old editor's files, a sheet refresh with the editor closed, the pickers' list and recents, CSV and geo files from disk |
| `./players` | the tracker's IndexedDB store and importer, the local CSV folder, the World Cup's manual roster matches |
| `./caches` | the Games API cache, the leaderboard's field-strength cache |
| `./photos` | Pinpoint's photo opening, decoding client, orientation, annotated export, lens and camera profiles |
| `./workers` | Worker-safe helpers a handler calls (HEIC/TIFF decoding, a star photo's luminance), never a Worker entry file. `tsconfig.worker.json` compiles it with WebWorker and no DOM |

Each area has its section below: `.`, `./storage` and `./datasets`, `./players` and `./caches`,
`./photos` and `./workers`, `./host`.

## `.`

- **Downloads** (`src/download.ts`, `src/download-tsv.ts`): `downloadBlob(blob, filename)`,
  `downloadFile(content, filename, mime)` and `downloadTSV(content, filename)` click a temporary
  link and revoke its URL straight away. (Pinpoint's annotated export has a `downloadBlob` of its
  own, without the append and with a delayed revoke; it stays in `./photos`.)
- **`copyToClipboard(text)`** (`src/clipboard.ts`): `true` once written, `false` (with a warning)
  when the browser refuses.
- **`clearURLParams()`** (`src/url-params.ts`): drops the query string without a reload.
- **The Google Maps loader** (`src/google-maps.ts`): `loadGoogleMaps()` loads the Maps JS API once
  (one shared promise) for the host's interactive Street View pane; `googleMapsKey()` and
  `hasGoogleMaps()` gate it. The key is the site's config: the app installs it with
  `setGoogleMapsKey(key)`. With none, `loadGoogleMaps()` rejects with "VITE_GOOGLE_MAPS_KEY is not
  set" and keeps rejecting, so install the key before the first call.
- **`parseThreadHtml(html)`** (`src/thread-html.ts`): HTML copied from Discord in a browser becomes
  thread messages. `@tpg-kit/import`'s `parseThread` takes it as its HTML parser:
  `parseThread(input, { parseHtml: parseThreadHtml })`.

## `./storage`

- **`kv`** (`src/storage/kv.ts`): `kvGet`, `kvSet`, `kvRemove`, `kvGetAll(prefix)`, `kvBackend()`.
  IndexedDB first; without it, localStorage under the same keys as JSON; without that, memory. The
  backend is chosen from the globals when the module is first imported. `kvSet` resolves `true`
  only once the write has committed, so a caller can say "your changes aren't being saved".
  `requestPersistence()` and `storageEstimate()` wrap `navigator.storage`. One shared store:
  datasets, the host's backup, Analysis setups and rosters all keep records in it.
- **The inventory** (`src/storage/inventory.ts`): `scanStorage(rules)` sorts every localStorage key
  into categories (first matching rule wins, the rest is "Other") and totals the bytes, largest
  first; `clearKeys(keys)` frees them; `formatBytes(bytes)`. The rules come in: the shell builds
  them from the site and its tools. The equivalence test uses a fixed list,
  `src/storage/storage-rules.test-utils.ts`.

## `./datasets`

- **Saved datasets** (`src/datasets/store.ts`): `saveDataset`, `loadDataset`, `loadIndex`,
  `upsertMeta`, `removeMeta`, `deleteDatasetContent`, `datasetFromPoints`, `newDatasetId`. The
  content is a kv record, each column joined into one string; a small index in localStorage lets
  pickers list datasets synchronously. A save is a snapshot: edits made while it runs don't tear it.
- **The old editor's files** (`src/datasets/legacy.ts`): `migrateLegacyFiles()` copies every file
  the old CSV editor kept in localStorage into a dataset, once per page load (one shared promise),
  never touching the originals; `legacyStatuses`, `parseLegacyBundle` (the old editor's JSON pasted
  from another site), `datasetIdForLegacy`.
- **`refreshSavedFromSheet(id, fetch?)`** (`src/datasets/sheet-refresh.ts`): refreshes a saved,
  sheet-linked dataset with the editor closed. `fetch` defaults to the global, read at each call.
- **The pickers' datasets** (`src/datasets/dataset-sources.ts`): `loadEditorFiles`,
  `resolveEditorFileId` (an old editor file id → its copy), `loadDatasetRecents`,
  `pushDatasetRecent`.
- **CSV files** (`src/datasets/csv-file.ts`): `parseCSVFromFile(file, options)` reads a file whole,
  or past 20 MB streams it in chunks; `saveToStorage` and `loadFromStorage` keep an upload's text in
  localStorage. A large file goes to the WASM byte parser first when one is installed:
  `setCsvBytesParser({ isReady, parseBytes })`, the app passing `@tpg-kit/geo-wasm`'s
  `isWasmReady` and `wasmParseCSVBytes`. Without one, the JS streaming path.
- **Geo files** (`src/datasets/geo-file-parser.ts`): `parseGeoFile(file)` reads KML, KMZ or
  GeoJSON, densifying long lines into great-circle arcs; `parseKml`, `parseKmz`, `parseGeoJson`,
  `isMyMapsUrl`, `fetchMyMapsGeoJson(url, fetch?)` (a Google My Maps link's KML export, read with the
  fetch it's given: Proximity passes the site's, `siteFetch()`; without one the global fetch,
  looked up at each call, with one argument).

The dataset parse Worker isn't here: its handler and client live with the parser in
`@tpg-kit/import` (`createParseHandler`, `createParseClient`, D39), and the app writes its entry.

## `./players` and `./caches`

The player data's stores, the tracker import, the local CSV folder and the World Cup's manual
matches (`./players`), and the two caches (`./caches`).

- **The tracker store** (`src/players/tracker-store.ts`): `loadIndex`, `saveIndex`, `loadAliases`
  (`{}` when there are none), `saveAliases`, `loadMeta`, `saveMeta`, `clearAll` (it keeps the
  aliases, on purpose) and `clearEverything`. The player index can be tens of MB, so it lives in
  IndexedDB; without IndexedDB every call rejects.
- **The tracker import** (`src/players/tracker-import.ts`, `src/players/fetch-trackers.ts`):
  `createTrackerImporter(spawnParser?)` gives `runImport(opts, onProgress?)`. It reads the trackers
  sheet with `fetchTrackers(sheetUrl, signal?, fetch?)` unless `opts.trackers` is given, fetches every map's
  KML (64 at a time; a network failure waits 100 ms × the try, a 429 or 5xx 800 ms × the try,
  three tries; any other status fails that map), parses each, folds in `extraRows` and builds the
  index. An aborted signal stops it with `@tpg-kit/tracker`'s `ImportAbortedError`.
  - **The fetch**: `opts.fetch` (`TrackerFetch`, a URL and the usual init) reads the sheet and
    every map, called with `{ signal }` for the sheet and `{ signal, headers }` for a map. The
    shell passes the site's (`siteFetch()`: the mock's network on a mock site). Without it, the
    global `fetch`, looked up at each call.
  - **The parse Workers** are `@tpg-kit/tracker`'s pool (`createTrackerParseClient`, D37, D39):
    `spawnParser` makes one Worker, whose entry routes to `createTrackerParseHandler`. Each import
    makes one per core (`navigator.hardwareConcurrency`, read then: 2 to 8, and 4 when the browser
    doesn't say), deals the maps out in turn and ends them when it ends. When making one throws,
    the import warns "parser workers unavailable, parsing on main thread" and parses on the main
    thread. With no `spawnParser`, it parses there without the warning.
  - Make **one importer per page**: the pool is the importer's.
- **The local CSV folder** (`src/players/local-folder.ts`): one player per `.csv` file in a folder
  the user picks (File System Access). `pickFolder()`, `requestFolderPermission()` (both from a
  click), `disconnectFolder()`, `initLocalFolder()`, `listLocalPlayers(forceRefresh?)`,
  `loadLocalPlayerPoints(id)`, `clearLocalCache()`, `isLocalId`, `localIdToName`,
  `isFileSystemAccessSupported()`, and `LocalFolderError` (`code`: `unsupported`, `no-folder` or
  `no-permission`).
  - `localFolderName` and `localFolderStatus` are **Readables** (`get()`, `subscribe(fn)`); they were
    Solid signals. The status is `unsupported`, `disconnected`, `needs-permission` or `connected`.
  - **Importing `./players` restores the saved folder**. It never
    prompts: after a reload the status is `needs-permission` until `requestFolderPermission()`.
  - The File System Access declarations it uses (`src/players/file-system-access.d.ts`) come in
    through a triple-slash reference, so an app that compiles this source gets them too.
- **The World Cup's manual matches** (`src/players/overrides.ts`): `loadOverrides()` and
  `saveOverride(rosterName, sourceId)`. A source id, or `null` for "no data"; `undefined` removes
  the name. `@tpg-kit/worldcup`'s `matchPlayers` takes the map as data.
- **The Games cache** (`src/caches/games-cache.ts`): `cached(key, ttlMs, loader)`,
  `invalidate(key)`, `clearGamesCache()`, `reclaimGamesCacheSpace()` and `TTL` (`live`, `long`,
  `permanent`), the one definition `@tpg-kit/client` is handed. It answers from memory, then from
  IndexedDB, then runs the loader; concurrent reads of a key share one load. Without IndexedDB it
  keeps memory only. **Importing `./caches` in a page** (where `window` exists) frees the old
  `tpg_games_cache_*` localStorage keys and drops expired entries.
- **The field-strength cache** (`src/caches/field-cache.ts`): `readField(slug)`, `writeField(rec)`
  (best effort, never throws) and `COOLDOWN_MS` (10 minutes), for the public board's coverage
  simulation.

### What the app does

```ts
import { createTrackerImporter } from '@tpg-kit/browser/players';

// The parse Worker's entry is the app's own file (D37), tracker-parse.worker.ts:
//   import { createTrackerParseHandler } from '@tpg-kit/tracker';
//   const handle = createTrackerParseHandler((msg) => self.postMessage(msg));
//   self.onmessage = (e) => handle(e.data);
const importer = createTrackerImporter(
  () => new Worker(new URL('./tracker-parse.worker.ts', import.meta.url), { type: 'module' }),
);
const { index, meta } = await importer.runImport({ sheetUrl }, onProgress);
```

### What they store

Every name and encoding is the one the site's stored data already uses, byte for byte.
`src/players-caches-contract.test.ts` writes each out as a literal (the test named in the last
column).

| Where | Name | Holds | Test |
|---|---|---|---|
| IndexedDB | `tpg-tracker` v1, store `kv` (no keyPath, no indexes) | keys `index` (the player index), `aliases` (the alias map), `meta` (the import's summary), values as given | "tracker: …" |
| IndexedDB | `tpg-local-folder` v1, store `handles` (no keyPath, no indexes) | key `dir`: the chosen folder's handle. A player's id is `local:` + its file name (`local:player-a.csv`); other stores keep these ids | "local folder: …" |
| IndexedDB | `tpg-games-cache` v1, store `entries` (no keyPath, no indexes) | `{value, expires}` under the read's key | "games cache: … {value, expires} …" |
| localStorage | `tpg_games_cache_*` | the cache's old home: freed when `./caches` loads in a page, never written | "games cache: loading it in a page …" |
| IndexedDB | `tpg-leaderboard` v1, store `field-cache`, keyPath `slug` | `{slug, generatedAt, computedAt, fs}`, the field strength's Float64Arrays and Maps as structured clone keeps them | "field cache: …" |
| localStorage | `tpg_wc_player_overrides` | `{<roster name>: <source id> or null}` as JSON | "World Cup overrides: …" |

### Tests

- **Golden digests** of the same cases (golden.test-utils.ts says how they're recorded):
  - `players/players.golden.test.ts` (132 scripts): the tracker store (20, on IndexedDB in four
    states and without it); the World Cup overrides (28, with odd stored JSON, a full quota that
    refuses writes by count, and without
    localStorage); the local folder (24: File System Access faked, handles with and without the
    permission methods, the picker answering, cancelled or failing, reloads, every name and status
    change); the tracker import (60: a recording fetch with network failures, 429, 5xx and other
    statuses, KML written with `@tpg-kit/kml` through `@tpg-kit/board`'s `seasonToKML`, the sheet
    fetched or passed in, official rows, aborts, overlapping imports, pool sizes from 0 to 16 cores,
    no `navigator`, no Workers, a Worker that can't be made partway, a parse that fails in the
    Worker and a Worker that falls over). Every result, progress report, request, Worker message,
    backoff delay and console line.
  - `caches/caches.golden.test.ts` (72 scripts): the Games cache on a fake clock (36: the purge
    and prune at load with and without `window`, live, expired and malformed entries, a database
    without the store or at a newer version, reads one to three at once, failing and uncloneable
    loads, invalidations in flight, clock jumps past each TTL, clears, reclaims, reloads) and the
    field-strength cache (36), each on IndexedDB, localStorage alone and neither.
- **The stored formats:** `players-caches-contract.test.ts` (the table above).
- **The new code's own behaviour:** `players/tracker-import.test.ts` (no spawner, the core count
  at each import; the fetch it's given, with its arguments, and the global one without it), `players/local-folder.test.ts` (the Readables), and in `@tpg-kit/tracker`
  `parse-client.test.ts` (the pool and the handler).

Real Workers and real File System Access handles are faked here; no test runs them in a real browser yet.

### Known limits

- A parse Worker that falls over (an `error` event) leaves its map waiting: the import never
  finishes, even when aborted.
- Two imports at once on one importer share its pool: the first to finish ends it. If the other
  still has a map in a Worker then, it stops with `ImportAbortedError`; otherwise it finishes,
  parsing on the main thread.
- `listLocalPlayers` sorts by `localeCompare`, so the order follows the browser's language.
- Without IndexedDB, the tracker store and the local folder's handle calls reject (the folder's
  start-up warns and says `disconnected`).

A subscriber to `localFolderName` or `localFolderStatus` that throws makes the call that changed
the value throw (base's `createReadable`). The other subscribers still run.

## `./photos` and `./workers`

Pinpoint's photos (`./photos`) and the code its Workers run (`./workers`). The star worker
itself lives with the star code in `@tpg-kit/sky` (D39); this package gives it the photo's
luminance.

- **`openPhoto(file, onBusy, decode?)`** (`src/photos/open-photo.ts`): whatever photo someone drops
  becomes an object URL of an upright image, its size, its EXIF (`meta`, a promise) and every
  metadata block (`readMetadata()`), or a `PhotoLoadError` whose message is meant for them. The
  browser's own decoder goes first; camera RAWs show their embedded JPEG preview. A HEIC or TIFF the
  browser can't show goes to `decode`, a decode client's `decodeInWorker`. **Without `decode`** it
  fails as a failed decode did, after the same busy message: "I couldn't decode that HEIC file —
  export it as JPEG and try again." (or TIFF). The caller revokes the URL.
- **The decode client** (`src/photos/decode-client.ts`): `createDecodeClient(spawnWorker)` gives
  `decodeInWorker(kind, file)`, a HEIC or TIFF re-encoded as a JPEG in a Worker of its own (the
  app's, D37), transferred over and ended when the job ends. It rejects with the Worker's own
  error, "Decoding failed" for an empty answer, the crash's message or "Decoder worker crashed",
  and "Decoding timed out" after 90 s. `DecodeRequest` and `DecodeResponse` are the messages.
- **`applyOrientation(blob, orientation)`** (`src/photos/orientation.ts`): bakes an EXIF orientation
  (2 to 8) into the pixels through a canvas, for images whose bytes carry none (RAW previews,
  decoded TIFFs). Without `createImageBitmap` or a 2D canvas it hands the blob back.
- **The annotated export** (`src/photos/annotate.ts`): `renderAnnotatedPhoto(options)` burns the
  numbered pins, the alignment columns, a map capture and a footer into one PNG; its own
  `downloadBlob(blob, filename)` clicks a link and revokes the URL after 10 s (`.`'s `downloadBlob`
  appends the link and revokes at once).
- **Lens profiles** (`src/photos/lens-profile.ts`): the FOV correction (and lens distortion) a
  calibration found, remembered per camera, lens, focal length and zoom and applied to later
  photos: `lensProfileKey(exif)`, `loadLensProfile(exif)` (null for a correction of 30 % or more either
  way, or a k₁ of 0.5 or more either way), `saveLensProfile(exif, { fovScale, k1? })`, `clearLensProfile(exif)`.
- **Camera profiles** (`src/photos/camera-profiles.ts`): presets set up by hand, a sensor size and
  a focal length: `loadCameraProfiles()` (entries that aren't one are dropped),
  `saveCameraProfile(profile)` (replaces by id), `deleteCameraProfile(id)`, `profileHfov(profile, w,
  h)`, `describeProfile(profile)`.
- **The decode handler** (`src/workers/decode-worker.ts`): `createDecodeHandler(post, options?)`
  decodes a `DecodeRequest` and posts `{ blob }` (a JPEG at quality 0.92 from an OffscreenCanvas)
  or `{ error }`. TIFF goes through utif (this package's dependency; the largest page, sized from
  its tags). **HEIC needs libheif-js, which the site brings** (D41: it's LGPL-3.0, so no package
  here depends on it): `options.libheif` loads its factory and its `.wasm` URL, once per HEIC
  request. Without it, a HEIC request is answered "No HEIC decoder in this worker", and the page
  says it couldn't decode the file. utif's declarations (`src/workers/utif.d.ts`) come in through
  a triple-slash reference.
- **`decodeLuminance(blob)`** (`src/workers/luminance.ts`): a star photo, upright, read through an
  OffscreenCanvas in strips into `@tpg-kit/sky`'s linear luminance image: what `createSkyHandler`
  takes as `decode`.
- **In `@tpg-kit/sky`** (see its README): `createSkyHandler(post, { loadCatalog, constellations,
  decode })`, `new SkyClient(spawnWorker)` and `createStarCatalogLoader({ starsUrl, names, fetch })`.

`./workers` is compiled by `tsconfig.worker.json` (WebWorker, no DOM). All three tsconfigs map
`exifr` to `@tpg-kit/pinpoint`'s types shim, as `@tpg-kit/sky` does: exifr's own types would bring
Node's globals into the runtime and Worker programs.

### What the app does

```ts
// decode.worker.ts, the app's own entry (D37). The site adds libheif-js for HEIC (D41).
import { createDecodeHandler } from '@tpg-kit/browser/workers';
const handle = createDecodeHandler((msg) => self.postMessage(msg), {
  libheif: async () => {
    const [{ default: factory }, { default: wasmUrl }] = await Promise.all([
      import('libheif-js/libheif-wasm/libheif.js'),
      import('libheif-js/libheif-wasm/libheif.wasm?url'),
    ]);
    return { factory, wasmUrl };
  },
});
self.onmessage = (e) => void handle(e.data);

// sky.worker.ts
import { decodeLuminance } from '@tpg-kit/browser/workers';
import { type ConstellationFigure, createSkyHandler, createStarCatalogLoader } from '@tpg-kit/sky';
import constellations from '@tpg-kit/sky/data/constellations.json';
import names from '@tpg-kit/sky/data/star-names.json';
import starsUrl from '@tpg-kit/sky/data/stars.bin?url';
const handleSky = createSkyHandler((msg) => self.postMessage(msg), {
  loadCatalog: createStarCatalogLoader({ starsUrl, names: names as Array<[number, string]>, fetch }),
  constellations: constellations as ConstellationFigure[],
  decode: decodeLuminance,
});
self.onmessage = (e) => handleSky(e.data);

// The page
import { createDecodeClient, openPhoto } from '@tpg-kit/browser/photos';
import { SkyClient } from '@tpg-kit/sky';
const { decodeInWorker } = createDecodeClient(() => new Worker(new URL('./decode.worker.ts', import.meta.url), { type: 'module' }));
const photo = await openPhoto(file, setBusyMessage, decodeInWorker);
const stars = new SkyClient(() => new Worker(new URL('./sky.worker.ts', import.meta.url), { type: 'module' }));
```

### What they store

Every name and encoding is the one the site's stored data already uses, byte for byte.
`src/photos-contract.test.ts` writes each out as a literal (the test named in the last column).

| Where | Name | Holds | Test |
|---|---|---|---|
| localStorage | `tpg_pinpoint_lens_profiles` | `{<lens key>: {fovScale, k1?, samples, updatedAt}}` as JSON; `k1` left out when there's none or it's 0; `updatedAt` an ISO time | "lens profiles: one JSON object …", "… reads back" |
| (in that key) | the lens key | `make\|model\|lens\|f=<focal mm, 2 decimals>\|e=<35 mm equivalent, 1 decimal>\|z=<digital zoom above 1, else 1, 2 decimals>`, a missing part empty; no key without a make or a model, or without a focal length | "lens profiles: the key of a lens setting …" |
| localStorage | `tpg_pinpoint_camera_profiles` | `[{id, name, sensorWidthMm, sensorHeightMm, sensorLabel, focalMm, equiv, updatedAt}]` as JSON, each preset as it was saved, a replaced one moved to the end | "camera profiles: …" |

### Tests

- `photos/lens-profile.test.ts` (6) and `photos/camera-profiles.test.ts` (4). Their device models
  are also in `@tpg-kit/pinpoint`'s tests.
- **Golden digests** of the same cases (golden.test-utils.ts says how they're recorded):
  - `photos/photos.golden.test.ts`: lens and camera profiles (30 + 30 scripts, each on localStorage
    and without it: random EXIF, calibrations in and out of range, odd stored JSON, a full quota
    that refuses writes by count); the decode client (40 scripts, every way a job ends: a JPEG, an
    error text, an empty one, an empty answer, crashes with and without a
    message, the 90 s timeout, late answers, a Worker that can't be made, a file that can't be read;
    the transfer, the timers, the terminations); `openPhoto` (90 scripts: synthetic JPEG, PNG, GIF,
    HEIF, TIFF, camera RAW, JPEG XL, AVIF and unknown files in browsers that show more or fewer
    formats (each with a `FileReader`, which exifr reads a Blob with), the decode Worker answering
    or failing, the canvas rotation working or not; every
    ending, busy message, object URL and canvas call). The photo files are built in
    `photos/photo-files.test-utils.ts`, with made-up cameras.
  - `workers/decode.golden.test.ts` (120 requests): HEIC through a scripted libheif (ready before or
    after its factory returns, a factory or decoder that throws, a load that fails, zero to three
    images with or without a primary one, display() answering the image, another one or nothing),
    TIFF through the real utif on TIFFs written with it (one page, a thumbnail first, pages of the
    same size, pages without a size, RGB, greyscale, RGBA, a palette one without its colour map,
    which utif throws on, a bare header, garbage, nothing), a
    request of neither kind, and a canvas with or without a 2D context, an ImageData that checks its
    size, an encoder that fails. Every reply, the pixels handed over (SHA-256) and every call.
  - `workers/sky.golden.test.ts`: the star worker whole (12 stories over `@tpg-kit/sky`'s synthetic
    skies drawn into pixels, one binned 2×2: skies that solve and the fixes after them, a planet in
    the frame, a FOV prior far off but said to be that loose, too few stars, exactly four, noise,
    random dots, an undecodable photo, no 2D canvas, the catalogue failing every way and then
    loading, two analyses at once, a fix before any analysis or for an older one, a fix that
    throws, no photo time, unknown messages): `createSkyHandler` with `createStarCatalogLoader`
    and `decodeLuminance`, over stubs of `self`, `fetch`, `createImageBitmap` and
    `OffscreenCanvas`; every message, request and
    canvas call. The plate solver's clock steps 7 ms per call it makes, so its time budget and
    elapsed time repeat, and the trace counts its calls (whether, and how far, it searched). The
    star client (50 scripts) and the catalogue loader (16 scripts) on
    their own.
- **The stored formats:** `photos-contract.test.ts` (the table above).
- **The new code's own behaviour:** `photos/open-photo.test.ts` (no decoder; a decoder handed in;
  the decode client over the decode handler without libheif, end to end), `workers/decode-worker.test.ts`
  (no libheif, libheif loaded per HEIC request with the site's wasm URL, a failed load), and in
  `@tpg-kit/sky` `sky-worker.test.ts`, `sky-client.test.ts` and `catalog-load.test.ts`.

**Proved only by byte identity** (node has no canvas, `Image`, `createImageBitmap`, `OffscreenCanvas`
or real image decoding; the tests above run fakes of them, and no test runs them in a real browser yet):
`renderAnnotatedPhoto` and its `downloadBlob` (no test at all); the pixels themselves wherever a
browser draws or encodes them: `openPhoto`'s `Image` loads, `applyOrientation`'s canvas, the decode
handler's `ImageData`, OffscreenCanvas and JPEG encoding, and `decodeLuminance`'s strips (the
tests check every call, its arguments and the data handed between them, not what a real canvas
makes of it). libheif-js isn't installed anywhere here (D41), so HEIC decoding is tested only
against a fake of its interface; utif runs for real.

### Known limits

- When the decode fails at once, `openPhoto` has already said "Decoding the HEIC photo — this takes a
  few seconds…"; without a decoder it says so too, then fails.
- A decode Worker that never answers keeps its photo waiting for the full 90 s.
- `SkyClient`'s `analyze` and `fix` throw (rather than reject) when the Worker can't be made.
- A fix asked for while a new analysis runs is answered from the previous analysis, or with no
  result when that one's id isn't the fix's.

New: the star worker awaits its `decode` option, which adds a few microtask turns. When two
analyses' photos decode in the same task, the catalogue fetch starts after the second one's strip
reads instead of before them. The replies are the same, in the same order; in a browser, where each
`createImageBitmap` resolves in its own task, the order is the same too.
- Once a star handler has its catalogue, it keeps it for the Worker's life.

## `./host`

The host's storage stack ([D59](../../docs/decisions.md)): the host tool and Line Heat both read it
No Solid and no store: the host tool keeps its live state itself (`stores/host.ts`).

- **The stored shape** (`src/host/host-model.ts`): a context as the host database stores it
  (`StoredConfig`: every round owns its inputs in `rounds[i].snapshot`, the context its settings, no
  `generation` buffer), its record (`HostCtxRecord`, `newCtxRecord`), the global record
  (`HostGlobalRecord`, `defaultGlobal`), and `toStored` / `legacyView` between it and the older
  shape that the YAML export, the backup and Line Heat read. `syncDerived` and `finalizeCtxRecord`
  keep the mirrors and the round numbers in step. The host's decisions run on the newest records
  inside the database's commit: `lockRoundIn`, `startNextRoundIn`, `deleteRoundIn`,
  `makeCurrentRoundIn`, `ensureSeedsIn`; they throw `@tpg-kit/host-db`'s `Conflict` to refuse.
  `roundInputsHash` is what a lock carries.
- **The defaults and the v1 store** (`src/host/host-persist.ts`): `defaultContext` and the other
  defaults, `normalizeConfig` (repairs round ids and numbering, wraps a pre-library generation,
  backfills the templates), `HK` (the v1 keys), and the v1 readers and writer: `readV1State`,
  `readV1KvState` (through `./storage`'s kv), `readLegacyState` (the older `tpg_host_*`
  localStorage keys), `writeKvState`, and `loadHostState`, which moves the legacy keys into kv once
  every record landed.
- **The move to the host database** (`src/host/host-migrate.ts`): `migrateIfNeeded(backend)` sets
  the `tpg_host_v2` marker first (v1 tabs see it and go read-only), reads the v1 store strictly (a
  read error throws instead of passing for an empty store), runs under the Web Lock
  `tpg-host-migrate` and writes every record in one strict transaction, once. Nothing in the v1 store
  is changed. A copy it can't reconcile comes in as a "(recovered …)" context: a localStorage copy
  with more in it than IndexedDB's (or that only localStorage has), and (`recoverLateV1Writes`)
  anything an old tab saved to v1 within 30 days after the migration. `readStoredConfigs()` gives the stored contexts in the older shape, or null before
  the move.
- **For tools outside the host** (`src/host/host-read.ts`): `readKvState()`, the contexts from the
  host database once it has taken over (only `configs` is meaningful then), else from v1.

### What the app does

```ts
import { memoryBackend, openIdbBackend } from '@tpg-kit/host-db';
import { migrateIfNeeded, readKvState, recoverLateV1Writes } from '@tpg-kit/browser/host';

// The host tool, at start-up (then createHostDb with defaultGlobal and finalizeCtxRecord):
const backend = (await openIdbBackend(globalThis.indexedDB)) ?? memoryBackend();
await migrateIfNeeded(backend); // throws when the v1 store can't be read: say so, retry next load
const recovered = await recoverLateV1Writes(backend).catch(() => []); // names to tell the host

// Line Heat: the contexts' line generators.
const { configs } = await readKvState();
```

### What it stores

Every name and encoding is the one the site's stored data already uses, byte for byte:
`src/host/host-contract.test.ts` writes each name out as a literal, and the goldens (below) hold
every record and key.

| Where | Name | Holds |
|---|---|---|
| IndexedDB | `tpg-host` v1, store `records` (no keyPath) | the host database (`@tpg-kit/host-db`): `ctx:<id>` (`HostCtxRecord`), `global`, `index`, and `meta` (`{migratedAt, from: 'tpg-kv' \| 'fresh', fingerprints}`, written by the migration) |
| kv (`tpg-kv`) | `tpg_host:ctx-order`, `tpg_host:ctx:<id>`, `tpg_host:active`, `:working`, `:round-targets`, `:thread`, `:roster`, `:teams`, `:players`, `:viewing`, `:reviews`, `:export-format`, `:export-saved`, `:formulas`, `:fresh` | the v1 store, read by the migration and Line Heat, written by `writeKvState` and `loadHostState` |
| localStorage | `tpg_host_configs`, `_active_config` (a bare string), `_working`, `_round_targets`, `_thread`, `_roster`, `_teams`, `_viewing` (a bare string), `_reviews`, `_export_format`, `_export_saved`, `_formulas` | the pre-IndexedDB v1 data: moved into kv by `loadHostState` and then removed; the migration only reads them |
| localStorage | `tpg_host_idb_migrated` | `'1'` once the pre-IndexedDB keys moved into kv (or a fresh browser had none) |
| localStorage | `tpg_host_v2` | `'1'`: the host database owns the data (and v1 tabs retire) |
| localStorage | `tpg_host_targets`, `tpg_host_target_mode`, `tpg_host_targets_owner` | v1's target card, read by the migration, never written |
| Web Lock | `tpg-host-migrate` | held while migrating |

### Tests

All in the `node` environment.

- `host-persist.test.ts` (20) and `host-migrate.test.ts` (13).
- **Golden lines:** `host.golden.test.ts` plays the 37 cases of `host.cases.test-utils.ts` on
  fresh copies of the modules, and every line must equal the recorded one
  (`__fixtures__/host-goldens.json`). A case's lines are its calls
  and what they returned or threw, the console, and then every IndexedDB database with its records
  and every localStorage key. The cases cover the v1 stores on IndexedDB, localStorage alone and
  neither (a full quota too), the legacy move, the readers' odd values, `normalizeConfig` on old
  shapes, the migration from every v1 shape (the card tagged or not, another round on screen, a
  rejected workspace, the pre-IndexedDB keys, two tabs at once, a read error, the recovered copies,
  late v1 writes and the 30-day window), and the stored shape's functions and decisions, a round
  scored on the default formula. Ids, `Math.random`, `Date.now` and the time zone (UTC) are pinned.
  The fixtures are synthetic (D24).
- **The stored names:** `host-contract.test.ts` (the table above).

### Known limits

- Reading the v1 store opens (and so creates) `tpg-kv`, and `readStoredConfigs` with the marker set
  opens (and so creates) `tpg-host`.
- Without the Web Lock (`navigator.locks`), two tabs can both build the records; the marker check
  inside the write transaction still makes one of them write.
- host-persist's `uid` is its own (`crypto.randomUUID`, with a time-and-random fallback), and its
  `defaultGeneration` is the same code as `@tpg-kit/targets`' excerpt.

**The decisions take the land check as an option.** `@tpg-kit/scoring` takes it as
`ScoringOptions.isLand`, so `lockRoundIn` and `startNextRoundIn` take
`options: ScoringOptions = {}` last and pass it on. Without it a formula that reads `isLand` counts
every point as land. The host tool passes the shell's `isPointOnLand` (its `HOST_SCORING`).

**A lock names the engine that scored the round** ([D50](../../docs/decisions.md)).
`lockRoundIn` stamps the round with `@tpg-kit/scoring`'s `SCORING_ENGINE`, as `HostRound.scoredBy` (a copy),
beside its outcome, as it isn't an input. The host's unlock clears it with the outcome. `toStored` and
`legacyView` carry it with the round, and nothing stamps a round locked before: its engine is unknown.
The recorded rounds have no such field, so `host.cases.test-utils.ts` takes it off the contexts it
writes, keeping its round and whether it was locked, and a locked round written without one, and
`host.golden.test.ts` checks each stamp is this engine, on a locked round, six in all, none missing.

## What the app does

```ts
import { setGoogleMapsKey } from '@tpg-kit/browser';
import { migrateLegacyFiles, setCsvBytesParser } from '@tpg-kit/browser/datasets';
import { isWasmReady, wasmParseCSVBytes } from '@tpg-kit/geo-wasm';

setGoogleMapsKey(import.meta.env.VITE_GOOGLE_MAPS_KEY);
setCsvBytesParser({ isReady: isWasmReady, parseBytes: wasmParseCSVBytes });
void migrateLegacyFiles();
```

## What it stores

The site's stored data already uses every name and encoding here, byte for byte, so they don't
change. `src/storage-contract.test-utils.ts` writes each out as a literal.

| Where | Name | Holds |
|---|---|---|
| IndexedDB | `tpg-kv` v1, store `kv` (no keyPath, no indexes) | kv's records, values as given. Without IndexedDB: localStorage, same keys, as JSON. `kvGetAll(p)` reads the key range `p` to `p` + U+FFFF |
| kv | `tpg_dataset:<id>` | `{v: 1, id, name, headers, roles, rows, cols, lat, lng, link, sheet, createdAt, modifiedAt}`; each column one string joined with U+001F; `lat`/`lng` Float64Arrays; an absent position, link or sheet is a key holding `undefined` |
| localStorage | `tpg_datasets_index` | `[{id, name, rows, placed, columns, createdAt, modifiedAt, link?: {playerName, syncedAt}, sheet?: {readAt}}]`, newest first |
| localStorage | `tpg_editor_files` | the old editor's files: read, never written |
| localStorage | `tpg_datasets_legacy` | `{<old id>: {datasetId, modifiedAt, points, copiedAt}}` |
| localStorage | `tpg_datasets_legacy_seen` | the length of `tpg_editor_files`' text when it was last copied |
| localStorage | `tpg_recent_datasets` | `[{kind, id, name, ts}]`, at most 6, newest first |
| localStorage | `tpg_csv_<key>` | `{content, filename, savedAt}` |

A dataset id is `Math.random().toString(36).slice(2, 10)` + the last 4 base-36 digits of
`Date.now()`; ids appear in other keys (recents, picker selections). The other areas' keys are in
their own sections above.

## Tests

All in vitest's `node` environment. No global setup: the stores read
`indexedDB` and `localStorage` when they're imported, so each test installs fake-indexeddb or a
Map-backed localStorage (`src/golden.test-utils.ts`) and then imports a fresh copy.

- `kv.test.ts` (5), `legacy.test.ts` (7), `store.test.ts` (3) and `sheet-refresh.test.ts` (3).
- **Golden digests** of the same cases (`src/golden.test-utils.ts` says how they're recorded):
  - `kv.golden.test.ts`: 90 seeded scripts on IndexedDB, the localStorage fallback (with a quota
    that refuses some writes) and memory, every result and the bytes left; `navigator.storage`;
  - `inventory.golden.test.ts`: 25 generated localStorage corpora (`scanStorage` handed the
    fixed list), `clearKeys`, `formatBytes`;
  - `datasets.golden.test.ts`: store, a 20,001-row table, legacy migrations, the pickers' list and
    recents, uploads and CSV files read whole, streamed or through the byte parser, and sheet
    refreshes (with the global fetch and with one handed in, against every answer Google gives), on
    all three backends: 99 cases, the refreshes run both ways. A full quota refuses writes by count:
    every second dataset write (in the localStorage fallback, so `saveDataset` answers false and
    leaves the index alone, and a failed copy leaves the old editor's files unmarked, to be copied
    again at the next load), every third index write, the first copy record and every fourth recents
    write. The test checks that each kind was refused on the backends that hold it.
- **The stored formats:** `storage-contract.test.ts` (above).
- **The new code's own behaviour:** `inventory.test.ts` (the rules argument), `google-maps.test.ts`
  (the key slot),
  `helpers.test.ts` (downloads, clipboard, `clearURLParams`, over stand-ins for the DOM),
  `geo-file-parser.test.ts` (its DOM-free paths, and the fetch `fetchMyMapsGeoJson` asks with).

**Not tested here** (they need a real DOM): `parseThreadHtml`
(DOMParser, TreeWalker); `parseKml` (DOMParser), and with it every KML read: `parseKmz` (and its
`DecompressionStream` inflate), `parseGeoFile` on .kml and .kmz, `fetchMyMapsGeoJson`'s successful
answers; and the downloads, clipboard and Maps script in a real page (tested here over stand-ins).

## Known limits

- A cell holding U+001F (the column separator) splits into two cells when the dataset is loaded.
- In the localStorage fallback, a dataset's positions become plain objects, and `loadDataset`
  drops them (they're re-derived).
- `kvGetAll(p)` skips keys that continue past `p` + U+FFFF in IndexedDB; the fallbacks don't.
- `loadGoogleMaps()` keeps its first answer, a rejection too.
- `migrateLegacyFiles()` runs once per module instance (once per page load).
