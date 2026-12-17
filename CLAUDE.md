# CLAUDE.md

Guidance for agents working in this repo. How to install, run and test, and the map of the folders,
are in [README.md](README.md).

## What this is

tpg-kit is the toolkit behind TPG community sites: framework-free packages (`@tpg-kit/*`) for the
engines, a Solid UI library on design tokens, and tools that plug into a shell through manifests.
`apps/cellery` is *Cellery's TPG Tools*, the site built from it, live at `https://tpg.odder.dev`, and
`apps/worker` is its backend, the Worker `tpg-csv`. The dev server and the tests run the site on the
mock backend (`@tpg-kit/client/mock`). The docs are in [docs/](docs/README.md); `apps/docs` is the toolkit's docs site
for the packages' users, live at `https://tpg-kit.odder.dev` (D82).

## Deploying

Production is the Pages project `tpg-kit` at `https://tpg.odder.dev` and the Worker `tpg-csv`; the preview is
`tpg-kit-preview` and `tpg-csv-preview`; the docs site is the Pages project `tpg-kit-docs` at `https://tpg-kit.odder.dev`
(all in [tooling/deploy.config.mjs](tooling/deploy.config.mjs)). Deploy only through
these scripts, from this repo's root, with the owner's go-ahead: never a bare `wrangler deploy` or a deploy from another
checkout, because anything deployed under these names replaces what's live. Locally, wrangler signs in with
`pnpm exec wrangler login` in `apps/worker` (once per machine), or reads `CLOUDFLARE_API_TOKEN` and
`CLOUDFLARE_ACCOUNT_ID` from the environment, as CI does.

```bash
pnpm deploy:preview --dry-run     # every step but the deploys and the requests: start here
pnpm deploy:preview               # the preview, from any branch
pnpm deploy:production            # production: on main, with a clean tree
pnpm deploy:docs                  # the docs site (apps/docs): on main, with a clean tree; --dry-run too
pnpm deploy:rollback -- --env production --version <id>   # the Worker back to <id> (no --version: wrangler's pick)
```

With the colon: a bare `pnpm deploy` is pnpm's own command. A deploy, as an agent runs it:
1. `pnpm ci:local` passes on what goes out. For production and the docs, that's `main` with the work merged and the
   tree clean.
2. `pnpm deploy:<preview|production|docs> --dry-run`, and read what it says it would do.
3. With the owner's go-ahead, the same command without `--dry-run`.
4. Report its summary: what went out, and the rollback commands it printed.

`tooling/scripts/deploy.mjs` does, in order:
1. **refuses** production off `main` or with any change (untracked files too), and either one with a stray wrangler
   config or without the maps key: `VITE_GOOGLE_MAPS_KEY`, or else the file `TPG_MAPS_KEY_FILE` names (default
   `~/tpg-kit-parity/maps-key.txt`, outside the repo). The key goes to the site's build only and is never printed.
   Either one also refuses while git ignores a file in a folder the upload carries whole (`apps/cellery/public`,
   `apps/cellery/functions`, `packages/geodata/data`): an ignored `.env` there would be served;
2. **checks** `check:format`, `check:lint`, its own tests and the Worker guard's (seconds), and `typecheck`. The rest of
   the tests are `ci:local`'s;
3. builds the site (`build:preview` / `build:worker`), notes the live versions, deploys the Worker through its guard
   (quietly), then the site to its Pages project on `main`;
4. **smoke checks** (each tried for about 30 s):
   - the home page answers 200 and loads this build's entry script, so the new deployment is the one served;
   - a route (`/analysis/proximity`: the SPA's fallback) and `/sw.js` (the service worker) answer;
   - the Worker's `/csvs` answers 200;
   - on the preview only, `POST /s` answers 403 `read_only`: the read-only gate is on (D69). Production gets no write;
5. prints what went out, the versions to go back to, and the rollback commands. A failure stops the rest and prints the
   rollback for whatever had gone out.

`pnpm deploy:docs` is the same, for the docs site alone: no Worker, no maps key, no read-only gate. It refuses off
`main`, with any change, with a stray wrangler config, or while git ignores a file in `apps/docs/public` or the pages' folder (the generated reference aside); checks
`check:format`, `check:lint`, its own tests and `typecheck`; builds `apps/docs`; notes the live deployment; deploys it
to `tpg-kit-docs` on `main`; then smoke checks that the home page answers 200 and loads this build's assets (a build that only changed pages can keep the last
one's, so this doesn't prove the new deployment is the one served), that a
reference page (`/reference/geo/`) answers 200, and that an address that isn't a page answers the site's 404 page with a
404; and prints what went out and the rollback.

The site's rollback (and the docs') is Pages' own: the project's Deployments in Cloudflare's dashboard, "Rollback to this
deployment".
`.github/workflows/deploy.yml` deploys only when run by hand (Actions, Deploy, Run workflow: the preview, or production from `main`),
once the repo has a remote and the three secrets its header names. More: [apps/worker/README.md](apps/worker/README.md#after-the-cut-over-2026-11-27-how-production-runs-now).

## Commands

```bash
pnpm install          # pnpm 10 (packageManager), Node >= 26
pnpm dev              # the site's dev server (pnpm --filter cellery dev), on the mock: port 4114, or $PORT
pnpm dev:docs         # the docs site's dev server (pnpm --filter docs dev): port 4121, or $PORT. With the colon:
                      # pnpm hands a bare `pnpm docs` to npm, which opens a package page in a browser
pnpm build:docs       # the docs site's build (apps/docs/dist; pnpm build builds it too), with the API reference
pnpm check:format     # Biome's formatter, check mode; `pnpm exec biome format --write .` fixes
pnpm check:lint       # Biome's linter, any error or warning fails; `pnpm exec biome lint --write .` applies
                      # the safe fixes (review them: a safe fix can still change what code does)
pnpm typecheck        # root config files, then every package's own `typecheck`
pnpm typecheck:private  # `pnpm typecheck` inside the private/ checkout; with no private/ checkout
                      # (a worktree, CI) it prints a line saying it skipped and exits 0
pnpm test:private     # `pnpm test` inside the private/ checkout (its tools' tests); skips the same way
pnpm check:core-types # core packages: each program holds its src/ files; no @types/node or DOM in
                      # runtime programs, no DOM in tests
pnpm test             # vitest, one project per package
pnpm --filter <name> test   # one package's tests, by its package.json name (@tpg-kit/geo, cellery, worker)
TPG_RECORD_GOLDENS=1 pnpm exec vitest run <folder>   # re-record that folder's goldens from the current code (below)
pnpm test:tooling     # node --test suites for tooling/scripts (*.test.mjs), in temp folders
pnpm depcruise        # the layer rules (tooling/depcruise.cjs; layers in tooling/layers.cjs)
pnpm check:packages   # package conventions: name, private, README, typecheck/build, exports
pnpm api              # writes each package's public API report, packages/<name>/api.md (D81), from TypeDoc's model
pnpm check:api        # fails when the code's API differs from a report, with the lines: you changed a package's
                      # API, on purpose or not. Read the diff, run `pnpm api`, commit the api.md with the change
pnpm changeset        # optional: a changeset (.changeset/*.md), a package's bump and changelog line in your words (D81).
                      # A changed package without one gets a patch, with its commits' subjects as its changelog
pnpm release          # the release plan for the public packages (D85): which move, from what to what, and why. Writes nothing
pnpm release --go     # the release (the owner's to run), on main with a clean tree: versions, changelogs, engine.ts's
                      # version, a commit and a tag per package. Pushes and publishes nothing
pnpm release:publish  # puts on npm every released version that isn't there yet: the owner's to run, and it can't be taken
                      # back. Run it again after a failure and it carries on. --dry-run stops at the list of what would
                      # go out. A package's first publish is by hand; then GitHub's does it (release.yml, run by hand)
pnpm check:publish    # builds and packs the public packages, installs them in an empty project, and runs, type-checks and
                      # bundles the scoring guide's example there (about 15 s)
pnpm check:docs       # type-checks the docs site's TypeScript examples against the packages (D82), naming page and
                      # line: a guide that stops compiling is fixed in the same change
pnpm check:links      # relative links and #anchors in every tracked *.md, and private/**/*.md
pnpm check:privacy    # long (Discord-length) ids and home folder paths (C:\Users\…, /home/…) in every git
                      # object and ref name, not names (D77), so it runs in any clone (allowlist:
                      # tooling/privacy-allowlist.json; D18's ids in numbersInPaths, placeholders in homeFolders)
pnpm check:privacy --range main..task/T-NNN   # only what a branch adds (what an audit runs),
                      # against the base's allowlist; --accept-allowlist-change after D18 sign-off
pnpm build            # every package's `build` script (check:packages makes sure each app has one)
pnpm ci:local         # THE gate (GitHub runs only its quick steps, .github/workflows/ci.yml): run it before every push.
                      # frozen install, check:format, check:lint, typecheck, typecheck:private, test:private,
                      # check:core-types, test, test:tooling, depcruise, check:packages, check:api, check:docs,
                      # check:publish, check:links, check:privacy, build
```

**Biome** formats and lints the JS and TS. `biome.jsonc` says why for every path it leaves alone and every rule
that's off, and a change there gives its reason the same way. New code that breaks a rule on purpose says why
beside the line, in a `// biome-ignore <rule>: <reason>`.

**Goldens** (`__fixtures__/*.json`) hold what the code did on a fixed set of cases, and their tests compare. When
behaviour changes on purpose, re-record them in the same change with `TPG_RECORD_GOLDENS=1 pnpm exec vitest run <folder>`
(or `TPG_RECORD_GOLDENS=1 pnpm test` for all of them), run `pnpm test` again, and review the goldens' diff like code: every case that moved is one the change meant to move.
Re-recording to make a failing test pass, without that review, deletes a test.
[tooling/vitest/README.md](tooling/vitest/README.md#re-recording-the-json-goldens) has the rest: one folder at a time,
PowerShell, and what a whole recording changes today.

## Layers (details: [docs/architecture.md](docs/architecture.md#layers-and-dependency-rules))

Dependencies only point down: `packages/` (core, then the adapters `maplibre`, `client`,
`browser`, `geo-gpu`, `geo-wasm`; `tokens` imports nothing) → `ui/` (solid → ui → map → widgets → shell) →
`tools/` → `apps/`.

- Core packages: no `solid-js`, no `maplibre-gl`, no DOM, no adapters, no Node built-ins in
  `src/` (tests may use Node: `tsconfig.test.json`), nothing from `ui/`, `tools/`, `apps/`.
- Adapters: their platform (MapLibre, fetch, IndexedDB, Worker, WebGPU), but no Solid and no
  `ui/`, `tools/`, `apps/`.
- `ui/` never imports `tools/` or `apps/`. A tool never imports another tool (move shared code
  down a layer; link with `link()`).
- No cycles anywhere.
- Enforced by the tsconfig base per layer (`tooling/tsconfig`: `core.json` has no DOM, only
  `universal.d.ts`), by `pnpm check:core-types`, by `pnpm depcruise` (one layer list in
  `tooling/layers.cjs`), and by pnpm's strict dependencies.

## Package conventions (details: [architecture.md § Package conventions](docs/architecture.md#package-conventions))

- Named `@tpg-kit/<folder>` (tools: `@tpg-kit/tool-<id>`), `"private": true` but for the public ones (below), versions from the
  pnpm catalog (`"catalog:"`), workspace deps as `workspace:^`, never `workspace:*` (D83: with `*`, a
  release bumps every package that depends on the one released).
- `exports["."]` points at `./src/index.ts` (a tool: `./src/tool.ts`, its manifest, D22):
  consumed as source, no build step in the workspace.
- A package in `packages/` is public, so released and published to npm, when it has no `"private": true` (D85). To make one
  public, drop that line: `pnpm check:packages` then names the fields it needs, and `pnpm check:publish` tries it. What
  npm gets is `dist/`, built only then (`publishConfig.exports`); a public package depends only on public ones.
- Entry points: `.` (universal), `./browser` (adapters only), `./worker`, `./data/*`.
- Settings and I/O come in as options. No module-level config, hard-coded URLs or `localStorage`.
  Changing state is exposed as a `Readable`. The app creates Workers, packages never do.
- Tests sit beside the code as `*.test.ts`; core packages test in vitest's `node` environment.
- Every package has a README.

## Host data (details: [tools/host/README.md § The store](tools/host/README.md#the-store))

The Host tool keeps its competitions in the host database (`@tpg-kit/host-db`), and changes them only through
`tools/host`'s `src/stores/host.ts`, the host's vocabulary on it:
- every change is an edit addressed by id, applied to the newest record in one transaction;
- decisions (lock, start the next round, delete, restore, create, import, duplicate) are commands;
- a tab owns only what's on screen (`?ctx=`);
- an edit whose target is gone is dropped with a notice, never silently.

An export or a hash that must agree with the backup is built from committed records, never from the view
([packages/host-db/README.md § Rules for callers](packages/host-db/README.md#rules-for-callers)).

## Privacy

- `private/` is a separate, gitignored repo. **Public code never imports `private/`.**
- No player data in fixtures: no real Discord ids, names or attachment links. Use fake ids
  (`100000000000000001`), `https://example.invalid/…` links and names like `player-a`.
- No git remotes and no pushing (D17).

## Style

- Solid is Solid 2, and it isn't Solid 1 with new names: [docs/solid.md](docs/solid.md) is how this repo writes it
  (a write shows at the next flush, effects are `(compute, apply)`, loading is a `<Loading>` boundary). Read it, and
  Solid's own cheatsheet (`ui/solid/node_modules/solid-js/CHEATSHEET.md`), before writing a component.
- LF line endings everywhere (`.gitattributes`). Python on Windows writes CRLF in text mode:
  open files with `newline='\n'`.
- Commits: gitmoji style (`:sparkles: …`), with no co-author or "generated with" lines (D84). This repo's git
  config sets the author: leave it.
- Numbers are written one way for everyone, `12,345.6`: `toLocaleString('en-US')`, never the browser's default
  (`pnpm test:tooling` fails on one). A distance goes through `formatDistance`, with no unit written by hand (D87).
- TPG terms in UI and new code: "submissions", never "guesses"; the round's location is the
  "target", never the "answer".
- User-facing copy is personal and conversational ("I", not "we"), never corporate or legalese.
