# verify

The offline Fair Draw verifier: one self-contained `verify.html` that checks a draw with no site and
no network but drand's, given its contract (and, for a boundaries draw, its dataset) inside the file.
The site's `/verify` page (`tools/verify`) fills the file's two placeholders and hands it out: a
published proof keeps verifying from a file saved before the draw.

```bash
pnpm --filter verify build           # dist/verify.html, for no site (no Worker)
pnpm --filter verify test            # the equivalence, build, outline, loader, paste and clock tests
pnpm --filter verify check:offline   # the browser check (below), outside ci:local
```

Cellery builds it for itself (`apps/cellery/vite/offline-verifier.ts`): on the dev server at
`/verify.html`, built on the first request once per dev session; in a build, `verify.html` beside
the site's files, after the service worker's precache list (which doesn't name it).

## What's in `src/`

- `verify.html`: its two placeholders,
  `<script id="fairdraw-contract" type="application/json">null</script>` and the same for
  `fairdraw-dataset`, are what every verify page's download fills (tools/verify's injectJson).
- `main.tsx` renders `OfflineVerify` and installs the boundaries loader (`boundaries.ts`) for
  `@tpg-kit/targets` (D31). `main.css` is the tokens, Tailwind (`tailwind.config.ts`: the tokens
  preset; its sources are this app's files and the three Fair Draw widgets), the Tailwind 3 look
  (`@tpg-kit/tokens/tailwind3.css`) and the shell's base styles.
- `OfflineVerify.tsx`: its imports come from the packages (`@tpg-kit/fairdraw`, the
  widgets' ManualBeacon, AirgapBadge and EntropyProgress, `@tpg-kit/geo`'s great circle), the relays
  are asked with the global fetch (`@tpg-kit/fairdraw` takes it as an option), and a `?c=<code>` link
  reads the draw through `stored-draws.ts`. Whatever comes from outside as a contract (the file's
  placeholder, the link's `#contract=`, a stored draw, a paste) is worked out before the page takes
  it (`@tpg-kit/fairdraw`'s `workOutContract`, after the first look at its two fields): what isn't
  one leaves the paste box up with the page's line, "Invalid contract JSON: …" (a stored draw: "Couldn't
  load the draw: …"). The sources are tried in that order, the placeholder first, and one that
  isn't a contract leaves the next its turn.
- `stored-draws.ts`: `@tpg-kit/client`'s Worker read (`GET /fairdraw/:code`), on the Worker the
  build names (`__VERIFY_WORKER__`). Cellery's build
  passes its backend's (the preview's or production's); a mock build, and this app's own, read none:
  such a file says it couldn't load the draw.
- `boundaries.ts`: the boundaries loader: the embedded dataset, else (opened from disk) a refusal
  saying the file lacks it, else
  `./data/countries-10m.geojson?v=<COUNTRIES_VERSION>`, relative to the page.
- `world-outline.ts`, which `@tpg-kit/geodata`'s `scripts/build-world-outline.mjs` makes from the
  Natural Earth file, byte for byte (`world-outline.test.ts` runs it on a copy).
- `osm-sampling-stub.ts`: the build puts it in for targets' OpenStreetMap side, which
  Fair Draw (frozen on Natural Earth) never runs.

The build (`vite.config.ts`): `@solidjs/vite-plugin` and `vite-plugin-singlefile`, CSS in one sheet,
everything inlined. It reads the three widgets' own files rather than `@tpg-kit/widgets`' index
(which reaches the map and its WASM thread pool, whose Worker files Vite would bundle), and
Tailwind's config is named rather than found from the working directory. The base is `./` whatever a
config says: `vite-plugin-singlefile` sets it, so the file's dataset URL is relative.

## Tests

- `offline.equivalence.test.tsx` plays every case of `offline.cases.test-utils.tsx` on `OfflineVerify`
  and compares it with its golden (`__fixtures__/offline-goldens.json`). The proofs are synthetic
  (`offline.proofs.test-utils.ts`): one draw under each generation
  algorithm id (v1 to v5, and one nobody knows), three rounds and a line, a draw still to come, and
  boundaries draws on the real Natural Earth file baked in; opened blank (the paste), downloaded, by
  `?c=` and `#contract=`; with drand up, down, one relay disagreeing, or offline (the rounds by hand).
  Targets keeps the dataset a draw read for the module's life, so only the
  first boundaries case reads one: `boundaries.test.ts` takes the loader's other paths (none in the
  file, from disk or served), and the browser check opens each file afresh. The world outline's 82 KB path is folded to one token
  in the frames, when it is this app's exactly. Three cases are also pinned on their own: two v5
  draws, which verify with the targets `@tpg-kit/fairdraw` draws; and a paste from another round,
  which the file refuses, naming the round the draw needs (D62).
- `build.test.ts` builds the file as a site does, for production (`build.test-utils.ts`: under vitest
  Vite would bundle Solid's development build otherwise): one file, nothing to load (one inline module
  script, one stylesheet, no `src`, `href`, `url()`, `@import` or font), one copy of Solid and none of
  its development checks, the placeholders byte for byte, each once, after the root, and no address
  but drand's, the map links', the given Worker and none other.
- `paste.test.tsx`: a paste with a contract's first fields that isn't one is refused in the paste box,
  with the reason, and the page goes on working (the paste is worked out before it's taken,
  `@tpg-kit/fairdraw`'s `workOutContract`: thrown while the page renders, the same error would stop
  Solid for good). A stored draw that isn't a contract says it couldn't be loaded, the same way. And
  the two that used to be taken as they came, ending in a blank page: a link whose contract is `{}`,
  `5`, `null`, a contract's first fields, no base64 or no JSON, and a baked-in draw that is a
  contract's first fields, `{}`, `5` or no JSON. Each falls to the paste box with the page's line,
  and a real contract pasted next is the draw. A bad placeholder leaves the link and the code their
  turn; a file nobody filled shows no line; a good placeholder wins over a bad link. A paste the page
  takes while a code's draw is on its way is the newer question: what the read answers after it (a
  draw, none, a failure) doesn't land. A paste it refuses asks nothing, and the code's draw lands.
- `live.test.tsx`: the file while it stays open, on vitest's clock. The countdown runs down second by
  second and the file then verifies by itself, once. Going offline while it's open hands over to the
  randomness by hand: nothing is asked when the draw comes, nor when the connection is back. And the
  clock stops with the page: no timer is left once it's gone.
- `attribution.test.tsx` plays the same cases with Solid's attribution engine on (it switches it on
  itself: [tooling/vitest](../../tooling/vitest/README.md#solids-diagnostics-in-a-test-run)), and no
  case may draw a Solid diagnostic. Two things it keeps: the automatic run's effect doesn't follow what
  the run writes (`verifying`, the targets), and the checklist's rows stay as their steps change, which
  one more test checks on the rows themselves.
- `boundaries.test.ts`, `stored-draws.test.ts`, `world-outline.test.ts`.
- `apps/cellery/vite/offline-verifier.test.ts`: each build's Worker, the dev server's `/verify.html`
  (built once; 500 and a retry on a failed build) and the build's copy.

### The browser check

`pnpm --filter verify check:offline` (`offline.browser.test.ts`, its own config: it needs Playwright's
Chromium) builds the file and opens it from disk with every request off the disk blocked:

- offline, blank, with each proof, with its dataset (in its placeholder, or injected before the root
  as a page fills an older file), and with a boundaries draw whose dataset it lacks (refused, saying
  why): it makes no request at all, what it draws is what
  `@tpg-kit/fairdraw` draws, from the rounds pasted by hand, and the map has a dot for every end of
  every target;
- online with the network blocked: it asks the relays for the draw's rounds, and nothing else.

## Known limits

- A file built for no Worker (a mock site's) can't read a `?c=` link's draw. The site's own download
  always bakes the draw in, so only a hand-made link meets this.
- On the dev server the file is built once per session: restart it to see a change to the verifier.
- v1 to v4 draws follow the machine's default collation (`packages/fairdraw`'s README).
