import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * Server scoping for the tracker import.
 *
 * The point worth pinning down: scoping has to gate the *selection*, not just
 * the list the UI renders. Selection is opt-out (`excludedServers`), so a server
 * that's merely hidden from the list is also absent from the exclusion set —
 * filter only the UI and every hidden server still gets imported.
 */

const CG = 'CG';
const US = 'US';
const AU = 'AU';

// Which servers the "signed-in user" is in, and whether we have guild data at
// all. Mutated per test; the auth mock reads through to these.
let guildData = true;
let myServers = new Set<string>([CG]);
/** The locally-stored import metadata, if any (drives the staleness notice). */
let metaFixture: { importedAt: number } | null = null;

const DAY_MS = 24 * 60 * 60 * 1000;

vi.mock('../auth/community-auth', () => ({
  hasGuildData: () => guildData,
  isInServer: (label: string) => myServers.has(label),
  ensureFreshToken: async () => null,
}));

function row(game: string, server: string) {
  return { Game: game, 'Discord server': server, Link: '', Season: '', Host: '' };
}

// One tracker per row; counts below are just how many of each we seed.
const SHEET = [row('World TPG', CG), row('Median TPG', CG), row('US TPG', US), row('US TPG', US), row('US TPG', US), row('AusTPG', AU)];
/** Another sheet, at another URL, for the tests that change the sheet. */
const OTHER_URL = 'https://sheets.example.invalid/other';
const OTHER_SHEET = [row('Other TPG', CG), row('Elsewhere TPG', AU)];
/** Every sheet URL asked for, in order. */
const fetched: string[] = [];

vi.mock('./tracker-lib', () => ({
  fetchTrackers: async (url: string) => {
    fetched.push(url);
    return url === OTHER_URL ? OTHER_SHEET : SHEET;
  },
  summarizeTrackers: (rows: ReturnType<typeof row>[]) => {
    const servers = new Map<string, number>();
    const games = new Map<string, number>();
    for (const r of rows) {
      servers.set(r['Discord server'], (servers.get(r['Discord server']) ?? 0) + 1);
      games.set(r.Game, (games.get(r.Game) ?? 0) + 1);
    }
    const toFacets = (m: Map<string, number>) => [...m.entries()].map(([value, count]) => ({ value, count }));
    return { servers: toFacets(servers), games: toFacets(games), total: rows.length };
  },
  // Unused by these tests, but imported at module load.
  runImport: vi.fn(),
  byHandleMap: vi.fn(),
  searchUsers: vi.fn(),
  addAlias: vi.fn(),
  removeAlias: vi.fn(),
  removeGroup: vi.fn(),
  detectAliasGroups: vi.fn(),
  loadIndex: async () => null,
  saveIndex: vi.fn(),
  loadAliases: async () => ({}),
  saveAliases: vi.fn(),
  loadMeta: async () => metaFixture,
  saveMeta: vi.fn(),
  clearAll: vi.fn(),
}));

vi.mock('./official-import', () => ({
  fetchOfficialGames: async () => [],
  fetchOfficialRows: vi.fn(),
}));

vi.mock('../aliases/aliases', () => ({ aliasIndex: () => ({}), ensureAliasMap: vi.fn() }));
vi.mock('@tpg-kit/tracker', () => ({ combineWithDiscord: (a: unknown) => a }));
vi.mock('../settings/settings', () => ({ autoUpdateTracker: () => false }));

function installLocalStorage() {
  const store = new Map<string, string>();
  const local = {
    get length() {
      return store.size;
    },
    key: (i: number) => [...store.keys()][i] ?? null,
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: local });
  return store;
}

/** A fresh store module with facets loaded from the fake sheet. */
async function loadedStore() {
  vi.resetModules();
  const mod = await import('./tracker.tab.test-utils');
  await mod.loadFacets(true);
  return mod;
}

const serverValues = (facets: { value: string }[]) => facets.map((f) => f.value).sort();
const serversOf = (rows: { 'Discord server': string }[]) => [...new Set(rows.map((r) => r['Discord server']))].sort();

beforeEach(() => {
  installLocalStorage();
  fetched.length = 0;
  guildData = true;
  myServers = new Set([CG]);
  metaFixture = null;
});

afterEach(() => {
  delete (globalThis as any).localStorage;
});

describe('tracker server scoping', () => {
  it('offers only the servers the user is in', async () => {
    const s = await loadedStore();
    expect(serverValues(s.scopedServerFacets())).toEqual([CG]);
  });

  it('imports only in-scope rows even though they were never excluded', async () => {
    const s = await loadedStore();
    // Nothing has been toggled off — under the old opt-out rule alone, every
    // server would qualify.
    expect(serversOf(s.selectedTrackers())).toEqual([CG]);
    expect(s.selectedTrackerCount()).toBe(2);
  });

  it('reports out-of-scope servers as disabled', async () => {
    const s = await loadedStore();
    expect(s.isServerEnabled(CG)).toBe(true);
    expect(s.isServerEnabled(US)).toBe(false);
    expect(s.isServerEnabled(AU)).toBe(false);
  });

  it('hides games that only exist under out-of-scope servers', async () => {
    const s = await loadedStore();
    expect(serverValues(s.visibleGameFacets())).toEqual(['Median TPG', 'World TPG']);
  });

  it('scopes to several servers at once', async () => {
    myServers = new Set([CG, AU]);
    const s = await loadedStore();
    expect(serverValues(s.scopedServerFacets())).toEqual([AU, CG]);
    expect(serversOf(s.selectedTrackers())).toEqual([AU, CG]);
  });

  it('offers nothing when we have no guild data — signed out is closed, not open', async () => {
    // The whole sheet used to be offered here, which handed a signed-out visitor
    // a list of every server in the community.
    guildData = false;
    myServers = new Set();
    const s = await loadedStore();
    expect(s.scopedServerFacets()).toEqual([]);
    expect(s.selectedTrackers()).toEqual([]);
    expect(s.selectedTrackerCount()).toBe(0);
    expect(s.visibleGameFacets()).toEqual([]);
    expect(s.isServerEnabled(CG)).toBe(false);
  });

  it('refuses to import when nothing is in scope, rather than saving an empty index', async () => {
    // A signed-out background refresh would otherwise replace a good dataset
    // with an empty one.
    guildData = false;
    myServers = new Set();
    const s = await loadedStore();
    const { runImport, saveIndex } = await import('./tracker-lib');
    await s.startImport();
    expect(runImport).not.toHaveBeenCalled();
    expect(saveIndex).not.toHaveBeenCalled();
    expect(s.trackerImporting()).toBe(false);
  });

  it('offers nothing when the sheet has no server the user is in', async () => {
    myServers = new Set(['EU']);
    const s = await loadedStore();
    expect(s.scopedServerFacets()).toEqual([]);
    expect(s.selectedTrackers()).toEqual([]);
  });

  it('still honours an explicit opt-out within scope', async () => {
    myServers = new Set([CG, US]);
    const s = await loadedStore();
    expect(s.selectedTrackerCount()).toBe(5);
    s.toggleServer(US);
    // A selection shows at Solid's next flush.
    (await import('solid-js')).flush();
    expect(s.isServerEnabled(US)).toBe(false);
    expect(serversOf(s.selectedTrackers())).toEqual([CG]);
  });

  it('flags a stale dataset as un-refreshable only while signed out', async () => {
    // What the player picker shows: the dataset is aging AND we can't refresh it.
    metaFixture = { importedAt: Date.now() - 6 * DAY_MS };
    guildData = false;
    const s = await loadedStore();
    await s.initTracker();
    expect(s.trackerUpdatesPaused()).toBe(true);
    expect(s.trackerAgeLabel()).toBe('6 days');

    // Signed in, the same dataset just refreshes — nothing to say about it.
    guildData = true;
    expect(s.trackerUpdatesPaused()).toBe(false);
  });

  it('says nothing about a dataset that is still fresh', async () => {
    metaFixture = { importedAt: Date.now() - 60 * 1000 };
    guildData = false;
    const s = await loadedStore();
    await s.initTracker();
    expect(s.trackerUpdatesPaused()).toBe(false);
  });

  it('counts two changes made in one tick: the second starts from the first, not from what the signal still shows', async () => {
    myServers = new Set([CG, US]);
    const s = await loadedStore();
    const { flush } = await import('solid-js');
    s.toggleServer(US);
    s.toggleServer(CG);
    // Nothing shows before the flush; both show after it.
    expect(s.isServerEnabled(US)).toBe(true);
    flush();
    expect([s.isServerEnabled(US), s.isServerEnabled(CG)]).toEqual([false, false]);
    expect(JSON.parse(localStorage.getItem('tpg_tracker_excluded_servers') ?? '[]').sort()).toEqual([CG, US].sort());
  });

  it('runs one import for two calls made in one tick', async () => {
    myServers = new Set([CG]);
    const s = await loadedStore();
    const lib = await import('./tracker-lib');
    // The import itself stops as a cancelled one does: what's pinned is that it was started once.
    vi.mocked(lib.runImport)
      .mockClear()
      .mockRejectedValue(Object.assign(new Error('stopped'), { name: 'ImportAbortedError' }));
    await Promise.all([s.startImport(), s.startImport()]);
    expect(lib.runImport).toHaveBeenCalledTimes(1);
    // With the rows the sheet had for the servers in scope.
    const [options] = vi.mocked(lib.runImport).mock.calls[0] ?? [];
    expect(serversOf((options as unknown as { trackers: { 'Discord server': string }[] }).trackers)).toEqual([CG]);
  });

  it('loads the sheet just set: setTrackerSheetUrl then loadFacets in one tick asks for the new URL, not the one the signal still shows', async () => {
    const s = await loadedStore();
    expect(fetched).toEqual(['https://sheets.example.invalid/trackers']);
    fetched.length = 0;
    s.setTrackerSheetUrl(OTHER_URL);
    await s.loadFacets(true);
    expect(fetched).toEqual([OTHER_URL]);
    expect(serverValues(s.trackerFacets()?.games ?? [])).toEqual(['Elsewhere TPG', 'Other TPG']);
  });

  it('imports from the sheet just set: setTrackerSheetUrl then startImport in one tick loads the new sheet and selects from its rows', async () => {
    // The old sheet and the official games are loaded. Changing the sheet drops its rows, plainly at
    // once and in the signal a flush later: the import asks plainly whether rows are loaded (so it
    // fetches the new sheet), and selects from the rows it then has in hand (the signal would still
    // show none of them).
    const s = await loadedStore();
    const lib = await import('./tracker-lib');
    vi.mocked(lib.runImport)
      .mockClear()
      .mockRejectedValue(Object.assign(new Error('stopped'), { name: 'ImportAbortedError' }));
    fetched.length = 0;
    s.setTrackerSheetUrl(OTHER_URL);
    await s.startImport();
    expect(fetched).toEqual([OTHER_URL]);
    expect(lib.runImport).toHaveBeenCalledTimes(1);
    const [options] = vi.mocked(lib.runImport).mock.calls[0] ?? [];
    const sent = options as unknown as { sheetUrl: string; trackers: { Game: string }[] };
    expect(sent.sheetUrl).toBe(OTHER_URL);
    // The new sheet's rows for the server in scope (CG): never the old sheet's, and never none.
    expect(sent.trackers.map((t) => t.Game)).toEqual(['Other TPG']);
  });

  it('counts two alias changes made in one tick: the second starts from the first, and both are saved', async () => {
    const s = await loadedStore();
    const lib = await import('./tracker-lib');
    const { flush } = await import('solid-js');
    vi.mocked(lib.addAlias).mockImplementation((map, canonical, alias) => ({ ...map, [canonical]: [...(map[canonical] ?? []), alias] }));
    vi.mocked(lib.saveAliases).mockClear();
    await Promise.all([s.addTrackerAlias('player-a', 'player-a-alt'), s.addTrackerAlias('player-b', 'player-bee')]);
    flush();
    expect(s.trackerAliases()).toEqual({ 'player-a': ['player-a-alt'], 'player-b': ['player-bee'] });
    expect(vi.mocked(lib.saveAliases).mock.calls.at(-1)?.[0]).toEqual({ 'player-a': ['player-a-alt'], 'player-b': ['player-bee'] });
  });

  it('setAllServers(true) re-enables only in-scope servers', async () => {
    myServers = new Set([CG]);
    const s = await loadedStore();
    const { flush } = await import('solid-js');
    s.setAllServers(false);
    flush();
    expect(s.selectedTrackers()).toEqual([]);
    s.setAllServers(true);
    flush();
    // US and AU stay out — they were never in scope to re-enable.
    expect(serversOf(s.selectedTrackers())).toEqual([CG]);
  });
});
