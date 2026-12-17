// The shell's entries and what each holds (D47: one entry per area). The root entry stays free of
// the markdown renderer (its marked, katex and dompurify chunks), which only @tpg-kit/shell/markdown
// brings in. No runtime file imports the mock backend (@tpg-kit/client/mock) statically: the shell
// loads it on demand, on a mock site only, so a site on the Worker never carries it (D39, D40).
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { exports: Record<string, string> };

describe('the entries', () => {
  it('are the root, the flags, the sign-in, the API client, the four stores, the photo decoder, env, markdown, the Tailwind helper, the base styles and the gallery', () => {
    expect(pkg.exports).toEqual({
      '.': './src/index.ts',
      './flags': './src/flags/index.ts',
      './auth': './src/auth/index.ts',
      './api': './src/api/index.ts',
      './settings': './src/settings/index.ts',
      './aliases': './src/aliases/index.ts',
      './tracker': './src/tracker/index.ts',
      './sources': './src/sources/index.ts',
      './photos': './src/photos.ts',
      './env': './src/env.ts',
      './markdown': './src/markdown.ts',
      './tailwind': './src/tailwind.ts',
      './base.css': './src/base.css',
      './gallery': './src/gallery.tsx',
    });
  });

  // A site's Tailwind set-up loads it, so it holds the nav's colour classes and imports nothing.
  it('@tpg-kit/shell/tailwind holds the nav’s colour classes and their safelist, and imports nothing', async () => {
    expect(Object.keys(await import('./tailwind')).sort()).toEqual(['DEFAULT_NAV_COLOR', 'navColorClasses', 'navSafelist', 'navSourceInline']);
    expect(readFileSync(join(ROOT, 'src/tailwind.ts'), 'utf8')).not.toMatch(/^\s*import\s/m);
  });

  // The stores' entries: each store's value exports (their types are pinned by contract.types.test.ts),
  // and nothing else: no start function (the site install's), no helper.
  it('@tpg-kit/shell/settings holds the settings store’s names, plus distanceFormat (D45)', async () => {
    expect(Object.keys(await import('./settings/index')).sort()).toEqual(
      [
        'defaultMapTheme',
        'setSettings',
        'settings',
        'distanceUnit',
        'useTpgUnit',
        'dateFormat',
        'precisionMode',
        'landOnlyDerived',
        'computeBackend',
        'geocodingSource',
        'playerSource',
        'autoUpdateTracker',
        'mapTheme',
        'setMapTheme',
        'resetMapTheme',
        'formatDistance',
        'convertDistance',
        'kmFromDisplay',
        'displayFromKm',
        'getDistanceUnitLabel',
        'getSmallDistanceUnit',
        'formatDate',
        'intervalPresets',
        'ringPresets',
        'isPointOnLand',
        'filterLandOnly',
        'distanceFormat',
      ].sort(),
    );
  });

  it('@tpg-kit/shell/aliases holds the alias map’s names', async () => {
    expect(Object.keys(await import('./aliases/index')).sort()).toEqual(
      ['aliasIndex', 'aliasMapReady', 'ensureAliasMap', 'clearAliasMap', 'resolveHandle', 'myAliases', 'aliasesFor', 'allNamesFor'].sort(),
    );
  });

  it('@tpg-kit/shell/tracker holds the tracker store’s names', async () => {
    expect(Object.keys(await import('./tracker/index')).sort()).toEqual(
      [
        'trackerIndex',
        'trackerByHandle',
        'trackerAliases',
        'trackerMeta',
        'trackerProgress',
        'trackerImporting',
        'trackerSheetUrl',
        'trackerFacets',
        'trackerLoadingFacets',
        'trackerFacetError',
        'trackerReady',
        'combinedAliases',
        'setTrackerSheetUrl',
        'serverInScope',
        'scopedServerFacets',
        'serverScopeReady',
        'trackerUpdatesPaused',
        'trackerAgeLabel',
        'isServerEnabled',
        'isGameEnabled',
        'toggleServer',
        'toggleGame',
        'setAllServers',
        'setAllGames',
        'trackerOfficialGames',
        'isOfficialGameEnabled',
        'toggleOfficialGame',
        'setAllOfficialGames',
        'selectedOfficialGameNames',
        'officialSelectedCount',
        'visibleGameFacets',
        'selectedTrackers',
        'selectedTrackerCount',
        'loadFacets',
        'initTracker',
        'maybeAutoUpdateTracker',
        'startImport',
        'cancelImport',
        'addTrackerAlias',
        'removeTrackerAlias',
        'removeTrackerGroup',
        'detectTrackerAliases',
        'applyAliasSuggestion',
        'clearTrackerData',
        'searchTracker',
      ].sort(),
    );
  });

  it('@tpg-kit/shell/sources holds the player and dataset sources’ names, and the two upload helpers', async () => {
    expect(Object.keys(await import('./sources/index')).sort()).toEqual(
      [
        // sources/players.ts (with its player-search re-exports)
        'fetchPlayers',
        'fetchSubmissions',
        'fetchPlayerData',
        'findPlayerByName',
        'getPlayerById',
        'clearAllUserCache',
        'fetchUserList',
        'fetchUserPoints',
        'fuzzySearchPlayers',
        'fuzzySearchPlayersScored',
        'fuzzySearchUsers',
        'relevanceScore',
        'relevanceThreshold',
        // sources/tracker-source.ts
        'trackerPlayerPoints',
        'isTrackerId',
        'listTrackerPlayers',
        'loadTrackerPlayerPoints',
        'trackerIdToName',
        // sources/points.ts, sources/player-link-sync.ts
        'loadDatasetPoints',
        'loadDatasetPointsWithRounds',
        'linkedPoints',
        'linkedRounds',
        'trackerNewerThan',
        'syncSavedDataset',
        // sources/dataset-sources.ts; the upload helpers (@tpg-kit/browser/datasets')
        'loadEditorFilePoints',
        'saveToStorage',
        'loadFromStorage',
      ].sort(),
    );
  });

  it('@tpg-kit/shell/flags holds the flags’ names', async () => {
    expect(Object.keys(await import('./flags/index')).sort()).toEqual(['FLAGS', 'flagEnabled', 'flagSnapshot', 'parseFlagOverrides', 'setFlagOverride']);
  });

  it('@tpg-kit/shell/auth holds the sign-in’s names, and nothing else', async () => {
    expect(Object.keys(await import('./auth/index')).sort()).toEqual(
      [
        // the signals' export block
        'authState',
        'currentUser',
        'accessToken',
        'authError',
        'userGuilds',
        'needsGuildReconnect',
        'guildsFetchedAt',
        'guildsRefreshing',
        // the exported functions
        'isAuthenticated',
        'hasGuildData',
        'userGuildIds',
        'isInServer',
        'memberServerLabel',
        'myTpgServers',
        'consumeReturnTo',
        'refreshGuilds',
        'ensureGuilds',
        'mockLogin',
        'login',
        'handleCallback',
        'logout',
        'ensureFreshToken',
        'refreshAccessToken',
      ].sort(),
    );
  });

  it('@tpg-kit/shell/api holds the site client, the site fetch, the servers registry and the origin', async () => {
    expect(Object.keys(await import('./api/index')).sort()).toEqual(['siteApi', 'siteFetch', 'siteOrigin', 'siteServers']);
  });

  it('@tpg-kit/shell/env and /markdown hold isLocalhost and renderMathMarkdown', async () => {
    expect(Object.keys(await import('./env'))).toEqual(['isLocalhost']);
    expect(Object.keys(await import('./markdown'))).toEqual(['renderMathMarkdown']);
  });

  it('the root entry re-exports no other entry', () => {
    const index = readFileSync(join(ROOT, 'src/index.ts'), 'utf8');
    for (const other of ['./flags', './auth', './api', './settings', './aliases', './tracker', './sources', './env', './markdown', './tailwind'])
      expect(index).not.toMatch(new RegExp(`from '${other.replace('.', '\\.')}(/index)?'`));
  });

  it('no runtime file imports the mock backend statically: only mock-discord.ts loads it, with import()', () => {
    const src = join(ROOT, 'src');
    const runtime = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .map((f) => f.split('\\').join('/'))
      .filter((f) => /\.tsx?$/.test(f) && !/\.test(-utils)?\.tsx?$/.test(f) && !f.startsWith('__fixtures__/'));
    const statically: string[] = [];
    const dynamically: string[] = [];
    for (const f of runtime) {
      const code = readFileSync(join(src, f), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');
      for (const m of code.matchAll(/^\s*(?:import|export)\s+(type\s+)?[^;]*?from\s+'(@tpg-kit\/[^/']+\/mock[^']*)'/gm))
        if (!m[1]) statically.push(`${f}: ${m[2]}`);
      for (const m of code.matchAll(/import\(\s*'(@tpg-kit\/[^/']+\/mock[^']*)'\s*\)/g)) dynamically.push(`${f}: ${m[1]}`);
    }
    expect(statically).toEqual([]);
    expect(dynamically).toEqual(['auth/mock-discord.ts: @tpg-kit/client/mock']);
    expect(runtime).toContain('auth/community-auth.ts');
  });
});
