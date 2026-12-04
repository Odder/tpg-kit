// What the board's tests put in for the site's modules: the stand-ins of boards.world.test-utils.ts.
// A test file calls `vi.mock(path, factory)` for each of these itself (vi.mock is hoisted only in the
// test file):
//
//   vi.mock('@tpg-kit/shell/api', async () => (await import('./boards.mocks.test-utils')).apiMock());
//   vi.mock('@tpg-kit/shell/auth', async (o) => (await import('./boards.mocks.test-utils')).authMock(await o()));
//   vi.mock('@tpg-kit/shell/sources', async (o) => (await import('./boards.mocks.test-utils')).sourcesMock(await o()));
//   vi.mock('@tpg-kit/shell/tracker', async (o) => (await import('./boards.mocks.test-utils')).trackerMock(await o()));
//   vi.mock('@tpg-kit/geo-wasm', async (o) => (await import('./boards.mocks.test-utils')).wasmMock(await o()));
//   vi.mock('@tpg-kit/shell/markdown', async () => (await import('./boards.mocks.test-utils')).markdownMock());
//   vi.mock('maplibre-gl', async () => (await import('./boards.mocks.test-utils')).maplibreMock());
//
// The tabs' tests add three: the map as the probe over @tpg-kit/map's MapProvider (map-probe.test-utils.tsx),
// the 5K tracker's place lookup and the geocoder's load (places.test-utils.ts):
//
//   vi.mock('@tpg-kit/map', async (o) => (await import('./boards.mocks.test-utils')).mapMock(await o()));
//   vi.mock('@tpg-kit/import', async (o) => (await import('./boards.mocks.test-utils')).importMock(await o()));
//   vi.mock('@tpg-kit/geocoder', async (o) => (await import('./boards.mocks.test-utils')).geocoderMock(await o()));
//
// The shell's own files import these modules by relative path, so only the tool (and the packages it
// imports by name) see the stand-ins; the shell's AuthGate reads its own session, signed out in every
// case. Each factory spreads the original and replaces only what the board reads, and reaches the
// world lazily.
type World = typeof import('./boards.world.test-utils');
const world = (): Promise<World> => import('./boards.world.test-utils');

export const apiMock = async () => {
  const w = await world();
  return { siteApi: w.siteApi, siteFetch: w.siteFetch };
};
export const authMock = async (original: object) => {
  const w = await world();
  return {
    ...original,
    accessToken: w.accessToken,
    ensureFreshToken: w.ensureFreshToken,
    isAuthenticated: w.isAuthenticated,
    currentUser: w.currentUser,
    hasGuildData: w.hasGuildData,
    login: w.login,
    mockLogin: w.mockLogin,
  };
};
export const sourcesMock = async (original: object) => {
  const w = await world();
  return { ...original, fetchPlayers: w.fetchPlayers, fetchSubmissions: w.fetchSubmissions };
};
export const trackerMock = async (original: object) => ({ ...original, initTracker: (await world()).initTracker });
export const wasmMock = async (original: object) => ({ ...original, initWasm: (await world()).initWasm });
export const markdownMock = () => import('./markdown-probe.test-utils');
export const maplibreMock = () => import('../../../ui/map/src/fake-maplibre.test-utils');
export const mapMock = async (original: object) => {
  const { makeMapProbe } = await import('./map-probe.test-utils');
  const { MapProvider } = original as { MapProvider: Parameters<typeof makeMapProbe>[0] };
  return { ...original, Map: makeMapProbe(MapProvider) };
};
// These two load places.test-utils.ts, not the world: the world's own imports reach @tpg-kit/import and
// @tpg-kit/geocoder, so a factory waiting on the world would wait on itself.
export const importMock = async (original: object) => ({ ...original, identifyLocationsBatch: (await import('./places.test-utils')).identifyLocationsBatch });
export const geocoderMock = async (original: object) => ({ ...original, loadGeocoder: (await import('./places.test-utils')).loadGeocoder });
/** The board cases hold the Scoring, Map, 5K and Head to head tabs at their placeholders (placeholders.test-utils.tsx). */
export const placeholderMock = () => import('./placeholders.test-utils');
