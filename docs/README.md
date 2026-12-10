# tpg-kit docs

tpg-kit is an open toolkit for TPG community sites, **`@tpg-kit/*`**, and *Cellery's TPG Tools* is
one site built from it:

- **Packages** hold the maths, the formats and the engines (geo, import, scoring, target
  generation, Pinpoint and the rest). They're plain TypeScript and run without a framework or a
  DOM: in Node, in a Discord bot, in a worker, or in a React app.
- **A Solid component library** sits on **framework-free design tokens**. The logic is kept
  *headless*, so the components stay thin.
- **Tools** plug into a **shell** through a manifest. The shell builds the routes, the nav, the
  auth gates and the flags from those manifests.
- **Cellery's TPG Tools is one implementation**: a site config, a list of tools and a deploy, and
  nothing else.
- **A private checkout at `private/`** holds tools that aren't public yet. Promoting one means
  moving its folder.

```
apps/cellery  (site.config + deploy)            "Cellery's TPG Tools": one implementation
     │
tools/*   proximity · pinpoint · tracker · csv · games · boards · host · …
     │                                           private/tools/* plug in at this level
ui/       shell · widgets · map · ui · solid    Solid
     │
packages/ geo · import · scoring · targets · board · host-db · pinpoint · sky · …
          maplibre · client · browser           adapters: platform-bound, no framework
          tokens                                design tokens: CSS variables + Tailwind preset
```

Dependencies only point down. Nothing in `packages/` knows that Solid, a router or a domain
name exists.

To install it, run the site and find your way around the folders, start with the repo's
[README](../README.md). This page is the map of the docs.

## The docs

| File | What it holds |
|---|---|
| [../CLAUDE.md](../CLAUDE.md) | The working rules: deploying, the commands, the layers, the package conventions, host data, privacy and style |
| [architecture.md](architecture.md) | Layers, dependency rules and how they're enforced, package conventions, the tool and site contracts, the `private/` workflow, publishing |
| [solid.md](solid.md) | How the ui packages, the tools and the apps write Solid 2: writes and flushes, effects, lifecycles, async and loading, stores, the router |
| [decisions.md](decisions.md) | The decisions made, each with its reason |
| [design/host-sync.md](design/host-sync.md), [design/host-sync-report.md](design/host-sync-report.md) | Design notes: why the host database works the way it does |

Each package and tool has its own README.

## Goals

1. **Every engine is a package** that runs without a framework or a DOM.
2. **The site is put together from tools.** `apps/cellery` holds only the entry point, the site
   config, the service worker and deploy glue. It has no tool code and no component code.
3. **Forking is easy, at three levels:**
   - use the packages in anything;
   - start a new site from the template;
   - fork the site and change one config file.
4. **Private experiments live beside public code.** Promoting one is moving a folder; the
   imports don't change.
5. **Everything is safe to publish:** no player data, no private tools in the tree, clear
   licences.

## Non-goals

- **Framework-agnostic components** (web components). Forks in other frameworks reuse the tokens,
  the core packages and the headless logic, and write their own thin components.
- **Publishing every package to npm on day one.** Packages stay `private: true` until something
  outside the repo wants them ([D10](decisions.md)).

## Three ways to build your own

1. **Use the packages.** `npm i @tpg-kit/geo @tpg-kit/import` in a bot, a script or another
   framework. This needs the package published.
2. **Start from the template** (not built yet). `apps/template` will be the shell, the UI kit, one
   example tool and the mock backend, with no Worker or Discord app needed. It's meant to be
   published as a GitHub template repo, so it needs the UI packages on npm.
3. **Fork the site.** Copy the repo, edit `apps/cellery/src/site.config.ts` (name, origin, backend,
   servers) and `src/tools.ts` beside it (which tools appear in the nav), and deploy. This doesn't need npm at all.
