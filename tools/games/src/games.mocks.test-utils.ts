// What the Games tests put in for the site's modules: the stand-ins of games.world.test-utils.ts. A
// test file calls `vi.mock(path, factory)` for each of these itself (vi.mock is hoisted only in the
// test file):
//
//   vi.mock('@tpg-kit/shell/api', async () => (await import('./games.mocks.test-utils')).apiMock());
//   vi.mock('@tpg-kit/shell/auth', async () => (await import('./games.mocks.test-utils')).authMock());
//   vi.mock('@tpg-kit/shell/aliases', async () => (await import('./games.mocks.test-utils')).aliasesMock());
//   vi.mock('maplibre-gl', async () => (await import('./games.mocks.test-utils')).maplibreMock());
//   vi.mock('@tpg-kit/map', async (o) => (await import('./games.mocks.test-utils')).mapMock(await o()));
//
// The shell's three subpaths are replaced whole (the shell's own files import their modules by
// relative path, so only the tool sees these). The map is the probe (map-probe.test-utils.tsx) over
// @tpg-kit/map's MapProvider; the rest of @tpg-kit/map is as it is, on the recording fake. Every
// factory reaches the world lazily, and nothing here imports the shell.
type World = typeof import('./games.world.test-utils');
const world = (): Promise<World> => import('./games.world.test-utils');

export const apiMock = async () => {
  const w = await world();
  return { siteApi: w.siteApi, siteFetch: w.siteFetch };
};
export const authMock = async () => {
  const w = await world();
  return {
    isAuthenticated: w.isAuthenticated,
    currentUser: w.currentUser,
    hasGuildData: w.hasGuildData,
    isInServer: w.isInServer,
    login: w.login,
    mockLogin: w.mockLogin,
    ensureFreshToken: w.ensureFreshToken,
  };
};
export const aliasesMock = async () => ({ myAliases: (await world()).myAliases });
export const maplibreMock = () => import('../../../ui/map/src/fake-maplibre.test-utils');
export const mapMock = async (original: object) => {
  const { makeMapProbe } = await import('./map-probe.test-utils');
  const { MapProvider } = original as { MapProvider: Parameters<typeof makeMapProbe>[0] };
  return { ...original, Map: makeMapProbe(MapProvider) };
};
