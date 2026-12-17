# @tpg-kit/base

The small shared pieces under the `@tpg-kit` packages: values you can subscribe to, distances in km, miles or smoots, stable colours for players and teams, ids and timers.

```bash
npm install @tpg-kit/base
```

```ts
import { createReadable, getColorForId } from '@tpg-kit/base';

const round = createReadable(1);
const stop = round.subscribe((n) => console.log(`Round ${n}`));
round.set(2); // logs "Round 2"
stop();

console.log(getColorForId('player-a')); // #4169e1, every time
```

The whole API is in [the reference](https://tpg-kit.odder.dev/reference/base/).

## What it has

The small things two or more packages need. A core package: it runs anywhere, with no DOM and
no Node ([architecture.md § Package conventions](https://github.com/Odder/tpg-kit/blob/main/docs/architecture.md#package-conventions)).

- `Readable<T>` and `createReadable(initial)`: a value that changes over time, which any
  framework can follow. `createReadable` returns `{ get, set, subscribe }`; hand consumers the
  `Readable` part only. `subscribe` doesn't call back straight away, `set` notifies only on a
  change (`Object.is`), and one subscriber throwing doesn't stop the others. The full rules are
  in the comment in `src/readable.ts`. One case they imply, the late subscriber: a `set` made
  inside a subscriber is queued, and a subscriber added after it in the same round is still
  called with that value, although `get()` already returned it when it subscribed. So a consumer
  that reads `get()` and then subscribes, inside another subscriber, can see the same value twice.
- `uid()`: a unique id, `crypto.randomUUID()`, with a timestamp + random fallback where that
  isn't available (a browser page that isn't a secure context, for example).
- The perf timers: `timeSync`, `timeAsync`, `startTimer`, `logMemo`, `logEffect` and friends
  log a duration to the console and keep aggregate statistics per `category:name`
  (`getAggregateStats`, `printAggregateSummary`, `clearAggregates`). `perfConfig` holds the
  thresholds and switches. Nothing is put on `window`: an app that wants a console handle
  attaches one itself, for example
  `window.__perf = { config: perfConfig, getStats: getAggregateStats, printSummary: printAggregateSummary, clear: clearAggregates }`.
- Distance units: everything is kept in km, and shown in km, miles or smoots.
  `formatDistance(km, { unit, precision })` is the text ("687 mi", "328 ft"), and `decimals` in place of
  the precision lines a column up. `convertDistance` and `kmFromDisplay` go to the unit and back (what
  someone typed), `getDistanceUnitLabel` and `getSmallDistanceUnit` name it and its sub-unit. Which unit
  is the caller's: `pickDistanceUnit(theirs, theTpgs)` is the first choice that is one, else km, and
  `isDistanceUnit` checks a value from outside.
- `Coordinate`: the shared geometry type, `{ lat: number; lng: number }` in degrees, which
  `@tpg-kit/pinpoint` and others build on.
- `listKey(key, state, rules)`: the keyboard model of a dropdown list. It says what a
  key does to `{ open, highlight, count, hasText }`: `ignore` it, `close`, `move` to a highlight,
  `run` a row, or `none`; the component calls `preventDefault()` for all but `ignore`.
  ArrowDown stops at the last row, ArrowUp at the first (from no highlight too), Enter runs the
  highlighted row. With `SMART_INPUT_KEYS` (SmartInput, TargetCard) Escape closes even a closed
  list and Enter runs the first row for typed text; with `PICKER_KEYS` (DataSourcePicker,
  UserSearch) neither.
- The colour palette: `getColor(index, seed?)` (60 curated, high-contrast colours, then more by
  the golden ratio; the index plus the seed wraps at 1000), `getColors(count, seed?)` and
  `getColorForId(id, seed?)` (the same palette colour for the same id). Their output is saved
  into teams and players and given to boards that set no colour of their own, so it's data,
  not a theme ([D38](https://github.com/Odder/tpg-kit/blob/main/docs/decisions.md)).
- `Writer`: the growable protobuf writer every vector tile is encoded with (`varint`, `tag`,
  `bytes`, `packed`, `finish`). `@tpg-kit/geo`'s `encodeTile` (the radius outlines) and
  `@tpg-kit/explorer`'s `PointTiler` (the submissions) both use it, so it has one home here
  ([D43](https://github.com/Odder/tpg-kit/blob/main/docs/decisions.md)). It runs in Workers too. `finish()` returns a view of its own
  buffer; copy it (`.slice()`) to hand it over.
- `createServerRegistry(servers)`: the Discord server registry's lookups, bound to the list of
  `TpgServer`s it's given (each a guild id, a short label, an optional full name and lower-cased
  aliases). It returns `serverById`, `resolveServer` (a label, an alias or a guild id; case and
  surrounding space don't matter), `serverLabel` (the canonical label, else the value trimmed;
  blank in, undefined out), `serverOptionText` (`"AB — Example Server"`) and `servers`, the list.
  The list is the site's, not this package's ([D47](https://github.com/Odder/tpg-kit/blob/main/docs/decisions.md),
  [D49](https://github.com/Odder/tpg-kit/blob/main/docs/decisions.md)); the Worker builds the same registry from it. `DiscordGuild` is
  a guild as the sign-in keeps it.

Entry point: `.` (`src/index.ts`).

```ts
import { createReadable, getAggregateStats, type Readable, timeSync, uid } from '@tpg-kit/base';

const ready = createReadable(false);
export const wasmReady: Readable<boolean> = ready; // consumers get the Readable part only

const stop = wasmReady.subscribe((value) => console.log('ready:', value));
ready.set(true); // logs "ready: true"
ready.set(true); // the same value: no call
stop();

const id = uid(); // e.g. "3b241101-e2bb-4255-8caf-4136c566a962"

const rows = timeSync('CSV', 'parse', () => parse(text)); // returns parse's result; logs it if ≥ 1 ms
getAggregateStats().get('CSV:parse'); // { count, totalMs, minMs, maxMs, avgMs, lastMs, … }
```
