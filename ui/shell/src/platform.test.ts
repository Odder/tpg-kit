// The platform install (D31, D44, D47): what the shell hands each slot, from the site's config, and
// the dev handles. The setters are spied on (the rest of each package is real), so a test reads
// exactly what was installed.
import { setGoogleMapsKey } from '@tpg-kit/browser';
import { setCsvBytesParser } from '@tpg-kit/browser/datasets';
import { createTrackerImporter } from '@tpg-kit/browser/players';
import { type GeoBackend, setGeoBackend, setLandLoader } from '@tpg-kit/geo';
import { type GeocoderPlatform, loadLandCheck, osmMaps, setGeocoderPlatform } from '@tpg-kit/geocoder';
import { type BoundariesLoader, COUNTRIES_VERSION, setBoundariesLoader, setOsmMaps } from '@tpg-kit/targets';
import { setUiPlatform, type UiPlatform } from '@tpg-kit/ui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GeoWasmModule, SiteConfig, ToolManifest } from './types';

vi.mock('@tpg-kit/geo', async (importOriginal) => ({ ...(await importOriginal<object>()), setGeoBackend: vi.fn(), setLandLoader: vi.fn() }));
vi.mock('@tpg-kit/geocoder', async (importOriginal) => ({ ...(await importOriginal<object>()), setGeocoderPlatform: vi.fn() }));
vi.mock('@tpg-kit/targets', async (importOriginal) => ({ ...(await importOriginal<object>()), setBoundariesLoader: vi.fn(), setOsmMaps: vi.fn() }));
vi.mock('@tpg-kit/browser', async (importOriginal) => ({ ...(await importOriginal<object>()), setGoogleMapsKey: vi.fn() }));
vi.mock('@tpg-kit/browser/datasets', async (importOriginal) => ({ ...(await importOriginal<object>()), setCsvBytesParser: vi.fn() }));
// The real module restores the local folder from IndexedDB when it's imported: not here.
vi.mock('@tpg-kit/browser/players', () => ({ createTrackerImporter: vi.fn(() => ({ runImport: vi.fn() })) }));
vi.mock('@tpg-kit/ui', () => ({ setUiPlatform: vi.fn() }));

const page: ToolManifest['routes'][number]['component'] = () => Promise.resolve({ default: () => null });
const settings = { computeBackend: vi.fn(() => 'gpu' as const), geocodingSource: vi.fn(() => 'delusional' as const) };

function wasmModule(init: GeoWasmModule['init'] = vi.fn(() => Promise.resolve(true))): GeoWasmModule {
  return {
    init,
    wasmKernels: { isReady: () => true } as unknown as GeoWasmModule['wasmKernels'],
    delusionalKernels: { isMidpointReady: () => false } as unknown as GeoWasmModule['delusionalKernels'],
    isWasmReady: vi.fn(() => true),
    wasmParseCSVBytes: vi.fn(() => Promise.resolve([])),
  };
}

function site(platform: SiteConfig['platform'], rest: Partial<SiteConfig> = {}): SiteConfig {
  return {
    name: 'Test site',
    description: 'A site for the tests.',
    home: '/alpha',
    nav: [],
    tools: [{ id: 'alpha', title: 'Alpha', description: 'An alpha.', status: 'stable', routes: [{ path: '/alpha', component: page }] }],
    platform,
    ...rest,
  };
}

const lastArg = <T>(fn: unknown): T => (vi.mocked(fn as (a: T) => void).mock.calls.at(-1) as [T])[0];
type Globals = { window?: unknown; localStorage?: unknown; document?: unknown; location?: unknown };
const g = globalThis as Globals;

/** A fresh platform module, with the instances of the unmocked packages it sees (base, geo-gpu). */
async function freshPlatform() {
  vi.resetModules();
  const platform = await import('./platform');
  const { gpuKernels } = await import('@tpg-kit/geo-gpu');
  const base = await import('@tpg-kit/base');
  return { ...platform, gpuKernels, base };
}

beforeEach(() => {
  vi.clearAllMocks();
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete g.window;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: undefined });
  delete g.localStorage;
});

describe('installPlatform, with everything the site can give', () => {
  it('fills every slot from the site', async () => {
    const { installPlatform, trackerImporter, gpuKernels } = await freshPlatform();
    const module = wasmModule();
    const geocoderWorker = { postMessage: vi.fn(), terminate: vi.fn(), onmessage: null, onerror: null };
    const spawnGeocoder = vi.fn(() => geocoderWorker);
    const spawnParser = vi.fn();
    installPlatform(
      site({
        dataUrl: 'https://site.example.invalid/data/',
        workers: { geocoder: spawnGeocoder, trackerParse: spawnParser },
        wasm: { module, source: 'https://site.example.invalid/geo.wasm', threads: 6 },
        googleMapsKey: 'maps-key-a',
        twemojiBaseUrl: 'https://cdn.example.invalid/twemoji/',
      }),
      settings,
    );

    // @tpg-kit/ui: localStorage and the Twemoji folder.
    const { reportStorageFailure } = await import('./storage-notice');
    expect(lastArg(setUiPlatform)).toEqual({
      storage: globalThis.localStorage,
      twemojiBaseUrl: 'https://cdn.example.invalid/twemoji/',
      onStorageError: reportStorageFailure,
    });

    // @tpg-kit/geo: the kernels, the user's backend asked on every call, then init with threads.
    const backend = lastArg<GeoBackend>(setGeoBackend);
    expect(backend.gpu).toBe(gpuKernels);
    expect(backend.wasm).toBe(module.wasmKernels);
    expect(backend.delusional).toBe(module.delusionalKernels);
    expect(backend.computeBackend?.()).toBe('gpu');
    expect(settings.computeBackend).toHaveBeenCalledTimes(1);
    expect(module.init).toHaveBeenCalledWith('https://site.example.invalid/geo.wasm', { threads: 6 });
    expect(lastArg(setLandLoader)).toBe(loadLandCheck);

    // @tpg-kit/geocoder: the data folder, fetch, the source, the Worker made only when asked.
    const geocoder = lastArg<GeocoderPlatform>(setGeocoderPlatform);
    expect(geocoder.baseUrl).toBe('https://site.example.invalid/data/');
    expect(geocoder.source?.()).toBe('delusional');
    expect(spawnGeocoder).not.toHaveBeenCalled();
    const client = geocoder.client?.();
    expect(spawnGeocoder).toHaveBeenCalledTimes(1);
    expect(client?.alive).toBe(true);
    const fetch = vi.fn(() => Promise.resolve({ ok: true, status: 200 }));
    vi.stubGlobal('fetch', fetch);
    await geocoder.fetch('https://site.example.invalid/data/x.bin');
    expect(fetch).toHaveBeenCalledWith('https://site.example.invalid/data/x.bin');

    // @tpg-kit/targets: the OSM maps and the boundaries loader.
    expect(lastArg(setOsmMaps)).toBe(osmMaps);
    expect(typeof lastArg(setBoundariesLoader)).toBe('function');

    // @tpg-kit/browser: the CSV byte parser, the Maps key, one tracker importer, made on first use.
    expect(lastArg(setCsvBytesParser)).toEqual({ isReady: module.isWasmReady, parseBytes: module.wasmParseCSVBytes });
    expect(lastArg(setGoogleMapsKey)).toBe('maps-key-a');
    expect(createTrackerImporter).not.toHaveBeenCalled();
    const first = trackerImporter();
    expect(trackerImporter()).toBe(first);
    expect(await first).toBe(vi.mocked(createTrackerImporter).mock.results[0]?.value);
    expect(createTrackerImporter).toHaveBeenCalledTimes(1);
    expect(createTrackerImporter).toHaveBeenCalledWith(spawnParser);
    expect(await trackerImporter()).toBe(await first);
    expect(createTrackerImporter).toHaveBeenCalledTimes(1);
  });

  it('installs the ui platform before anything else (the primitives read it when they mount)', async () => {
    const { installPlatform } = await freshPlatform();
    installPlatform(site({ dataUrl: 'https://site.example.invalid/data/', wasm: { module: wasmModule() } }), settings);
    const first = vi.mocked(setUiPlatform).mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY;
    for (const other of [setGeoBackend, setLandLoader, setGeocoderPlatform, setOsmMaps, setBoundariesLoader, setCsvBytesParser, setGoogleMapsKey]) {
      expect(vi.mocked(other).mock.invocationCallOrder[0]).toBeGreaterThan(first);
    }
  });
});

describe('installPlatform, with nothing but the defaults', () => {
  it('installs what needs no config, and leaves the rest empty', async () => {
    const { installPlatform } = await freshPlatform();
    installPlatform(site(undefined), { computeBackend: () => 'wasm', geocodingSource: () => 'openstreetmap' });
    expect(lastArg(setUiPlatform)).toEqual({ storage: globalThis.localStorage, onStorageError: (await import('./storage-notice')).reportStorageFailure });
    const backend = lastArg<GeoBackend>(setGeoBackend);
    expect(Object.keys(backend).sort()).toEqual(['computeBackend', 'gpu']);
    expect(backend.computeBackend?.()).toBe('wasm');
    expect(setLandLoader).toHaveBeenCalledWith(loadLandCheck);
    expect(setOsmMaps).toHaveBeenCalledWith(osmMaps);
    expect(setGeocoderPlatform).not.toHaveBeenCalled();
    expect(setBoundariesLoader).not.toHaveBeenCalled();
    expect(setCsvBytesParser).not.toHaveBeenCalled();
    expect(setGoogleMapsKey).toHaveBeenCalledWith(undefined);
    expect(createTrackerImporter).not.toHaveBeenCalled();
  });

  it('gives the ui platform no storage where there is none, or reading it throws', async () => {
    const { uiPlatformFor } = await freshPlatform();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('SecurityError: blocked');
      },
    });
    expect(uiPlatformFor(site(undefined))).toEqual({});
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: undefined });
    delete g.localStorage;
    expect(uiPlatformFor(site({ twemojiBaseUrl: 'https://cdn.example.invalid/t' }))).toEqual({ twemojiBaseUrl: 'https://cdn.example.invalid/t' });
  });
});

describe('a storage that fails', () => {
  it('is reported to the shell’s storage notice: once is enough, and later failures change nothing', async () => {
    const { installPlatform } = await freshPlatform();
    const { flush } = await import('solid-js');
    const notice = await import('./storage-notice');
    installPlatform(site(undefined), { computeBackend: () => 'wasm', geocodingSource: () => 'openstreetmap' });
    const { onStorageError } = lastArg<UiPlatform>(setUiPlatform);
    expect(notice.storageFailed()).toBe(false);
    expect(notice.storageNoticeShown()).toBe(false);
    onStorageError?.({ op: 'write', key: 'tpg_collapse_card-a', error: new Error('QuotaExceededError') });
    onStorageError?.({ op: 'read', key: 'tpg_sidebar_a', error: new Error('SecurityError') });
    flush();
    expect(notice.storageFailed()).toBe(true);
    expect(notice.storageNoticeShown()).toBe(true);
    // Put away, it stays away for the session, whatever fails next.
    notice.dismissStorageNotice();
    onStorageError?.({ op: 'write', key: 'tpg_collapse_card-b', error: new Error('QuotaExceededError') });
    flush();
    expect(notice.storageFailed()).toBe(true);
    expect(notice.storageNoticeShown()).toBe(false);
  });

  it('where the browser won’t hand localStorage over, the ui platform gets a storage that refuses every call with the browser’s error', async () => {
    const { installPlatform, refusedStorage } = await freshPlatform();
    expect(refusedStorage()).toBeNull();
    const blocked = new Error('SecurityError: blocked');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw blocked;
      },
    });
    installPlatform(site(undefined), { computeBackend: () => 'wasm', geocodingSource: () => 'openstreetmap' });
    const { storage } = lastArg<UiPlatform>(setUiPlatform);
    expect(() => storage?.getItem('tpg_collapse_card-a')).toThrow(blocked);
    expect(() => storage?.setItem('tpg_collapse_card-a', 'true')).toThrow(blocked);
    // No browser at all (no localStorage to refuse): no storage, and nothing to report.
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: undefined });
    delete g.localStorage;
    expect(refusedStorage()).toBeNull();
  });
});

describe('the WASM init', () => {
  it('asks for navigator.hardwareConcurrency threads, or 4 when the browser says nothing', async () => {
    const { installPlatform } = await freshPlatform();
    vi.stubGlobal('navigator', { hardwareConcurrency: 12 });
    const a = wasmModule();
    installPlatform(site({ wasm: { module: a } }), settings);
    expect(a.init).toHaveBeenCalledWith(undefined, { threads: 12 });
    vi.stubGlobal('navigator', { hardwareConcurrency: 0 });
    const b = wasmModule();
    installPlatform(site({ wasm: { module: b } }), settings);
    expect(b.init).toHaveBeenCalledWith(undefined, { threads: 4 });
  });

  it('warns with its fixed text when it fails, and throws nothing', async () => {
    const { installPlatform } = await freshPlatform();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    installPlatform(site({ wasm: { module: wasmModule(vi.fn(() => Promise.reject(new Error('no SharedArrayBuffer')))) } }), settings);
    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith('[Geo] WASM not available, using JS fallback'));
    warn.mockRestore();
  });
});

describe('the boundaries loader', () => {
  const URL_ = `https://site.example.invalid/data/countries-10m.geojson?v=${COUNTRIES_VERSION}`;
  const collection = { type: 'FeatureCollection', features: [] };
  const loader = async () => {
    const { boundariesLoaderFor } = await freshPlatform();
    return boundariesLoaderFor(site({ dataUrl: 'https://site.example.invalid/data/' })) as BoundariesLoader;
  };

  it('fetches the served file with its version token', async () => {
    const fetch = vi.fn(() => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(collection) }));
    vi.stubGlobal('fetch', fetch);
    expect(await (await loader())()).toEqual(collection);
    expect(fetch).toHaveBeenCalledWith(URL_);
  });

  it('fails with its fixed text when the file answers an error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve({ ok: false, status: 404 })),
    );
    await expect((await loader())()).rejects.toThrow(new Error('Failed to load country boundaries (404)'));
  });

  it('refuses to fetch from a file opened from disk, with its fixed text', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    vi.stubGlobal('location', { protocol: 'file:' });
    await expect((await loader())()).rejects.toThrow(
      new Error(
        "This draw samples within country boundaries, which are not baked into this file — download the offline verifier from the draw's verify link (it embeds the map data).",
      ),
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it("reads the offline verifier's embedded copy without fetching, and ignores one that isn't a FeatureCollection", async () => {
    const fetch = vi.fn(() => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ type: 'FeatureCollection', features: [1] }) }));
    vi.stubGlobal('fetch', fetch);
    let text = JSON.stringify(collection);
    vi.stubGlobal('document', { getElementById: (id: string) => (id === 'fairdraw-dataset' ? { textContent: text } : null) });
    expect(await (await loader())()).toEqual(collection);
    expect(fetch).not.toHaveBeenCalled();
    text = '{"type":"Feature"}';
    expect(await (await loader())()).toEqual({ type: 'FeatureCollection', features: [1] });
    text = 'not json';
    expect(await (await loader())()).toEqual({ type: 'FeatureCollection', features: [1] });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("isn't installed without a data folder", async () => {
    const { boundariesLoaderFor } = await freshPlatform();
    expect(boundariesLoaderFor(site({}))).toBeNull();
  });

  // (The root entry exports it; tools/verify's equivalence test reads it from there.)
  it("reads the one URL the root entry exports (boundariesUrlFor, the verify page's too); none without a data folder", async () => {
    const { boundariesUrlFor } = await freshPlatform();
    expect(boundariesUrlFor(site({ dataUrl: 'https://site.example.invalid/data/' }))).toBe(URL_);
    expect(boundariesUrlFor(site({ dataUrl: '/data/' }))).toBe(`/data/countries-10m.geojson?v=${COUNTRIES_VERSION}`);
    expect(boundariesUrlFor(site({}))).toBeNull();
  });
});

describe('the dev handles', () => {
  it('puts the perf handle on window in every build, with the four old members', async () => {
    const { installPlatform, base } = await freshPlatform();
    const { clearAggregates, getAggregateStats, perfConfig, printAggregateSummary } = base;
    vi.stubGlobal('window', {});
    installPlatform(site(undefined, { dev: false }), settings);
    expect((g.window as { __perf: unknown }).__perf).toEqual({
      config: perfConfig,
      getStats: getAggregateStats,
      printSummary: printAggregateSummary,
      clear: clearAggregates,
    });
    const handle = (g.window as { __perf: Record<string, unknown> }).__perf;
    expect(handle.config).toBe(perfConfig);
    expect(handle.getStats).toBe(getAggregateStats);
    expect(handle.printSummary).toBe(printAggregateSummary);
    expect(handle.clear).toBe(clearAggregates);
  });

  it('sets nothing on window where there is none', async () => {
    const { installPlatform } = await freshPlatform();
    expect(() => installPlatform(site(undefined), settings)).not.toThrow();
  });

  it('sets window.__tpgMap from onMapCreated only in a dev build', async () => {
    const map = { id: 'map-a' };
    for (const dev of [true, false, undefined]) {
      const { installPlatform, onMapCreated } = await freshPlatform();
      vi.stubGlobal('window', {});
      onMapCreated(map); // before the install: nothing
      expect((g.window as Record<string, unknown>).__tpgMap).toBeUndefined();
      installPlatform(site(undefined, dev === undefined ? {} : { dev }), settings);
      onMapCreated(map);
      expect((g.window as Record<string, unknown>).__tpgMap).toBe(dev === true ? map : undefined);
    }
  });
});

describe("the settings store's plain readers", () => {
  it("are what the two settings-backed slots ask, on every call: the user's settings, and the defaults before they're loaded", async () => {
    const { installPlatform } = await freshPlatform();
    const store = await import('./settings/settings');
    installPlatform(site({ dataUrl: 'https://site.example.invalid/data/' }), {
      computeBackend: store.computeBackendNow,
      geocodingSource: store.geocodingSourceNow,
    });
    const backend = lastArg<GeoBackend>(setGeoBackend);
    const geocoder = lastArg<GeocoderPlatform>(setGeocoderPlatform);
    expect(backend.computeBackend?.()).toBe('wasm');
    expect(geocoder.source?.()).toBe('openstreetmap');
    store.setSettings({ computeBackend: 'gpu', geocodingSource: 'delusional' });
    // A setting shows at Solid's next flush, a microtask after the write: what asks next gets it.
    (await import('solid-js')).flush();
    expect(backend.computeBackend?.()).toBe('gpu');
    expect(geocoder.source?.()).toBe('delusional');
  });

  // The geocoder asks for its source on its first load, wherever that was started: a card's effect,
  // in its second half (ui/widgets' TargetCard prefetches its targets' places there), or a promise.
  // Nothing tracks a read there, and Solid warns of a signal read so. The slots read no signal.
  it('are asked from an effect’s second half without a word from Solid, and answer with the setting as it is', async () => {
    const { installPlatform } = await freshPlatform();
    const store = await import('./settings/settings');
    const { createEffect, createRoot, createSignal, flush } = await import('solid-js');
    installPlatform(site({ dataUrl: 'https://site.example.invalid/data/' }), {
      computeBackend: store.computeBackendNow,
      geocodingSource: store.geocodingSourceNow,
    });
    const backend = lastArg<GeoBackend>(setGeoBackend);
    const geocoder = lastArg<GeocoderPlatform>(setGeocoderPlatform);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const asked: unknown[] = [];
    const [turn, setTurn] = createSignal(0);
    const dispose = createRoot((end) => {
      createEffect(turn, () => void asked.push([backend.computeBackend?.(), geocoder.source?.()]));
      return end;
    });
    flush();
    store.setSettings({ computeBackend: 'gpu', geocodingSource: 'delusional' });
    setTurn(1);
    flush();
    dispose();
    expect(asked).toEqual([
      ['wasm', 'openstreetmap'],
      ['gpu', 'delusional'],
    ]);
    expect(warn.mock.calls.map((call) => String(call[0]))).toEqual([]);
    warn.mockRestore();
  });
});

describe('the tracker importer', () => {
  it('is there only once the platform is installed', async () => {
    const { trackerImporter } = await freshPlatform();
    expect(() => trackerImporter()).toThrow('@tpg-kit/shell: the platform is not installed yet (installSite).');
  });

  it('is made on first use, once; a failed load is tried again on the next call', async () => {
    const { installPlatform, trackerImporter } = await freshPlatform();
    installPlatform(site(undefined), settings);
    const boom = new Error('chunk failed');
    vi.mocked(createTrackerImporter).mockImplementationOnce(() => {
      throw boom;
    });
    await expect(trackerImporter()).rejects.toBe(boom);
    const again = trackerImporter();
    const made = await again;
    expect(made).toBe(vi.mocked(createTrackerImporter).mock.results[1]?.value);
    expect(trackerImporter()).toBe(again);
    expect(createTrackerImporter).toHaveBeenCalledTimes(2);
    expect(createTrackerImporter).toHaveBeenLastCalledWith(undefined);
  });
});
