// createMockServices(): every member of the Services contract (D45), over the mock backend and
// synthetic data. The members keep the stores' semantics, so these tests pin what the stores do
// where the mock re-implements it (the registry's lookups, the tracker's age and pause rules, the
// recents, the alias spellings), and the mock's own controls.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LocalFolderError } from '@tpg-kit/browser/players';
import { EDITOR_FILES_KEY } from '@tpg-kit/browser/datasets';
import { createMockApi, MOCK_EPOCH } from '@tpg-kit/client/mock';
import { matchPlayersToUsers, parseExcelPlayers } from '@tpg-kit/import';
import { createEffect, createRoot, flush } from 'solid-js';
import { describe, expect, it } from 'vitest';
import { createMockServices, DEFAULT_MAP_THEME, MOCK_DATASETS, MOCK_PLAYERS } from './index';

const DAY = 24 * 60 * 60 * 1000;

describe('the contract', () => {
  it('has every member D45 names, and nothing else', () => {
    const { services } = createMockServices();
    expect(Object.keys(services).sort()).toEqual(['aliases', 'api', 'auth', 'link', 'servers', 'settings', 'sources', 'storage']);
    expect(Object.keys(services.settings).sort()).toEqual([
      'convertDistance',
      'distanceFormat',
      'formatDistance',
      'getDistanceUnitLabel',
      'kmFromDisplay',
      'mapTheme',
      'playerSource',
    ]);
    expect(Object.keys(services.auth).sort()).toEqual(['accessToken', 'ensureGuilds', 'isInServer', 'login', 'myTpgServers']);
    expect(Object.keys(services.sources).sort()).toEqual([
      'EDITOR_FILES_KEY',
      'fetchPlayerData',
      'fetchPlayers',
      'fetchUserList',
      'fetchUserPoints',
      'loadDatasetIndex',
      'loadDatasetPoints',
      'loadDatasetRecents',
      'loadEditorFilePoints',
      'loadEditorFiles',
      'loadFromStorage',
      'migrateLegacyFiles',
      'pushDatasetRecent',
      'resolveEditorFileId',
      'saveToStorage',
      'trackerAgeLabel',
      'trackerReady',
      'trackerUpdatesPaused',
    ]);
    expect(Object.keys(services.aliases).sort()).toEqual(['allNamesFor', 'ensureAliasMap']);
    expect(Object.keys(services.servers).sort()).toEqual(['resolveServer', 'serverOptionText']);
    expect(Object.keys(services.storage).sort()).toEqual(['getItem', 'removeItem', 'setItem']);
  });

  it('api is the mock backend’s client', async () => {
    const mock = createMockApi();
    const { services, control } = createMockServices({ mock });
    expect(services.api).toBe(mock.api);
    expect(control.mock).toBe(mock);
    expect(services.api.kind).toBe('mock');
    expect((await services.api.community.listCsvs(null)).length).toBeGreaterThan(0);
  });
});

describe('settings', () => {
  it('start from the defaults', () => {
    const { services } = createMockServices();
    expect(services.settings.playerSource()).toBe('tracker');
    expect(services.settings.mapTheme()).toEqual(DEFAULT_MAP_THEME);
    expect(services.settings.distanceFormat()).toEqual({ unit: 'km', precision: 'smart' });
    expect(DEFAULT_MAP_THEME).toEqual({
      targetColor: '#ef4444',
      colorA: '#3b82f6',
      colorADerived: '#22d3ee',
      colorB: '#a855f7',
      colorBDerived: '#ec4899',
      colorABDerived: '#22c55e',
      pointSize: 5,
      targetSize: 10,
      highlightSize: 10,
      pointBorders: true,
      targetBorders: true,
      highlightBorders: true,
    });
  });

  it('format distances in the unit and precision set, with one argument', () => {
    const { services, control } = createMockServices();
    const s = services.settings;
    expect([s.formatDistance(0.5), s.formatDistance(5.678), s.formatDistance(42.42), s.formatDistance(123)]).toEqual(['500 m', '5.68 km', '42.4 km', '123 km']);
    expect([s.getDistanceUnitLabel(), s.convertDistance(10), s.kmFromDisplay(10)]).toEqual(['km', 10, 10]);
    control.setSettings({ distanceUnit: 'miles', precisionMode: 'fixed' });
    expect(s.formatDistance(10)).toBe('6.214 mi');
    expect(s.getDistanceUnitLabel()).toBe('mi');
    expect(s.convertDistance(10)).toBeCloseTo(6.21371, 5);
    expect(s.kmFromDisplay(1)).toBeCloseTo(1 / 0.621371, 6);
    expect(s.distanceFormat()).toEqual({ unit: 'miles', precision: 'fixed' });
  });

  it('are reactive: a computation that read one re-runs when it changes', () => {
    const { services, control } = createMockServices({ settings: { playerSource: 'local' } });
    const seen: string[] = [];
    const dispose = createRoot((d) => {
      createEffect(
        () => `${services.settings.playerSource()} ${services.settings.formatDistance(0.5)}`,
        (line) => {
          seen.push(line);
        },
      );
      return d;
    });
    // an effect runs at the flush after it's made, and again at the flush after each change
    flush();
    control.setSettings({ playerSource: 'tracker' });
    flush();
    control.setSettings({ distanceUnit: 'smoots' });
    flush();
    dispose();
    expect(seen).toEqual(['local 500 m', 'tracker 500 m', 'tracker 294 smoots']);
  });
});

describe('auth (the backend’s session)', () => {
  it('signed out: no token, no servers', async () => {
    const { services, control } = createMockServices();
    expect(services.auth.accessToken()).toBeNull();
    expect(services.auth.isInServer('SERVER-A')).toBe(false);
    expect(services.auth.myTpgServers()).toEqual([]);
    expect(await services.auth.ensureGuilds()).toBeNull();
    expect(control.calls()).toEqual(['ensureGuilds()']);
  });

  it('signed in: the member’s token and servers, by label, alias or guild id', () => {
    const { services, control } = createMockServices({ signedInAs: 'member' });
    expect(services.auth.accessToken()).toBe(control.mock.control.session()?.token);
    for (const v of ['SERVER-A', 'server-a', ' guild-a ', 'server-a-cord']) expect(services.auth.isInServer(v), v).toBe(true);
    for (const v of ['SERVER-B', 'guild-c', 'nowhere', '', null, undefined]) expect(services.auth.isInServer(v), String(v)).toBe(false);
    expect(services.auth.myTpgServers().map((s) => s.label)).toEqual(['SERVER-A']);
  });

  it('ensureGuilds() gives the user’s guilds as the sign-in keeps them: { id, name, icon }', async () => {
    const owner = createMockServices({ signedInAs: 'owner' }).services;
    expect(await owner.auth.ensureGuilds()).toEqual([
      { id: 'guild-a', name: 'Server A', icon: null },
      { id: 'guild-b', name: 'Server B', icon: null },
    ]);
    // a guild that isn't one of the servers keeps its id as its name; no guild data, null
    expect(await createMockServices({ signedInAs: 'outsider' }).services.auth.ensureGuilds()).toEqual([{ id: 'guild-x', name: 'guild-x', icon: null }]);
    expect(await createMockServices({ signedInAs: 'noScope' }).services.auth.ensureGuilds()).toBeNull();
  });

  it('follows the sign-in through the controls, and the backend’s own after syncAuth()', () => {
    const { services, control } = createMockServices();
    const seen: (string | null)[] = [];
    const dispose = createRoot((d) => {
      createEffect(
        () =>
          services.auth
            .myTpgServers()
            .map((s) => s.label)
            .join('+') || null,
        (labels) => {
          seen.push(labels);
        },
      );
      return d;
    });
    // The accessors have a control's change at once; the effect runs at the flush after it.
    flush();
    control.signIn('owner');
    expect(services.auth.accessToken()).not.toBeNull();
    flush();
    control.signIn('noScope'); // signed in, but no guild data: not in any server
    expect(services.auth.accessToken()).not.toBeNull();
    flush();
    control.signOut();
    expect(services.auth.accessToken()).toBeNull();
    flush();
    control.mock.control.signIn('admin');
    expect(services.auth.accessToken()).toBeNull();
    flush();
    control.syncAuth();
    flush();
    dispose();
    // noScope: signed in without guild data; signing out re-runs it too (the session changed)
    expect(seen).toEqual([null, 'SERVER-A+SERVER-B', null, null, 'SERVER-B']);
  });

  it('login() records the call and never navigates', async () => {
    const { services, control } = createMockServices();
    const before = location.href;
    await services.auth.login();
    await services.auth.login('/csv/mine');
    expect(control.calls()).toEqual(['login()', 'login("/csv/mine")']);
    expect(location.href).toBe(before);
    expect(services.auth.accessToken()).toBeNull();
  });
});

describe('sources: the players', () => {
  it('the tracker’s players, as Users, most points first (ties in order)', async () => {
    const { services } = createMockServices();
    const users = await services.sources.fetchPlayers();
    expect(users.map((u) => [u.discord_id, u.name, u.username, u.pointCount, u.aliases])).toEqual([
      ['tracker:player-a', 'player-a', 'player-a', 3, ['player-a-alt']],
      ['tracker:player-b', 'player-b', 'player-b', 2, []],
      ['tracker:player-d', 'player-d', 'player-d', 2, []],
      ['tracker:player-c', 'player-c', 'player-c', 1, []],
    ]);
    expect(MOCK_PLAYERS.map((p) => p.id)).toEqual(['tracker:player-a', 'tracker:player-b', 'tracker:player-c', 'tracker:player-d']);
    expect(await services.sources.fetchUserList()).toEqual(users);
    expect(await services.sources.fetchUserList(true)).toEqual(users);
    expect(await services.sources.fetchPlayers(true)).toEqual(users);
  });

  it('nothing when no tracker dataset was imported, or from an empty local folder', async () => {
    const none = createMockServices({ trackerImportedAt: null }).services;
    expect(none.sources.trackerReady()).toBe(false);
    expect(await none.sources.fetchPlayers()).toEqual([]);
    expect(await none.sources.fetchUserPoints('tracker:player-a')).toEqual([]);
    const local = createMockServices({ settings: { playerSource: 'local' } }).services;
    expect(await local.sources.fetchPlayers()).toEqual([]);
  });

  it('the local folder’s errors, as the real LocalFolderError', async () => {
    const { services, control } = createMockServices({ settings: { playerSource: 'local' } });
    for (const code of ['unsupported', 'no-folder', 'no-permission'] as const) {
      control.setLocalFolderError(code);
      const err = await services.sources.fetchPlayers().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(LocalFolderError);
      expect((err as LocalFolderError).code).toBe(code);
    }
    control.setLocalFolderError(null);
    expect(await services.sources.fetchPlayers()).toEqual([]);
  });

  it('a player’s data, and what the facade gives for ids it doesn’t know', async () => {
    const { services } = createMockServices();
    const a = await services.sources.fetchPlayerData('tracker:player-a');
    expect(a).toEqual({ discord_id: 'tracker:player-a', name: 'player-a', username: 'player-a', points: MOCK_PLAYERS[0].points });
    a.points[0].lat = 0; // a copy: the mock's data doesn't change
    expect(MOCK_PLAYERS[0].points[0].lat).toBe(48.8584);
    expect(await services.sources.fetchPlayerData('tracker:player-z')).toEqual({
      discord_id: 'tracker:player-z',
      name: 'player-z',
      username: 'player-z',
      points: [],
    });
    expect(await services.sources.fetchPlayerData('elsewhere:1')).toEqual({ discord_id: 'elsewhere:1', name: '', username: '', points: [] });
    expect(await services.sources.fetchUserPoints('tracker:player-c')).toEqual(MOCK_PLAYERS[2].points);
  });

  it('fit @tpg-kit/import’s PlayerSource', async () => {
    const { services } = createMockServices();
    const rows = await matchPlayersToUsers(parseExcelPlayers('player-b\nzz'), services.sources);
    expect(rows.map((r) => [r.playerName, r.playerUser?.discord_id ?? null])).toEqual([
      ['player-b', 'tracker:player-b'],
      ['zz', null],
    ]);
  });

  it('can change', async () => {
    const { services, control } = createMockServices();
    control.setPlayers([{ id: 'tracker:player-e', name: 'player-e', points: [] }]);
    expect((await services.sources.fetchPlayers()).map((u) => u.name)).toEqual(['player-e']);
  });
});

describe('sources: the tracker’s state (the tracker store’s rules)', () => {
  it('ready once imported; paused when stale and signed out (no guild data)', () => {
    const { services, control } = createMockServices();
    const clock = control.mock.control.clock;
    expect(services.sources.trackerReady()).toBe(true);
    expect(services.sources.trackerUpdatesPaused()).toBe(false);
    clock.advance(DAY);
    expect(services.sources.trackerUpdatesPaused()).toBe(true);
    control.signIn('member');
    expect(services.sources.trackerUpdatesPaused()).toBe(false);
    control.signIn('noScope');
    expect(services.sources.trackerUpdatesPaused()).toBe(true);
    control.setTrackerImportedAt(null);
    expect(services.sources.trackerReady()).toBe(false);
    expect(services.sources.trackerUpdatesPaused()).toBe(false);
  });

  it('the age, in words', () => {
    const { services, control } = createMockServices({ trackerImportedAt: MOCK_EPOCH });
    const clock = control.mock.control.clock;
    const ages: string[] = [];
    for (const days of [0, 1, 2, 13, 14, 62, 63, 400]) {
      clock.set(MOCK_EPOCH + days * DAY);
      ages.push(services.sources.trackerAgeLabel());
    }
    expect(ages).toEqual(['a day', 'a day', '2 days', '13 days', '2 weeks', '8 weeks', '2 months', '13 months']);
    control.setTrackerImportedAt(null);
    expect(services.sources.trackerAgeLabel()).toBe('');
  });
});

describe('sources: the CSV editor’s datasets', () => {
  it('the files, their points and the index', async () => {
    const { services } = createMockServices();
    expect(services.sources.EDITOR_FILES_KEY).toBe(EDITOR_FILES_KEY);
    expect(services.sources.loadEditorFiles()).toEqual(
      MOCK_DATASETS.map((d) => ({ id: d.id, name: d.name, pointCount: d.points.length, modifiedAt: d.modifiedAt })),
    );
    expect(await services.sources.loadEditorFilePoints('dataset-2')).toEqual(MOCK_DATASETS[1].points);
    expect(await services.sources.loadEditorFilePoints('dataset-9')).toBeNull();
    expect(services.sources.loadDatasetIndex()[0]).toEqual({
      id: 'dataset-1',
      name: 'European landmarks',
      rows: 3,
      placed: 3,
      columns: 3,
      createdAt: MOCK_DATASETS[0].createdAt,
      modifiedAt: MOCK_DATASETS[0].modifiedAt,
    });
    expect(await services.sources.loadDatasetPoints('dataset-1')).toEqual(MOCK_DATASETS[0].points);
    expect(await services.sources.loadDatasetPoints('dataset-9')).toBeNull();
    expect(await services.sources.migrateLegacyFiles()).toEqual({ files: 0, points: 0 });
  });

  it('old editor file ids resolve to their datasets', async () => {
    const { services, control } = createMockServices({ legacyIds: { 'file-1': 'dataset-2' } });
    expect(services.sources.resolveEditorFileId('file-1')).toBe('dataset-2');
    expect(services.sources.resolveEditorFileId('dataset-1')).toBe('dataset-1');
    expect(services.sources.resolveEditorFileId('file-9')).toBe('file-9');
    expect(await services.sources.loadEditorFilePoints('file-1')).toEqual(MOCK_DATASETS[1].points);
    control.setDatasets([]);
    expect(services.sources.loadEditorFiles()).toEqual([]);
  });

  it('the recents: newest first, one per source, six at most, in storage', () => {
    const { services, control } = createMockServices();
    const clock = control.mock.control.clock;
    const push = (kind: 'player' | 'community' | 'file', id: string) => {
      clock.advance(1000);
      return services.sources.pushDatasetRecent({ kind, id, name: id });
    };
    for (let i = 1; i <= 7; i++) push('file', `dataset-${i}`);
    push('player', 'tracker:player-a');
    const list = push('file', 'dataset-6');
    expect(list.map((r) => `${r.kind}:${r.id}`)).toEqual([
      'file:dataset-6',
      'player:tracker:player-a',
      'file:dataset-7',
      'file:dataset-5',
      'file:dataset-4',
      'file:dataset-3',
    ]);
    expect(list[0].ts).toBe(MOCK_EPOCH + 9000);
    expect(services.sources.loadDatasetRecents()).toEqual(list);
    expect(JSON.parse(control.storage().tpg_recent_datasets)).toEqual(list);
  });

  it('a picker’s upload, kept under tpg_csv_<key>', () => {
    const { services, control } = createMockServices({ storage: { tpg_csv_broken: '{' } });
    expect(services.sources.saveToStorage('picker-1', 'lat,lng\n1,2\n', 'mine.csv')).toBe(true);
    expect(services.sources.loadFromStorage('picker-1')).toEqual({ content: 'lat,lng\n1,2\n', filename: 'mine.csv', savedAt: MOCK_EPOCH });
    services.sources.saveToStorage('picker-2', 'x');
    expect(services.sources.loadFromStorage('picker-2')?.filename).toBeNull();
    expect(services.sources.loadFromStorage('picker-3')).toBeNull();
    expect(services.sources.loadFromStorage('broken')).toBeNull();
    expect(Object.keys(control.storage()).sort()).toEqual(['tpg_csv_broken', 'tpg_csv_picker-1', 'tpg_csv_picker-2']);
  });
});

describe('aliases (the backend’s map, once signed in)', () => {
  it('every spelling of a person, as allNamesFor gives them', async () => {
    const { services, control } = createMockServices();
    await services.aliases.ensureAliasMap(); // signed out: nothing to fetch
    expect(services.aliases.allNamesFor('player-a')).toEqual(['player-a']);
    control.signIn('member');
    await services.aliases.ensureAliasMap();
    expect(services.aliases.allNamesFor('player-a')).toEqual(['player-a', 'player-a-alt']);
    expect(services.aliases.allNamesFor('Player-A-Alt')).toEqual(['Player-A-Alt']);
    expect(services.aliases.allNamesFor('A CSV', 'player-b')).toEqual(['A CSV', 'player-b', 'player-bee']);
    expect(services.aliases.allNamesFor('player-c')).toEqual(['player-c']);
    expect(services.aliases.allNamesFor('  ')).toEqual([]);
    expect(control.calls()).toEqual(['ensureAliasMap()', 'ensureAliasMap()']);
  });

  it('never rejects: a fault or no network keeps the map it has, as the store does', async () => {
    const { services, control } = createMockServices({ signedInAs: 'member' });
    control.mock.control.fail('GET /aliases', 'network');
    await expect(services.aliases.ensureAliasMap()).resolves.toBeUndefined();
    expect(services.aliases.allNamesFor('player-a')).toEqual(['player-a']);
    control.mock.control.clearFaults();
    await services.aliases.ensureAliasMap();
    expect(services.aliases.allNamesFor('player-a')).toEqual(['player-a', 'player-a-alt']);
    control.mock.control.fail('GET /aliases', 'malformed');
    await expect(services.aliases.ensureAliasMap()).resolves.toBeUndefined();
    control.mock.control.fail('GET /aliases', { status: 500, body: 'boom' });
    await expect(services.aliases.ensureAliasMap()).resolves.toBeUndefined();
    expect(services.aliases.allNamesFor('player-a')).toEqual(['player-a', 'player-a-alt']);
  });
});

describe('servers (the mock’s registry, with the registry’s lookups)', () => {
  it('resolves an id, a label or an alias, and reads as the picker shows it', () => {
    const { services } = createMockServices();
    const r = services.servers.resolveServer;
    expect([r('guild-b')?.label, r('server-b')?.label, r(' Server-A-Cord ')?.label, r('nowhere'), r(''), r(null)]).toEqual([
      'SERVER-B',
      'SERVER-B',
      'SERVER-A',
      undefined,
      undefined,
      undefined,
    ]);
    expect(services.servers.serverOptionText(r('SERVER-C')!)).toBe('SERVER-C — Server C');
    expect(services.servers.serverOptionText({ id: 'x', label: 'X', aliases: [] })).toBe('X');
  });
});

describe('storage', () => {
  it('starts from the seed, and reads, writes and removes', () => {
    const { services, control } = createMockServices({ storage: { a: '1' } });
    expect(services.storage.getItem('a')).toBe('1');
    expect(services.storage.getItem('b')).toBeNull();
    services.storage.setItem('b', '2');
    services.storage.removeItem('a');
    expect(control.storage()).toEqual({ b: '2' });
  });

  it('is the mock’s own, not the page’s localStorage', () => {
    localStorage.clear();
    createMockServices().services.storage.setItem('k', 'v');
    expect(localStorage.length).toBe(0);
  });
});

describe('link (D45’s amendment)', () => {
  const { link } = createMockServices().services;

  it('gives the recorded paths for the widgets’ five targets', () => {
    expect(link('tracker:settings')).toBe('/tracker/settings');
    expect(link('csv:editor')).toBe('/csv/editor');
    expect(link('csv:community', { id: 'csv-1' })).toBe('/csv/community/csv-1');
    expect(link('games:game', { id: 7 })).toBe('/games/7');
    expect(link('games:player', { id: 'p-1' })).toBe('/games/players/p-1');
  });

  it('puts the id in as written, not encoded', () => {
    expect(link('games:player', { id: 'a b/c' })).toBe('/games/players/a b/c');
    expect(link('csv:community', { id: '$&' })).toBe('/csv/community/$&');
  });

  it('is null for any other target: a site without that tool', () => {
    for (const t of ['tracker', 'tracker:explore', 'games', 'games:players', 'csv:mine', 'host:round', 'toString', 'constructor', ''])
      expect(link(t, { id: 1 }), t).toBeNull();
  });

  it('throws, as the shell’s does, when a route that takes the id isn’t given one', () => {
    expect(() => link('games:player')).toThrow('link("games:player"): the route "/games/players/:id" needs "id"');
    expect(() => link('csv:community', { other: 1 })).toThrow(/needs "id"/);
    expect(link('tracker:settings', { id: 1 })).toBe('/tracker/settings');
  });

  it('throws on an empty or null id too, which the shell’s reads as not given', () => {
    expect(() => link('games:player', { id: '' })).toThrow('link("games:player"): the route "/games/players/:id" needs "id"');
    expect(() => link('csv:community', { id: '' })).toThrow('link("csv:community"): the route "/csv/community/:id" needs "id"');
    expect(() => link('games:game', { id: null as unknown as string })).toThrow('link("games:game"): the route "/games/:id" needs "id"');
    // A zero or a blank is an id, as it is to the shell's.
    expect(link('games:game', { id: 0 })).toBe('/games/0');
    expect(link('games:player', { id: ' ' })).toBe('/games/players/ ');
  });
});

describe('D24: the mock’s data is synthetic', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const runtime = readdirSync(here).filter((f) => /\.ts$/.test(f) && !/\.test\.ts$/.test(f));

  it('names only the backend’s cast and made-up places', () => {
    for (const p of MOCK_PLAYERS) expect(p.name).toMatch(/^player-[a-f]$/);
    for (const p of MOCK_PLAYERS) for (const a of p.aliases ?? []) expect(a).toMatch(/^player-[a-f]-alt$/);
    expect(runtime.sort()).toEqual(['data.ts', 'index.ts']);
  });

  it('holds no 17-20-digit number and no URL', () => {
    for (const f of runtime) {
      const text = readFileSync(join(here, f), 'utf8');
      expect(text.match(/\d{17,20}/g), f).toBeNull();
      expect(text.match(/\b[a-z][a-z0-9+.-]*:\/\/[^\s'"`)]+/gi), f).toBeNull();
    }
  });
});
