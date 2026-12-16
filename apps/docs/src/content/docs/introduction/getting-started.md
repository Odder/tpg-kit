---
title: Getting started
description: Install a package from npm, and run a first example.
---

## Install a package

Pick the ones you need from npm. They bring the packages they use with them:

```bash
npm install @tpg-kit/geo
```

These are on npm so far:

| Package | What it's for |
| --- | --- |
| `@tpg-kit/scoring` | Scores a host's game |
| `@tpg-kit/import` | Reads CSVs, Excel and Discord pastes into submissions |
| `@tpg-kit/targets` | Draws random targets |
| `@tpg-kit/geo` | Distances, midpoints and coordinate parsing |
| `@tpg-kit/geocoder` | Finds the country a point is in, with boundary data you host yourself |
| `@tpg-kit/tracker` | Indexes every player's submissions from the community's tracker maps |
| `@tpg-kit/base` | The small shared pieces the others build on |

They're ES modules with their types included, and they work in Node, in a browser and with any bundler. They're at 0.x,
so a new minor version can change how something works. Each package's changelog is in its folder
[in the repo](https://github.com/Odder/tpg-kit/tree/main/packages).

## A first example

Say a player pasted their submission into Discord, and you want to know how far it is from the round's target. Save
this as `first.mjs`:

```ts
import { formatDistance, getDistance, parseCoordinate } from '@tpg-kit/geo';

// the round's target, and a submission as a player pasted it
const target = { lat: 55.6761, lng: 12.5683 };
const submission = parseCoordinate('59.3293, 18.0686');

if (submission) {
  console.log(formatDistance(getDistance(submission, target)));
}
```

And run it:

```bash
node first.mjs
```

It prints `522 km`, Stockholm to Copenhagen. `parseCoordinate` reads most of the ways people write a location (map
links and degrees, minutes and seconds too) and gives you `null` when it can't, `getDistance` measures in kilometres,
and `formatDistance` writes it the way the site does.

## The other packages

The rest of the [reference](/reference/) isn't on npm yet, and some of the guides use a package from it. I put one there
when someone needs it, so if that's you, [open an issue](https://github.com/Odder/tpg-kit/issues). Until then you can
link it from a clone of the repo, with Node 26 or newer and pnpm 10:

```bash
git clone https://github.com/Odder/tpg-kit.git
cd tpg-kit
pnpm install
```

Then, in your own project next to the clone:

```bash
pnpm add link:../tpg-kit/packages/geo-wasm
```

A linked package is TypeScript, as it is in the repo, so run your code with something that reads TypeScript, like
[tsx](https://tsx.is).

## Where next

- The [guides](/guides/load-datasets/) go further: datasets, coordinates in every format, midpoints and scoring.
- The [reference](/reference/) has every package's API.
- The [architecture](/introduction/architecture/) page shows how the packages fit together.
