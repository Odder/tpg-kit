# @tpg-kit/game-state

The TPG Game-State Standard: one YAML or JSON document per game, with its rounds, targets,
participants and submitted photos. A core package: it runs anywhere, with no DOM and no Node
([architecture.md § Package conventions](../../docs/architecture.md#package-conventions)).

- **The spec** (`spec/SPEC.md`), with five small example games (`spec/files/`). Their names and
  places are made up.
- **Parsing** (`src/parse.ts`): `parseGameDocuments(text)` reads one or more documents, checks
  them against the spec, and never throws. Problems come back as `errors` (the document can't be
  read) and `warnings` (it's still drawn). The standard's `{ lat, lon }` becomes the kit's
  `Coordinate` (`{ lat, lng }`).
- **Drawing a game** (`src/derive.ts`): participant colours, a round's markers, the distance to
  the nearest target (a point, a line or an area), a round's leaderboard, bounds, and the targets
  as GeoJSON.
- **Bundled examples** (`src/examples.ts`): `EXAMPLES`, condensed from the example files, so a
  viewer has something to show without a file.

Entry point: `.` (`src/index.ts`).

```ts
import { colorMap, parseGameDocuments, roundLeaderboard } from '@tpg-kit/game-state';

const { games, errors, warnings } = parseGameDocuments(yamlText);
const game = games[0];
const names = new Map(game.participants.map((p) => [p.id, p.name]));
const rows = roundLeaderboard(game.rounds[0], colorMap(game), names);
```
