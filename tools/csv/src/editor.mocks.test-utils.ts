// What the editor's tests put in for the site's modules: the stand-ins of editor.world.test-utils.ts
// and the probes of probes.test-utils.tsx. A test file calls `vi.mock(path, factory)` for each of
// these itself (vi.mock is hoisted only in the test file):
//
//   vi.mock('@tpg-kit/shell/tracker', async () => (await import('./editor.mocks.test-utils')).trackerMock());
//   vi.mock('@tpg-kit/shell/sources', async () => (await import('./editor.mocks.test-utils')).sourcesMock());
//   vi.mock('@tpg-kit/shell/settings', async () => (await import('./editor.mocks.test-utils')).settingsMock());
//   vi.mock('@tpg-kit/import', async (o) => (await import('./editor.mocks.test-utils')).importMock(await o()));
//   vi.mock('@tpg-kit/geo-wasm', async (o) => (await import('./editor.mocks.test-utils')).wasmMock(await o()));
//   vi.mock('@tpg-kit/map', async (o) => (await import('./editor.mocks.test-utils')).mapMock(await o()));
//   vi.mock('@tpg-kit/widgets', async (o) => (await import('./editor.mocks.test-utils')).widgetsMock(await o()));
//   vi.mock('../../../ui/map/node_modules/maplibre-gl', async () => (await import('./editor.mocks.test-utils')).maplibreMock());
//
// The shell's three subpaths are replaced whole (the editor reads only these names of them). The
// rest keep everything else: @tpg-kit/import its engine, but the made-up places; @tpg-kit/geo-wasm all
// but initWasm; @tpg-kit/map its layers, marker and zoom probe, but the map probe for <Map>;
// @tpg-kit/widgets everything, but the two pickers' probes. The datasets stores
// (@tpg-kit/browser/datasets) are the real ones, over fake-indexeddb.
//
// Every factory reaches the world lazily, and the world imports none of the mocked entries (it takes
// spotOccurrences by its file): a factory whose module imported one would wait on the very module it
// is mocking.

type World = typeof import('./editor.world.test-utils');
const world = (): Promise<World> => import('./editor.world.test-utils');

export const trackerMock = async () => {
  const w = await world();
  return { trackerMeta: w.trackerMeta, initTracker: w.initTracker, trackerAgeLabel: w.trackerAgeLabel, trackerReady: w.trackerReady };
};
export const sourcesMock = async () => {
  const w = await world();
  return { linkedPoints: w.linkedPoints, linkedRounds: w.linkedRounds, trackerNewerThan: w.trackerNewerThan };
};
export const settingsMock = async () => {
  const w = await world();
  return { mapTheme: w.mapTheme, formatDistance: w.formatDistance };
};
export const importMock = async (original: object) => {
  const w = await world();
  return { ...original, identifyLocationsBatch: w.identifyLocationsBatch, preloadBoundaries: w.preloadBoundaries };
};
export const wasmMock = async (original: object) => {
  const w = await world();
  return { ...original, initWasm: w.initWasm };
};
export const mapMock = async (original: object) => {
  const { makeMapProbe } = await import('./probes.test-utils');
  const { MapProvider } = original as { MapProvider: Parameters<typeof makeMapProbe>[0] };
  return { ...original, Map: makeMapProbe(MapProvider) };
};
export const widgetsMock = async (original: object) => {
  const { DataSourcePicker, UserSearch } = await import('./probes.test-utils');
  return { ...original, DataSourcePicker, UserSearch };
};
export const maplibreMock = () => import('../../../ui/map/src/fake-maplibre.test-utils');
