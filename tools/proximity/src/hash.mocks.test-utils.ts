// What the Hashed TPG tests put in for the modules the page reads: the probes of
// hash.probes.test-utils.tsx for the map, its layers and two widgets, and the stand-ins of
// hash.world.test-utils.ts for the rest. A test file declares each one itself (vi.mock is hoisted only in
// the test file):
//
//   vi.mock('@tpg-kit/map', (o) => import('./hash.mocks.test-utils').then((m) => m.mocks['@tpg-kit/map'](o)));
//
// and a test that makes a module registry of its own declares them all with vi.doMock, from `mocks`
// (attribution.test.tsx). Every factory reaches the probes and the world lazily, and nothing here imports
// a module it stands in for.

/** vitest's `importOriginal`: the module as it is. */
export type Original = <T = object>() => Promise<T>;
type Factory = (original: Original) => Promise<object>;
/** The factories by module, each one typed as a factory whatever it takes. */
const byModule = <Id extends string>(factories: Record<Id, Factory>) => factories;

const probes = () => import('./hash.probes.test-utils');
const world = () => import('./hash.world.test-utils');

export const mocks = byModule({
  // The map, its context, menu and layers: the cases' probes.
  '@tpg-kit/map': async (original) => {
    const p = await probes();
    const { Map, MapDisplayOptions, LayerIcons, useMapContext } = p;
    const { MarkerLayer, CircleLayer, ArcLayer, BatchedArcLayer, BatchedCircleLayer, BatchedMarkerLayer, PinLayer, ContourLayer, GeoJsonAreaLayer } = p;
    return {
      ...(await original()),
      Map,
      MapDisplayOptions,
      LayerIcons,
      useMapContext,
      MarkerLayer,
      CircleLayer,
      ArcLayer,
      BatchedArcLayer,
      BatchedCircleLayer,
      BatchedMarkerLayer,
      PinLayer,
      ContourLayer,
      GeoJsonAreaLayer,
    };
  },
  '@tpg-kit/widgets': async (original) => {
    const { TargetCard, DataSourcePicker } = await probes();
    return { ...(await original()), TargetCard, DataSourcePicker };
  },
  '@tpg-kit/shell/settings': async () => {
    const {
      settings,
      setSettings,
      computeBackend,
      landOnlyDerived,
      mapTheme,
      defaultMapTheme,
      distanceFormat,
      formatDistance,
      convertDistance,
      kmFromDisplay,
      getDistanceUnitLabel,
      getSmallDistanceUnit,
    } = await world();
    return {
      settings,
      setSettings,
      computeBackend,
      landOnlyDerived,
      mapTheme,
      defaultMapTheme,
      distanceFormat,
      formatDistance,
      convertDistance,
      kmFromDisplay,
      getDistanceUnitLabel,
      getSmallDistanceUnit,
    };
  },
  '@tpg-kit/shell/sources': async () => {
    const { fetchPlayers, findPlayerByName, fetchPlayerData, fetchUserList, fetchUserPoints, loadEditorFilePoints } = await world();
    return { fetchPlayers, findPlayerByName, fetchPlayerData, fetchUserList, fetchUserPoints, loadEditorFilePoints };
  },
  '@tpg-kit/shell/auth': async (original) => ({ ...(await original()), accessToken: (await world()).accessToken }),
  // The site's client, with the world's community CSVs (siteApi()'s one the page reads).
  '@tpg-kit/shell/api': async (original) => {
    const real = await original<typeof import('@tpg-kit/shell/api')>();
    const x = await world();
    return { ...real, siteApi: () => ({ ...real.siteApi(), community: x.community }) };
  },
  '@tpg-kit/browser/datasets': async (original) => ({ ...(await original()), loadEditorFiles: (await world()).loadEditorFiles }),
  '@tpg-kit/import': async (original) => ({ ...(await original()), identifyLocationsBatch: (await world()).identifyLocationsBatch }),
  // maplibre-gl's protocol registry is the world's recording one (the rest of the library as it is).
  'maplibre-gl': async (original) => {
    const { protocolHost } = await world();
    return { ...(await original()), addProtocol: protocolHost.addProtocol, removeProtocol: protocolHost.removeProtocol };
  },
});
