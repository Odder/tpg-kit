# @tpg-kit/tool-star-pinpoint

Star Pinpoint: where a night-sky photo was taken, from its stars.

Its package entry is its manifest, `src/tool.ts` ([D22](../../docs/decisions.md#d22-a-tools-package-entry-is-its-manifest-2026-11-12)):
its route, name and status.

- `star-pinpoint`: `/analysis/stars`, parked (routed, no nav entry). It stores nothing.

## The page and its Worker

`src/StarPinpoint.tsx` and its four files under `src/star-pinpoint/` (`AnswerBar.tsx`, `format.ts`,
`SkyMapLayers.tsx`, `SkyPhotoPane.tsx`).

- **Imports** come from the packages: the sky code from `@tpg-kit/sky`, the photo code from
  `@tpg-kit/pinpoint` and `@tpg-kit/browser/photos`, the map from `@tpg-kit/map`.
- **The star Worker is the tool's own** (D37, D60): `src/sky.worker.ts` hands `@tpg-kit/sky`'s
  `createSkyHandler` the star catalogue (`@tpg-kit/sky/data/stars.bin`, served as a build asset, and its
  star names), the constellation figures and `@tpg-kit/browser/workers`' `decodeLuminance`, and passes
  it every message. The page's `SkyClient` spawns it with `new Worker(new URL('./sky.worker.ts',
  import.meta.url), { type: 'module' })`.
- **Photos decode through the site's decoder** (D41, D60): `openPhoto`'s `decode` is the shell's
  `photoDecoder()`.
- **The tab's title** takes the site's name (`installedSite().name`), as `@tpg-kit/solid`'s
  `usePageTitle` asks.

## Tests

- `star-pinpoint.equivalence.test.tsx`: the page against its golden,
  `src/__fixtures__/star-pinpoint-goldens.json`, without a plate solve. `star-pinpoint.cases.test-utils.tsx`
  has the cases: empty, a dated night photo with too few stars (the time, lens with a re-match,
  atmosphere, layers, verticals and sea-horizon tools, held level), an undated photo whose time is
  typed, and an analysis that fails. The star Worker there is the cases' fake: it logs every message
  the page's client posts and answers an analysis by script. The map is a probe over ui/map's
  recording MapLibre fake (`map-probe.test-utils.tsx`).
- `star-pinpoint.solved.test.tsx`: the page once the sky is recognised, where the golden's cases stop.
  The cases' Worker answers an analysis with a plate and each fix with a made-up result: the answer
  and its rows, the map framed once a photo, the hand tilt's panel coming and going, a line answer
  turning into a place, a vertical drawn over three pointer events (and one let go of after Escape,
  which adds nothing), and another photo opened over a solved one. A fix can be held back (the cases'
  Worker takes a promise as an answer): the last photo's fix that answers after another photo is open
  is dropped, and "working out where you were" goes with the photo it was for. Its made-up answers
  and the steps to one are in `star-pinpoint.solved.test-utils.ts`.
- `attribution.test.tsx`: a sky that solves twice, with Solid's attribution engine on (the file switches
  it on itself: [tooling/vitest](../../tooling/vitest/README.md#solids-diagnostics-in-a-test-run)), and no
  Solid diagnostic. It looks at the answer bar's chips too ("Each clue on its own"): every fix brings
  new objects for the same clues, and a chip is kept by its clue, so the second fix leaves the chips
  the elements they were.
- `sky-worker.equivalence.test.ts`: the Worker's message round trip against its golden,
  `src/__fixtures__/sky-worker-goldens.json`. `src/sky.worker.ts`, loaded fresh as a Worker loads it,
  gets the messages of four of `@tpg-kit/browser`'s star-worker stories over their synthetic skies (a
  sky that solves and its fixes, skies that can't, the catalogue failing then loading, messages before
  an analysis), and must give the recorded replies and transcript, by its digest. It runs in node, a Worker's world without a
  window, so this package's setup file (`src/setup.test-utils.ts`) adds the jsdom additions only where
  there's a window. It takes about half a minute: it solves the sky three times.
- `photo-decoder.test.tsx`: a HEIC goes through the site's decoder and its JPEG to the star Worker;
  without one, the page says it couldn't decode it.

`apps/cellery`'s `src/site.test.ts` checks the manifest against recorded lists: its routes and
redirects, route names, nav, flags and Storage tab rules.
