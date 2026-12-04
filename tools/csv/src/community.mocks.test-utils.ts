// What the community tests put in for the site's modules: the stand-ins of
// community.world.test-utils.ts (and the editor's, editor.world.test-utils.ts) and the widgets' probes.
// A test file calls `vi.mock(path, factory)` for each itself (vi.mock is hoisted only in the test
// file):
//
//   vi.mock('../../../ui/shell/src/auth/community-auth', async (o) => (await import('./community.mocks.test-utils')).authMock(await o()));
//   vi.mock('@tpg-kit/shell/aliases', async () => (await import('./community.mocks.test-utils')).aliasesMock());
//   vi.mock('@tpg-kit/shell/tracker', async () => (await import('./editor.mocks.test-utils')).trackerMock());
//   vi.mock('@tpg-kit/shell/sources', async (o) => (await import('./community.mocks.test-utils')).sourcesMock(await o()));
//   vi.mock('@tpg-kit/import', async (o) => (await import('./community.mocks.test-utils')).importMock(await o()));
//   vi.mock('@tpg-kit/widgets', async (o) => (await import('./community.mocks.test-utils')).widgetsMock(await o()));
//
// The sign-in is mocked at its file, not at @tpg-kit/shell/auth: the shell's RequireAuth (the route's
// gate, `requiresAuth`) and its client's session (start.ts) import that file, and the page, the gate
// and the session must see the same sign-in. The file keeps its other names (startAuth among them).
// The tracker's three names are replaced whole; the sources keep the shell's loadDatasetPoints (the
// saved datasets are real, over fake-indexeddb) but the tracker link's four; @tpg-kit/import keeps its
// engine but the made-up places; @tpg-kit/widgets everything but the seven probes. Every factory
// reaches the world lazily, and the world imports none of these entries.

type World = typeof import('./community.world.test-utils');
type EditorWorld = typeof import('./editor.world.test-utils');
const world = (): Promise<World> => import('./community.world.test-utils');
const editorWorld = (): Promise<EditorWorld> => import('./editor.world.test-utils');

export const authMock = async (original: object) => {
  const w = await world();
  return {
    ...original,
    isAuthenticated: w.isAuthenticated,
    currentUser: w.currentUser,
    accessToken: w.accessToken,
    authError: w.authError,
    hasGuildData: w.hasGuildData,
    userGuildIds: w.userGuildIds,
    isInServer: w.isInServer,
    myTpgServers: w.myTpgServers,
    ensureGuilds: w.ensureGuilds,
    login: w.login,
    mockLogin: w.mockLogin,
    ensureFreshToken: w.ensureFreshToken,
    refreshAccessToken: w.refreshAccessToken,
    logout: w.logout,
  };
};
export const aliasesMock = async () => {
  const w = await world();
  return { ensureAliasMap: w.ensureAliasMap, allNamesFor: w.allNamesFor };
};
export const sourcesMock = async (original: object) => {
  const [w, e] = await Promise.all([world(), editorWorld()]);
  return {
    ...original,
    linkedPoints: e.linkedPoints,
    linkedRounds: e.linkedRounds,
    trackerNewerThan: e.trackerNewerThan,
    syncSavedDataset: w.syncSavedDataset,
  };
};
export const importMock = async (original: object) => {
  const [w, e] = await Promise.all([world(), editorWorld()]);
  return { ...original, identifyLocationsBatch: e.identifyLocationsBatch, preloadBoundaries: e.preloadBoundaries, areBoundariesLoaded: w.areBoundariesLoaded };
};
export const widgetsMock = async (original: object) => {
  const p = await import('./community.probes.test-utils');
  return {
    ...original,
    CommunityCsvCard: p.CommunityCsvCard,
    CommunityMap: p.CommunityMap,
    MapPreviewModal: p.MapPreviewModal,
    PublishFromEditorPicker: p.PublishFromEditorPicker,
    VisibilityPanel: p.VisibilityPanel,
    ServerSelect: p.ServerSelect,
    ShareLinkButton: p.ShareLinkButton,
  };
};
