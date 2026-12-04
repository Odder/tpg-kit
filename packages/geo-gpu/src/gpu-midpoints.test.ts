// gpuFindTopMidpoints on the fake GPU, against @tpg-kit/geo's plain-JS search, and its known
// limits (README, "Known limits"). The fake runs the shaders in f32 as written, so this
// checks the CPU side's ranking and finishing, not a real GPU's arithmetic.
import { findTopMidpoints } from '@tpg-kit/geo';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BufferUsage, type FakeGpu, installFakeGpu } from './fake-gpu.test-utils';
import { around, rng, sphere } from './gpu.golden.test-utils';

let fake: FakeGpu | null = null;

async function ready(failMapAt?: number) {
  fake = installFakeGpu({ failMapAt });
  vi.resetModules();
  const [gpu, base] = await Promise.all([import('./index'), import('@tpg-kit/base')]);
  base.perfConfig.enabled = false;
  await gpu.initGpu();
  return gpu;
}

type Pair = { pointA: { lat: number; lng: number }; pointB: { lat: number; lng: number } };
const key = (x: Pair) => `${x.pointA.lat},${x.pointA.lng}|${x.pointB.lat},${x.pointB.lng}`;
/** The GPU path uses R = 6371 km, geo's turf 6371.0088 km. */
const R_RATIO = 6371.0088 / 6371;

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  fake?.restore();
  fake = null;
  vi.restoreAllMocks();
});

describe('gpuFindTopMidpoints, against the plain-JS search', () => {
  it('finds the same pairs in the same order, on 30 inputs spread over the sphere', async () => {
    const gpu = await ready();
    let withMinimum = 0;
    for (let s = 0; s < 30; s++) {
      const r = rng(100 + s);
      const a = sphere(r, 20 + Math.floor(r() * 300));
      const b = sphere(r, 20 + Math.floor(r() * 300));
      const [t] = sphere(r, 1);
      const limit = 1 + Math.floor(r() * 40);
      const minimum = r() < 0.5 ? 0 : Math.floor(r() * 3000);
      if (minimum > 0) withMinimum++;
      const got = await gpu.gpuFindTopMidpoints(a, b, t, limit, minimum);
      const want = findTopMidpoints(a, b, t, limit, minimum);
      expect(got.map(key), `input ${s}`).toEqual(want.map(key));
      got.forEach((g, i) => {
        const w = want[i];
        expect(Math.abs(g.distanceToTarget! * R_RATIO - w.distanceToTarget!)).toBeLessThan(1e-8);
        expect(Math.abs(g.distanceAB! * R_RATIO - w.distanceAB!)).toBeLessThan(1e-8);
        expect(Math.abs(g.midpoint.lat - w.midpoint.lat)).toBeLessThan(1e-9);
        const dl = Math.abs(g.midpoint.lng - w.midpoint.lng);
        expect(Math.min(dl, 360 - dl)).toBeLessThan(1e-9);
      });
    }
    expect(withMinimum).toBe(14);
  });
});

describe('known limits, pinned as they are', () => {
  it('a minimum distance past half the circumference (about 20,015 km) wraps instead of excluding everything', async () => {
    const gpu = await ready();
    const r = rng(4);
    const a = sphere(r, 20);
    const b = sphere(r, 20);
    const [t] = sphere(r, 1);
    expect(findTopMidpoints(a, b, t, 10, 30000)).toEqual([]);
    const got = await gpu.gpuFindTopMidpoints(a, b, t, 10, 30000);
    expect(got).toHaveLength(10);
    // cos(30000 / 6371) = cos(2π − 30000 / 6371): the pairs kept are the ones more than about
    // 10,030 km apart
    const wrapped = 6371 * (2 * Math.PI - 30000 / 6371);
    for (const g of got) expect(g.distanceAB!).toBeGreaterThan(wrapped - 1);
  });

  it("isn't exhaustive where f32 scores tie: points clustered within half a degree of the target", async () => {
    const gpu = await ready();
    const r = rng(11);
    const [t] = sphere(r, 1);
    const a = around(r, 800, t, 0.5);
    const b = around(r, 800, t, 0.5);
    const got = new Set((await gpu.gpuFindTopMidpoints(a, b, t, 50, 0)).map(key));
    const want = findTopMidpoints(a, b, t, 50, 0);
    expect(got.size).toBe(50);
    // on the fake's f32: 17 of the true 50 (a real GPU keeps different ones; README, "Known limits")
    expect(want.filter((w) => got.has(key(w)))).toHaveLength(17);
  });

  it("leaves an A chunk's three buffers alive when phase 1's map rejects; everything else is destroyed", async () => {
    const gpu = await ready(2); // the second map: phase 1, the first A chunk's second B tile
    const r = rng(6);
    const a = sphere(r, 300);
    const [t] = sphere(r, 1);
    await expect(gpu.gpuFindTopMidpoints(a, sphere(rng(7), 17000), t, 5, 0)).rejects.toThrow('fake map failure');
    const created = new Map(fake!.trace.filter((e) => e[0] === 'createBuffer').map((e) => [e[1], [e[2], e[3]]]));
    const destroyed = new Set(fake!.trace.filter((e) => e[0] === 'destroy').map((e) => e[1]));
    const alive = [...created].filter(([id]) => !destroyed.has(id)).map(([, sizeUsage]) => sizeUsage);
    expect(alive).toEqual([
      [300 * 16, BufferUsage.STORAGE | BufferUsage.COPY_DST], // the A chunk
      [300 * 16, BufferUsage.STORAGE | BufferUsage.COPY_SRC], // its output
      [300 * 16, BufferUsage.MAP_READ | BufferUsage.COPY_DST], // its read-back
    ]);
    expect(created.size).toBe(8); // target, counts, threshold, two B tiles, and those three
  });

  it("destroys every buffer when phase 2's map rejects", async () => {
    const gpu = await ready(2); // one B tile: the first map is phase 1's, the second phase 2's
    const r = rng(6);
    const [t] = sphere(r, 1);
    await expect(gpu.gpuFindTopMidpoints(sphere(r, 300), sphere(r, 300), t, 5, 0)).rejects.toThrow('fake map failure');
    const created = fake!.trace.filter((e) => e[0] === 'createBuffer').map((e) => e[1]);
    const destroyed = fake!.trace.filter((e) => e[0] === 'destroy').map((e) => e[1]);
    expect(created).toHaveLength(10);
    expect(new Set(destroyed)).toEqual(new Set(created));
  });
});
