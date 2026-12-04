// gpuKernels in @tpg-kit/geo's slot (D31): findTopMidpointsAsync takes the GPU only while the user
// picked it and the device is ready, gives exactly what the direct call gives, and falls back to
// geo's own search with a warning when the GPU rejects. (geo's backend.test.ts pins the
// dispatch itself with stub kernels; this is the real kernel plugged in.)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type FakeGpu, installFakeGpu } from './fake-gpu.test-utils';
import { rng, sphere } from './gpu.golden.test-utils';

let fake: FakeGpu | null = null;
let warn: ReturnType<typeof vi.spyOn>;

async function fresh(failMapAt?: number) {
  fake = installFakeGpu({ failMapAt });
  vi.resetModules();
  const [gpu, geo, base] = await Promise.all([import('./index'), import('@tpg-kit/geo'), import('@tpg-kit/base')]);
  base.perfConfig.enabled = false;
  return { gpu, geo };
}

const r = rng(11);
const A = sphere(r, 120);
const B = sphere(r, 150);
const [T] = sphere(r, 1);

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  fake?.restore();
  fake = null;
  vi.restoreAllMocks();
});

describe('gpuKernels', () => {
  it('is the two old functions, as they are', async () => {
    const { gpu } = await fresh();
    expect(gpu.gpuKernels.isReady).toBe(gpu.isGpuReady);
    expect(gpu.gpuKernels.findTopMidpoints).toBe(gpu.gpuFindTopMidpoints);
  });

  it("answers findTopMidpointsAsync once 'gpu' is picked and the device is ready", async () => {
    const { gpu, geo } = await fresh();
    let choice: 'gpu' | 'wasm' | 'delusional' = 'gpu';
    geo.setGeoBackend({ gpu: gpu.gpuKernels, computeBackend: () => choice });
    const plain = geo.findTopMidpoints(A, B, T, 10, 0);

    // installed before init: not ready, so geo's own search answers, and the GPU is never asked
    expect(await geo.findTopMidpointsAsync(A, B, T, 10, 0)).toEqual(plain);
    expect(fake?.trace).toEqual([]);

    await gpu.initGpu();
    const direct = await gpu.gpuFindTopMidpoints(A, B, T, 10, 0);
    const before = fake?.trace.length ?? 0;
    expect(await geo.findTopMidpointsAsync(A, B, T, 10, 0)).toEqual(direct);
    expect(fake?.trace.length).toBeGreaterThan(before);
    expect(direct).not.toEqual(plain); // R = 6371 km on the GPU path, turf's 6371.0088 km in geo

    for (const other of ['wasm', 'delusional'] as const) {
      choice = other;
      const at = fake?.trace.length;
      expect(await geo.findTopMidpointsAsync(A, B, T, 10, 0)).toEqual(plain);
      expect(fake?.trace.length).toBe(at);
    }
    geo.setGeoBackend(null);
  });

  it("falls back to geo's own search, with a 'falling back' warning, when the GPU rejects", async () => {
    const { gpu, geo } = await fresh(1);
    geo.setGeoBackend({ gpu: gpu.gpuKernels, computeBackend: () => 'gpu' });
    await gpu.initGpu();
    expect(await geo.findTopMidpointsAsync(A, B, T, 10, 0)).toEqual(geo.findTopMidpoints(A, B, T, 10, 0));
    expect(warn.mock.calls.map((c: unknown[]) => c[0])).toContain('[GPU] findTopMidpoints failed, falling back:');
    geo.setGeoBackend(null);
  });
});
