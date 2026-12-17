# @tpg-kit/targets

Draws random targets for TPG rounds: points, lines and circles over the world, its land, its countries or an area of your own.

```bash
npm install @tpg-kit/targets
```

```ts
import { generateTargets, type GenerationSettings } from '@tpg-kit/targets';

const settings: GenerationSettings = {
  area: 'world',
  countryCodes: [],
  customGeoJson: '',
  customGeoJsonName: '',
  targetMode: 'point',
  targetCount: 3,
  minSeparationKm: 500,
};
console.log(await generateTargets(settings)); // three points: [{ coord: { lat, lng } }, …]
```

The whole API is in [the reference](https://tpg-kit.odder.dev/reference/targets/).

## What it has

The round-target generator: random points, lines and circles over the world, land, water,
countries or custom GeoJSON, with the area and country machinery around it. A core package: it
runs anywhere, with no DOM and no Node
([architecture.md § Package conventions](https://github.com/Odder/tpg-kit/blob/main/docs/architecture.md#package-conventions)).

- **The generator** (`src/generator.ts`). `generateTargets(settings, onProgress?, { rng, algo,
  dataset, unit })` draws a round (`unit` is only for the distances in an error's words: the settings are in km); `prepareGeneration` + `sampleTargetSet` / `sampleReplacement` are the
  rig's hot path; `samplePointPool` samples a draw's distribution without the per-target rules.
  Sampling is uniform over the sphere's area, with sampling modes, region weights and property
  bias (`computeRegionWeights`), include / exclude / discourage zones, separation, line lengths
  (with ring sampling and wrapped lines), line anchors and the line rules (`countRegionsTouched`,
  `lengthOverRegions`, `lineStaysWithinRegions`). The `algo` ids (`GEN_ALGO_V1` … `GEN_ALGO_V5`)
  and the injectable `rng` are what Fair Draw replays: the same seed gives the same targets.
- **Areas** (`src/areas.ts`). Custom GeoJSON (`parseCustomGeoJson`, `customRegions`), regions and
  hit tests (`regionsForGeneration`, `regionAt`, `regionsIntersectingPolygon`), the draw masks
  (`compileMasks`), saved country keys (`resolveCountryKeys`) and the frozen Natural Earth country
  list Fair Draw samples (`loadNaturalEarthAreas`), in two orders (below).
- **OpenStreetMap countries** (`src/countries.ts`, `src/osm-sampling.ts`). The country list from
  the geocoder's maps (`loadCountryAreas`, `buildCountryAreas`), and the exact-border, on-land
  sampling the generator uses for land, water and countries (`loadOsmSampling`).
- **Around the draw.** The penalty field the host map draws (`src/penalty-field.ts`), the 21
  country metrics' labels (`src/country-metrics.ts`), the Natural Earth dataset's version
  (`COUNTRIES_VERSION`, which Fair Draw contracts pin) and the land seed pool, a fixed-seed sample
  of "all land" (`src/landSeedPool.ts`).
- **The generation types** (`src/types.ts`): `GenerationSettings`, `GeneratedTarget`,
  `ExclusionZone`, `CurveShape` and the rest. This package owns them.
- **Typed-in targets in generator shape** (`src/generated-targets.ts`):
  `toGeneratedTargets(targets, mode, circleRadius)` turns the TargetCard's entries into
  `GeneratedTarget`s, for announcements, map links and exports. Only line rounds keep a line end,
  and only circles get the radius.

Entry point: `.` (`src/index.ts`). `./testing/seeded-stream` is for this repo's tests only, and isn't published: it exports the
test helper `src/seeded-stream.test-utils.ts` (Node's SHA-256), so `@tpg-kit/fairdraw`'s
`seeded-stream.test.ts` can check it against the real stream.

```ts
import { GEN_ALGO_V4, generateTargets, type GenerationSettings } from '@tpg-kit/targets';

const settings: GenerationSettings = {
  area: 'world', countryCodes: [], customGeoJson: '', customGeoJsonName: '',
  targetMode: 'line', targetCount: 3, minSeparationKm: 500,
  minLineLengthKm: 1000, maxLineLengthKm: 3000,
};
const targets = await generateTargets(settings); // [{ coord, lineEnd }, …], 6 decimals
const replay = await generateTargets(settings, undefined, { rng: mySeededRng, algo: GEN_ALGO_V4 });
```

**Invariant:** the generator's import graph stays free of WASM, and of the geocoder's loaders.
Fair Draw's offline verifier bundles it.

## What the app installs

The package fetches nothing. Its data comes through two injected capabilities (decision D31),
which the app installs in every thread that draws (the main thread, and the rig's and Line
Heat's Workers):

- **`setBoundariesLoader(load)`**: the Natural Earth 10m boundaries (`countries-10m.geojson`, from
  `@tpg-kit/geodata`) as a `GeoJSON.FeatureCollection`. Only `dataset: 'natural-earth'` reads
  them, which is what Fair Draw pins. The site fetches its copy with `?v=COUNTRIES_VERSION`; the
  offline verifier reads the copy baked into its file, and refuses when opened from disk without
  one.
- **`setOsmMaps(maps)`**: the geocoder's maps (`OsmMaps`): the country map and the countries'
  light shapes as indexes (`MapIndex`, which the geocoder's index satisfies), the parsed
  `countries.json`, and the coastline's land checks. Land, water and countries draw from these.

Install them before the first draw. With nothing installed, a draw that needs them rejects, as it
did when the data couldn't be loaded; draws over the world or custom GeoJSON need neither.

## The Natural Earth list's two orders

The order of the Natural Earth list feeds the region pick, so it is part of what an algorithm id
replays. `loadNaturalEarthAreas(order)` gives either one, and `naturalEarthOrder(algo)` says which
a draw uses:

- **`'by-name'`** (the default; `tpg-gen.v1` to `v4`, and draws with no id): sorted by name with
  `localeCompare` under the machine's default locale, as those contracts were drawn. It follows
  the machine's collation (cs, lt and others order the names differently: `@tpg-kit/fairdraw`'s
  README, Known limits) and geo's country name table.
- **`'file'`** (`tpg-gen.v5` and later): `countries-10m.geojson`'s own feature order, which a
  contract's `dataset.countriesVersion` pins byte for byte. No sort, no collation, no name table:
  the same on every machine.

The file is loaded once; the two orders share its areas and are cached apart, so one process can
draw v4 and v5 contracts side by side. Off Natural Earth, v5 draws exactly what v4 draws.
