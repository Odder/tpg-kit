// What the classic Midpoint tests put in for the modules the pages read: the stand-ins of
// midpoint.world.test-utils.ts (the settings, WASM and the GPU, the geocoder, the places, the
// simulations) and the probes of midpoint.probes.test-utils.tsx (the map's components, the widgets the
// pages open). A test file declares each one itself (vi.mock is hoisted only in the test file):
//
//   vi.mock('@tpg-kit/map', (o) => import('./midpoint.mocks.test-utils').then((m) => m.mocks['@tpg-kit/map'](o)));
//
// and a test that makes a module registry of its own declares them all with vi.doMock, from `mocks`
// (attribution.test.tsx). Every factory reaches the probes and the world lazily, and nothing here imports
// a module it stands in for.

/** vitest's `importOriginal`: the module as it is. */
export type Original = <T = object>() => Promise<T>;
type Factory = (original: Original) => Promise<object>;
/** The factories by module, each one typed as a factory whatever it takes. */
const byModule = <Id extends string>(factories: Record<Id, Factory>) => factories;

const probes = () => import('./midpoint.probes.test-utils');
const world = () => import('./midpoint.world.test-utils');

export const mocks = byModule({
  '@tpg-kit/shell/settings': async () => {
    const w = await world();
    return {
      mapTheme: w.mapTheme,
      computeBackend: w.computeBackend,
      setSettings: w.setSettings,
      landOnlyDerived: w.landOnlyDerived,
      filterLandOnly: w.filterLandOnly,
      distanceUnit: w.distanceUnit,
      distanceFormat: w.distanceFormat,
      formatDistance: w.formatDistance,
      convertDistance: w.convertDistance,
      kmFromDisplay: w.kmFromDisplay,
      getDistanceUnitLabel: w.getDistanceUnitLabel,
      intervalPresets: w.intervalPresets,
      ringPresets: w.ringPresets,
    };
  },
  '@tpg-kit/geo-wasm': async (original) => {
    const w = await world();
    return {
      ...(await original()),
      initWasm: w.initWasm,
      isWasmReady: w.isWasmReady,
      wasmFindTopMidpoints: w.wasmFindTopMidpoints,
      wasmComputeAllMidpointsFast: w.wasmComputeAllMidpointsFast,
      wasmGenerateMergedContours: w.wasmGenerateMergedContours,
      initDelusional: w.initDelusional,
      isDelusionalReady: w.isDelusionalReady,
      delusionalFindTopMidpoints: w.delusionalFindTopMidpoints,
    };
  },
  '@tpg-kit/geo-gpu': async (original) => {
    const w = await world();
    return {
      ...(await original()),
      initGpu: w.initGpu,
      isGpuReady: w.isGpuReady,
      isGpuAvailable: w.isGpuAvailable,
      gpuFindTopMidpoints: w.gpuFindTopMidpoints,
    };
  },
  '@tpg-kit/geocoder': async (original) => ({ ...(await original()), loadGeocoder: (await world()).loadGeocoder }),
  '@tpg-kit/import': async (original) => ({ ...(await original()), identifyLocationsBatch: (await world()).identifyLocationsBatch }),
  '@tpg-kit/geo': async (original) => {
    const w = await world();
    return {
      ...(await original()),
      runTPGSimulation: w.runTPGSimulation,
      runCoverageSimulation: w.runCoverageSimulation,
      runDistanceSimulationPerTeam: w.runDistanceSimulationPerTeam,
      runGauntletSimulation: w.runGauntletSimulation,
      runDistanceSimulation: w.runDistanceSimulation,
    };
  },
  '@tpg-kit/map': async (original) => ({ ...(await original()), ...(await probes()).mapProbes }),
  '@tpg-kit/widgets': async (original) => ({ ...(await original()), ...(await probes()).widgetProbes }),
});
