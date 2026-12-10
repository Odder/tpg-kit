---
title: Getting started
description: Use the packages from a clone of the repo, and run a first example.
---

## Not on npm yet

The packages aren't on npm yet. When they are, each one will be `@tpg-kit/<name>` (`@tpg-kit/geo`, `@tpg-kit/scoring`
and so on), and they'll go out one at a time, each starting at 0.1.0. Until then, you can use them straight from a clone
of the repo.

## Clone the repo

You'll need Node 26 or newer, and pnpm 10.

```bash
git clone https://github.com/Odder/tpg-kit.git
cd tpg-kit
pnpm install
```

## Link a package into your project

In your own project, next to the clone, link the package you want. For this example, that's `@tpg-kit/geo`:

```bash
pnpm add link:../tpg-kit/packages/geo
```

The packages are TypeScript, as they are in the repo (there's no build step yet), so run your code with something that
reads TypeScript. For a script, [tsx](https://tsx.is) does it with no setup.

## A first example

Say a player pasted their submission into Discord, and you want to know how far it is from the round's target. Save
this as `first.ts`:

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
pnpm dlx tsx first.ts
```

It prints `522 km`, Stockholm to Copenhagen. `parseCoordinate` reads most of the ways people write a location (map
links and degrees, minutes and seconds too) and gives you `null` when it can't, `getDistance` measures in kilometres,
and `formatDistance` writes it the way the site does.

## Where next

- The [guides](/guides/load-datasets/) go further: datasets, coordinates in every format, midpoints and scoring.
- The [reference](/reference/) has every package's API.
- The [architecture](/introduction/architecture/) page shows how the packages fit together.
