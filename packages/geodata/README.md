# @tpg-kit/geodata

The map data the tools read: the Natural Earth countries and land, the OpenStreetMap country map
and coastline that reverse geocoding and the land check use, the lightweight Delusional map, and
the city lists of Proximity's classic Cities page (source unknown, below). Plus the scripts that
rebuild them. A data package
([architecture.md § Package conventions](../../docs/architecture.md#package-conventions),
[D34](../../docs/decisions.md)): the files live in git, are rebuilt rarely, and are never inlined
into code. About 73 MB in 4,799 files.

Entry points:

- `./data/*`: the files, as they are. An app serves them (below).
- `.` (`src/index.ts`): no code. The versions live with the code that reads the files:
  `COUNTRIES_VERSION` in `@tpg-kit/targets`, the geocoding versions in `@tpg-kit/geocoder`.

## The files

| File | What it is | Read by |
|---|---|---|
| `data/countries-10m.geojson` | Natural Earth 1:10m countries (258 features: geometry, `name`, `iso_a2`, `continent`) with 21 country metrics | `@tpg-kit/targets` (the Natural Earth draw that Fair Draw pins, through `setBoundariesLoader`), the offline verifier, `build-world-outline.mjs`, `build-geocoding.py` |
| `data/ne_110m_land.geojson` | Natural Earth 1:110m land (127 polygons) | the passport game's land test |
| `data/geocoding.geojson` | The Delusional map: about 190 countries as `{ c: ISO code }`, borders drawn out to sea | `@tpg-kit/geocoder` (Settings → Geocoding data → Delusional), the passport game |
| `data/geocoding/territories.bin` | The country map: every country's land plus its territorial sea, borders within 10 m; disputed areas name every claimant (282 areas) | `@tpg-kit/geocoder` |
| `data/geocoding/countries-<hash>.bin` | Each country's land, light: the target generator's map shapes | `@tpg-kit/geocoder` → `@tpg-kit/targets` |
| `data/geocoding/countries.json` | The country list: the shapes file's name, each area's land in km² and the metrics | `@tpg-kit/geocoder` → `@tpg-kit/targets` |
| `data/geocoding/land/index.json` | Per 1-degree cell: sea, land, or the tile that holds its coastline | `@tpg-kit/geocoder` |
| `data/geocoding/land/<hash>.bin` | The coastline within 10 m, in 400 tiles (37.5 MB), fetched only where a point is checked | `@tpg-kit/geocoder` |
| `data/geocoding/land/coarse-<hash>.bin` | The coastline within 500 m, in one file: the answer while a tile loads, and offline | `@tpg-kit/geocoder` |
| `data/city-data/` | **Source unknown** ([D58](../../docs/decisions.md)). The Top 200 cities (`cities.json`: `n`, `lat`, `lng`), and their pairs filed by the 5° cell of each pair's midpoint (`index.json` and 1,817 `grid_<lat>_<lng>.json`): 1,819 files | Proximity's classic Cities page (`tools/proximity`'s `cities.ts`) |
| `data/city-data-full/` | **Source unknown** (D58). The same for 1,129 cities (2,570 grid cells): 2,572 files | the same |

The `.bin` files are the geocoder's compact map format (`TGEO`, documented in
`@tpg-kit/geocoder`'s `src/geocoder-format.ts`).

## Licences and attribution

[`LICENSE`](LICENSE) lists every file under its licence. In short:

- **OpenStreetMap data, through Overture Maps** (release 2026-10-21.0): everything in
  `data/geocoding/` except the metrics in `countries.json`. © OpenStreetMap contributors,
  Overture Maps Foundation. Open Database License (ODbL) v1.0, with the Database Contents
  License (DbCL) v1.0 for the contents. A page that shows place names or land answers from these
  files is a Produced Work: it credits "© OpenStreetMap contributors".
- **Natural Earth** (public domain): `ne_110m_land.geojson` and the geometry, names and codes in
  `countries-10m.geojson`.
- **Country metrics** in `countries-10m.geojson` and `countries.json`: the World Bank's World
  Development Indicators (CC BY 4.0); cocoa production from Our World in Data, based on FAO
  data (CC BY 4.0); capital city populations from Wikidata (CC0).
- **The Delusional map** (`geocoding.geojson`) is the project owner's own work, and the
  **scripts** are the repository's code. Both take the repository's code licence (decision O2,
  pending).
- **The city files** (`data/city-data/`, `data/city-data-full/`): **source unknown.** They were in
  the site's code from its first commit, with no source recorded. They're kept as they were so the
  classic Cities page keeps working, and they're rebuilt from GeoNames (CC BY 4.0), with its
  attribution here and in `DATA_LICENSES.md`, before the repository goes public
  ([D58](../../docs/decisions.md)). Until then, nothing here grants a licence to them.

## Versions and cache-busting

Every file is fetched with a content hash in its URL, so a rebuild gets past caches (the service
worker caches `/data/` for 30 days):

- `countries-10m.geojson?v=COUNTRIES_VERSION`: the first 8 hex digits of the file's sha1
  (`@tpg-kit/targets`, written by `build-countries.mjs`). Fair Draw contracts pin it.
- `territories.bin?v=TERRITORIES_VERSION`, `land/index.json?v=LAND_INDEX_VERSION` and
  `countries.json?v=COUNTRIES_INFO_VERSION`: the first 10 hex digits of the sha1 of the file
  (`index.json` and `countries.json` without their last newline), in `@tpg-kit/geocoder`'s
  `src/geocoding-version.ts`, written by `pack-geocoding.ts`.
- The tiles, the coarse coastline and the country shapes carry the first 12 hex digits of their
  sha1 in their names.

The tests hold all of it: `src/data.test.ts` here (the countries version, the hashed names, and
that `index.json` lists exactly the land files), and `geocoding-version.test.ts` in the geocoder.

**Before a countries rebuild** ([D34](../../docs/decisions.md)): `?v=` only busts caches, and the
file is served at one path. Fair Draw contracts pin `COUNTRIES_VERSION`, so a rebuild has to keep
each pinned version servable at a version-specific path, and the verifier has to ask for the
contract's version. Today there's one version, `c5a5a31d`.

## Serving the files

The paths under `data/` must not change: an app serves this folder as `<base>data/`, for example
`/data/countries-10m.geojson`, and offline verifier files that people already downloaded fetch
`<site>/data/countries-10m.geojson?v=c5a5a31d` from the live site. The geocoder takes the
folder's absolute URL in `setGeocoderPlatform({ baseUrl })`.

The site's own setup is a small Vite plugin, `apps/cellery/vite/geodata.ts`, that serves this
`data/` folder at `/data/` in dev and copies it to `dist/data/` at build. Vite's `publicDir`
can't be used, because the app keeps its own `public/`.

## Rebuilding

Rebuilds are deliberate and rare: each one adds its size to the history (D34). Run the scripts
from this package's folder. They write here, and two of them write a version file in the package
that reads the data.

| Script | What it does | Needs |
|---|---|---|
| `scripts/build-countries.mjs` | Downloads Natural Earth 10m countries and the metrics (World Bank, Our World in Data, Wikidata), writes `data/countries-10m.geojson` and `../targets/src/countries-version.ts` | Node, network. The upstream sources aren't pinned, so a rerun gives a different file |
| `scripts/build-geocoding.py` | Downloads OpenStreetMap through Overture Maps (about 1.6 GB, into `.cache/`), builds the territories, the coastline tiles and the country shapes, then runs `pack-geocoding.ts` | Python 3 with duckdb, shapely 2.1+ and numpy; Node 22.18+ |
| `scripts/pack-geocoding.ts` | Encodes the build's geometry with the geocoder's own encoder (`../geocoder/src/geocoder-format.ts`), checks it decodes back exactly, writes `data/geocoding/` and `../geocoder/src/geocoding-version.ts` | Node 22.18+ (runs `.ts` directly); the build's `.cache/` |
| `scripts/check-geocoding.py` | Measures the maps against the raw OpenStreetMap data | as `build-geocoding.py`, after a build |
| `scripts/geocoding-inspect.ts` | Decodes the shipped maps to GeoJSON, answers lookups, benchmarks. Read-only on `data/` | Node 22.18+ |
| `scripts/build-world-outline.mjs` | Distils `countries-10m.geojson` into the offline verifier's SVG land outline, `../../apps/verify/src/world-outline.ts` (apps/verify's `world-outline.test.ts` runs it on a copy) | Node |
| `scripts/minify.mjs` | Converts the Delusional map's country names to codes and rounds it, in place (`data/geocoding.geojson`) | Node |

`.cache/` and `__pycache__/` are ignored (`.gitignore`). Python isn't part of this repo's
toolchain, so the Python scripts aren't run by CI.

The scripts' header comments use older paths: `public/data/` is `data/`,
`src/lib/geo/` is `../geocoder/src/`, and `src/lib/host/countries-version.ts` is
`../targets/src/countries-version.ts`.
