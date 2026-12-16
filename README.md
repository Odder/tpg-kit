# tpg-kit

tpg-kit is a toolkit for TPG community sites. It has the engines (distances, scoring, imports,
target generation, Pinpoint and more) as plain TypeScript packages, Solid components on top of
them, and the tools people use, like Proximity, the Tracker and the Host tool.

*Cellery's TPG Tools* is the site built from it. Its code is in `apps/cellery`, and it's live at
[tpg.odder.dev](https://tpg.odder.dev). The packages have a docs site of their own, `apps/docs`, at
[tpg-kit.odder.dev](https://tpg-kit.odder.dev).

## Get started

You need [Node](https://nodejs.org) 26 or newer and [pnpm](https://pnpm.io/installation) 10. Then,
in the repo's folder:

```bash
pnpm install   # the dependencies (again after a pull that changes them)
pnpm dev       # the site, at http://localhost:4114
pnpm dev:docs  # the packages' docs site, at http://localhost:4121
pnpm test      # every test, about 5 minutes
```

`pnpm install` may warn that it ignored build scripts for `sharp` and `workerd`. That's fine: the
site and the tests run without them.

`pnpm dev` runs the site on a mock backend, a made-up world with its own players, Discord servers,
boards and CSVs. You don't need the real backend, a Discord app or any keys, and nothing you do
there reaches the live site. To sign in, click **Sign in** and pick one of its accounts (a page that
asks you to sign in first calls it **Use mock login**).

If port 4114 is taken, `pnpm dev` stops and says so (and `pnpm dev:docs` does the same for 4121). Pick another one with `PORT=4321 pnpm dev`
(in PowerShell, `$env:PORT = '4321'; pnpm dev`).

To test one package, use its name: `pnpm --filter @tpg-kit/geo test` takes about 20 seconds.

## Find your way around

| Folder | What's in it |
|---|---|
| `packages/` | The engines: plain TypeScript with no framework and no DOM, so they run anywhere (`geo`, `scoring`, `import`, `targets`, `pinpoint`, …). Also a few adapters (the browser, MapLibre, the backend's client) and `tokens`, the colours and spacing |
| `ui/` | The Solid side: Solid helpers (`solid`), building blocks (`ui`), the map (`map`), TPG components (`widgets`), and the `shell`, which turns a list of tools into a site |
| `tools/` | One folder per tool (Proximity, Pinpoint, Tracker, Host, …): its pages, and its manifest in `src/tool.ts`, which gives its routes and its place in the nav |
| `apps/` | What runs: `cellery` (the site), `worker` (its backend, a Cloudflare Worker), `verify` (the offline Fair Draw checker), `gallery` (every component in every state, for UI work) and `docs` (the packages' docs site: guides, and an API reference built from the code) |
| `tooling/` | The checks behind `pnpm ci:local`, the deploy and release scripts, and the shared TypeScript and test setup |
| `docs/` | How it all fits together, and why: the docs for working on the repo |

Where to start reading:

- **The site:** `apps/cellery/src/site.config.ts` (its name, nav and backend), `src/tools.ts` beside
  it (which tools, in nav order) and [apps/cellery/README.md](apps/cellery/README.md).
- **A tool:** its folder in `tools/`. Read its README first, then `src/tool.ts`.
- **An engine:** its folder in `packages/`. Read its README first, then `src/index.ts`.

Every package, tool and app has its own README. Code only uses what's below it: `apps/` can use
`tools/`, tools can use `ui/`, and `ui/` can use `packages/`, never the other way round.

## Before you push

```bash
pnpm ci:local
```

It's the full gate: an install from the lockfile, formatting and lint, type checks, every test, the layer rules, the
package conventions, the docs' links, a privacy check and the build. Give it about 9 minutes. GitHub only runs the
quick checks (a few minutes), so this one is yours to run. If formatting or lint fails,
`pnpm exec biome format --write .` and `pnpm exec biome lint --write .` fix most of it.

## Deploying

One command does it all: `pnpm deploy:preview` (from any branch) or `pnpm deploy:production` (on
`main`, everything committed) checks, builds, deploys the site and its Worker, checks they answer,
and prints how to roll back. It needs the site's maps key and Cloudflare account;
`pnpm deploy:preview --dry-run` walks every step and deploys nothing (it still needs the key). The docs site goes out
on its own with `pnpm deploy:docs` (on `main`, everything committed; `--dry-run` too). The details are in
[CLAUDE.md](CLAUDE.md#deploying) and [apps/worker/README.md](apps/worker/README.md#after-the-cut-over-2026-11-27-how-production-runs-now).

## Releasing packages

Change a package and commit as usual; `pnpm changeset` is optional, for a changelog line in your words or a bigger bump.
`pnpm release` shows the plan (which packages move, from what to what, and why) and writes nothing. `pnpm release --go`
(on `main`, everything committed) bumps the packages that changed since their last release (and the ones that depend on
them when the new version leaves their `^` range: a minor before 1.0, a major after), writes their changelogs, commits
and tags each release. It pushes and publishes nothing: `pnpm release:publish` puts the released versions on npm
(`--dry-run` shows which). Only the public packages are released, the ones without `"private": true`.

## More

- [docs/README.md](docs/README.md): the docs' front page, with the goals and what each doc holds
- [docs/architecture.md](docs/architecture.md): the layers and their rules, the package conventions,
  and how tools and sites plug together
- [docs/decisions.md](docs/decisions.md): the decisions made so far, each with its reason
- [CLAUDE.md](CLAUDE.md): the working rules, written for AI agents but true for everyone

## Contributing

Ideas, bug reports and pull requests are welcome: [CONTRIBUTING.md](CONTRIBUTING.md) says how. Please be kind
([CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)), and report security problems privately ([SECURITY.md](SECURITY.md)).

## Licence

[MIT](LICENSE).
