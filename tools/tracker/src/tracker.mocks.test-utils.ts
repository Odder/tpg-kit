// What the tracker's tests put in for the site's modules: the stand-ins of
// tracker.world.test-utils.ts. A test file calls `vi.mock(path, factory)` for each of these itself
// (vi.mock is hoisted only in the test file):
//
//   vi.mock('@tpg-kit/shell/tracker', async () => (await import('./tracker.mocks.test-utils')).trackerMock());
//   vi.mock('@tpg-kit/shell/settings', async () => (await import('./tracker.mocks.test-utils')).settingsMock());
//   vi.mock('../../../ui/shell/src/auth/community-auth', async (o) => (await import('./tracker.mocks.test-utils')).authMock(await o()));
//   vi.mock('@tpg-kit/geocoder', async (o) => (await import('./tracker.mocks.test-utils')).geocoderMock(await o()));
//   vi.mock('./explorer/tile-client', async () => (await import('./tracker.mocks.test-utils')).tileClientMock());
//   vi.mock('maplibre-gl', async () => (await import('./tracker.mocks.test-utils')).maplibreMock());
//   vi.mock('@tpg-kit/map', async (o) => (await import('./tracker.mocks.test-utils')).mapMock(await o()));
//
// The shell's two subpaths are replaced whole (the shell's own files import their modules by
// relative path, so only the tool sees these). The sign-in is the one exception: the shell's
// RequireAuth, which Settings shows, reads the sign-in by its own relative path, so the test
// replaces that module (ui/shell's auth/community-auth.ts) by its path, keeping the rest of it
// and putting the world's four in for what RequireAuth reads. The geocoder keeps its other exports
// (the shell installs its platform). The map is the probe (map-probe.test-utils.tsx) over
// @tpg-kit/map's MapProvider; the rest of @tpg-kit/map is as it is, on the recording fake.
//
// Every factory reaches the world (and the probe) lazily, and nothing here imports the shell: a
// factory whose module imported the shell would wait on the very module it is mocking.

type World = typeof import('./tracker.world.test-utils');
const world = (): Promise<World> => import('./tracker.world.test-utils');

export const trackerMock = async () => {
  const w = await world();
  return {
    trackerIndex: w.trackerIndex,
    trackerByHandle: w.trackerByHandle,
    trackerAliases: w.trackerAliases,
    combinedAliases: w.combinedAliases,
    trackerMeta: w.trackerMeta,
    trackerProgress: w.trackerProgress,
    trackerImporting: w.trackerImporting,
    trackerSheetUrl: w.trackerSheetUrl,
    setTrackerSheetUrl: w.setTrackerSheetUrl,
    trackerFacets: w.trackerFacets,
    trackerLoadingFacets: w.trackerLoadingFacets,
    trackerFacetError: w.trackerFacetError,
    trackerReady: w.trackerReady,
    scopedServerFacets: w.scopedServerFacets,
    isServerEnabled: w.isServerEnabled,
    isGameEnabled: w.isGameEnabled,
    toggleServer: w.toggleServer,
    toggleGame: w.toggleGame,
    setAllServers: w.setAllServers,
    setAllGames: w.setAllGames,
    visibleGameFacets: w.visibleGameFacets,
    selectedTrackerCount: w.selectedTrackerCount,
    trackerOfficialGames: w.trackerOfficialGames,
    isOfficialGameEnabled: w.isOfficialGameEnabled,
    toggleOfficialGame: w.toggleOfficialGame,
    setAllOfficialGames: w.setAllOfficialGames,
    officialSelectedCount: w.officialSelectedCount,
    loadFacets: w.loadFacets,
    initTracker: w.initTracker,
    startImport: w.startImport,
    cancelImport: w.cancelImport,
    clearTrackerData: w.clearTrackerData,
    removeTrackerAlias: w.removeTrackerAlias,
    removeTrackerGroup: w.removeTrackerGroup,
    detectTrackerAliases: w.detectTrackerAliases,
    applyAliasSuggestion: w.applyAliasSuggestion,
    searchTracker: w.searchTracker,
    trackerUpdatesPaused: w.trackerUpdatesPaused,
    trackerAgeLabel: w.trackerAgeLabel,
  };
};
export const settingsMock = async () => {
  const w = await world();
  return {
    settings: w.settings,
    setSettings: w.setSettings,
    autoUpdateTracker: w.autoUpdateTracker,
    playerSource: w.playerSource,
    distanceUnit: w.distanceUnit,
    formatDistance: w.formatDistance,
    convertDistance: w.convertDistance,
    kmFromDisplay: w.kmFromDisplay,
    getDistanceUnitLabel: w.getDistanceUnitLabel,
    getSmallDistanceUnit: w.getSmallDistanceUnit,
    mapTheme: w.mapTheme,
  };
};
export const authMock = async (original: object) => {
  const w = await world();
  return { ...original, isAuthenticated: w.isAuthenticated, hasGuildData: w.hasGuildData, authError: w.authError, login: w.login };
};
export const geocoderMock = async (original: object) => {
  const w = await world();
  return { ...original, loadGeocoder: w.loadGeocoder, geocodeMany: w.geocodeMany };
};
export const tileClientMock = async () => {
  const w = await world();
  return { submissionTileUrl: w.submissionTileUrl, setSubmissionPoints: w.setSubmissionPoints, setSubmissionPaint: w.setSubmissionPaint };
};
export const maplibreMock = () => import('../../../ui/map/src/fake-maplibre.test-utils');
export const mapMock = async (original: object) => {
  const { makeMapProbe } = await import('./map-probe.test-utils');
  const { MapProvider } = original as { MapProvider: Parameters<typeof makeMapProbe>[0] };
  return { ...original, Map: makeMapProbe(MapProvider) };
};

// Connections reads three more (a test file mocks each as above):
//
//   vi.mock('@tpg-kit/shell/sources', async () => (await import('./tracker.mocks.test-utils')).sourcesMock());
//   vi.mock('@tpg-kit/import', async (o) => (await import('./tracker.mocks.test-utils')).importMock(await o()));
//   vi.mock('@tpg-kit/widgets', async (o) => (await import('./tracker.mocks.test-utils')).widgetsMock(await o()));
//
// The shell's sources are replaced whole (only My list reads them: a tracker player's points, the
// player list a pasted name is matched against and a player's points); @tpg-kit/import keeps the rest
// (My list's thread and name matching run as they are) and has the world's identifyLocation; the
// widgets keep the rest and have the picker probe (picker-probe.test-utils.tsx) for DataSourcePicker.
export const sourcesMock = async () => {
  const w = await world();
  return { trackerPlayerPoints: w.trackerPlayerPoints, fetchUserList: w.fetchUserList, fetchUserPoints: w.fetchUserPoints };
};
export const importMock = async (original: object) => {
  const w = await world();
  return { ...original, identifyLocation: w.identifyLocation };
};
export const widgetsMock = async (original: object) => {
  const { DataSourcePicker } = await import('./picker-probe.test-utils');
  return { ...original, DataSourcePicker };
};
