# @tpg-kit/links

The shareable link format: targets, a polygon filter, an overlay, the map view, style, projection
and layers, players with their points, and players by name, in a URL's query string. Also where a
generated "open this in the tool" link points, and two small URL helpers. A core package: it runs
anywhere, with no DOM and no Node
([architecture.md § Package conventions](../../docs/architecture.md#package-conventions)).

Published links depend on this format, and people follow old links for years. Every published
link decodes to the same state it always did, and every state encodes to the same string:
`src/links.golden.test.ts` pins both against a recording.

- **The format** (`src/url-state.ts`). `encodeURLState(state)` and `decodeURLState(search)`, with
  `hasURLState`. Targets (`t=`) are packed in a 76-character URL-safe alphabet, 9 characters a
  point, with a lattice encoding for clustered points when it's shorter. `t=P:lat,lng;…`,
  `t=L:…` and `t=C:…` (plain decimals) are read too. Players with their points (`pl=`) and
  players by name (`pn=`) are base64url JSON; `sc=c|m` is the scoring mode. Helpers turn the
  target type into a `TargetMode` and back, targets into import entries, and a My Maps id into
  its URL.
- **Generated links** (`src/tool-link.ts`, `src/deeplink.ts`). `toolPath(state, shape, options)`
  says which page a generated link opens: the classic Closest or Midpoint page, single or multi
  (the default), or `/analysis/proximity` with the scoring mode when `options.analysisLinks` is
  on. The round links for the Games pages (`roundTargetLink`, `roundFieldLink`, `rosterLink`,
  `playerDatasetLink`) take the same options.
- **URL helpers** (`src/url-utils.ts`). `isUrl` and `isImageUrl`, for free-text fields that may
  hold a link or an image.
- **A link's sections** (`src/url-sections.ts`). `describeURLState(state, formatDistance)`
  lists what a link carries as sections a person can tick (targets, players, the map, the
  overlays, the layers), and `pickURLState(state, ticked)` keeps the ticked ones. ImportModal
  shows them.

Entry point: `.` (`src/index.ts`).

```ts
import { decodeURLState, encodeURLState, toolPath } from '@tpg-kit/links';

const state = { targets: { type: 'p' as const, entries: [[48.8584, 2.2945]] }, scoring: 'closest' as const };
const search = encodeURLState(state); // '?t=p:…&sc=c'
decodeURLState(search); // the same targets (to 1e-6 degrees) and scoring
toolPath(state, 'single'); // '/closest/single?t=p:…' (the classic page says the mode)
toolPath(state, 'single', { analysisLinks: true }); // '/analysis/proximity?t=p:…&sc=c'
```

## What the app passes

`analysisLinks` is the app's feature flag of that name. Off (the default, and the flag's shipped
default) generated links open the classic pages; on, they open Analysis. The shell keeps the
reactive choke point: it reads the flag and passes it in.

## Known limits

None known. A lattice link that made `decodeURLState` loop forever is fixed; `src/lattice.test.ts`
covers it.
