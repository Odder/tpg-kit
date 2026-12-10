---
title: Welcome
description: Who TPG Kit is for, what's in it, and what isn't.
---

TPG Kit is the toolkit behind my site, [Cellery's TPG Tools](https://tpg.odder.dev). The sums the site does, from the
distance between two submissions to a whole season's leaderboard, happen in these packages, and the site mostly puts
them on screen. I've split them out so you can use them too.

## Who it's for

Anyone building something for TPG: a host who wants their own scoring, someone writing a bot for their community's
server, or a player who's curious about the maths behind a round. You'll need to be comfortable with a bit of
TypeScript, but not with geometry: that's what the packages are for.

## What's in the box

The packages in the repo's `packages/` folder, each with its own job. A few to start with:

- `@tpg-kit/geo`: distances, midpoints and coordinate parsing.
- `@tpg-kit/import`: reads CSVs, Excel and Discord pastes into submissions.
- `@tpg-kit/scoring`: scores a host's game, round by round.
- `@tpg-kit/targets`: draws random targets over the world, its land or its countries.
- `@tpg-kit/tracker`: every player's submissions from the community's tracker maps, in one index.

Most of them are plain TypeScript with no UI framework and no DOM, so they run anywhere: a browser, a Worker or Node.
A few are adapters for one platform, like the browser's storage or a MapLibre map. The
[architecture](/introduction/architecture/) page has the whole map, and the [reference](/reference/) has every one's
API.

## What isn't

The site's tools and its UI (the components, the map, the app shell) live in the same repo, but they aren't in these
docs. They're built for the site, and I'm not publishing them yet. The same goes for the site itself and its backend.

Ready? [Getting started](/introduction/getting-started/) has a first example.
