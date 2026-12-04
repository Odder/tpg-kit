// Loading: importing the package loads nothing, init() takes the .wasm as bytes or a Response,
// and readiness is a Readable that flips once. Each test file gets its own module instance, so
// these start from a module nobody has initialised yet.
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { getDistance, setGeoBackend } from '@tpg-kit/geo';
import { geoWasmBytes } from './equivalence.test-utils';

describe('importing @tpg-kit/geo-wasm', () => {
  it("doesn't load the generated module (it would need `self` at import)", async () => {
    const g = globalThis as { self?: unknown };
    const saved = g.self;
    delete g.self;
    try {
      vi.resetModules();
      const pkg = await import('./index');
      expect(pkg.isWasmReady()).toBe(false);
      expect(pkg.wasmReady.get()).toBe(false);
    } finally {
      g.self = saved;
    }
  });
});

describe('init', () => {
  it('leaves geo on plain JS until the module is ready, then flips wasmReady once', async () => {
    vi.resetModules();
    const pkg = await import('./index');
    const geo = await import('@tpg-kit/geo');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const a = { lat: 10, lng: 20 };
    const b = { lat: -5, lng: 40 };
    geo.setGeoBackend({ wasm: pkg.wasmKernels });
    try {
      const before = geo.getDistance(a, b);
      geo.setGeoBackend(null);
      expect(before).toBe(geo.getDistance(a, b)); // installed but not ready: turf answered
      geo.setGeoBackend({ wasm: pkg.wasmKernels });

      const seen: boolean[] = [];
      const unsubscribe = pkg.wasmReady.subscribe((v) => seen.push(v));
      expect(await pkg.init(geoWasmBytes())).toBe(true);
      expect(await pkg.initWasm()).toBe(true); // already loaded: no second load
      unsubscribe();

      expect(seen).toEqual([true]);
      expect(pkg.isWasmReady()).toBe(true);
      expect(pkg.isThreadPoolReady()).toBe(false); // no `threads`, no pool
      expect(pkg.wasmThreadCount()).toBe(1); // rayon runs on the calling thread
      expect(geo.getDistance(a, b)).toBe(pkg.wasmDistance(a, b));
      expect(geo.getDistance(a, b)).not.toBe(before);
    } finally {
      geo.setGeoBackend(null);
      warn.mockRestore();
    }
  });

  it('takes the .wasm as a Response too', async () => {
    vi.resetModules();
    const pkg = await import('./index');
    const response = new Response(readFileSync(new URL('./wasm/geo_wasm_bg.wasm', import.meta.url)), {
      headers: { 'content-type': 'application/wasm' },
    });
    expect(await pkg.init(response)).toBe(true);
    expect(pkg.wasmDistance({ lat: 0, lng: 0 }, { lat: 0, lng: 1 })).toBeCloseTo(111.1949266, 6);
  });

  it('the wrappers refuse to run before init', async () => {
    vi.resetModules();
    const pkg = await import('./index');
    expect(() => pkg.wasmDistance({ lat: 0, lng: 0 }, { lat: 1, lng: 1 })).toThrow('WASM not initialized');
    expect(() => pkg.wasmThreadCount()).toThrow('WASM not initialized');
    expect(pkg.wasmFindClosestDistances([], [], 'point', 0)).toBeNull();
    expect(pkg.wasmComputeVoronoi([])).toBeNull();
    setGeoBackend(null);
    expect(getDistance({ lat: 0, lng: 0 }, { lat: 0, lng: 1 })).toBeGreaterThan(0);
  });
});
