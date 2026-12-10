// The slots' contracts, pinned at the type level (`pnpm typecheck` compiles this file): each setter
// the shell installs takes exactly the argument type below, and what the shell builds for it fits.
// A lower package that changes a slot's type fails here, so the shell is updated with it. (The
// built Services and MapSettings are pinned in contract.types.test.ts.)
import type { CsvBytesParser, setCsvBytesParser } from '@tpg-kit/browser/datasets';
import type { setGoogleMapsKey } from '@tpg-kit/browser';
import type { createDecodeClient, DecodeClient, DecodeWorkerLike } from '@tpg-kit/browser/photos';
import type { createTrackerImporter } from '@tpg-kit/browser/players';
import type { DelusionalKernels, GeoBackend, LandCheck, setGeoBackend, setLandLoader, WasmKernels } from '@tpg-kit/geo';
import type * as GeoWasm from '@tpg-kit/geo-wasm';
import type { GeocoderPlatform, loadLandCheck, osmMaps, setGeocoderPlatform, WorkerLike } from '@tpg-kit/geocoder';
import type { BoundariesLoader, OsmMaps, setBoundariesLoader, setOsmMaps } from '@tpg-kit/targets';
import type { TrackerParseWorker } from '@tpg-kit/tracker';
import type { setUiPlatform, UiPlatform, UiStorage, UiStorageFailure } from '@tpg-kit/ui';
import { describe, expectTypeOf, it } from 'vitest';
import type { photoDecoder } from './photos';
import type { boundariesLoaderFor, csvBytesParserFor, geoBackendFor, geocoderPlatformFor, uiPlatformFor } from './platform';
import type { GeoWasmModule, SitePlatform } from './types';

describe('the slots the shell installs', () => {
  it("@tpg-kit/ui's setUiPlatform takes a UiPlatform, which uiPlatformFor builds", () => {
    expectTypeOf<Parameters<typeof setUiPlatform>>().toEqualTypeOf<[platform: UiPlatform | null]>();
    expectTypeOf<UiPlatform>().toEqualTypeOf<{ storage?: UiStorage; onStorageError?: (failure: UiStorageFailure) => void; twemojiBaseUrl?: string }>();
    expectTypeOf<ReturnType<typeof uiPlatformFor>>().toEqualTypeOf<UiPlatform>();
    // The shell passes localStorage.
    expectTypeOf<Storage>().toMatchTypeOf<UiStorage>();
  });

  it("@tpg-kit/geo's setGeoBackend and setLandLoader", () => {
    expectTypeOf<Parameters<typeof setGeoBackend>>().toEqualTypeOf<[backend: GeoBackend | null]>();
    expectTypeOf<ReturnType<typeof geoBackendFor>>().toEqualTypeOf<GeoBackend>();
    expectTypeOf<Parameters<typeof setLandLoader>>().toEqualTypeOf<[load: (() => Promise<LandCheck | null>) | null]>();
    expectTypeOf<typeof loadLandCheck>().toMatchTypeOf<() => Promise<LandCheck | null>>();
  });

  it("the site's WASM module is @tpg-kit/geo-wasm's, and its kernels are what geo's slot takes", () => {
    expectTypeOf<GeoWasmModule['init']>().toEqualTypeOf<typeof GeoWasm.init>();
    expectTypeOf<GeoWasmModule['wasmKernels']>().toMatchTypeOf<WasmKernels>();
    expectTypeOf<GeoWasmModule['delusionalKernels']>().toMatchTypeOf<DelusionalKernels>();
    expectTypeOf<Pick<GeoWasmModule, 'isWasmReady' | 'wasmParseCSVBytes'>>().toMatchTypeOf<{
      isWasmReady: CsvBytesParser['isReady'];
      wasmParseCSVBytes: CsvBytesParser['parseBytes'];
    }>();
    expectTypeOf<NonNullable<SitePlatform['wasm']>['source']>().toEqualTypeOf<GeoWasm.InitInput | undefined>();
  });

  it("@tpg-kit/geocoder's setGeocoderPlatform, and the site's geocoder Worker", () => {
    expectTypeOf<Parameters<typeof setGeocoderPlatform>>().toEqualTypeOf<[p: GeocoderPlatform | null]>();
    expectTypeOf<ReturnType<typeof geocoderPlatformFor>>().toEqualTypeOf<GeocoderPlatform | null>();
    expectTypeOf<NonNullable<NonNullable<SitePlatform['workers']>['geocoder']>>().toEqualTypeOf<() => WorkerLike>();
    expectTypeOf<Worker>().toMatchTypeOf<WorkerLike>();
  });

  it("@tpg-kit/targets' setBoundariesLoader and setOsmMaps", () => {
    expectTypeOf<Parameters<typeof setBoundariesLoader>>().toEqualTypeOf<[load: BoundariesLoader | null]>();
    expectTypeOf<ReturnType<typeof boundariesLoaderFor>>().toEqualTypeOf<BoundariesLoader | null>();
    expectTypeOf<Parameters<typeof setOsmMaps>>().toEqualTypeOf<[maps: OsmMaps | null]>();
    expectTypeOf<typeof osmMaps>().toMatchTypeOf<OsmMaps>();
  });

  it("@tpg-kit/browser's setCsvBytesParser, setGoogleMapsKey and createTrackerImporter", () => {
    expectTypeOf<Parameters<typeof setCsvBytesParser>>().toEqualTypeOf<[parser: CsvBytesParser | null]>();
    expectTypeOf<ReturnType<typeof csvBytesParserFor>>().toEqualTypeOf<CsvBytesParser | null>();
    expectTypeOf<Parameters<typeof setGoogleMapsKey>>().toEqualTypeOf<[key: string | undefined]>();
    expectTypeOf<Parameters<typeof createTrackerImporter>>().toEqualTypeOf<[spawnParser?: (() => TrackerParseWorker) | undefined]>();
    expectTypeOf<NonNullable<NonNullable<SitePlatform['workers']>['trackerParse']>>().toEqualTypeOf<() => TrackerParseWorker>();
  });

  it("@tpg-kit/browser/photos' createDecodeClient, and the site's decode Worker (D41, D60)", () => {
    expectTypeOf<Parameters<typeof createDecodeClient>>().toEqualTypeOf<[spawnWorker: () => DecodeWorkerLike]>();
    expectTypeOf<NonNullable<NonNullable<SitePlatform['workers']>['photoDecode']>>().toEqualTypeOf<() => DecodeWorkerLike>();
    expectTypeOf<ReturnType<typeof photoDecoder>>().toEqualTypeOf<DecodeClient['decodeInWorker'] | undefined>();
  });
});
