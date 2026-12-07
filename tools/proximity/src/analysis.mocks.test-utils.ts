// What the Analysis tests put in for the modules the page reads: the probes of
// analysis.probes.test-utils.tsx for the map, its layers and three widgets, and the stand-ins of
// analysis.world.test-utils.ts for the rest. A test file declares each one itself (vi.mock is hoisted
// only in the test file):
//
//   vi.mock('@tpg-kit/map', (o) => import('./analysis.mocks.test-utils').then((m) => m.mocks['@tpg-kit/map'](o)));
//
// and a test that makes a module registry of its own declares them all with vi.doMock, from `mocks`
// (attribution.test.tsx). Every factory reaches the probes and the world lazily, and nothing here imports
// a module it stands in for.

/** vitest's `importOriginal`: the module as it is. */
export type Original = <T = object>() => Promise<T>;
type Factory = (original: Original) => Promise<object>;
/** The factories by module, each one typed as a factory whatever it takes. */
const byModule = <Id extends string>(factories: Record<Id, Factory>) => factories;

const probes = () => import('./analysis.probes.test-utils');
const world = () => import('./analysis.world.test-utils');

export const mocks = byModule({
  // The map, its context, menu, layers and option builders: the cases' probes.
  '@tpg-kit/map': async (original) => {
    const p = await probes();
    const { Map, MapDisplayOptions, LayerIcons, useMapContext, getKmlLayerOption, getPolygonFilterLayerOption } = p;
    const {
      MarkerLayer,
      CircleLayer,
      ArcLayer,
      BatchedArcLayer,
      BatchedCircleLayer,
      BatchedMarkerLayer,
      PinLayer,
      VoronoiLayer,
      PlayerVoronoiLayer,
      ContourLayer,
      RadiusLayer,
      DistanceFieldLayer,
      KmlOverlayLayer,
    } = p;
    return {
      ...(await original()),
      Map,
      MapDisplayOptions,
      LayerIcons,
      useMapContext,
      getKmlLayerOption,
      getPolygonFilterLayerOption,
      MarkerLayer,
      CircleLayer,
      ArcLayer,
      BatchedArcLayer,
      BatchedCircleLayer,
      BatchedMarkerLayer,
      PinLayer,
      VoronoiLayer,
      PlayerVoronoiLayer,
      ContourLayer,
      RadiusLayer,
      DistanceFieldLayer,
      KmlOverlayLayer,
    };
  },
  '@tpg-kit/widgets': async (original) => {
    const { TargetCard, DataSourcePicker, PolygonFilter } = await probes();
    return { ...(await original()), TargetCard, DataSourcePicker, PolygonFilter };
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
    };
  },
  '@tpg-kit/shell/sources': async () => {
    const { fetchPlayers, findPlayerByName, fetchPlayerData, fetchUserList, fetchUserPoints, loadEditorFilePoints } = await world();
    return { fetchPlayers, findPlayerByName, fetchPlayerData, fetchUserList, fetchUserPoints, loadEditorFilePoints };
  },
  '@tpg-kit/shell/auth': async (original) => ({ ...(await original()), accessToken: (await world()).accessToken }),
  // The site's client, with the world's community CSVs and short links (siteApi()'s two the page reads).
  '@tpg-kit/shell/api': async (original) => {
    const real = await original<typeof import('@tpg-kit/shell/api')>();
    const x = await world();
    return {
      ...real,
      siteApi: () => {
        const api = real.siteApi();
        return { ...api, community: x.community, shortLinks: { ...api.shortLinks, shorten: x.shortenUrl } };
      },
    };
  },
  '@tpg-kit/browser/datasets': async (original) => ({ ...(await original()), loadEditorFiles: (await world()).loadEditorFiles }),
  '@tpg-kit/import': async (original) => ({ ...(await original()), identifyLocationsBatch: (await world()).identifyLocationsBatch }),
  // WASM isn't ready: the page's initWasm resolves false, as in the recording.
  '@tpg-kit/geo-wasm': async (original) => ({
    ...(await original()),
    initWasm: () => Promise.resolve(false),
    isWasmReady: () => false,
  }),
  // maplibre-gl's protocol registry is the world's recording one (the rest of the library as it is).
  'maplibre-gl': async (original) => {
    const { protocolHost } = await world();
    return { ...(await original()), addProtocol: protocolHost.addProtocol, removeProtocol: protocolHost.removeProtocol };
  },
});
