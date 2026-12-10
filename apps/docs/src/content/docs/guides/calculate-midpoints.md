---
title: Calculate midpoints
description: Find a midpoint, search pairs of locations and scale up with WASM or WebGPU.
sidebar:
  order: 2
---

Suppose two players have a list of possible locations and you want to find the pair whose midpoint is closest to a target. You can do this with a few lines of TypeScript, even without a map or an accelerator.

We'll start with two points, then build up to searching large datasets. The examples assume the TPG Kit workspace packages are available. You only need the browser for the optional acceleration examples below.

## Find the midpoint between two locations

```ts
import { getMidpoint } from '@tpg-kit/geo';

const a = { lat: 0, lng: 0 };
const b = { lat: 0, lng: 2 };

console.log(getMidpoint(a, b));
// approximately { lat: 0, lng: 1 }
```

This is the halfway point along the shortest arc on Earth's surface, not the average of two latitude and longitude values. That matters when the points are far apart or cross the date line.

For example, the midpoint between longitudes 179° and −179° at the equator is near 180°, not 0°. Exactly opposite points have no unique shortest arc, so decide how your application should handle that case.

## Find the best midpoint between two lists

Imagine Alice can choose one of two locations and Bob can choose one of two others. We want their combined midpoint to land as close as possible to the target.

```ts
import { findBestPair } from '@tpg-kit/geo';

const alice = [
  { lat: 0, lng: 0 },
  { lat: 0, lng: 1 },
];
const bob = [
  { lat: 0, lng: 2 },
  { lat: 0, lng: 5 },
];
const target = { lat: 0, lng: 1 };

const best = findBestPair(alice, bob, target);

if (best) {
  console.log(best.pointA, best.pointB);
  console.log(best.midpoint); // approximately { lat: 0, lng: 1 }
  console.log(best.distanceToTarget); // approximately 0 km
}
```

There are four possible pairs:

| Alice longitude | Bob longitude | Midpoint longitude | Distance to target |
| ---: | ---: | ---: | ---: |
| 0° | 2° | 1° | 0 km |
| 1° | 2° | 1.5° | 55.6 km |
| 0° | 5° | 2.5° | 166.8 km |
| 1° | 5° | 3° | 222.4 km |

`findBestPair` returns the winning locations as well as their midpoint, distance to the target and distance between the two locations. If one list is empty or no pair meets your constraints, it returns `null`.

### Load the locations from a file

You don't need to change the search if your lists come from CSV files. `parseCSV` produces points that the geographic functions already accept:

```ts
import { parseCSV } from '@tpg-kit/import';
import { findBestPair } from '@tpg-kit/geo';

const alice = parseCSV('lat,lng\n0,0\n0,1');
const bob = parseCSV('lat,lng\n0,2\n0,5');
const best = findBestPair(alice, bob, { lat: 0, lng: 1 });
```

See [Load datasets](../load-datasets/) for file uploads, editable tables and historical tracker submissions.

## Find several good options

Sometimes the best pair isn't the one you want to use. You might want alternatives, or a rule that keeps the two locations a minimum distance apart.

Continue with `alice`, `bob` and `target` from the first search example:

```ts
import { findTopMidpoints } from '@tpg-kit/geo';

const results = findTopMidpoints(alice, bob, target, 3);
console.log(results.map(result => result.distanceToTarget));
// approximately [0, 55.6, 166.8]
```

To require the two selected locations to be at least 300 km apart, supply a fifth argument:

```ts
const results = findTopMidpoints(alice, bob, target, 3, 300);
// Only the pairs ending at longitude 5° meet this constraint.
```

The minimum distance is measured between the original locations, not between their midpoint and the target. You may receive fewer results than requested.

## Work with large datasets

The cost of a search depends on the number of pairs, not just the number of points.

| Alice's locations | Bob's locations | Possible pairs |
| ---: | ---: | ---: |
| 10 | 10 | 100 |
| 100 | 100 | 10,000 |
| 1,000 | 1,000 | 1,000,000 |
| 10,000 | 10,000 | 100,000,000 |

Start with the JavaScript implementation in `geo`. You don't need an accelerator for ordinary distance or midpoint calls. For large searches, choose carefully:

- If you only need one result, use `findBestPair`. The JavaScript version keeps the best result rather than storing every pair.
- If you need alternatives, use `findTopMidpoints`, but be aware that its JavaScript implementation builds and sorts all qualifying results before slicing to the requested count. A limit of 10 does not mean only ten results were allocated.
- If a dataset contains repeated coordinates, remove duplicates first when the duplicate identities and metadata do not affect the result. Do not discard locations simply because they are far from the target: two distant points may have a very good midpoint.

### Measure before optimising

Here is a repeatable small benchmark. Increase the list sizes only after checking elapsed time and memory on your machine:

```ts
import { findBestPair } from '@tpg-kit/geo';

const alice = Array.from({ length: 100 }, (_, i) => ({
  lat: 0, lng: i / 100,
}));
const bob = Array.from({ length: 100 }, (_, i) => ({
  lat: 0, lng: 2 + i / 100,
}));
const target = { lat: 0, lng: 1.4 };

const start = performance.now();
const best = findBestPair(alice, bob, target);
console.log({
  combinations: alice.length * bob.length,
  elapsedMs: performance.now() - start,
  distanceKm: best?.distanceToTarget,
});
```

Keep the same inputs when comparing implementations. Time initialisation separately from repeated searches and test realistic datasets too. There is no universal dataset size at which WASM becomes faster.

## Make the search faster with WASM

`@tpg-kit/geo-wasm` adds a Rust/WebAssembly implementation. You can keep calling the normal `geo` functions rather than maintaining two versions of your calculation code.

Add this startup code in a browser application that can load the package's WASM asset:

```ts
import { setGeoBackend } from '@tpg-kit/geo';
import { initWasm, wasmKernels } from '@tpg-kit/geo-wasm';

try {
  if (await initWasm()) {
    setGeoBackend({ wasm: wasmKernels });
  }
} catch (error) {
  console.warn('WASM unavailable; using JavaScript', error);
  setGeoBackend(null);
}
```

Run the benchmark again after this startup step. The existing `findBestPair` and `findTopMidpoints` calls use WASM when its kernels are ready; otherwise they use JavaScript. No change to your coordinate objects is needed.

Initialisation should happen once per runtime, not on every button click. This example starts without a thread pool. For multithreading, configure cross-origin isolation and ES module workers first, then call `initWasm(undefined, { threads: 4 })` on the **first** initialisation instead. Check `isThreadPoolReady()` if you need to verify that the pool started. The [WASM setup notes](https://github.com/Odder/tpg-kit/blob/main/packages/geo-wasm/README.md) explain asset serving, isolation headers and the Node-specific loader requirements.

:::note[Keep the interface responsive]
WASM can finish a calculation sooner, but synchronous WASM calls still block the thread that calls them. For large browser searches, move the search into an application Worker, initialise WASM inside that Worker and return only the selected results. If acceleration is unavailable, do not silently run an enormous JavaScript search on the UI thread.
:::

## Calculate every midpoint when you really need them

For tasks like rendering a midpoint distribution, you might genuinely need every pair rather than only the closest ones. WASM exposes `wasmComputeAllMidpointsFast`, which stores the results in a compact numeric representation and creates result objects when you ask for them.

After successful WASM initialisation, use the small lists from the earlier example:

```ts
import { wasmComputeAllMidpointsFast } from '@tpg-kit/geo-wasm';

const midpoints = wasmComputeAllMidpointsFast(alice, bob);
console.log(midpoints.length); // 4 for the original two-by-two lists
console.log(midpoints.slice(0, 2));
```

This is not a ranked search, and its lazy view does not eliminate the cost of calculating or storing all pairs. Each result uses five 64-bit numbers (40 bytes) in the returned array. One million pairs therefore require about 40 MB for that array alone; 100 million pairs require about 4 GB, before any other allocations. Avoid materialising all results as objects or drawing them all on a map at once.

For a large ranked search, you can also split one input list into chunks, request the top results from each chunk and merge them by distance. This bounds the number of JavaScript results allocated at once but does not reduce the total number of candidate pairs. With an exact search, keeping the top K from each chunk is enough to find a global top K by distance (ties may need a separate policy).

## Try WebGPU for large searches

If WASM is not fast enough and the browser has a compatible GPU, try `geo-gpu`. It is designed for ranked midpoint searches, not as a general replacement for all geographic calculations.

The following is an alternative startup configuration to the earlier WASM-only version. Initialise it once, before running searches:

```ts
import { setGeoBackend, findTopMidpointsAsync } from '@tpg-kit/geo';
import { initWasm, wasmKernels } from '@tpg-kit/geo-wasm';
import { initGpu, gpuKernels } from '@tpg-kit/geo-gpu';

await initWasm().catch(() => false);
const gpuReady = await initGpu();

setGeoBackend({
  wasm: wasmKernels,
  gpu: gpuKernels,
  computeBackend: () => gpuReady ? 'gpu' : 'wasm',
});

const alice = [{ lat: 0, lng: 0 }, { lat: 0, lng: 1 }];
const bob = [{ lat: 0, lng: 2 }, { lat: 0, lng: 5 }];
const target = { lat: 0, lng: 1 };
const results = await findTopMidpointsAsync(alice, bob, target, 3);
```

Use the asynchronous function to enable the GPU path. If the GPU is unavailable or the search fails, `geo` falls back to WASM or JavaScript. `setGeoBackend` replaces the previous configuration, so install both adapters together if you want both available.

:::caution[Speed versus completeness]
The GPU search is not exhaustive and can miss true top pairs, particularly when many candidate points are close together. Use an exact search when completeness matters; compare accelerated results with a known small reference dataset. See the [WebGPU limitations](https://github.com/Odder/tpg-kit/blob/main/packages/geo-gpu/README.md#known-limits).
:::

## Which function should I use?

| I want to… | Use |
| --- | --- |
| Calculate one midpoint | `getMidpoint` |
| Find the best pair | `findBestPair` |
| Find a shortlist | `findTopMidpoints` |
| Speed up existing geo calls | Install WASM kernels once |
| Compute all pairs in a compact representation | `wasmComputeAllMidpointsFast` |
| Try an approximate GPU-ranked search | `findTopMidpointsAsync` with GPU selected |

For the full signatures and other specialised kernels, see the generated API reference for `geo`, `geo-wasm` and `geo-gpu`. The [geographic calculations](https://github.com/Odder/tpg-kit/blob/main/packages/geo/src/calculations.ts) and [backend setup](https://github.com/Odder/tpg-kit/blob/main/packages/geo/src/backend.ts) are also useful when debugging performance.
