# gallery

The component gallery's own site: [`tools/gallery`](../../tools/gallery/README.md) in `ShellApp`, always
on the mock backend (D40), with the real tokens, Tailwind, base styles, MapLibre's CSS and the map's
overrides, and a whole platform. It's never deployed. It's a second site beside Cellery on purpose: the
shell's entries need the site's backend to be the mock, its nav is its own, and the mock stays out of
Cellery's deploy.

```bash
pnpm --filter gallery dev       # dev server on $PORT (Orchestrator sets it; 4116 without it)
pnpm --filter gallery build     # a build into dist/ (ci:local builds it; nothing deploys it)
pnpm --filter gallery preview   # serve the last build
```

Orchestrator runs the dev server as `tpg-kit-gallery` (`http://tpg-kit-gallery.localhost`; scripts use
`http://localhost:<port>`). Its own origin, so its storage is separate from Cellery's. The browser run,
`tools/gallery/scripts/shoot.mjs`, takes that URL.

## The site (`src/site.config.ts`)

- `home: '/gallery'`, `backend: { kind: 'mock' }`, the mock's servers (`MOCK_SERVERS`), `dev` from Vite.
- `nav` and the demo tools: ui/shell's gallery's demo sections and placeholder pages (`DEMO_NAV`,
  `DEMO_TOOLS` from `@tpg-kit/shell/gallery`), which its Nav and UserChip entries show, and so does
  the nav on the gallery's own pages.
- `platform`: the map data (`dataUrl`, `<origin>/data/`), the geocoder's Worker (`src/geocoder.worker.ts`,
  D37), the WASM accelerator (`@tpg-kit/geo-wasm`; its thread pool defaults to
  `navigator.hardwareConcurrency || 4`) and the Twemoji folder. It's the reference for
  Cellery's.

## The styles

- `index.html`: the site's Google Fonts (Inter, JetBrains Mono, Big Shoulders Display).
- `src/main.css`, all `@import`s, which Vite inlines in order into one stylesheet before PostCSS runs:
  `@tpg-kit/tokens/tokens.css`, Tailwind's base, components and utilities, `@tpg-kit/shell/base.css`
  (it `@apply`s the preset's classes and adds three utilities, so it needs Tailwind in the same
  stylesheet), `maplibre-gl/dist/maplibre-gl.css`, then `@tpg-kit/map/map.css` (D46).
- `tailwind.config.ts`: the tokens' preset (D38). The rest is in `main.css`, where Tailwind 4 reads it: the
  sources (`@source`: this app, `tools/gallery/src` and the four ui packages'), and the classes the nav
  builds at run time for every accent (`@source inline`, the line `navSourceInline` writes,
  `@tpg-kit/shell/tailwind`), so nothing loads the site's nav. `@tpg-kit/tokens/tailwind3.css` keeps the
  Tailwind 3 look the components were written for. `postcss.config.js`: Tailwind.

## Vite (`vite.config.ts`)

As Cellery's: `PORT` with `strictPort`, the cross-origin isolation headers (the WASM threads' shared
memory), `fs.allow` the repo's root, ES-module Workers (D35), the Delusional packages kept out of
pre-bundling, one copy of Solid and the router. `vite/geodata.ts` serves `@tpg-kit/geodata`'s `data/` at
`/data/` on the dev and preview servers; the build doesn't copy the folder (51 MB), since nothing
deploys it.

## Tests

`src/site.test.ts` (`vitest.config.ts`: jsdom and Solid's browser build): the site passes the shell's
registry, it's on the mock with its platform, and its stylesheet names its nav's colours.
