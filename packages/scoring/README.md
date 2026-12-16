# @tpg-kit/scoring

Scores TPG rounds and whole competitions: distances, points formulas, teams, ties, eliminations and standings.

```bash
npm install @tpg-kit/scoring @tpg-kit/import
```

```ts
import { csvToMessages } from '@tpg-kit/import';
import { computeLeaderboard, type ScoringSettings } from '@tpg-kit/scoring';

const submissions = csvToMessages('player,lat,lng\nplayer-a,0,0.01\nplayer-b,0,0.03');
const targets = [{ coord: { lat: 0, lng: 0 } }];
const settings: ScoringSettings = {
  scorer: 'closest',
  dedupe: 'last',
  // up to 100 points, down to none at 10 km
  formula: { terms: [{ id: 'distance', kind: 'distance', enabled: true, maxPoints: 100, zeroKm: 10 }] },
};

const { rows } = computeLeaderboard(submissions?.messages ?? [], targets, settings);
for (const row of rows) console.log(row.rank, row.name, row.points); // 1 player-a 89, then 2 player-b 67
```

The whole API is in [the reference](https://tpg-kit.odder.dev/reference/scoring/). The guide is [Scoring a host's game](https://tpg-kit.odder.dev/guides/scoring-a-hosts-game/).

## What it has

The host's engine: how a round is scored, how a competition plays out over its rounds, who a
player is, and the context file a competition is backed up as. A core package: it runs
anywhere, with no DOM and no Node
([architecture.md § Package conventions](https://github.com/Odder/tpg-kit/blob/main/docs/architecture.md#package-conventions)).
`@tpg-kit/format` and `@tpg-kit/board` build on it.

- **Scoring a round** (`src/scoring.ts`, `src/formula.ts`, `src/score-as.ts`).
  `computeLeaderboard(messages, targets, settings, mode, circleRadius, teams, nameOf, options)`
  turns a round's submissions into a ranked leaderboard: closest, furthest or midpoint, the
  dedupe and tie settings, solo or team play, golf (`lowerWins`), the host's "score as" rulings,
  and the points from the scoring formula (`evaluateFormula`: distance and rank curves, When
  cascades, custom expressions, review terms applied by hand). `FORMULA_PRESETS`,
  `migrateRulesToFormula` for the legacy rule stack, and the wording of a ruling
  (`describeScoreAs`).
- **Rounds and formats** (`src/rounds.ts`, `src/formats.ts`, `src/stats.ts`).
  `computeRoundOutcome` (a round's leaderboard, who is eliminated, the recap), `computeStandings`
  across the locked rounds, gauntlet cuts with immunity and hand-picked eliminations, the
  pairing formats (tournament, Swiss, group stage), `competitionStats`, the format labels and
  the guess at a new round's times.
- **Carry-over and the simulator** (`src/carry-over.ts`, `src/simulate.ts`). Keeping a draw
  away from recent rounds, and `simulateRounds`, which draws a season of rounds with the
  generator from `@tpg-kit/targets`.
- **Player identity** (`src/identity.ts`, `src/identity-migrate.ts`, `src/identity-rebuild.ts`,
  `src/roster-match.ts`). The one name folding (`normalizeName`: homoglyphs, transliteration,
  emoji, case), `resolvePlayer` and `suggestMatches`, competitor keys built from player ids, the
  migration from names to ids, the rebuild that merges duplicate players, and the roster
  matcher.
- **The context file** (`src/context-yaml.ts`, `src/context-meta.ts`, `src/five-k.ts`).
  `contextToYaml` / `contextFromYaml`: a competition's backup format. Export → import → export
  is byte-identical, because the cloud backup hashes this text as its dirty check. The board's
  metadata checks and the 5K distance.
- **The scoring explanations** (`src/scoring-explain.ts`). The rules in plain English, for the
  public board's Scoring page. Every vocabulary is a `Record` over its union, so a new term kind
  or setting doesn't compile until it's explained.
- **The engine's name** (`src/engine.ts`). `SCORING_ENGINE` is `{ name: '@tpg-kit/scoring',
  version }`, with this package's package.json version, and it's what a published board records
  as the engine that baked it ([D48](https://github.com/Odder/tpg-kit/blob/main/docs/decisions.md)). The runtime files can't read
  package.json (depcruise's `core-src-stays-in-src`), so `engine.test.ts` pins the two together:
  a version bump has to change `engine.ts` as well.
- **The host's types** (`src/types.ts`): `HostConfig`, `HostRound`, `RoundSnapshot`,
  `ScoringSettings`, `Formula`, `HostLeaderboardRow` and the rest. The generation types are
  `@tpg-kit/targets`' and the parsed-thread types `@tpg-kit/import`'s; `src/types.ts`
  re-exports the ones this package's files use.

Entry point: `.` (`src/index.ts`).

```ts
import { computeRoundOutcome, contextToYaml, type RoundSnapshot } from '@tpg-kit/scoring';

const outcome = computeRoundOutcome(snapshot, priorLockedRounds, { mode: 'gauntlet', eliminateCount: 2 },
  teams, id => nicknameOf(id), [], { isLand: (lat, lng) => myLandCheck(lat, lng) });
// outcome.rows (the leaderboard), outcome.eliminated (competitor keys), outcome.summary

const backup = contextToYaml(context, registry); // export → import → export is byte-identical
```

## What the app passes in

The package reads no settings and installs nothing. Two things come in as options:

- **`{ isLand }`** on `computeLeaderboard`, `roundLeaderboard` and `computeRoundOutcome`: is a
  point on land? It's asked only when the formula reads `isLand`. The app passes its own check,
  which follows the user's geocoding source. Without one, every point counts as land, which is
  what the app's check answers while land isn't known yet.
- **`{ pairingFormats }`** on `isFormatActive`: whether a host may pick the tournament, Swiss
  and group-stage formats. The app passes its `pairingFormats` flag. Without it they stay off,
  as the flag ships.
