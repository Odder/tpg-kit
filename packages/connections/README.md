# @tpg-kit/connections

The "crossed paths" graph behind Tracker → Connections: two players are linked when any of their
submissions lie within a threshold of each other, and the graph answers who is how many hops from
whom and who holds it together. A core package: it runs anywhere, with no DOM and no Node
([architecture.md § Package conventions](../../docs/architecture.md#package-conventions)).

- **The people** (`src/people.ts`). `buildPeople(index, aliases, minPoints)` flattens a
  `@tpg-kit/tracker` `PlayerIndex` into typed arrays, one person per alias group (groups with fewer
  points than `minPoints` left out); `peopleFromList(list)` does the same for a hand-picked list of
  players with their own points. Either way, `roundsAt(point)` labels a point's rounds.
- **The graph** (`src/graph.ts`). `makeCloud` lifts every point onto the unit sphere, `buildGrid`
  hashes them into a 3D grid whose cell is the threshold's chord, and `buildGraph` links every pair
  of people with points within it (no trig in the hot loop, nothing special at the poles or the
  antimeridian), as CSR adjacency. `meetings` says where two people met, closest first.
- **The analysis** (`src/analysis.ts`), all exact, hops unweighted: islands (`components`,
  `membersOf`), `bfs`, every shortest chain between two people at once with pins, counts and paging
  (`chainSpace`), all-pairs statistics by bit-parallel BFS, 32 sources a word (`distanceStats`),
  betweenness (`betweenness`), articulation points (`cutOffs`), the reach without one person
  (`ReachCounter`) and the key connectors, ranked exactly by branch and bound (`rankConnectors`).
- **The Engine** (`src/engine.ts`). One cloud and the graph for the current threshold, with the
  per-island analytics kept until the graph changes; `connectors` streams the ranking.
- **The worker's message handler** (`src/worker.ts`). `createConnectionsHandler(send)`: load,
  build, meetings, stats, a connectors stream and its cancel.
- **The client** (`src/client.ts`). `createConnectionsClient(worker)`: `loadPeople`,
  `buildGraphAsync`, `meetingsAsync`, `distanceStatsAsync` and `streamConnectors`.

Entry point: `.` (`src/index.ts`).

```ts
import { buildGraph, buildGrid, buildPeople, chainSpace, components, makeCloud } from '@tpg-kit/connections';

const people = buildPeople(index, aliases, 5); // a PlayerIndex and an AliasMap from @tpg-kit/tracker
const cloud = makeCloud(people.latlng, people.ownerStart);
const graph = buildGraph(cloud, buildGrid(cloud, 250)); // met within 250 m
const islands = components(graph); // island 0 is the biggest
const chains = chainSpace(graph, people.byHandle.get('player-a')!, people.byHandle.get('player-b')!);
chains?.hops; // the degrees of separation
chains?.chainAt(0); // the most-travelled chain, as people
```

## The Worker the app writes ([D37](../../docs/decisions.md))

The package never makes a Worker and never touches `self`. The engine needs nothing installed, so
the app's entry is three lines:

```ts
// The app's Worker entry, e.g. src/workers/connections.worker.ts (a WebWorker program).
import { createConnectionsHandler, type ConnectionsRequest } from '@tpg-kit/connections';

const handle = createConnectionsHandler((msg) => self.postMessage(msg));
self.onmessage = (event: MessageEvent<ConnectionsRequest>) => {
  void handle(event.data);
};
```

Don't await the handler between messages: a `cancel` (or a new threshold) has to get in while a
connectors stream is running.

The calling side passes a function, so the Worker is made on the first call:

```ts
import ConnectionsWorker from './workers/connections.worker?worker';
import { createConnectionsClient } from '@tpg-kit/connections';

export const connections = createConnectionsClient(() => new ConnectionsWorker());
await connections.loadPeople(people.latlng, people.ownerStart);
const built = await connections.buildGraphAsync(250); // offsets, adj, edges, islands, sizes, ms
const job = connections.streamConnectors(0, 20, (update) => {}); // update.phase, update.ranked
job.cancel();
```

`createConnectionsClient(worker)` also takes the Worker itself, wired on the first call. When the
function throws (no Workers), the client warns once and runs the Engine on the calling thread.
Make one client for the page: the client holds the Worker.

## Known limits

- `distanceStatsAsync` and `streamConnectors` for an island that isn't there answer with empty
  statistics and an empty ranking, not an error.
- A cancelled stream answers like a finished one (`result: null`); its last progress may be
  partial.

## Tests

- `connections.test.ts` (three of its coordinates are written so they share no digit run with a
  real handle, D24).
- **Golden digests** (`src/golden.test-utils.ts` says how they're recorded). performance.now steps
  an irregular, fixed amount per call
  and the default locale is pinned to en-US.
  - `connections.golden.test.ts`: people from 3 generated synthetic tracker indexes at 4 minimums,
    an older index and a hand-picked list; their graphs at 9 thresholds; islands, BFS, chains with
    pins and paging, statistics, betweenness, cut-offs, reach, detours and rankings over 3 of them,
    9 random graphs, a path and a star; the Engine's streams.
  - `worker.golden.test.ts`: the handler through one script of 30 replies (errors before a load,
    builds, meetings, stats, a full stream, a cancel mid-stream, a stream stopped by a rebuild, a
    stream cancelled before it starts, an island that isn't there, an unknown op).
  - `client.golden.test.ts`: one script through the client with a Worker (31 events) and without
    one (19): every Worker made, message posted, result, progress and warning.
- **The new code's own behaviour** (`worker.test.ts`, `client.test.ts`): one engine per handler, a
  cancel that gets in, the Worker made on the first call or handed in, the fallback.
