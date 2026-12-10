---
title: Scoring a host's game
description: Score a round, configure rules, handle teams and host decisions, and write your own scoring logic.
sidebar:
  order: 4
---

Suppose you're hosting a game where players submit locations and earn points for getting close to a target. You want to score a round, change the rules for your next game, and perhaps implement a scoring system nobody has used before.

We'll use the same three players throughout this guide. Start with a simple game, then add rules only when you need them. The examples use TypeScript and assume the TPG Kit packages are available in your application.

## Score your first round

Start with a target at latitude 0, longitude 0. Three players have submitted coordinates in a spreadsheet. We want to award up to 100 points based on how close they get, with zero distance points at 10 km.

```ts
import { csvToMessages } from '@tpg-kit/import';
import { computeLeaderboard, type ScoringSettings } from '@tpg-kit/scoring';

const imported = csvToMessages(`player,lat,lng
Alice,0,0.01
Bob,0,0.03
Cara,0,0.10`);
if (!imported) throw new Error('Invalid submissions');

const messages = imported.messages;
const targets = [{ coord: { lat: 0, lng: 0 } }];

const settings: ScoringSettings = {
  scorer: 'closest',
  dedupe: 'last',
  formula: {
    terms: [
      { id: 'distance', kind: 'distance', enabled: true,
        maxPoints: 100, zeroKm: 10 },
    ],
  },
};

const result = computeLeaderboard(messages, targets, settings);
console.table(result.rows.map(row => ({
  player: row.name,
  distance: row.distanceKm.toFixed(2),
  rank: row.rank,
  points: row.points,
})));
```

You should get approximately:

| Player | Distance (km) | Rank | Points |
| --- | ---: | ---: | ---: |
| Alice | 1.11 | 1 | 89 |
| Bob | 3.34 | 2 | 67 |
| Cara | 11.12 | 3 | 0 |

That's a complete round. The engine finds the relevant submission, measures distance, assigns a place and converts the result into points. `result.warnings` contains messages you should inspect before publishing. In the current implementation, the missing-image warning can also count CSV rows even though they are accepted by the scorer; check the rows and submission source before treating that warning as a rejection.

The following sections build on `messages`, `targets` and `settings` from this example. You can run them in the same file, one variation at a time.

## Use submissions from Discord

You don't need to change your scoring logic if your game collects submissions through Discord instead of a spreadsheet.

```ts
import { parseThread } from '@tpg-kit/import';

const discordMessages = parseThread({ text: `Alice — Today at 10:00 AM
0.0, 0.01
Image
Bob — Today at 10:05 AM
0.0, 0.03
Image
Cara — Today at 10:10 AM
0.0, 0.10
Image` });

const discordResults = computeLeaderboard(discordMessages, targets, settings);
```

Discord messages need both a coordinate and an image indicator or attachment URL to qualify; CSV and bot submissions follow different evidence rules. The example uses simulated Discord placeholders, not actual screenshots. In a real game, a host needs to review whether the evidence is valid.

See [Parsing coordinates](../parsing-coordinates/) for team mentions, HTML pastes, correcting column mappings and assigning stable player IDs.

## Change what wins the round

The scorer defines what is measured and which direction is best. It is separate from the points formula.

To reward players who get furthest from a point, change the scorer:

```ts
const furthest = computeLeaderboard(messages, targets, {
  ...settings,
  scorer: 'furthest',
});
```

The built-in distance curve reverses for furthest scoring: points increase towards the configured distance threshold. In custom expressions, you must define the desired direction yourself.

You can also measure the shortest distance to any of several targets:

```ts
const multipleTargets = [
  { coord: { lat: 0, lng: 0 } },
  { coord: { lat: 0, lng: 0.12 } },
];

const multi = computeLeaderboard(messages, multipleTargets, settings);
```

For line targets, provide `lineEnd` and pass `'line'` as the fourth argument. For circle targets, use `'circle'` and pass the radius in kilometres as the fifth argument. A circle's distance is measured to its boundary, not its centre.

## Add more scoring rules

A formula is a list of scoring terms. You can combine distance points, place points, participation and bonuses without writing an engine of your own.

For example, give everyone 10 points for submitting and award another 25 to anyone within 2 km of the target:

```ts
const withBonuses: ScoringSettings = {
  ...settings,
  formula: {
    terms: [
      ...settings.formula.terms,
      { id: 'participation', kind: 'constant', enabled: true,
        value: 10 },
      { id: 'close-bonus', kind: 'when', enabled: true,
        branches: [{
          id: 'within-2km',
          conditions: [{ left: 'distance', op: '<=', right: 2, unit: 'km' }],
          value: 25,
        }],
        otherwise: 0 },
    ],
  },
};

const bonusResults = computeLeaderboard(messages, targets, withBonuses);
console.log(bonusResults.rows[0].breakdown);
```

Alice receives 89 distance points, 10 participation points and 25 bonus points, for 124 total. Bob receives 77; Cara receives 10. The participation term applies to scored competitors, not absent players.

Each term has a stable `id` and an `enabled` switch. The breakdown tells you how much each rule contributed — useful when explaining results to players.

A `when` term can contain several branches. Only the first matching branch applies, so put the more specific conditions first.

### Score like golf

If the game rewards the lowest total distance, there is no need to invent a points conversion. Replace the formula with a metres term:

```ts
const golf: ScoringSettings = {
  ...settings,
  lowerWins: true,
  formula: {
    terms: [{ id: 'metres', kind: 'meters', enabled: true }],
  },
};

const golfResults = computeLeaderboard(messages, targets, golf);
```

Alice earns approximately 1,112 points, Bob 3,336 and Cara 11,120. Lower is better. A `rankValue` term similarly gives points equal to finishing place if you want to add placements across rounds.

## Handle real submissions

Players may submit more than once. Two players may be almost equally close. Decide how to handle these cases before opening your round.

```ts
const fairSettings: ScoringSettings = {
  ...settings,
  dedupe: 'best',
  ties: { mode: 'standard', tolerance: 10, unit: 'm' },
};

const fairResults = computeLeaderboard(messages, targets, fairSettings);
```

`first` and `last` choose the first or last contributing message in the order you supply them; keep your messages in chronological order. `best` and `worst` consider the available entries according to the measurement rules. Standard ties produce places like 1, 2, 2, 4; dense ties produce 1, 2, 2, 3. The tolerance is applied to neighbouring sorted distances, so chains of nearby results can share a place.

### Make a host ruling

Sometimes a photo is invalid, or the submitted coordinate needs an adjustment. Exclude a message to remove it from scoring, or use `scoreAs` to measure a location from a corrected spot without changing the original coordinate:

```ts
const reviewed = structuredClone(messages);
reviewed[2].excluded = true;
reviewed[0].entries[0].scoreAs = {
  kind: 'spot',
  coord: { lat: 0, lng: 0.005 },
  note: 'Measured from the agreed landmark',
};
reviewed[0].reviewed = true;

const corrected = computeLeaderboard(reviewed, targets, settings);
```

This scores only Alice and Bob, and Alice's displayed submission remains at the original location. Review decisions are game policy, not automatic proof of compliance.

### Award a manual bonus

For a rule requiring human judgement, such as a particularly good photo, add a review term. The host can mark a submission to receive the bonus:

```ts
const photoSettings: ScoringSettings = {
  ...settings,
  formula: {
    terms: [
      ...settings.formula.terms,
      { id: 'photo', kind: 'review', enabled: true,
        label: 'Photo bonus', control: 'mark', op: 'add', amount: 40 },
    ],
  },
};

const marked = structuredClone(messages);
marked[1].bonuses = { photo: 1 };

const photoResults = computeLeaderboard(marked, targets, photoSettings);
```

Bob now receives 107 points, ahead of Alice's 89. The engine reorders the board by points when enabled review terms are present. Review terms can also accept typed amounts or multiply the subtotal; multiplier terms apply to the terms above them in the formula.

## Score teams and midpoints

Instead of measuring players individually, you can score the midpoint between two teammates. Define a roster using stable IDs, then attach those IDs to the parsed submissions.

```ts
const teamMessages = structuredClone(messages);
const ids: Record<string, string> = { Alice: 'p1', Bob: 'p2', Cara: 'p3' };
for (const message of teamMessages) {
  for (const entry of message.entries) {
    entry.playerId = ids[entry.player];
  }
}

const teams = [
  { id: 'blue', name: 'Blue', memberIds: ['p1', 'p2'] },
  { id: 'red', name: 'Red', memberIds: ['p3'] },
];

const teamResults = computeLeaderboard(
  teamMessages,
  targets,
  { ...settings, scorer: 'midpoint', teamMode: 'all' },
  'point', undefined, teams,
  id => ({ p1: 'Alice', p2: 'Bob', p3: 'Cara' } as Record<string, string>)[id] ?? id,
);
```

Blue is measured at approximately `{ lat: 0, lng: 0.02 }`, the midpoint of Alice and Bob. Red is a solo team measured at Cara's location.

With `teamMode: 'all'`, every roster member must submit and the engine measures their spherical centroid. For a relay where only one member needs to submit, use `teamMode: 'any'` with the appropriate closest or furthest scorer. If you have no predefined teams, the midpoint scorer can also pair entries from a single message using its author and mentions.

## Write your own scoring formula

The built-in terms cover most games. If they don't quite fit, use a custom expression before reaching for JavaScript.

For example, imagine a game that awards 100 points for a perfect submission, decreasing more gently than a linear rule:

```ts
import { formulaErrors, evaluateFormula, type Formula } from '@tpg-kit/scoring';

const formula: Formula = {
  terms: [{
    id: 'curve', kind: 'custom', enabled: true,
    expr: '100 / (1 + distance / 5)',
  }],
};

const errors = formulaErrors(formula);
if (errors.length) throw new Error(errors.join('\n'));

const preview = evaluateFormula(formula, {
  distance: 5, rank: 2, count: 3,
  lat: 0, lng: 0, isLand: 1, furthest: false,
});

console.log(preview.total); // 50
console.log(preview.errors);

const customResults = computeLeaderboard(messages, targets, {
  ...settings, formula,
});
```

The preview lets you test your rules without needing a real round. Distance is in kilometres; rank is the distance-based place; count is the scoring field size (distinct places for dense ties). Expressions can also use latitude, longitude and `isLand` (1 or 0).

You can use mathematical functions such as `min`, `max`, `sqrt`, `pow` and `if`. Expressions run in the package's restricted evaluator, not arbitrary JavaScript. Formula terms are rounded individually; check evaluation errors and test realistic inputs, including zero and boundary values. A land-based expression needs a real land-check function supplied in the scoring options, otherwise all points count as land.

:::caution
Ordinary formulas retain the distance-based round order, even when a custom expression awards more points to a worse distance. An enabled review term activates the engine's points-based reordering. If your game defines a different winner or tie policy, explicitly implement that policy instead of assuming every custom expression changes the ranking.
:::

## Extend scoring with your own TypeScript

Sometimes a game has data or rules outside the built-in formula: a puzzle solved at the location, a time penalty, or a handicap from another game. You don't need to fork the package to calculate these.

Use the existing leaderboard to handle submissions, identity, distance and team measurement. Then add your own points and rank the results using the rules of your game.

For example, award Bob 50 additional points for solving a separate puzzle. This custom game ranks by total points (higher wins), with equal totals sharing a standard competition rank.

```ts
import type { HostLeaderboardRow } from '@tpg-kit/scoring';

function scorePuzzleRound(
  rows: HostLeaderboardRow[],
  puzzleBonus: ReadonlyMap<string, number>,
) {
  const scored = rows.map(row => {
    const bonus = row.playerIds.reduce(
      (sum, id) => sum + (puzzleBonus.get(id) ?? 0), 0,
    );
    return {
      ...row,
      points: row.points + bonus,
      breakdown: [...row.breakdown, {
        ruleId: 'puzzle', label: 'Puzzle bonus', points: bonus,
      }],
    };
  });

  scored.sort((a, b) => b.points - a.points || a.distanceKm - b.distanceKm);
  let rank = 0;
  return scored.map((row, i) => {
    if (i === 0 || row.points !== scored[i - 1].points) rank = i + 1;
    return { ...row, rank };
  });
}

const base = computeLeaderboard(teamMessages, targets, settings);
const puzzleResults = scorePuzzleRound(base.rows, new Map([['p2', 50]]));
console.log(puzzleResults[0].name); // Bob
console.log(puzzleResults[0].points); // 117
```

This is application code, not a callback registered inside `computeLeaderboard`. The public scoring options currently expose a land check, not an arbitrary scorer registration hook. This example deliberately uses its own tie policy; it doesn't preserve manual linked ties or distance-tolerance ties from the original board. For production, decide how those should interact with your custom points, and validate external bonus values.

If you need to change how distances are calculated or which coordinates count, use the lower-level geographic functions and build your own measurement pipeline instead. Keep the measurement, point calculation and ranking steps separate so you can test each one independently.

## Keep results consistent across rounds

Once a round is finished, save the inputs that produced its results: the accepted messages and player IDs, host rulings, targets, scoring settings, teams and any external data used by your custom rules. Save the resulting rows and scoring implementation version too.

Don't recompute old rounds using the latest settings without an intentional correction. The package's `computeRoundOutcome` and `computeStandings` APIs are intended for the host's built-in round and season model. If you calculate points outside the built-in engine, make sure your custom rows also drive the season standings and publication; otherwise the live board and final standings can disagree.

Before using a new scoring system, test a perfect submission, a distant submission, tied scores, missing submissions, duplicate submissions, a team with a missing member and a bonus large enough to change the winner. Test the same round twice with the same inputs and check that the results agree.

For exact types and options, see the generated `scoring` API reference, or the [scoring engine](https://github.com/Odder/tpg-kit/blob/main/packages/scoring/src/scoring.ts) and [formula evaluator](https://github.com/Odder/tpg-kit/blob/main/packages/scoring/src/formula.ts) in the source.
