// The stores' equivalence cases: the settings, the alias map, the tracker and the player sources
// (../sources), loaded fresh into a seeded page (page.test-utils.ts) and driven through the steps.
// After loading and
// after every step a case logs what the step returned (or threw), every fetch and console line, the
// store's exports (`state` below) and how often a memo over each re-ran, localStorage and every
// IndexedDB database.
//
// Every store is loaded, in the site install's order (aliases, settings, tracker, then the sources),
// started as the site install starts them (start-stores.ts). The stores read fakes for what's pinned
// elsewhere: the session (fake-auth), the geocoder and the land check (fake-geo), the local folder
// (fake-local-folder). The rest is real: the alias index,
// the tracker library, its IndexedDB store and its importer (on the main thread: no Workers here),
// the official API importer, the datasets store, the community client.
//
// The goldens (__fixtures__/stores-goldens.json) hold the recorded logs; stores.equivalence.test.ts
// replays the cases and compares.
import { buildIndex, type ImportRow } from '@tpg-kit/tracker';
import type * as SolidJs from 'solid-js';
import { type Answer, Page, type PageOptions, seedIdb, show, T0 } from './page.test-utils';

export const WORKER = 'https://api.example.invalid';
/** The cases' trackers sheet (synthetic), and its CSV export. */
export const SHEET = 'https://docs.google.com/spreadsheets/d/sheet-a1/edit#gid=0';
export const SHEET_CSV = 'https://docs.google.com/spreadsheets/d/sheet-a1/export?format=csv&gid=0';
const OTHER_SHEET = 'https://docs.google.com/spreadsheets/d/sheet-b2/edit';
/** The official API's passthrough (a dev server's). */
export const OFFICIAL = '/tpg-official';

type SettingsMod = typeof import('../settings/settings');
type AliasesMod = typeof import('../aliases/aliases');
type TrackerMod = typeof import('../tracker/tracker');
type PlayersMod = typeof import('../sources/players');
type TrackerSourceMod = typeof import('../sources/tracker-source');
type PointsMod = typeof import('../sources/points');
type LinkSyncMod = typeof import('../sources/player-link-sync');
type EditorPointsMod = typeof import('../sources/dataset-sources');
type DatasetsMod = Pick<typeof import('@tpg-kit/browser/datasets'), 'saveDataset' | 'datasetFromPoints' | 'loadIndex'>;

/** The stores' modules, with the fakes' controls and their Solid. */
export interface Stores {
  solid: typeof SolidJs;
  settings: SettingsMod;
  aliases: AliasesMod;
  tracker: TrackerMod;
  players: PlayersMod;
  trackerSource: TrackerSourceMod;
  points: PointsMod;
  linkSync: LinkSyncMod;
  editorPoints: EditorPointsMod;
  datasets: DatasetsMod;
  auth: typeof import('./fake-auth.test-utils')['control'];
  geo: typeof import('./fake-geo.test-utils')['control'];
  local: typeof import('./fake-local-folder.test-utils')['control'];
}
/** Loads the stores fresh; the case says which backend the site has. */
export type LoadStores = (c: StoresCase) => Promise<Stores>;

type Kind = 'settings' | 'aliases' | 'tracker' | 'sources';
type User = { discord_id: string; username: string; global_name: string | null; avatar: string | null };
type Pt = { lat: number; lng: number; description?: string };

export type Step = { ms?: number } & (
  | { do: 'settings'; set: Record<string, unknown> }
  | { do: 'setMapTheme'; theme: Record<string, unknown> }
  | { do: 'resetMapTheme' }
  | { do: 'geoReady'; places: Record<string, { code: string; claims: string[]; name: string } | null> }
  | { do: 'land'; answers: Record<string, boolean | null> }
  | { do: 'clock' }
  | { do: 'signIn'; user?: User; servers: string[] | null; token?: string | null }
  | { do: 'servers'; servers: string[] | null }
  | { do: 'signOut' }
  | { do: 'ensureAliasMap' }
  | { do: 'ensureAliasMapTwice' }
  | { do: 'clearAliasMap' }
  | { do: 'initTracker' }
  | { do: 'loadFacets'; force?: boolean }
  | { do: 'startImport' }
  | { do: 'cancelImport' }
  | { do: 'autoUpdate' }
  | { do: 'toggleServer' | 'toggleGame' | 'toggleOfficialGame'; value: string }
  | { do: 'setAllServers' | 'setAllGames' | 'setAllOfficialGames'; on: boolean }
  | { do: 'setSheetUrl'; url: string }
  | { do: 'addAlias' | 'removeAlias'; canonical: string; alias: string }
  | { do: 'removeGroup'; canonical: string }
  | { do: 'applySuggestion'; canonical: string; members: string[] }
  | { do: 'clearTrackerData' }
  | { do: 'local'; set: Parameters<Stores['local']['set']>[0] }
  | { do: 'fetchPlayers'; force?: boolean }
  | { do: 'fetchUserList' }
  | { do: 'fetchSubmissions' | 'fetchUserPoints' | 'fetchPlayerData' | 'getPlayerById'; id: string }
  | { do: 'findPlayerByName'; name: string }
  | { do: 'clearAllUserCache' }
  | { do: 'saveDataset'; id: string; name: string; points: Pt[]; link?: { playerId: string; playerName: string; syncedAt: number; hidden: string[] } }
  | { do: 'loadDatasetPoints' | 'loadDatasetPointsWithRounds' | 'loadEditorFilePoints' | 'syncSavedDataset'; id: string }
  | { do: 'linkedPoints' | 'linkedRounds'; playerId: string }
  | { do: 'trackerNewerThan'; at: number }
);

export interface StoresCase {
  name: string;
  /** Whose exports the case logs. */
  kind: Kind;
  page: PageOptions;
  /** IndexedDB records before loading: [database, store, entries]. */
  idb?: [string, string, [IDBValidKey, unknown][]][];
  steps: Step[];
  /** The site's backend URL, when it isn't WORKER. */
  worker?: string;
  /** Log how often the stores asked the session for a fresh token, after loading and every step. */
  tokens?: true;
}

// ─── Fixtures (synthetic, D24: player-a…, SERVER-A…, public landmarks) ───

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const PLAYER_A: User = { discord_id: '42', username: 'player-a', global_name: 'Player A', avatar: null };

/** Public landmarks (and one place at sea), lat,lng as the geocoder world keys them. */
const EIFFEL = { lat: 48.8584, lng: 2.2945 };
const OPERA = { lat: -33.8568, lng: 151.2153 };
const PACIFIC = { lat: 0, lng: -160 };
const WRAPPED = { lat: 10, lng: 290 }; // normalised to 10,-70
const LAND_POINTS = [EIFFEL, OPERA, PACIFIC, WRAPPED, { lat: Number.NaN, lng: 0 }];
const KMS = [0, 0.0004, 0.0016, 0.5, 0.9995, 1, 1.5, 9.994, 9.996, 10, 42.42, 99.94, 99.96, 100, 1234.5, 12345.6, 20015.1, -3, Number.NaN];
const DATES: [string, number?][] = [
  ['6/11/2030'],
  ['3/14/2030'],
  ['3/15/2030'],
  ['3/7/2030'],
  ['4/30/2030'],
  ['1/1/2031'],
  ['12/31/2029'],
  ['3/14/2032'],
  ['2030-03-20'],
  [''],
  ['  '],
  ['TBD'],
  ['13/45/2030'],
  ['3/14/2030', T0 + 2 * HOUR],
  ['3/14/2030', T0 - 30 * MIN],
  ['3/14/2030', T0 + 3 * DAY],
  ['3/14/2030', T0 + 20 * DAY],
  ['3/14/2030', T0 - 200 * DAY],
  ['3/14/2030', T0 + 400 * DAY],
];

const ALIAS_MAP = {
  version: 'v1',
  players: [
    { canonical_name: 'player-a', aliases: ['Player A', 'PA', 'player-a-alt'] },
    { canonical_name: 'player-b', aliases: ['Player B', 'pb'] },
    { canonical_name: 'player-c', aliases: ['PA', 'Player C'] },
  ],
};
const ALIAS_MAP_V2 = { version: 'v2', players: [{ canonical_name: 'player-b', aliases: ['Player B', 'B2'] }] };
const aliasCache = (extra: Record<string, unknown> = {}, map: { version: string; players: unknown[] } = ALIAS_MAP) =>
  JSON.stringify({ version: map.version, players: map.players, fetchedAt: T0 - HOUR, ...extra });
const ALIASES_URL = `${WORKER}/aliases`;

/** The trackers sheet: two My Maps games on SERVER-A and SERVER-B, a board's KML on our Worker, a junk link. */
const CSV_HEADER = 'Game,Season,Discord server,Host,Link,Range start';
const SHEET_ROWS = [
  'Alpha TPG,1,SERVER-A,host-a,https://www.google.com/maps/d/viewer?mid=mid-a1,1',
  'Alpha TPG,2,SERVER-B,host-a,https://www.google.com/maps/d/viewer?mid=mid-a2,1',
  'Beta TPG,1,SERVER-B,host-b,https://www.google.com/maps/d/viewer?mid=mid-b1,1',
  `Gamma TPG,1,SERVER-A,host-c,${WORKER}/leaderboards/board-a.kml,1`,
  'Delta TPG,1,SERVER-C,host-d,not a link,1',
  ',,,,,',
];
const SHEET_TEXT = [CSV_HEADER, ...SHEET_ROWS].join('\n');
const kmlUrl = (mid: string) => `https://www.google.com/maps/d/kml?mid=${mid}&forcekml=1`;
const mark = (name: string, p: { lat: number; lng: number }) =>
  `<Placemark><name>${name}</name><Point><coordinates>${p.lng},${p.lat},0</coordinates></Point></Placemark>`;
const kml = (...folders: [string, string[]][]) =>
  `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Map</name>${folders
    .map(([name, marks]) => `<Folder><name>${name}</name>${marks.join('')}</Folder>`)
    .join('')}</Document></kml>`;
const KML_A1 = kml(
  ['Round 1', [mark('player-a', EIFFEL), mark('player-b', OPERA), mark('Answer', { lat: 48.86, lng: 2.3 })]],
  ['Round 2', [mark('player-a2', OPERA), mark('player-c', PACIFIC), mark('Answer', { lat: -33.86, lng: 151.21 })]],
);
const KML_A2 = kml(['Round 1', [mark('player-b', EIFFEL), mark('Answer', { lat: 48.85, lng: 2.29 })]]);
const KML_B1 = kml(['Round 1', [mark('Player A', OPERA), mark('player-d', EIFFEL), mark('Answer', { lat: 0.5, lng: -160.5 })]]);
const KML_BOARD = kml(['Round 1', [mark('player-a', PACIFIC), mark('Answer', { lat: 1, lng: -159 })]]);
const OFFICIAL_GAMES = [
  { id: 2, name: 'Official Two' },
  { id: 1, name: 'Official One' },
  { id: 3, name: '' },
];
const OFFICIAL_PLAYERS = [
  { discord_id: 'official-1', name: 'Player A | Club', username: 'player-a' },
  { discord_id: 'official-2', name: '', username: null },
];
const OFFICIAL_ROUNDS_1 = [
  { number: 1, latitude: 48.8606, longitude: 2.3376, season: 1 },
  { number: 2, latitude: 40.6892, longitude: -74.0445, season: 1 },
];
const OFFICIAL_SUBS = (round: number) => [
  { discord_id: 'official-1', latitude: 48.85 + round / 100, longitude: 2.33, round, place: 1 },
  { discord_id: 'official-2', latitude: 40.7, longitude: -74.05, round, place: 0 },
];
const ok = (url: string | RegExp, json: unknown, delay?: number): Answer => ({ url, json, ...(delay ? { delay } : {}) });
const text = (url: string | RegExp, body: string, delay?: number): Answer => ({ url, text: body, ...(delay ? { delay } : {}) });
const status = (url: string | RegExp, s: number): Answer => ({ url, status: s, text: '' });
const network = (url: string | RegExp): Answer => ({ url, network: true });

/** Everything a full import asks for: the sheet, the official API, every map. */
function importAnswers(opts: { delay?: number; official?: boolean; kmlA1?: Answer } = {}): Answer[] {
  const d = opts.delay;
  return [
    text(SHEET_CSV, SHEET_TEXT, d),
    ok(`${OFFICIAL}/games`, OFFICIAL_GAMES, d),
    ...(opts.official === false
      ? []
      : [
          ok(`${OFFICIAL}/games`, OFFICIAL_GAMES, d),
          ok(`${OFFICIAL}/players`, OFFICIAL_PLAYERS, d),
          ok(`${OFFICIAL}/rounds/1`, OFFICIAL_ROUNDS_1, d),
          ok(`${OFFICIAL}/rounds/2`, [], d),
          ok(`${OFFICIAL}/submissions/game/1/round/1`, OFFICIAL_SUBS(1), d),
          ok(`${OFFICIAL}/submissions/game/1/round/2`, OFFICIAL_SUBS(2), d),
        ]),
    opts.kmlA1 ?? text(kmlUrl('mid-a1'), KML_A1, d),
    text(kmlUrl('mid-a2'), KML_A2, d),
    text(kmlUrl('mid-b1'), KML_B1, d),
    text(`${WORKER}/leaderboards/board-a.kml`, KML_BOARD, d),
  ];
}

/** A saved tracker dataset, in the tracker store's IndexedDB format (tpg-tracker / kv). */
const ROWS: ImportRow[] = [
  {
    game: 'Alpha TPG',
    season: '1',
    round: '1',
    type: 'guess',
    username: 'player-a',
    lat: EIFFEL.lat,
    lng: EIFFEL.lng,
    distance: '',
    rank: '1',
    source_mid: 'mid-a1',
    discord_server: 'SERVER-A',
    host: 'host-a',
  },
  {
    game: 'Alpha TPG',
    season: '1',
    round: '1',
    type: 'guess',
    username: 'player-b',
    lat: OPERA.lat,
    lng: OPERA.lng,
    distance: '',
    rank: '2',
    source_mid: 'mid-a1',
    discord_server: 'SERVER-A',
    host: 'host-a',
  },
  {
    game: 'Alpha TPG',
    season: '1',
    round: '2',
    type: 'guess',
    username: 'player-a2',
    lat: PACIFIC.lat,
    lng: PACIFIC.lng,
    distance: '',
    rank: '1',
    source_mid: 'mid-a1',
    discord_server: 'SERVER-A',
    host: 'host-a',
  },
  {
    game: 'Beta TPG',
    season: '1',
    round: '1',
    type: 'guess',
    username: 'Player A',
    lat: OPERA.lat,
    lng: OPERA.lng,
    distance: '',
    rank: '1',
    source_mid: 'mid-b1',
    discord_server: 'SERVER-B',
    host: 'host-b',
  },
  {
    game: 'Alpha TPG',
    season: '1',
    round: '1',
    type: 'answer',
    username: '',
    lat: 48.86,
    lng: 2.3,
    distance: '',
    rank: '',
    source_mid: 'mid-a1',
    discord_server: 'SERVER-A',
    host: 'host-a',
  },
];
const SAVED_META = (importedAt: number) => ({
  importedAt,
  sheetUrl: SHEET,
  trackerCount: 2,
  failedCount: 0,
  guessCount: 4,
  answerCount: 1,
  playerCount: 3,
  durationMs: 5,
});
const trackerDb = (importedAt: number | null, aliases: Record<string, string[]> | null = null): StoresCase['idb'] => [
  [
    'tpg-tracker',
    'kv',
    [
      ['index', buildIndex(ROWS)],
      ...(aliases ? ([['aliases', aliases]] as [string, unknown][]) : []),
      ...(importedAt === null ? [] : ([['meta', SAVED_META(importedAt)]] as [string, unknown][])),
    ],
  ],
];

// ─── What each case logs ───

function attempt(f: () => unknown): unknown {
  try {
    return f();
  } catch (e) {
    return `(throws ${(e as Error)?.name}: ${(e as Error)?.message})`;
  }
}

function state(m: Stores, kind: Kind): Record<string, unknown> {
  if (kind === 'settings') {
    const s = m.settings;
    return {
      settings: s.settings(),
      getters: [
        s.distanceUnit(),
        s.dateFormat(),
        s.precisionMode(),
        s.landOnlyDerived(),
        s.computeBackend(),
        s.geocodingSource(),
        s.playerSource(),
        s.autoUpdateTracker(),
      ],
      mapTheme: s.mapTheme(),
      formatDistance: KMS.map((km) => s.formatDistance(km)),
      convert: [s.convertDistance(1234.5), s.kmFromDisplay(100), s.getDistanceUnitLabel(), s.getSmallDistanceUnit()],
      presets: [attempt(() => s.intervalPresets()), attempt(() => s.ringPresets())],
      dates: DATES.map(([d, at]) => (at === undefined ? s.formatDate(d) : s.formatDate(d, at))),
      land: LAND_POINTS.map((p) => s.isPointOnLand(p.lat, p.lng)),
      landOnly: s.filterLandOnly(LAND_POINTS),
    };
  }
  if (kind === 'aliases') {
    const a = m.aliases;
    return {
      ready: a.aliasMapReady(),
      index: a.aliasIndex(),
      resolveHandle: ['Player A', ' pa ', 'PA', 'player-b', 'PLAYER-B', 'nobody', ''].map((n) => a.resolveHandle(n)),
      myAliases: a.myAliases(),
      aliasesFor: ['PA', 'Player B', 'player-c', 'player-a-alt', '  ', 'x'].map((n) => a.aliasesFor(n)),
      allNamesFor: (
        [
          ['Player A', 'player-a'],
          ['pb', null],
          ['Player B', '  '],
          ['', 'player-c'],
          ['Someone', undefined],
          ['PLAYER A', 'Player A'],
        ] as [string, string | null | undefined][]
      ).map(([d, u]) => a.allNamesFor(d, u)),
    };
  }
  if (kind === 'tracker') {
    const t = m.tracker;
    return {
      index: t.trackerIndex(),
      aliases: t.trackerAliases(),
      combined: t.combinedAliases(),
      meta: t.trackerMeta(),
      progress: t.trackerProgress(),
      importing: t.trackerImporting(),
      sheetUrl: t.trackerSheetUrl(),
      facets: t.trackerFacets(),
      loadingFacets: t.trackerLoadingFacets(),
      facetError: t.trackerFacetError(),
      ready: t.trackerReady(),
      scope: [t.serverScopeReady(), t.scopedServerFacets(), ['SERVER-A', 'SERVER-B', 'SERVER-C', ''].map((v) => [t.serverInScope(v), t.isServerEnabled(v)])],
      paused: t.trackerUpdatesPaused(),
      age: t.trackerAgeLabel(),
      games: [t.visibleGameFacets(), ['Alpha TPG', 'Beta TPG', 'Gamma TPG'].map((g) => t.isGameEnabled(g))],
      selected: [t.selectedTrackers(), t.selectedTrackerCount()],
      official: [
        t.trackerOfficialGames(),
        t.selectedOfficialGameNames(),
        t.officialSelectedCount(),
        ['Official One', 'Official Two'].map((g) => t.isOfficialGameEnabled(g)),
      ],
      suggestions: t.detectTrackerAliases(),
      search: ['player-a', 'Player', 'nobody', ''].map((q) => t.searchTracker(q, 5)),
    };
  }
  const tr = m.trackerSource;
  return {
    trackerReady: m.tracker.trackerReady(),
    listTrackerPlayers: tr.listTrackerPlayers(),
    trackerPlayerPoints: tr.trackerPlayerPoints('player-a'),
    ids: ['tracker:player-a', 'tracker:nobody', 'local:player-a.csv', 'ds-a', ''].map((id) => [
      tr.isTrackerId(id),
      id.startsWith('tracker:') ? tr.trackerIdToName(id) : null,
      id.startsWith('tracker:') ? tr.loadTrackerPlayerPoints(id).length : null,
    ]),
    index: m.datasets.loadIndex(),
  };
}

/** Memos over each store's reactive exports: how often each re-ran. */
function watch(m: Stores, kind: Kind): { runs: Record<string, number>; dispose: () => void } {
  const runs: Record<string, number> = {};
  const reads: Record<string, () => unknown> =
    kind === 'settings'
      ? {
          settings: () => m.settings.settings(),
          formatDistance: () => m.settings.formatDistance(1500),
          isPointOnLand: () => m.settings.isPointOnLand(EIFFEL.lat, EIFFEL.lng),
          filterLandOnly: () => m.settings.filterLandOnly(LAND_POINTS).length,
          mapTheme: () => m.settings.mapTheme(),
        }
      : kind === 'aliases'
        ? {
            ready: () => m.aliases.aliasMapReady(),
            index: () => m.aliases.aliasIndex(),
            myAliases: () => m.aliases.myAliases().join(),
            allNamesFor: () => m.aliases.allNamesFor('Player A', 'player-a').join(),
          }
        : kind === 'tracker'
          ? {
              progress: () => m.tracker.trackerProgress(),
              ready: () => m.tracker.trackerReady(),
              combined: () => m.tracker.combinedAliases(),
              paused: () => m.tracker.trackerUpdatesPaused(),
              selected: () => m.tracker.selectedTrackerCount(),
              importing: () => m.tracker.trackerImporting(),
            }
          : {
              players: () =>
                m.trackerSource
                  .listTrackerPlayers()
                  .map((u) => u.discord_id)
                  .join(),
              ready: () => m.tracker.trackerReady(),
            };
  const dispose = m.solid.createRoot((dispose) => {
    for (const [name, read] of Object.entries(reads)) {
      runs[name] = 0;
      m.solid.createMemo(() => {
        runs[name] = (runs[name] ?? 0) + 1;
        return read();
      });
    }
    return dispose;
  });
  return { runs, dispose };
}

async function run(m: Stores, step: Step): Promise<unknown> {
  switch (step.do) {
    case 'settings':
      return m.settings.setSettings(step.set as never);
    case 'setMapTheme':
      return m.settings.setMapTheme(step.theme as never);
    case 'resetMapTheme':
      return m.settings.resetMapTheme();
    case 'geoReady':
      return m.geo.ready(step.places);
    case 'land':
      return m.geo.land(step.answers);
    case 'clock':
      return undefined;
    case 'signIn':
      return m.auth.signIn(step.user ?? PLAYER_A, step.servers, step.token === undefined ? 'token-a' : step.token);
    case 'servers':
      return m.auth.setServers(step.servers);
    case 'signOut':
      return m.auth.signOut();
    case 'ensureAliasMap':
      return m.aliases.ensureAliasMap();
    case 'ensureAliasMapTwice': {
      const a = m.aliases.ensureAliasMap();
      const b = m.aliases.ensureAliasMap();
      return Promise.all([a, b]).then(() => a === b);
    }
    case 'clearAliasMap':
      return m.aliases.clearAliasMap();
    case 'initTracker':
      return m.tracker.initTracker();
    case 'loadFacets':
      return m.tracker.loadFacets(step.force);
    case 'startImport':
      return m.tracker.startImport();
    case 'cancelImport':
      return m.tracker.cancelImport();
    case 'autoUpdate':
      return m.tracker.maybeAutoUpdateTracker();
    case 'toggleServer':
      return m.tracker.toggleServer(step.value);
    case 'toggleGame':
      return m.tracker.toggleGame(step.value);
    case 'toggleOfficialGame':
      return m.tracker.toggleOfficialGame(step.value);
    case 'setAllServers':
      return m.tracker.setAllServers(step.on);
    case 'setAllGames':
      return m.tracker.setAllGames(step.on);
    case 'setAllOfficialGames':
      return m.tracker.setAllOfficialGames(step.on);
    case 'setSheetUrl':
      return m.tracker.setTrackerSheetUrl(step.url);
    case 'addAlias':
      return m.tracker.addTrackerAlias(step.canonical, step.alias);
    case 'removeAlias':
      return m.tracker.removeTrackerAlias(step.canonical, step.alias);
    case 'removeGroup':
      return m.tracker.removeTrackerGroup(step.canonical);
    case 'applySuggestion':
      return m.tracker.applyAliasSuggestion(step.canonical, step.members);
    case 'clearTrackerData':
      return m.tracker.clearTrackerData();
    case 'local':
      return m.local.set(step.set);
    case 'fetchPlayers':
      return m.players.fetchPlayers(step.force);
    case 'fetchUserList':
      return m.players.fetchUserList();
    case 'fetchSubmissions':
      return m.players.fetchSubmissions(step.id);
    case 'fetchUserPoints':
      return m.players.fetchUserPoints(step.id);
    case 'fetchPlayerData':
      return m.players.fetchPlayerData(step.id);
    case 'getPlayerById':
      return m.players.getPlayerById(step.id);
    case 'findPlayerByName':
      return m.players.findPlayerByName(step.name);
    case 'clearAllUserCache':
      return m.players.clearAllUserCache();
    case 'saveDataset': {
      const ds = { ...m.datasets.datasetFromPoints(step.name, step.points as never), id: step.id, ...(step.link ? { link: step.link } : {}) };
      return m.datasets.saveDataset(ds as never, step.points.length);
    }
    case 'loadDatasetPoints':
      return m.points.loadDatasetPoints(step.id);
    case 'loadDatasetPointsWithRounds':
      return m.points.loadDatasetPointsWithRounds(step.id);
    case 'loadEditorFilePoints':
      return m.editorPoints.loadEditorFilePoints(step.id);
    case 'syncSavedDataset':
      return m.linkSync.syncSavedDataset(step.id);
    case 'linkedPoints':
      return m.linkSync.linkedPoints({ playerId: step.playerId, playerName: '', syncedAt: 0, hidden: [] });
    case 'linkedRounds':
      return m.linkSync.linkedRounds({ playerId: step.playerId, playerName: '', syncedAt: 0, hidden: [] });
    case 'trackerNewerThan':
      return m.linkSync.trackerNewerThan(step.at);
  }
}

/** Play a case on one side: install the page, load, log, then run and log every step. */
export async function playStores(c: StoresCase, load: LoadStores): Promise<string[]> {
  const page = new Page(c.page);
  page.install();
  try {
    for (const [db, store, entries] of c.idb ?? []) await seedIdb(db, store, entries);
    let m: Stores;
    try {
      m = await load(c);
    } catch (e) {
      // The tracker store reads its sheet outside a try, so the start-up throws.
      page.log(`load threw ${(e as Error)?.name}: ${(e as Error)?.message}`);
      page.log(page.storageLine());
      return page.lines;
    }
    const memos = watch(m, c.kind);
    await page.settle();
    // A line equal to the last one of its kind is logged as unchanged (smaller).
    const last: Record<string, string> = {};
    const once = (kind: string, line: string) => {
      page.log(last[kind] === line ? `${kind} (unchanged)` : line);
      last[kind] = line;
    };
    const snapshot = async (label: string) => {
      once('state', `${label} ${show(state(m, c.kind))}`);
      page.log(`memos ${show(memos.runs)} local ${show(m.local.calls())}`);
      if (c.tokens) page.log(`tokens ${m.auth.tokenCalls()}`);
      once('localStorage', page.storageLine());
      once('indexedDB', await page.idbLine());
    };
    await snapshot('loaded');
    for (const step of c.steps) {
      page.log(`step ${show(step)}`);
      let outcome: string | null = null;
      void Promise.resolve()
        .then(() => run(m, step))
        .then(
          (v) => (outcome = `returned ${show(v)}`),
          (e: unknown) => (outcome = `threw ${(e as Error)?.name}: ${(e as Error)?.message}`),
        );
      await page.advance(step.ms ?? (step.do === 'clock' ? 0 : 50));
      page.log(outcome ?? 'pending');
      await snapshot('after');
    }
    memos.dispose();
  } finally {
    page.uninstall();
  }
  return page.lines;
}

// ─── The cases ───

/** mulberry32. */
function rng(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T;

const SETTINGS_STORED: Record<string, string | null> = {
  none: null,
  notJson: 'not json',
  nullJson: 'null',
  number: '5',
  string: '"str"',
  array: '[]',
  empty: '{}',
  full: JSON.stringify({
    distanceUnit: 'miles',
    dateFormat: 'eu',
    precisionMode: 'fixed',
    landOnlyDerived: true,
    tpgCopyTemplate: '{lat},{lng}',
    computeBackend: 'gpu',
    geocodingSource: 'delusional',
    playerSource: 'local',
    autoUpdateTracker: false,
    mapTheme: { targetColor: '#111111', pointSize: 7 },
  }),
  // The unit as it used to be stored; UNIT_STORED has it as it is now.
  miles: '{"distanceUnit":"miles"}',
  smootsFixed: '{"distanceUnit":"smoots","precisionMode":"fixed"}',
  unknownUnit: '{"distanceUnit":"parsecs"}',
  protoUnit: '{"distanceUnit":"constructor"}',
  nullUnit: '{"distanceUnit":null,"precisionMode":null}',
  unknownPrecision: '{"precisionMode":"exact"}',
  dateUs: '{"dateFormat":"us"}',
  dateLocal: '{"dateFormat":"local"}',
  playerLocal: '{"playerSource":"local"}',
  playerTracker: '{"playerSource":"tracker"}',
  playerRetired: '{"playerSource":"retired-source"}',
  playerNull: '{"playerSource":null}',
  geoDelusional: '{"geocodingSource":"delusional"}',
  geoNaturalEarth: '{"geocodingSource":"natural-earth"}',
  geoOsm: '{"geocodingSource":"openstreetmap"}',
  backendDelusional: '{"computeBackend":"delusional"}',
  backendGpu: '{"computeBackend":"gpu"}',
  themePartial: '{"mapTheme":{"colorA":"#123456","pointBorders":false}}',
  themeNull: '{"mapTheme":null}',
  themeString: '{"mapTheme":"red"}',
  themeArray: '{"mapTheme":["#000000"]}',
  extraKeys: '{"foo":1,"distanceUnit":"km","mapTheme":{"extra":true}}',
};
/** The unit as a pick, beside what it replaced. (Apart from the shapes above, which the seeded runs draw from.) */
const UNIT_STORED: Record<string, string> = {
  oldKm: '{"distanceUnit":"km","dateFormat":"eu"}',
  pickedKm: '{"pickedUnit":"km"}',
  pickedMiles: '{"pickedUnit":"miles"}',
  pickedUnknown: '{"pickedUnit":"parsecs"}',
  pickedBesideOld: '{"pickedUnit":"km","distanceUnit":"miles"}',
};
const FORCE_KEY = 'tpg_force_wasm_off_delusional';

/** A tour through every setter, the geocoder's and land's arrivals, and the clock. */
const SETTINGS_TOUR: Step[] = [
  { do: 'settings', set: { pickedUnit: 'miles' } },
  { do: 'settings', set: { precisionMode: 'fixed' } },
  { do: 'settings', set: { pickedUnit: 'smoots', precisionMode: 'smart' } },
  { do: 'setMapTheme', theme: { colorB: '#654321', highlightSize: 12 } },
  { do: 'settings', set: { landOnlyDerived: true } },
  { do: 'land', answers: { '48.8584,2.2945': true, '0,-160': false, '10,-70': null } },
  { do: 'settings', set: { geocodingSource: 'delusional' } },
  {
    do: 'geoReady',
    places: { '48.8584,2.2945': { code: 'FR', claims: ['FR'], name: 'France' }, '-33.8568,151.2153': { code: 'AU', claims: ['AU'], name: 'Australia' } },
  },
  { do: 'resetMapTheme' },
  { do: 'settings', set: { dateFormat: 'eu', pickedUnit: 'km' } },
  { do: 'clock', ms: 3 * DAY },
  { do: 'settings', set: { dateFormat: 'relative' } },
];

export function storesCases(): StoresCase[] {
  const cases: StoresCase[] = [];
  const add = (c: StoresCase) => cases.push(c);
  const stored = (name: string, extra: Record<string, string> = {}): Record<string, string> => {
    const v = SETTINGS_STORED[name];
    return { ...(v === null || v === undefined ? {} : { tpg_settings: v }), ...extra };
  };

  // ── settings: every stored shape, then each migration, then the tour ──
  for (const name of Object.keys(SETTINGS_STORED)) add({ name: `settings load ${name}`, kind: 'settings', page: { stored: stored(name) }, steps: [] });
  for (const [name, tpg_settings] of Object.entries(UNIT_STORED))
    add({ name: `settings load ${name}`, kind: 'settings', page: { stored: { tpg_settings } }, steps: [] });
  add({
    name: 'settings load delusional backend, already switched once',
    kind: 'settings',
    page: { stored: stored('backendDelusional', { [FORCE_KEY]: '1' }) },
    steps: [],
  });
  add({
    name: 'settings load delusional backend, the flag set to "0"',
    kind: 'settings',
    page: { stored: stored('backendDelusional', { [FORCE_KEY]: '0' }) },
    steps: [],
  });
  add({
    name: 'settings load delusional backend, storage full',
    kind: 'settings',
    page: { stored: stored('backendDelusional'), localStorage: 'full' },
    steps: [{ do: 'settings', set: { pickedUnit: 'miles' } }],
  });
  add({ name: 'settings load gpu backend, storage full', kind: 'settings', page: { stored: stored('backendGpu'), localStorage: 'full' }, steps: [] });
  add({
    name: 'settings load, storage throws',
    kind: 'settings',
    page: { stored: stored('full'), localStorage: 'throws' },
    steps: [
      { do: 'settings', set: { pickedUnit: 'miles' } },
      { do: 'setMapTheme', theme: { colorA: '#abcdef' } },
    ],
  });
  add({ name: 'settings tour from the defaults', kind: 'settings', page: {}, steps: SETTINGS_TOUR });
  add({ name: 'settings tour from a full stored set', kind: 'settings', page: { stored: stored('full') }, steps: SETTINGS_TOUR });
  add({ name: 'settings tour from an unknown unit', kind: 'settings', page: { stored: stored('unknownUnit') }, steps: SETTINGS_TOUR.slice(0, 4) });
  add({
    name: 'settings: land answers arrive with land-only off, then on',
    kind: 'settings',
    page: {},
    steps: [
      { do: 'land', answers: { '48.8584,2.2945': false } },
      { do: 'settings', set: { landOnlyDerived: true } },
      { do: 'land', answers: { '48.8584,2.2945': true, '-33.8568,151.2153': false } },
      { do: 'land', answers: {} },
    ],
  });
  add({
    name: 'settings: delusional geocoding before and after the map is in',
    kind: 'settings',
    page: { stored: stored('geoDelusional') },
    steps: [
      { do: 'settings', set: { landOnlyDerived: true } },
      { do: 'land', answers: { '48.8584,2.2945': false } },
      { do: 'geoReady', places: { '48.8584,2.2945': null, '0,-160': { code: 'XX', claims: [], name: '' } } },
      { do: 'settings', set: { geocodingSource: 'openstreetmap' } },
    ],
  });
  add({
    name: 'settings: the same values set again',
    kind: 'settings',
    page: { stored: stored('miles') },
    steps: [
      { do: 'settings', set: { pickedUnit: 'miles' } },
      { do: 'settings', set: {} },
      { do: 'setMapTheme', theme: {} },
    ],
  });
  add({
    name: 'settings: the clock moves the relative dates',
    kind: 'settings',
    page: {},
    steps: [
      { do: 'clock', ms: 12 * HOUR },
      { do: 'clock', ms: 30 * DAY },
      { do: 'settings', set: { dateFormat: 'us' } },
      { do: 'settings', set: { dateFormat: 'local' } },
    ],
  });

  // Seeded runs over the stored shapes and the setters.
  const r = rng(4242);
  const SET_VALUES: Record<string, unknown[]> = {
    pickedUnit: ['km', 'miles', 'smoots', 'parsecs'],
    precisionMode: ['smart', 'fixed', 'exact'],
    dateFormat: ['relative', 'local', 'us', 'eu'],
    landOnlyDerived: [true, false],
    geocodingSource: ['openstreetmap', 'delusional'],
    playerSource: ['local', 'tracker'],
    computeBackend: ['wasm', 'gpu', 'delusional'],
    autoUpdateTracker: [true, false],
  };
  for (let i = 0; i < 40; i++) {
    const steps: Step[] = [];
    const n = 2 + Math.floor(r() * 6);
    for (let k = 0; k < n; k++) {
      const what = pick(r, ['set', 'set', 'set', 'theme', 'reset', 'land', 'geo', 'clock'] as const);
      if (what === 'set') {
        const key = pick(r, Object.keys(SET_VALUES));
        steps.push({ do: 'settings', set: { [key]: pick(r, SET_VALUES[key] as unknown[]) } });
      } else if (what === 'theme')
        steps.push({
          do: 'setMapTheme',
          theme: { [pick(r, ['colorA', 'colorB', 'targetColor'])]: pick(r, ['#010203', '#a0b0c0']), pointSize: Math.floor(r() * 9) },
        });
      else if (what === 'reset') steps.push({ do: 'resetMapTheme' });
      else if (what === 'land') steps.push({ do: 'land', answers: { '48.8584,2.2945': pick(r, [true, false, null]), '10,-70': pick(r, [true, false, null]) } });
      else if (what === 'geo') steps.push({ do: 'geoReady', places: { '48.8584,2.2945': pick(r, [null, { code: 'FR', claims: ['FR'], name: 'France' }]) } });
      else steps.push({ do: 'clock', ms: Math.floor(r() * 10) * DAY });
    }
    const from = pick(r, Object.keys(SETTINGS_STORED));
    const force: Record<string, string> = r() < 0.3 ? { [FORCE_KEY]: '1' } : {};
    add({
      name: `settings seeded ${i}: from ${from}`,
      kind: 'settings',
      page: { stored: stored(from, force), localStorage: r() < 0.1 ? 'full' : 'memory' },
      steps,
    });
  }

  // ── aliases: the cache at load, the refresh, sign-out and the lookups ──
  const aliasesCase = (name: string, page: PageOptions, steps: Step[]) => add({ name: `aliases ${name}`, kind: 'aliases', page, steps });
  const SIGN_IN: Step = { do: 'signIn', servers: ['SERVER-A'] };
  aliasesCase('load: no cache', {}, []);
  aliasesCase('load: bad JSON', { stored: { tpg_alias_map: '{not json' } }, []);
  aliasesCase('load: players not an array', { stored: { tpg_alias_map: '{"version":"v1","players":"x"}' } }, []);
  aliasesCase('load: a cache', { stored: { tpg_alias_map: aliasCache() } }, []);
  aliasesCase('load: a cache without fetchedAt or version', { stored: { tpg_alias_map: JSON.stringify({ players: ALIAS_MAP.players }) } }, [
    SIGN_IN,
    { do: 'ensureAliasMap' },
  ]);
  aliasesCase('load: storage throws', { stored: { tpg_alias_map: aliasCache() }, localStorage: 'throws' }, [SIGN_IN, { do: 'ensureAliasMap' }]);
  aliasesCase('signed out: no fetch', { answers: [ok(ALIASES_URL, ALIAS_MAP)] }, [{ do: 'ensureAliasMap' }]);
  aliasesCase('signed in, no cache: fetched and cached', { answers: [ok(ALIASES_URL, ALIAS_MAP)] }, [
    SIGN_IN,
    { do: 'ensureAliasMap' },
    { do: 'ensureAliasMap' },
  ]);
  aliasesCase('signed in, a fresh cache: no fetch', { stored: { tpg_alias_map: aliasCache() } }, [SIGN_IN, { do: 'ensureAliasMap' }]);
  aliasesCase(
    'signed in, a stale cache, the same version: kept, re-dated',
    { stored: { tpg_alias_map: aliasCache({ fetchedAt: T0 - 13 * HOUR }) }, answers: [ok(ALIASES_URL, ALIAS_MAP)] },
    [SIGN_IN, { do: 'ensureAliasMap' }],
  );
  aliasesCase(
    'signed in, a stale cache, a new version: rebuilt',
    { stored: { tpg_alias_map: aliasCache({ fetchedAt: T0 - 13 * HOUR }) }, answers: [ok(ALIASES_URL, ALIAS_MAP_V2)] },
    [SIGN_IN, { do: 'ensureAliasMap' }],
  );
  aliasesCase('the 12-hour edge', { stored: { tpg_alias_map: aliasCache({ fetchedAt: T0 - 12 * HOUR + 1 }) }, answers: [ok(ALIASES_URL, ALIAS_MAP_V2)] }, [
    SIGN_IN,
    { do: 'ensureAliasMap' },
    { do: 'clock', ms: 1 },
    { do: 'ensureAliasMap' },
  ]);
  aliasesCase('a version-less payload', { answers: [ok(ALIASES_URL, { players: ALIAS_MAP.players }), ok(ALIASES_URL, { players: [] })] }, [
    SIGN_IN,
    { do: 'ensureAliasMap' },
    { do: 'clock', ms: 13 * HOUR },
    { do: 'ensureAliasMap' },
  ]);
  aliasesCase(
    'a 401 or 403: nothing changes',
    { stored: { tpg_alias_map: aliasCache({ fetchedAt: T0 - 13 * HOUR }) }, answers: [status(ALIASES_URL, 401), status(ALIASES_URL, 403)] },
    [SIGN_IN, { do: 'ensureAliasMap' }, { do: 'ensureAliasMap' }],
  );
  aliasesCase(
    'a 500, a network error, bad JSON: the cache is kept',
    {
      stored: { tpg_alias_map: aliasCache({ fetchedAt: T0 - 13 * HOUR }) },
      answers: [status(ALIASES_URL, 500), network(ALIASES_URL), { url: ALIASES_URL, badJson: true }],
    },
    [SIGN_IN, { do: 'ensureAliasMap' }, { do: 'ensureAliasMap' }, { do: 'ensureAliasMap' }],
  );
  aliasesCase('a payload without players', { answers: [ok(ALIASES_URL, { version: 'v9' }), ok(ALIASES_URL, null)] }, [
    SIGN_IN,
    { do: 'ensureAliasMap' },
    { do: 'ensureAliasMap' },
  ]);
  aliasesCase('signed in without a token', { answers: [ok(ALIASES_URL, ALIAS_MAP)] }, [{ do: 'signIn', servers: null, token: null }, { do: 'ensureAliasMap' }]);
  aliasesCase('concurrent calls share one request', { answers: [ok(ALIASES_URL, ALIAS_MAP, 30)] }, [SIGN_IN, { do: 'ensureAliasMapTwice', ms: 100 }]);
  aliasesCase('storage full: the map is used, not cached', { localStorage: 'full', answers: [ok(ALIASES_URL, ALIAS_MAP)] }, [
    SIGN_IN,
    { do: 'ensureAliasMap' },
  ]);
  aliasesCase('clearAliasMap', { stored: { tpg_alias_map: aliasCache() } }, [{ do: 'clearAliasMap' }, { do: 'clearAliasMap' }]);
  aliasesCase(
    'sign-out drops the cache by key; the index stays until a clear',
    { stored: { tpg_alias_map: aliasCache() }, answers: [ok(ALIASES_URL, ALIAS_MAP_V2)] },
    [SIGN_IN, { do: 'signOut' }, { do: 'ensureAliasMap' }, { do: 'signIn', servers: null }, { do: 'ensureAliasMap' }, { do: 'clearAliasMap' }],
  );
  aliasesCase('another user signed in', { stored: { tpg_alias_map: aliasCache() } }, [
    { do: 'signIn', user: { discord_id: '43', username: 'player-b', global_name: null, avatar: null }, servers: [] },
  ]);
  const ar = rng(4343);
  for (let i = 0; i < 16; i++) {
    const steps: Step[] = [];
    const n = 2 + Math.floor(ar() * 6);
    for (let k = 0; k < n; k++) {
      steps.push(
        pick(ar, [
          SIGN_IN,
          { do: 'signOut' },
          { do: 'ensureAliasMap' },
          { do: 'ensureAliasMap' },
          { do: 'ensureAliasMapTwice' },
          { do: 'clearAliasMap' },
          { do: 'clock', ms: 7 * HOUR },
          { do: 'signIn', servers: null, token: null },
        ] as Step[]),
      );
    }
    const answers = Array.from({ length: 4 }, () =>
      pick(ar, [ok(ALIASES_URL, ALIAS_MAP), ok(ALIASES_URL, ALIAS_MAP_V2), status(ALIASES_URL, 500), network(ALIASES_URL), status(ALIASES_URL, 401)]),
    );
    const cache = pick(ar, [null, aliasCache(), aliasCache({ fetchedAt: T0 - 20 * HOUR }), '{not json']);
    aliasesCase(`seeded ${i}`, { stored: cache === null ? {} : { tpg_alias_map: cache }, answers, localStorage: ar() < 0.15 ? 'full' : 'memory' }, steps);
  }

  // ── tracker: init, facets, import (progress, cancel, errors), scope, official games, auto-update ──
  const trackerCase = (name: string, c: Omit<StoresCase, 'name' | 'kind'>) => add({ name: `tracker ${name}`, kind: 'tracker', ...c });
  const IN_A: Step = { do: 'signIn', servers: ['SERVER-A'] };
  const IN_AB: Step = { do: 'signIn', servers: ['SERVER-A', 'SERVER-B'] };
  const IMPORT: Step = { do: 'startImport', ms: 400 };
  trackerCase('load: nothing stored', { page: {}, steps: [{ do: 'initTracker' }, { do: 'initTracker' }] });
  trackerCase('load: a stored sheet and selections', {
    page: {
      stored: {
        tpg_tracker_sheet_url: OTHER_SHEET,
        tpg_tracker_excluded_servers: '["SERVER-B"]',
        tpg_tracker_excluded_games: '["Beta TPG"]',
        tpg_official_excluded_games: '["Official Two"]',
      },
    },
    steps: [],
  });
  trackerCase('load: bad stored selections', {
    page: { stored: { tpg_tracker_excluded_servers: '{bad', tpg_tracker_excluded_games: '"x"', tpg_official_excluded_games: 'null' } },
    steps: [IN_A],
  });
  trackerCase('load: a saved dataset, fresh', { page: {}, idb: trackerDb(T0 - HOUR, { 'player-a': ['player-a2'] }), steps: [{ do: 'initTracker' }, IN_A] });
  trackerCase('load: a saved dataset, stale, signed out then in', {
    page: {},
    idb: trackerDb(T0 - 6 * DAY),
    steps: [{ do: 'initTracker' }, IN_A, { do: 'signOut' }, { do: 'clock', ms: 30 * DAY }],
  });
  trackerCase('load: no IndexedDB', { page: { noIndexedDb: true }, steps: [{ do: 'initTracker' }, IN_A, { do: 'autoUpdate' }] });
  trackerCase('facets: the sheet and the official games, scoped', {
    page: { answers: [text(SHEET_CSV, SHEET_TEXT), ok(`${OFFICIAL}/games`, OFFICIAL_GAMES)] },
    steps: [{ do: 'loadFacets' }, IN_A, { do: 'servers', servers: ['SERVER-A', 'SERVER-B', 'SERVER-C'] }, { do: 'loadFacets' }, { do: 'servers', servers: [] }],
  });
  trackerCase('facets: the sheet fails, the official API fails', {
    page: { answers: [status(SHEET_CSV, 404), status(`${OFFICIAL}/games`, 404), text(SHEET_CSV, SHEET_TEXT), network(`${OFFICIAL}/games`)] },
    steps: [IN_A, { do: 'loadFacets' }, { do: 'loadFacets', force: true, ms: 2000 }],
  });
  trackerCase('facets: a sheet URL that is not a sheet', {
    page: { stored: { tpg_tracker_sheet_url: 'https://example.invalid/not-a-sheet' }, answers: [ok(`${OFFICIAL}/games`, OFFICIAL_GAMES)] },
    steps: [IN_A, { do: 'loadFacets' }],
  });
  trackerCase('selection: toggles, set-alls and a new sheet', {
    page: { answers: [text(SHEET_CSV, SHEET_TEXT), ok(`${OFFICIAL}/games`, OFFICIAL_GAMES)] },
    steps: [
      IN_AB,
      { do: 'loadFacets' },
      { do: 'toggleServer', value: 'SERVER-B' },
      { do: 'toggleGame', value: 'Alpha TPG' },
      { do: 'setAllGames', on: false },
      { do: 'setAllGames', on: true },
      { do: 'toggleServer', value: 'SERVER-B' },
      { do: 'setAllServers', on: false },
      { do: 'setAllServers', on: true },
      { do: 'toggleOfficialGame', value: 'Official One' },
      { do: 'setAllOfficialGames', on: false },
      { do: 'setAllOfficialGames', on: true },
      { do: 'setSheetUrl', url: OTHER_SHEET },
    ],
  });
  trackerCase('import: the whole dataset, first time (auto-merged aliases)', {
    page: { answers: importAnswers() },
    steps: [IN_AB, IMPORT, { do: 'startImport', ms: 1500 }],
  });
  trackerCase('import: the board link gets the token, nothing else does', {
    page: { answers: importAnswers({ official: false }), stored: { tpg_official_excluded_games: '["Official One","Official Two"]' } },
    steps: [IN_A, IMPORT],
  });
  trackerCase('import: a re-import keeps the curated aliases', {
    page: { answers: importAnswers() },
    idb: trackerDb(T0 - 2 * DAY, { 'player-a': ['player-b'] }),
    steps: [{ do: 'initTracker' }, IN_AB, IMPORT],
  });
  trackerCase('import: with stale facets loaded first', {
    page: { answers: [text(SHEET_CSV, SHEET_TEXT), ok(`${OFFICIAL}/games`, OFFICIAL_GAMES), ...importAnswers().slice(2)] },
    steps: [IN_A, { do: 'loadFacets' }, IMPORT],
  });
  trackerCase('import: a map that fails, retried, then given up', {
    page: { answers: importAnswers({ kmlA1: status(kmlUrl('mid-a1'), 503) }).concat([status(kmlUrl('mid-a1'), 429), status(kmlUrl('mid-a1'), 500)]) },
    steps: [IN_A, { do: 'startImport', ms: 3000 }],
  });
  trackerCase('import: cancelled mid-fetch', {
    page: { answers: importAnswers({ delay: 40 }) },
    steps: [IN_AB, { do: 'startImport', ms: 100 }, { do: 'cancelImport', ms: 300 }, { do: 'cancelImport' }],
  });
  trackerCase('import: the sheet fails', { page: { answers: [status(SHEET_CSV, 500)] }, steps: [IN_A, IMPORT] });
  trackerCase('import: signed out, nothing to import', { page: { answers: importAnswers() }, steps: [IMPORT] });
  trackerCase('import: signed in, nothing selected', {
    page: {
      answers: importAnswers({ official: false }),
      stored: { tpg_tracker_excluded_servers: '["SERVER-A"]', tpg_official_excluded_games: '["Official One","Official Two"]' },
    },
    steps: [IN_A, IMPORT],
  });
  trackerCase('import: official games only', {
    page: { answers: [text(SHEET_CSV, SHEET_TEXT), ...importAnswers().slice(1, 8)], stored: { tpg_tracker_excluded_servers: '["SERVER-A","SERVER-B"]' } },
    steps: [IN_AB, IMPORT],
  });
  trackerCase('auto-update: stale and signed in, once a session', {
    page: { answers: importAnswers() },
    idb: trackerDb(T0 - DAY),
    steps: [{ do: 'initTracker' }, IN_AB, { do: 'autoUpdate', ms: 400 }, { do: 'autoUpdate' }],
  });
  trackerCase('auto-update: stale, signed out (logged, tried again later)', {
    page: { answers: importAnswers() },
    idb: trackerDb(T0 - 2 * DAY),
    steps: [{ do: 'initTracker' }, { do: 'autoUpdate' }, IN_A, { do: 'autoUpdate', ms: 400 }],
  });
  trackerCase('auto-update: fresh, setting off, nothing imported', {
    page: { stored: { tpg_settings: '{"autoUpdateTracker":false}' }, answers: importAnswers() },
    idb: trackerDb(T0 - 3 * DAY),
    steps: [
      { do: 'autoUpdate' },
      { do: 'initTracker' },
      IN_A,
      { do: 'autoUpdate' },
      { do: 'settings', set: { autoUpdateTracker: true } },
      { do: 'autoUpdate', ms: 400 },
    ],
  });
  trackerCase('auto-update: nothing imported yet', { page: { answers: importAnswers() }, steps: [{ do: 'initTracker' }, IN_A, { do: 'autoUpdate' }] });
  trackerCase('aliases: edits, suggestions, clearing, search; the Discord map folded in', {
    page: { stored: { tpg_alias_map: aliasCache() } },
    idb: trackerDb(T0 - HOUR),
    steps: [
      { do: 'initTracker' },
      { do: 'addAlias', canonical: 'player-a', alias: 'player-a2' },
      { do: 'addAlias', canonical: 'player-a', alias: 'Player A' },
      { do: 'removeAlias', canonical: 'player-a', alias: 'player-a2' },
      { do: 'applySuggestion', canonical: 'player-a', members: ['player-a', 'player-a2'] },
      { do: 'removeGroup', canonical: 'player-a' },
      { do: 'clearTrackerData' },
      { do: 'initTracker' },
    ],
  });
  const tr = rng(4444);
  for (let i = 0; i < 12; i++) {
    const steps: Step[] = [];
    const n = 3 + Math.floor(tr() * 5);
    for (let k = 0; k < n; k++) {
      steps.push(
        pick(tr, [
          IN_A,
          IN_AB,
          { do: 'signOut' },
          { do: 'initTracker' },
          { do: 'loadFacets' },
          { do: 'loadFacets', force: true, ms: 300 },
          IMPORT,
          { do: 'cancelImport' },
          { do: 'autoUpdate', ms: 400 },
          { do: 'toggleServer', value: pick(tr, ['SERVER-A', 'SERVER-B']) },
          { do: 'toggleGame', value: pick(tr, ['Alpha TPG', 'Beta TPG']) },
          { do: 'setAllOfficialGames', on: tr() < 0.5 },
          { do: 'clock', ms: 2 * DAY },
          { do: 'addAlias', canonical: 'player-a', alias: 'player-b' },
          { do: 'clearTrackerData' },
        ] as Step[]),
      );
    }
    const idb = pick(tr, [undefined, trackerDb(T0 - HOUR), trackerDb(T0 - 3 * DAY, { 'player-b': ['Player A'] })]);
    trackerCase(`seeded ${i}`, { page: { answers: [...importAnswers(), ...importAnswers()] }, ...(idb ? { idb } : {}), steps });
  }

  // ── sources: the players facade's routing, the tracker as a source, datasets and their tracker link ──
  const sourcesCase = (name: string, c: Omit<StoresCase, 'name' | 'kind'>) => add({ name: `sources ${name}`, kind: 'sources', ...c });
  const LOCAL = {
    players: [
      { discord_id: 'local:player-a.csv', name: 'player-a', username: 'player-a', pointCount: 2 },
      { discord_id: 'local:Игрок.csv', name: 'Игрок', username: 'Игрок', pointCount: 1 },
    ],
    points: { 'local:player-a.csv': [EIFFEL, { ...OPERA, description: 'the opera' }] },
  };
  sourcesCase('local: the player list and points from the folder', {
    page: { stored: { tpg_settings: '{"playerSource":"local"}' } },
    steps: [
      { do: 'local', set: LOCAL },
      { do: 'fetchPlayers' },
      { do: 'fetchPlayers', force: true },
      { do: 'fetchUserList' },
      { do: 'fetchSubmissions', id: 'local:player-a.csv' },
      { do: 'fetchUserPoints', id: 'local:nobody.csv' },
      { do: 'fetchPlayerData', id: 'local:player-a.csv' },
      { do: 'getPlayerById', id: 'local:Игрок.csv' },
      { do: 'getPlayerById', id: 'local:missing.csv' },
      { do: 'findPlayerByName', name: 'игрок' },
      { do: 'findPlayerByName', name: 'PLAYER A' },
      { do: 'findPlayerByName', name: '  ' },
      { do: 'clearAllUserCache' },
    ],
  });
  sourcesCase('local: the folder fails', {
    page: { stored: { tpg_settings: '{"playerSource":"local"}' } },
    steps: [
      { do: 'local', set: { ...LOCAL, failure: 'no-permission' } },
      { do: 'fetchPlayers' },
      { do: 'fetchPlayerData', id: 'local:player-a.csv' },
      { do: 'findPlayerByName', name: 'player-a' },
    ],
  });
  sourcesCase('tracker: the list, points and names, aliases folded', {
    page: { stored: { tpg_alias_map: aliasCache() } },
    idb: trackerDb(T0 - HOUR, { 'player-a': ['player-a2'] }),
    steps: [
      { do: 'local', set: LOCAL },
      { do: 'fetchPlayers' },
      { do: 'fetchSubmissions', id: 'tracker:player-a' },
      { do: 'fetchPlayerData', id: 'tracker:player-b' },
      { do: 'fetchPlayerData', id: 'tracker:nobody' },
      { do: 'getPlayerById', id: 'tracker:player-a' },
      { do: 'getPlayerById', id: 'tracker:player-a2' },
      { do: 'findPlayerByName', name: 'Player-A' },
      { do: 'findPlayerByName', name: 'player a2' },
      { do: 'findPlayerByName', name: 'nobody' },
      { do: 'fetchSubmissions', id: 'local:player-a.csv' },
    ],
  });
  sourcesCase('tracker: nothing imported', {
    page: {},
    steps: [{ do: 'fetchPlayers' }, { do: 'fetchPlayerData', id: 'tracker:player-a' }, { do: 'findPlayerByName', name: 'player-a' }],
  });
  sourcesCase('other ids: nothing', {
    page: {},
    idb: trackerDb(T0 - HOUR),
    steps: [
      { do: 'fetchSubmissions', id: 'ds-a' },
      { do: 'fetchPlayerData', id: 'csv:player-a' },
      { do: 'getPlayerById', id: '' },
      { do: 'fetchUserPoints', id: 'Tracker:player-a' },
    ],
  });
  sourcesCase('datasets: points, rounds, the editor file and the tracker link', {
    page: {},
    idb: trackerDb(T0 - HOUR),
    steps: [
      { do: 'saveDataset', id: 'ds-a', name: 'Dataset A', points: [EIFFEL, { ...OPERA, description: 'the opera' }] },
      {
        do: 'saveDataset',
        id: 'ds-b',
        name: 'Linked B',
        points: [EIFFEL, PACIFIC],
        link: { playerId: 'tracker:player-a', playerName: 'player-a', syncedAt: T0 - 2 * HOUR, hidden: [] },
      },
      { do: 'loadDatasetPoints', id: 'ds-a' },
      { do: 'loadDatasetPoints', id: 'missing' },
      { do: 'loadDatasetPointsWithRounds', id: 'ds-a' },
      { do: 'loadDatasetPointsWithRounds', id: 'ds-b' },
      { do: 'loadEditorFilePoints', id: 'ds-b' },
      { do: 'loadEditorFilePoints', id: 'missing' },
      { do: 'linkedPoints', playerId: 'tracker:player-a' },
      { do: 'linkedRounds', playerId: 'tracker:player-a' },
      { do: 'linkedRounds', playerId: 'local:player-a.csv' },
      { do: 'trackerNewerThan', at: T0 - 3 * HOUR },
      { do: 'trackerNewerThan', at: T0 },
      { do: 'syncSavedDataset', id: 'ds-b' },
      // Synced, its rows are tracker spots: they carry the tracker's rounds now.
      { do: 'loadDatasetPointsWithRounds', id: 'ds-b' },
      { do: 'loadEditorFilePoints', id: 'ds-b' },
      { do: 'syncSavedDataset', id: 'ds-a' },
      { do: 'syncSavedDataset', id: 'missing' },
    ],
  });
  sourcesCase('datasets: a tracker link with no tracker here', {
    page: {},
    steps: [
      {
        do: 'saveDataset',
        id: 'ds-b',
        name: 'Linked B',
        points: [EIFFEL],
        link: { playerId: 'tracker:player-a', playerName: 'player-a', syncedAt: T0 - 2 * HOUR, hidden: [] },
      },
      { do: 'linkedPoints', playerId: 'tracker:player-a' },
      { do: 'linkedRounds', playerId: 'tracker:player-a' },
      { do: 'loadDatasetPointsWithRounds', id: 'ds-b' },
      { do: 'syncSavedDataset', id: 'ds-b' },
      { do: 'trackerNewerThan', at: 0 },
    ],
  });
  sourcesCase('datasets: an old editor file, copied, by its old id', {
    page: {
      stored: {
        tpg_editor_files: JSON.stringify([
          { id: 'file-1', name: 'Old file', points: [EIFFEL, { ...OPERA, description: 'the opera' }], createdAt: T0 - DAY, modifiedAt: T0 - DAY },
        ]),
      },
    },
    steps: [
      { do: 'loadEditorFilePoints', id: 'file-1' },
      { do: 'loadEditorFilePoints', id: 'file-1' },
    ],
  });
  const sr = rng(4545);
  for (let i = 0; i < 10; i++) {
    const steps: Step[] = [{ do: 'local', set: LOCAL }];
    const n = 3 + Math.floor(sr() * 5);
    for (let k = 0; k < n; k++) {
      steps.push(
        pick(sr, [
          { do: 'settings', set: { playerSource: pick(sr, ['local', 'tracker']) } },
          { do: 'fetchPlayers' },
          { do: 'fetchPlayerData', id: pick(sr, ['tracker:player-a', 'local:player-a.csv', 'tracker:player-b', 'x']) },
          { do: 'findPlayerByName', name: pick(sr, ['player-a', 'Player B', 'игрок', 'player-d']) },
          { do: 'getPlayerById', id: pick(sr, ['tracker:player-b', 'local:Игрок.csv']) },
          { do: 'addAlias', canonical: 'player-b', alias: 'player-a' },
          { do: 'local', set: { failure: pick(sr, [null, 'no-folder']) } },
          { do: 'initTracker' },
        ] as Step[]),
      );
    }
    const idb = pick(sr, [undefined, trackerDb(T0 - HOUR), trackerDb(T0 - HOUR, { 'player-a': ['player-a2', 'Player A'] })]);
    sourcesCase(`seeded ${i}`, { page: {}, ...(idb ? { idb } : {}), steps });
  }

  // ── What the cases above left unpinned ──
  // Settings: a stored geocoding source that isn't one (the migration reads anything but "delusional"
  // as OpenStreetMap), with a write after it.
  for (const g of ['"google"', '5', 'null', '"OpenStreetMap"', '"natural-earth"']) {
    add({
      name: `settings load: geocodingSource ${g}`,
      kind: 'settings',
      page: { stored: { tpg_settings: `{"geocodingSource":${g},"distanceUnit":"miles"}` } },
      steps: [{ do: 'settings', set: { landOnlyDerived: true } }],
    });
  }
  // The alias map's exact 12-hour edge: no step moves the clock but the 1 ms one, so the cache is
  // fresh at 12 h less 1 ms and stale at 12 h.
  aliasesCase(
    'the exact 12-hour edge',
    { stored: { tpg_alias_map: aliasCache({ fetchedAt: T0 - 12 * HOUR + 1 }) }, answers: [ok(ALIASES_URL, ALIAS_MAP_V2)] },
    [
      { do: 'signIn', servers: [], ms: 0 },
      { do: 'ensureAliasMap', ms: 0 },
      { do: 'clock', ms: 1 },
      { do: 'ensureAliasMap', ms: 0 },
      { do: 'clock', ms: 5 },
    ],
  );
  // The tracker's selections stored in no sorted order: each save keeps the order it found, adding at the end.
  trackerCase('selection: stored unsorted, toggled', {
    page: {
      stored: {
        tpg_tracker_excluded_servers: '["SERVER-C","SERVER-A"]',
        tpg_tracker_excluded_games: '["Beta TPG","Gamma TPG","Alpha TPG"]',
        tpg_official_excluded_games: '["Official Two","Official One"]',
      },
      answers: [text(SHEET_CSV, SHEET_TEXT), ok(`${OFFICIAL}/games`, OFFICIAL_GAMES)],
    },
    steps: [
      IN_AB,
      { do: 'loadFacets' },
      { do: 'toggleServer', value: 'SERVER-B' },
      { do: 'toggleServer', value: 'SERVER-C' },
      { do: 'toggleGame', value: 'Gamma TPG' },
      { do: 'toggleGame', value: 'Delta TPG' },
      { do: 'toggleOfficialGame', value: 'Official Three' },
      { do: 'toggleOfficialGame', value: 'Official Two' },
    ],
  });
  // The daily auto-update between 23 h and 24 h, and asked again after a failed background refresh.
  trackerCase('auto-update: at 23.5 h, then at 24.5 h', {
    page: { answers: [status(SHEET_CSV, 500)] },
    idb: trackerDb(T0 - 23.5 * HOUR),
    steps: [
      { do: 'initTracker', ms: 0 },
      { ...IN_A, ms: 0 },
      { do: 'autoUpdate', ms: 0 },
      { do: 'clock', ms: HOUR },
      { do: 'autoUpdate', ms: 200 },
    ],
  });
  trackerCase('auto-update: paused at 23.5 h and 24 h, signed out', {
    page: {},
    idb: trackerDb(T0 - 23.5 * HOUR),
    steps: [
      { do: 'initTracker', ms: 0 },
      { do: 'clock', ms: HOUR / 2 - 1 },
      { do: 'clock', ms: 1 },
      { do: 'clock', ms: 1 },
    ],
  });
  trackerCase('auto-update: a failed background refresh, asked again', {
    page: { answers: [status(SHEET_CSV, 500), status(SHEET_CSV, 500)] },
    idb: trackerDb(T0 - 2 * DAY),
    steps: [
      { do: 'initTracker', ms: 0 },
      { ...IN_A, ms: 0 },
      { do: 'autoUpdate', ms: 200 },
      { do: 'autoUpdate', ms: 200 },
      { do: 'startImport', ms: 200 },
    ],
  });
  // A tracker: id asked for while the player source is the local folder.
  sourcesCase('tracker: ids asked for under the local source', {
    page: { stored: { tpg_settings: '{"playerSource":"local"}', tpg_alias_map: aliasCache() } },
    idb: trackerDb(T0 - HOUR, { 'player-a': ['player-a2'] }),
    steps: [
      { do: 'local', set: LOCAL },
      { do: 'fetchPlayerData', id: 'tracker:player-a' },
      { do: 'fetchSubmissions', id: 'tracker:player-b' },
      { do: 'getPlayerById', id: 'tracker:player-a2' },
      { do: 'fetchUserPoints', id: 'tracker:nobody' },
      { do: 'fetchPlayers' },
      { do: 'findPlayerByName', name: 'player-a' },
      { do: 'settings', set: { playerSource: 'tracker' } },
      { do: 'fetchPlayerData', id: 'local:player-a.csv' },
    ],
  });
  // The session's token, asked for: how often each store asks (the import twice: for the board link's
  // header, then the alias map it warms once it's done).
  trackerCase('tokens: the import asks twice', {
    tokens: true,
    page: { answers: importAnswers({ official: false }), stored: { tpg_official_excluded_games: '["Official One","Official Two"]' } },
    steps: [IN_A, IMPORT],
  });
  trackerCase('tokens: signed out, the auto-update asks nothing', {
    tokens: true,
    page: { answers: importAnswers() },
    idb: trackerDb(T0 - 2 * DAY),
    steps: [{ do: 'initTracker' }, { do: 'autoUpdate' }, IN_A, { do: 'autoUpdate', ms: 400 }],
  });
  add({
    name: 'aliases tokens: a fetch, a fresh cache, signed out',
    kind: 'aliases',
    tokens: true,
    page: { answers: [ok(ALIASES_URL, ALIAS_MAP)] },
    steps: [{ do: 'ensureAliasMap' }, SIGN_IN, { do: 'ensureAliasMap' }, { do: 'ensureAliasMap' }, { do: 'signOut' }, { do: 'ensureAliasMap' }],
  });
  sourcesCase('tokens: the tracker as a source asks nothing', {
    tokens: true,
    page: {},
    idb: trackerDb(T0 - HOUR),
    steps: [{ do: 'fetchPlayers' }, { do: 'fetchPlayerData', id: 'tracker:player-a' }],
  });
  // The origin gate (tracker.ts, startTracker: our Worker's origin from the site client's base URL):
  // a backend URL that ends in "/" or has a path still sends the board link the token; another
  // origin's backend doesn't.
  for (const [what, worker] of [
    ['ends in "/"', `${WORKER}/`],
    ['has a path', `${WORKER}/v1`],
    ['has a path ending in "/"', `${WORKER}/api/v2/`],
    ['is another origin', 'https://other.example.invalid'],
  ] as const) {
    trackerCase(`origin gate: the backend URL ${what}`, {
      worker,
      tokens: true,
      page: { answers: importAnswers({ official: false }), stored: { tpg_official_excluded_games: '["Official One","Official Two"]' } },
      steps: [IN_A, IMPORT],
    });
  }

  return cases;
}
