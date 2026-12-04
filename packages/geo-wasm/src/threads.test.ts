// The thread pool (D35): it starts only when the app passes `threads`, and when it can't start
// (here: Node has no Worker; in a browser: no cross-origin isolation), the module stays ready and
// runs single-threaded.
import { describe, expect, it, vi } from 'vitest';
import { init, isThreadPoolReady, isWasmReady, wasmFindTopMidpoints, wasmThreadCount } from './index';
import { geoWasmBytes } from './equivalence.test-utils';

describe('init with threads', () => {
  it('falls back to one thread when the pool cannot start', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(await init(geoWasmBytes(), { threads: 2 })).toBe(true);
      expect(warn).toHaveBeenCalledWith(
        '[WASM] Thread pool not available, running single-threaded. Enable COOP/COEP headers for multithreading.',
        expect.anything(),
      );
    } finally {
      warn.mockRestore();
    }
    expect(isWasmReady()).toBe(true);
    expect(isThreadPoolReady()).toBe(false);
    expect(wasmThreadCount()).toBe(1);
    const top = wasmFindTopMidpoints(
      [
        { lat: 48.85, lng: 2.35 },
        { lat: 51.5, lng: -0.12 },
      ],
      [
        { lat: 41.9, lng: 12.5 },
        { lat: 52.5, lng: 13.4 },
      ],
      { lat: 47, lng: 8 },
      2,
    );
    expect(top).toHaveLength(2);
  });
});
