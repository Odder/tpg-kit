// The platform the shell installs at start-up, before the first render (D31, D44, D47): every slot
// the lower packages hold, filled from the site's config, plus the dev handles.
//
// - @tpg-kit/ui: setUiPlatform({ storage: localStorage, twemojiBaseUrl, onStorageError }). A storage
//   that refuses a call is reported to the shell's storage notice (./storage-notice.ts), and where
//   the browser won't even hand localStorage over (site data blocked), the storage given is one that
//   refuses every call, so the first thing that asks is what's reported.
// - @tpg-kit/geo: setGeoBackend (the WebGPU kernels, the site's WASM kernels, and the user's compute
//   backend), then the WASM module's init with threads ("[Geo] WASM not available, using JS
//   fallback" when it fails). setLandLoader(loadLandCheck).
// - @tpg-kit/geocoder: setGeocoderPlatform (the data folder, fetch, the user's geocoding source, the
//   site's decoding Worker). @tpg-kit/targets: setOsmMaps(osmMaps) and setBoundariesLoader (the
//   loader: the offline verifier's embedded copy, the file: refusal, then the served file with its
//   ?v= token and "Failed to load country boundaries (n)").
// - @tpg-kit/browser: setCsvBytesParser (the WASM byte parser), setGoogleMapsKey, and one tracker
//   importer for the tracker store, over the site's parse Worker, made on first use (its module is
//   its own chunk, loaded then); and the photo decoder over the site's decode Worker (./photos.ts).
// - window.__perf in every build; window.__tpgMap (onMapCreated, which the map settings call) only
//   when the site says it's a dev build.
//
// The WASM module comes from the site (SitePlatform.wasm), not from an import here: its thread pool
// spawns ES-module Workers, which only the site's bundler config can allow (D35).
//
// Two of the slots read user settings (the compute backend, the geocoding source): the site install
// passes the settings store's plain readers (./settings: computeBackendNow, geocodingSourceNow), asked
// on every call. Plain, because a slot is asked from wherever the kernel or the geocoder was called:
// an effect's second half (ui/widgets' TargetCard prefetches its targets' places there, and the first
// of those loads the geocoder, which asks for its source), or a promise. Nothing tracks a read
// there: a signal's accessor would draw Solid's warning, and has nothing to offer, as each call asks
// again.

import { clearAggregates, getAggregateStats, perfConfig, printAggregateSummary } from '@tpg-kit/base';
import { setGoogleMapsKey } from '@tpg-kit/browser';
import { type CsvBytesParser, setCsvBytesParser } from '@tpg-kit/browser/datasets';
import { type ComputeBackend, type GeoBackend, setGeoBackend, setLandLoader } from '@tpg-kit/geo';
import { gpuKernels } from '@tpg-kit/geo-gpu';
import { createGeocoderClient, type GeocoderPlatform, type GeocodingSource, loadLandCheck, osmMaps, setGeocoderPlatform } from '@tpg-kit/geocoder';
import { type BoundariesLoader, COUNTRIES_VERSION, setBoundariesLoader, setOsmMaps } from '@tpg-kit/targets';
import { setUiPlatform, type UiPlatform, type UiStorage } from '@tpg-kit/ui';
import { installPhotoDecoder } from './photos';
import { installTrackerImporter } from './tracker/importer';
import { reportStorageFailure } from './storage-notice';
import type { SiteConfig } from './types';

export { trackerImporter } from './tracker/importer';

/** The user settings two slots read, asked on every call: plain readers, never a signal's accessor (above). */
export interface PlatformSettings {
  computeBackend(): ComputeBackend;
  geocodingSource(): GeocodingSource;
}

/** The browser's localStorage, or undefined where reading it throws (blocked site data) or there's none. */
export function browserStorage(): UiStorage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

/**
 * What stands in for localStorage where the browser refuses to hand it over, or null where it's
 * there or there's no browser: a storage whose every call throws the browser's own error, so
 * @tpg-kit/ui reports the first call something makes (onStorageError) instead of remembering nothing
 * without a word.
 */
export function refusedStorage(): UiStorage | null {
  try {
    void (typeof localStorage === 'undefined' ? undefined : localStorage);
    return null;
  } catch (error) {
    const refuse = (): never => {
      throw error;
    };
    return { getItem: refuse, setItem: refuse };
  }
}

/** setUiPlatform's argument: the collapse states in localStorage, and the site's Twemoji folder. */
export function uiPlatformFor(site: SiteConfig, storage: UiStorage | undefined = browserStorage()): UiPlatform {
  const twemojiBaseUrl = site.platform?.twemojiBaseUrl;
  return { ...(storage ? { storage } : {}), ...(twemojiBaseUrl === undefined ? {} : { twemojiBaseUrl }) };
}

/** setGeoBackend's argument: WebGPU always, the WASM and Delusional kernels when the site gives the module. */
export function geoBackendFor(site: SiteConfig, settings: PlatformSettings): GeoBackend {
  const wasm = site.platform?.wasm?.module;
  return {
    computeBackend: () => settings.computeBackend(),
    gpu: gpuKernels,
    ...(wasm ? { wasm: wasm.wasmKernels, delusional: wasm.delusionalKernels } : {}),
  };
}

/** setGeocoderPlatform's argument, or null without a data folder. */
export function geocoderPlatformFor(site: SiteConfig, settings: PlatformSettings): GeocoderPlatform | null {
  const baseUrl = site.platform?.dataUrl;
  if (baseUrl === undefined) return null;
  const spawn = site.platform?.workers?.geocoder;
  return {
    baseUrl,
    // The global fetch, looked up at each call.
    fetch: (url) => fetch(url),
    source: () => settings.geocodingSource(),
    ...(spawn ? { client: () => createGeocoderClient(spawn()) } : {}),
  };
}

// The boundaries loader. Its URL is built from the data folder by boundariesUrlFor, which the root
// entry exports: the verify page bakes the same file into its offline verifier, so there's one URL
// for the dataset. targets normalises the features and caches.

/**
 * A boundaries dataset baked into the single-file offline verifier (the verify
 * page's download handler fills the #fairdraw-dataset placeholder). The saved
 * file must never fetch — it's airgapped except for drand — and embedding also
 * pins the exact dataset bytes the draw was committed against.
 */
function embeddedBoundaries(): GeoJSON.FeatureCollection | null {
  try {
    const text = typeof document !== 'undefined' ? document.getElementById('fairdraw-dataset')?.textContent : null;
    const parsed = text ? (JSON.parse(text) as GeoJSON.FeatureCollection | null) : null;
    return parsed?.type === 'FeatureCollection' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * The country boundaries a draw is committed against, in the site's data folder, with its version
 * token; null without a data folder. The loader
 * below fetches it, and the verify page bakes it into the offline verifier.
 */
export function boundariesUrlFor(site: Pick<SiteConfig, 'platform'>): string | null {
  const dataUrl = site.platform?.dataUrl;
  return dataUrl === undefined ? null : `${dataUrl}countries-10m.geojson?v=${COUNTRIES_VERSION}`;
}

/** setBoundariesLoader's argument, or null without a data folder. */
export function boundariesLoaderFor(site: SiteConfig): BoundariesLoader | null {
  const BOUNDARIES_URL = boundariesUrlFor(site);
  if (BOUNDARIES_URL === null) return null;
  return async () => {
    let geojson = embeddedBoundaries();
    if (!geojson) {
      // The offline verifier must not fetch — a boundaries draw only verifies
      // when the dataset was baked in at download time.
      if (typeof location !== 'undefined' && location.protocol === 'file:') {
        throw new Error(
          'This draw samples within country boundaries, which are not baked into this file — ' +
            "download the offline verifier from the draw's verify link (it embeds the map data).",
        );
      }
      const response = await fetch(BOUNDARIES_URL);
      if (!response.ok) throw new Error(`Failed to load country boundaries (${response.status})`);
      geojson = (await response.json()) as GeoJSON.FeatureCollection;
    }
    return geojson;
  };
}

/** setCsvBytesParser's argument, or null without the WASM module. */
export function csvBytesParserFor(site: SiteConfig): CsvBytesParser | null {
  const wasm = site.platform?.wasm?.module;
  return wasm ? { isReady: wasm.isWasmReady, parseBytes: wasm.wasmParseCSVBytes } : null;
}

let installed: { site: SiteConfig } | null = null;

/** Fill every slot from the site (the site install calls it once, before the first render). */
export function installPlatform(site: SiteConfig, settings: PlatformSettings): void {
  // The primitives read their storage when they mount, so this comes first.
  // A storage that fails tells the shell's notice, a blocked one included.
  setUiPlatform({ ...uiPlatformFor(site, browserStorage() ?? refusedStorage() ?? undefined), onStorageError: reportStorageFailure });

  // On window in every build.
  if (typeof window !== 'undefined') {
    (window as unknown as { __perf: unknown }).__perf = {
      config: perfConfig,
      getStats: getAggregateStats,
      printSummary: printAggregateSummary,
      clear: clearAggregates,
    };
  }

  setGeoBackend(geoBackendFor(site, settings));
  const wasm = site.platform?.wasm;
  if (wasm) {
    const threads = wasm.threads ?? (navigator.hardwareConcurrency || 4);
    // Initialize WASM in background
    wasm.module.init(wasm.source, { threads }).catch(() => console.warn('[Geo] WASM not available, using JS fallback'));
  }
  setLandLoader(loadLandCheck);

  const geocoder = geocoderPlatformFor(site, settings);
  if (geocoder) setGeocoderPlatform(geocoder);
  setOsmMaps(osmMaps);
  const boundaries = boundariesLoaderFor(site);
  if (boundaries) setBoundariesLoader(boundaries);

  const csv = csvBytesParserFor(site);
  if (csv) setCsvBytesParser(csv);
  setGoogleMapsKey(site.platform?.googleMapsKey);

  // The one tracker importer (trackerImporter(), ./tracker/importer.ts), made on first use.
  installTrackerImporter(site.platform?.workers?.trackerParse);
  // The photo decoder (photoDecoder(), ./photos.ts), over the site's decode Worker (D41, D60).
  installPhotoDecoder(site.platform?.workers?.photoDecode);
  installed = { site };
}

/**
 * What the map settings' onMapCreated calls (D46) with each map <Map> makes: the dev handle for
 * debugging and automation (queryRenderedFeatures etc.), set only in a dev build (site.dev), as the
 * old Map.tsx set it under import.meta.env.DEV (its line 458).
 */
export function onMapCreated(map: unknown): void {
  if (installed?.site.dev === true) (window as unknown as { __tpgMap: unknown }).__tpgMap = map;
}
