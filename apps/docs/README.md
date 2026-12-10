# docs

The toolkit's docs site, live at `https://tpg-kit.odder.dev` ([D82](../../docs/decisions.md)): the guides, the
architecture and the API reference of every package in `packages/`, on [Starlight](https://starlight.astro.build). It's
for people who use the packages. How the repo itself works, and why, stays in [docs/](../../docs/README.md).

```bash
pnpm dev:docs              # the dev server, at http://localhost:4121 (or $PORT; it stops if the port is taken)
pnpm build:docs            # the site, into apps/docs/dist/ (pnpm build builds it too)
pnpm --filter docs preview # serves that build
pnpm deploy:docs --dry-run # every step of a deploy but the upload and the requests (CLAUDE.md, "Deploying")
```

With the colon: `pnpm docs` is npm's own command, which pnpm hands to npm, and it opens the root package's npm page in
a browser.

## What's written, and what's built

- **The pages** are in `src/content/docs/`: the landing page (`index.mdx`), the introduction, and the guides. They're
  Markdown (MDX where a page uses a component), in my voice: "I", plain and short.
- **The API reference** is built, never written or committed. At every build (and when the dev server starts),
  `src/reference.mjs` empties `src/content/docs/reference/` (gitignored) and runs TypeDoc once per package, over every
  TypeScript entry point in its `exports` (not CSS, not `./data/*`). `src/typedoc-names.mjs` names each entry point by
  its import path, at an address that reads the same: `@tpg-kit/browser/storage` is `/reference/browser/storage/`. A
  package with no TypeScript API (`@tpg-kit/geodata`, which is data) gets a page saying so, and the reference gets a
  front page listing every package and entry point. `src/reference-navigation.ts` tidies the reference's sidebar.
- **The architecture page's map** (`src/components/PackageMap.astro`) is drawn at every build from each package's
  `package.json` (`src/packages.mjs`): its description, the packages it uses, and its depth.

Only `src/packages.mjs` knows where the packages are: `packages/`, found from its own place in the repo.

`pnpm check:links` checks the links in the `.md` pages, not the `.mdx` ones (the landing page, the architecture page)
or the generated package map.

## TypeScript

TypeDoc needs TypeScript's JavaScript API, which TypeScript 7 doesn't have, so it runs on TypeScript 6 (the catalog's
`typescript-api`). The root's `.pnpmfile.cjs` says how and why.

`pnpm typecheck` checks this app's own code with the repo's TypeScript: `astro.config.mjs`, `src/**/*.ts` and
`src/**/*.mjs`. It doesn't check the `.astro` components or the MDX pages: that takes Astro's own checker, which runs on
TypeScript 6. Biome formats the components' frontmatter, but neither lints them nor touches the Markdown and CSS
(`biome.jsonc` says why).

## Telemetry

Astro sends anonymous usage data by default, and its dev server asks npm whether there's a newer Astro.
`astro.config.mjs` turns both off for every run, and the dev toolbar too.
