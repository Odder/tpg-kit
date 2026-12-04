// What the World Cup's page tests put in for the site's modules: the stand-ins of
// worldcup.world.test-utils.ts. A test file calls `vi.mock(path, factory)` for each of these itself
// (vi.mock is hoisted only in the test file).
//
// The shell's four subpaths are replaced whole (the shell's own files import their modules by
// relative path, so only the tool sees these). @tpg-kit/geo-wasm and @tpg-kit/targets keep the rest
// of their exports, and reach the world lazily: the world's own imports (the mock's seed, through
// @tpg-kit/board) load @tpg-kit/targets, so a factory that imported the world would wait on itself.
type World = typeof import('./worldcup.world.test-utils');
const world = (): Promise<World> => import('./worldcup.world.test-utils');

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
export const apiMock = async () => ({ siteApi: (await world()).siteApi });
export const geoWasmMock = async (original: object) => ({
  ...original,
  initWasm: async () => (await world()).initWasm(),
});
export const targetsMock = async (original: object) => ({
  ...original,
  getLandSeedPoolOfSize: async (size: number) => (await world()).getLandSeedPoolOfSize(size),
});
