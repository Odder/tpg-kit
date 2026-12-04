// What the Tournament tests put in for the site's modules: the stand-ins of
// tournament.world.test-utils.ts. A test file calls `vi.mock(path, factory)` for each of these itself
// (vi.mock is hoisted only in the test file).
//
// The shell's six subpaths are replaced whole (the shell's own files import their modules by
// relative path, so only the tool sees these). @tpg-kit/geo-wasm and @tpg-kit/targets keep the rest
// of their exports, and reach the world lazily: the world's own imports (@tpg-kit/bracket, the
// mock's seed) load @tpg-kit/targets, so a factory that imported the world would wait on itself.
// @tpg-kit/bracket's getTargetPool reads the mocked land pool.
type World = typeof import('./tournament.world.test-utils');
const world = (): Promise<World> => import('./tournament.world.test-utils');

export const settingsMock = async () => {
  const w = await world();
  return { formatDistance: w.formatDistance, formatDate: w.formatDate, playerSource: w.playerSource };
};
export const trackerMock = async () => {
  const w = await world();
  return {
    initTracker: w.initTracker,
    trackerReady: w.trackerReady,
    trackerImporting: w.trackerImporting,
    trackerProgress: w.trackerProgress,
    startImport: w.startImport,
  };
};
export const sourcesMock = async () => {
  const w = await world();
  return { fetchPlayers: w.fetchPlayers, fetchSubmissions: w.fetchSubmissions };
};
export const authMock = async () => {
  const w = await world();
  return { currentUser: w.currentUser, isAuthenticated: w.isAuthenticated, login: w.login };
};
export const aliasesMock = async () => {
  const w = await world();
  return {
    aliasMapReady: w.aliasMapReady,
    ensureAliasMap: w.ensureAliasMap,
    resolveHandle: w.resolveHandle,
    myAliases: w.myAliases,
    allNamesFor: w.allNamesFor,
  };
};
export const apiMock = async () => ({ siteApi: (await world()).siteApi });
export const geoWasmMock = async (original: object) => ({
  ...original,
  initWasm: async () => (await world()).initWasm(),
});
export const targetsMock = async (original: object) => ({
  ...original,
  getLandSeedPoolOfSize: async (size: number) => (await world()).getLandSeedPoolOfSize(size),
});
