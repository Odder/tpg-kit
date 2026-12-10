// What the classic Closest tests put in for the modules the page reads: the probes of
// closest.probes.test-utils.tsx for the map, its layers and five widgets, and the stand-ins of
// closest.world.test-utils.ts for the rest. A test file declares each one itself (vi.mock is hoisted only
// in the test file):
//
//   vi.mock('@tpg-kit/map', (o) => import('./closest.mocks.test-utils').then((m) => m.mocks['@tpg-kit/map'](o)));
//
// and a test that makes a module registry of its own declares them all with vi.doMock, from `mocks`
// (attribution.test.tsx). Every factory reaches the probes and the world lazily, and nothing here imports
// a module it stands in for.

/** vitest's `importOriginal`: the module as it is. */
export type Original = <T = object>() => Promise<T>;
type Factory = (original: Original) => Promise<object>;
/** The factories by module, each one typed as a factory whatever it takes. */
const byModule = <Id extends string>(factories: Record<Id, Factory>) => factories;

const probes = () => import('./closest.probes.test-utils');
const world = () => import('./closest.world.test-utils');

export const mocks = byModule({
  // The map, its menu, layers and option builders: the cases' probes.
  '@tpg-kit/map': async (original) => {
    const p = await probes();
    const { Map, MapDisplayOptions, LayerIcons, getKmlLayerOption, getPolygonFilterLayerOption } = p;
    const {
      MarkerLayer,
      CircleLayer,
      ArcLayer,
      BatchedArcLayer,
      BatchedCircleLayer,
      BatchedMarkerLayer,
      VoronoiLayer,
      PlayerVoronoiLayer,
      ContourLayer,
      KmlOverlayLayer,
    } = p;
    return {
      ...(await original()),
      Map,
      MapDisplayOptions,
      LayerIcons,
      getKmlLayerOption,
      getPolygonFilterLayerOption,
      MarkerLayer,
      CircleLayer,
      ArcLayer,
      BatchedArcLayer,
      BatchedCircleLayer,
      BatchedMarkerLayer,
      VoronoiLayer,
      PlayerVoronoiLayer,
      ContourLayer,
      KmlOverlayLayer,
    };
  },
  '@tpg-kit/widgets': async (original) => {
    const { TargetCard, DataSourcePicker, PolygonFilter, DatasetsPlayers, TeamManagementModal } = await probes();
    return { ...(await original()), TargetCard, DataSourcePicker, PolygonFilter, DatasetsPlayers, TeamManagementModal };
  },
  '@tpg-kit/shell/settings': async () => {
    const {
      settings,
      setSettings,
      computeBackend,
      landOnlyDerived,
      mapTheme,
      distanceFormat,
      formatDistance,
      convertDistance,
      kmFromDisplay,
      getDistanceUnitLabel,
    } = await world();
    return {
      settings,
      setSettings,
      computeBackend,
      landOnlyDerived,
      mapTheme,
      distanceFormat,
      formatDistance,
      convertDistance,
      kmFromDisplay,
      getDistanceUnitLabel,
    };
  },
  '@tpg-kit/shell/sources': async () => {
    const { fetchPlayers, findPlayerByName, fetchPlayerData } = await world();
    return { fetchPlayers, findPlayerByName, fetchPlayerData };
  },
  '@tpg-kit/geocoder': async (original) => {
    const x = await world();
    return { ...(await original()), loadGeocoder: x.loadGeocoder, geocoderReady: x.geocoderReadyReadable };
  },
  '@tpg-kit/import': async (original) => ({ ...(await original()), identifyLocationsBatch: (await world()).identifyLocationsBatch }),
  '@tpg-kit/targets': async (original) => ({ ...(await original()), getLandSeedPool: (await world()).getLandSeedPool }),
  // The page's accelerators resolve without loading; geo-wasm's init (the strategy Worker's) is the real one.
  '@tpg-kit/geo-wasm': async (original) => ({
    ...(await original()),
    initWasm: () => Promise.resolve(false),
    initPointProximity: () => Promise.resolve(false),
    isPointProximityReady: () => false,
  }),
});
