// gpu-geo.ts's device handling, spelled out (gpu.golden.test.ts pins the same paths against their
// recording by digest). Each test gets a fresh copy of the module, whose device and init promise
// are module state, and a fresh fake GPU.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type FakeGpu, type FakeGpuOptions, installFakeGpu } from './fake-gpu.test-utils';

let fake: FakeGpu | null = null;
let log: ReturnType<typeof vi.spyOn>;
let warn: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;

async function fresh(opts?: FakeGpuOptions) {
  fake = installFakeGpu(opts);
  vi.resetModules();
  const base = await import('@tpg-kit/base');
  base.perfConfig.enabled = false;
  return import('./index');
}
const calls = (name: string) => (fake?.trace ?? []).filter((e) => e[0] === name);
const messages = (spy: ReturnType<typeof vi.spyOn>) => spy.mock.calls.map((c: unknown[]) => c[0]);

beforeEach(() => {
  log = vi.spyOn(console, 'log').mockImplementation(() => {});
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  error = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  fake?.restore();
  fake = null;
  vi.restoreAllMocks();
});

describe('isGpuAvailable', () => {
  it('says whether navigator.gpu exists, and asks it nothing', async () => {
    expect((await fresh()).isGpuAvailable()).toBe(true);
    expect(fake?.trace).toEqual([]);
    expect((await fresh({ available: false })).isGpuAvailable()).toBe(false);
  });
});

describe('before initGpu', () => {
  it('has no device, no limits, and a search rejects', async () => {
    const gpu = await fresh();
    expect(gpu.isGpuReady()).toBe(false);
    expect(gpu.getGpuDevice()).toBeNull();
    expect(gpu.getGpuLimits()).toBeNull();
    const search = gpu.gpuFindTopMidpoints([{ lat: 0, lng: 0 }], [{ lat: 1, lng: 1 }], { lat: 0, lng: 1 }, 1);
    await expect(search).rejects.toThrow('GPU not initialized');
    expect(fake?.trace).toEqual([]);
  });
});

describe('initGpu', () => {
  it("asks for a high-performance adapter, then a device with the adapter's buffer limits", async () => {
    const gpu = await fresh({ adapterLimits: { maxBufferSize: 2 ** 30, maxStorageBufferBindingSize: 2 ** 29 } });
    expect(await gpu.initGpu()).toBe(true);
    expect(fake?.trace).toEqual([
      ['requestAdapter', JSON.stringify({ powerPreference: 'high-performance' })],
      ['requestDevice', JSON.stringify({ requiredLimits: { maxBufferSize: 2 ** 30, maxStorageBufferBindingSize: 2 ** 29 } })],
    ]);
    expect(gpu.isGpuReady()).toBe(true);
    expect(gpu.getGpuDevice()).not.toBeNull();
    expect(gpu.getGpuLimits()).toEqual({ maxBufferSize: 2 ** 30, maxStorageBufferBindingSize: 2 ** 29 });
    expect(messages(log)).toEqual(['[GPU] Adapter: fakevendor fakearch (a fake adapter)', '[GPU] Device ready (maxBuffer: 1024MB, maxStorageBinding: 512MB)']);
  });

  it('asks once: concurrent calls share the request, and later calls reuse the device', async () => {
    const gpu = await fresh();
    expect(await Promise.all([gpu.initGpu(), gpu.initGpu(), gpu.initGpu()])).toEqual([true, true, true]);
    const device = gpu.getGpuDevice();
    expect(await gpu.initGpu()).toBe(true);
    expect(gpu.getGpuDevice()).toBe(device);
    expect(calls('requestAdapter')).toHaveLength(1);
    expect(calls('requestDevice')).toHaveLength(1);
  });

  it('resolves false without navigator.gpu', async () => {
    const gpu = await fresh({ available: false });
    expect(await gpu.initGpu()).toBe(false);
    expect(messages(warn)).toEqual(['[GPU] WebGPU not available in this browser']);
    expect(gpu.isGpuReady()).toBe(false);
  });

  it('resolves false without an adapter, and (a known limit) never asks again', async () => {
    const gpu = await fresh({ adapter: null });
    expect(await gpu.initGpu()).toBe(false);
    expect(messages(warn)).toEqual(['[GPU] No WebGPU adapter found']);
    expect(await gpu.initGpu()).toBe(false);
    expect(calls('requestAdapter')).toHaveLength(1);
  });

  it('resolves false when the device is refused, logging the error, and that sticks too', async () => {
    const gpu = await fresh({ requestDevice: 'reject' });
    expect(await gpu.initGpu()).toBe(false);
    expect(error.mock.calls).toHaveLength(1);
    expect(error.mock.calls[0][0]).toBe('[GPU] Failed to initialize:');
    expect((error.mock.calls[0][1] as Error).message).toBe('fake requestDevice failure');
    expect(await gpu.initGpu()).toBe(false);
    expect(calls('requestDevice')).toHaveLength(1);
    expect(gpu.isGpuReady()).toBe(false);
  });

  it('forgets a lost device, so the next call asks for a new one', async () => {
    const gpu = await fresh();
    await gpu.initGpu();
    const first = gpu.getGpuDevice();
    fake?.loseDevice('destroyed', 'gone');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(messages(error)).toEqual(['[GPU] Device lost: destroyed - gone']);
    expect(gpu.isGpuReady()).toBe(false);
    expect(gpu.getGpuLimits()).toBeNull();
    expect(await gpu.initGpu()).toBe(true);
    expect(gpu.getGpuDevice()).not.toBe(first);
    expect(calls('requestAdapter')).toHaveLength(2);
  });
});
