# @tpg-kit/geo-gpu

The optional WebGPU accelerator for `@tpg-kit/geo`: the search for the pairs between two lists
whose midpoints are closest to a target, ranked on the GPU in f32 and finished on the CPU in f64.
An adapter, not core: it reads `navigator.gpu` and the WebGPU globals itself
([D39](../../docs/decisions.md)). Everything it does, `@tpg-kit/geo` can also do in plain JS, and
falls back to when the GPU fails.

Entry point: `.` (`src/index.ts`). Importing it touches nothing: the device is asked for by
`initGpu()`.

## What a site installs

```ts
import { setGeoBackend } from '@tpg-kit/geo';
import { delusionalKernels, init, wasmKernels } from '@tpg-kit/geo-wasm';
import { gpuKernels, initGpu } from '@tpg-kit/geo-gpu';

// Once at start-up. geo uses a kernel only while it's ready, so this can come first.
setGeoBackend({ wasm: wasmKernels, delusional: delusionalKernels, gpu: gpuKernels, computeBackend: () => settings().computeBackend });
await init(undefined, { threads: navigator.hardwareConcurrency || 4 });
// When the user has picked the GPU (when the page opens, and again when the user switches to it):
if (settings().computeBackend === 'gpu') await initGpu();
```

- **geo's slot** ([D31](../../docs/decisions.md)): `gpuKernels` is `GpuKernels`, the two
  functions below (`isReady: isGpuReady`, `findTopMidpoints: gpuFindTopMidpoints`).
  `findTopMidpointsAsync` takes the GPU when the compute backend is `'gpu'` and the device is
  ready, and falls back to its own search when the GPU rejects. That dispatch is geo's
  (`packages/geo/src/backend.ts`).
- **The settings UI** greys out the GPU option with `isGpuAvailable()`, which asks nothing of the
  GPU.
- **A tool may call `gpuFindTopMidpoints` directly**, with its own fallback to WASM when it
  rejects.
- **Threads.** The device is module state, one per thread, like geo-wasm's module. A Worker that
  wants the GPU calls `initGpu()` and installs `gpuKernels` in its own entry.

## The API

The exports:

| Export | Signature | What it does |
|---|---|---|
| `isGpuAvailable` | `(): boolean` | `!!navigator.gpu`: safe for gating a UI, starts nothing |
| `initGpu` | `(): Promise<boolean>` | asks once for a high-performance adapter, then a device with the adapter's `maxBufferSize` and `maxStorageBufferBindingSize`; resolves false (with a warning or an error in the console) when there's no WebGPU, no adapter or no device. Concurrent calls share the one request. A lost device is forgotten, and the next call asks again |
| `isGpuReady` | `(): boolean` | a device is there |
| `getGpuDevice` | `(): GPUDevice \| null` | the device |
| `getGpuLimits` | `(): { maxBufferSize; maxStorageBufferBindingSize } \| null` | the device's two buffer limits |
| `gpuFindTopMidpoints` | `(pointsA, pointsB, target, limit, minDistanceKm = 0): Promise<CombinationResult[]>` | the search below; rejects with `GPU not initialized` before `initGpu` |
| `gpuKernels` | `GpuKernels` | the two functions above, for `setGeoBackend({ gpu })` |

**The search** (`src/gpu-midpoints.ts`):

1. **Phase 1, on the GPU** (the shader inline in `gpu-midpoints.ts`): the best B for every A,
   scored `dot(a + b, target)² / |a + b|²` in f32, over A in chunks of 8,192 and B in tiles of
   16,384, merged on the CPU.
2. **The f64 re-rank:** the top `limit` A by f32 score get their true distance; every A whose
   score could come within 5 km of the `limit`-th joins them (f32 can't tell about 3 km apart
   near the target).
3. **Phase 2, on the GPU** (`src/gpu-midpoints.wgsl`): the top 100 B for each of the best
   `limit` A, merged over the tiles.
4. **The finish, on the CPU:** every candidate's distance in f64, sorted, the first `limit`
   returned with their midpoints and pair distances.

It measures with R = 6371 km, where geo's plain JS uses turf's 6371.0088 km: the same pairs come
back with their distances 1.4 ppm shorter.

## The shader is a generated module

Importing `gpu-midpoints.wgsl` with Vite's `?raw` would be bundler-only syntax (D39). The package
commits the `.wgsl` and `src/gpu-midpoints.wgsl.ts`, generated from it:
`export default "<the .wgsl's text>"`, exactly what Vite's `?raw` loader compiles such an import
to (`JSON.stringify` of the file read as UTF-8), under a header. `gpu-midpoints.ts` imports
`./gpu-midpoints.wgsl.ts`, with its extension (without it, a bundler would find the `.wgsl` file
first).

`src/shader.test.ts` keeps them in step: the `.wgsl`'s git blob id is pinned
(`243fa3795ebf0e932346a0b1372782421f12bb3f`), the committed module is what the `.wgsl` renders to
(`toMatchFileSnapshot`), and its export is the `.wgsl`'s bytes. After changing the `.wgsl`,
regenerate the module (and update the blob id the test expects):

```
pnpm --filter @tpg-kit/geo-gpu exec vitest run -u src/shader.test.ts
```

CI never runs with `-u`, so a stale module fails the tests.

## Types

TypeScript's DOM lib has no WebGPU types. `src/index.ts` references `@webgpu/types` (0.1.69), so
every program that compiles this package's source has them. That's why `@webgpu/types` is a
dependency, not a devDependency.

## Known limits

- **A failed `initGpu` sticks.** When there's no WebGPU, no adapter or no device, the resolved
  `false` is kept, and every later call returns it without asking again. Only a lost device
  clears it.
- **A minimum distance past half the circumference (about 20,015 km) wraps.** The shader skips
  pairs closer than `cos(minDistance / R)` as a dot product, and the cosine of an angle past π
  comes round again: at 30,000 km the GPU keeps the pairs more than about 10,030 km apart, where
  geo's plain JS returns nothing.
- **A rejected map in phase 1 leaves that A chunk's three buffers alive** (its points, its output
  and its read-back): phase 1 destroys them only on success. The B tiles and the uniforms are
  destroyed either way, and so is everything in phase 2.
- **Ties aren't exhaustive.** Near the target, f32 scores tie, and phase 2 keeps 100 B per A by
  that score. With points clustered within a degree or so of the target, the search misses some
  of the true top pairs (the settings UI says so: "NOT exhaustive and MAY be missing results"). On
  the fake device's f32, 800 points each within half a degree of the target give 17 of the true
  top 50. A real GPU misses different ones.

## Tests

Node has no WebGPU, so the tests run the code on a fake one, `src/fake-gpu.test-utils.ts`: a
`navigator.gpu` and a `GPUDevice` that record every call, flag what WebGPU would refuse (a missing
usage flag, a destroyed or unmapped buffer, an incomplete bind group, a dispatch over the limit),
and run the two shaders on the CPU in f32, recognising them by the SHA-256 of their text.

- **Golden digests** (`gpu.golden.test.ts`): 31 scenarios (device handling, the chunk,
  tile and workgroup edges, limits, empty lists, an A with no valid B, the poles, the
  antimeridian, antipodal and repeated points, a lost device, failed and late maps), each on a
  fresh copy of the modules, against recorded digests (`gpu.golden.test-utils.ts` says how).
  1,877 trace events, 292 console lines and 1,033 results, bit for bit. The perf timers are pinned by name and order, not by their text (it holds
  durations and locale-formatted numbers).
- **The shader** (`shader.test.ts`), as above.
- **Device handling** (`gpu-geo.test.ts`), **geo's slot** (`kernels.test.ts`), and the search
  against geo's plain-JS one on 30 inputs over the sphere, the same pairs in the same order, plus
  the known limits (`gpu-midpoints.test.ts`).

**What the fake doesn't prove** is a real GPU's arithmetic, which can fuse and reorder operations.
The fake's results only have to be deterministic, because the recording and the tests run on the
same fake.
