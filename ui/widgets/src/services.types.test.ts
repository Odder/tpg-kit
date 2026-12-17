// D45: every member of Services has its store's export name AND signature. This pins each one, at the
// type level (`pnpm typecheck` compiles this file; a signature that drifts fails it), against:
// - the function itself, where it is @tpg-kit/browser/datasets', or
// - the signature transcribed below.
// The key sets are pinned too: a member added or dropped fails. Two members have no store export:
// settings.distanceFormat (core's formatters take `{ unit, precision }` as options) and link (D45's
// amendment: the shell's link(), the widgets' way to the other tools' pages).
import type {
  DatasetRecentEntry,
  EDITOR_FILES_KEY,
  EditorFile,
  loadDatasetRecents,
  loadEditorFiles,
  loadFromStorage,
  loadIndex,
  migrateLegacyFiles,
  pushDatasetRecent,
  resolveEditorFileId,
  saveToStorage,
} from '@tpg-kit/browser/datasets';
import type { ApiClient } from '@tpg-kit/client';
import type { DistanceFormatOptions, Point } from '@tpg-kit/geo';
import type { User } from '@tpg-kit/import';
import type { MapTheme as MapsMapTheme } from '@tpg-kit/map';
import type { Accessor } from 'solid-js';
import { describe, expectTypeOf, it } from 'vitest';
import { createMockServices } from './mock';
import type {
  AliasService,
  AuthService,
  DiscordGuild,
  MapTheme,
  PlayerSource,
  PlayerSources,
  ServerRegistry,
  Services,
  SettingsService,
  StoredUpload,
  TpgServer,
  WidgetStorage,
} from './services';

// ─── the types, transcribed ───

type OldPlayerSource = 'local' | 'tracker';
interface OldMapTheme {
  targetColor: string;
  colorA: string;
  colorADerived: string;
  colorB: string;
  colorBDerived: string;
  colorABDerived: string;
  pointSize: number;
  targetSize: number;
  highlightSize: number;
  pointBorders: boolean;
  targetBorders: boolean;
  highlightBorders: boolean;
}
interface OldDiscordGuild {
  id: string;
  name: string;
  icon: string | null;
}
interface OldTpgServer {
  id: string;
  label: string;
  name?: string;
  aliases: string[];
}
interface OldStoredData {
  content: string;
  filename: string | null;
  savedAt: number;
}

// ─── the stores' exports, transcribed (or @tpg-kit/browser/datasets' own) ───

interface OldSettings {
  /** `export const playerSource = () => settings().playerSource;` */
  playerSource: () => OldPlayerSource;
  mapTheme: () => OldMapTheme;
  formatDistance: (km: number) => string;
  convertDistance: (km: number) => number;
  kmFromDisplay: (value: number) => number;
  getDistanceUnitLabel: () => string;
}

interface OldAuth {
  /** A createSignal getter. */
  accessToken: Accessor<string | null>;
  isInServer: (labelOrId: string | null | undefined) => boolean;
  myTpgServers: () => OldTpgServer[];
  ensureGuilds: () => Promise<OldDiscordGuild[] | null>;
  login: (returnTo?: string) => Promise<void>;
}

interface OldSources {
  /** `fetchPlayers(forceRefresh = false)` */
  fetchPlayers: (forceRefresh?: boolean) => Promise<User[]>;
  fetchPlayerData: (id: string) => Promise<{ discord_id: string; name: string; username: string; points: Point[] }>;
  /** `export const fetchUserList = fetchPlayers;` */
  fetchUserList: (forceRefresh?: boolean) => Promise<User[]>;
  /** `export const fetchUserPoints = fetchSubmissions;` */
  fetchUserPoints: (id: string) => Promise<Point[]>;
  /** `export const trackerReady = () => index() != null;` */
  trackerReady: () => boolean;
  trackerUpdatesPaused: () => boolean;
  trackerAgeLabel: () => string;
  /** @tpg-kit/browser/datasets' own. */
  EDITOR_FILES_KEY: typeof EDITOR_FILES_KEY;
  /** @tpg-kit/browser/datasets' own. */
  loadEditorFiles: typeof loadEditorFiles;
  /** It reads the tracker: the shell's. */
  loadEditorFilePoints: (id: string) => Promise<Point[] | null>;
  /** @tpg-kit/browser/datasets' own. */
  resolveEditorFileId: typeof resolveEditorFileId;
  /** @tpg-kit/browser/datasets' own. */
  loadDatasetRecents: typeof loadDatasetRecents;
  /** @tpg-kit/browser/datasets' own. */
  pushDatasetRecent: typeof pushDatasetRecent;
  /** @tpg-kit/browser/datasets' own. */
  migrateLegacyFiles: typeof migrateLegacyFiles;
  /** @tpg-kit/browser/datasets' own loadIndex. */
  loadDatasetIndex: typeof loadIndex;
  /** The shell's. */
  loadDatasetPoints: (id: string) => Promise<Point[] | null>;
  /** @tpg-kit/browser/datasets' own. */
  saveToStorage: typeof saveToStorage;
  /** @tpg-kit/browser/datasets' own. */
  loadFromStorage: typeof loadFromStorage;
}

interface OldAliases {
  ensureAliasMap: () => Promise<void>;
  allNamesFor: (displayName: string, username?: string | null) => string[];
}

interface OldServers {
  resolveServer: (labelOrId: string | null | undefined) => OldTpgServer | undefined;
  serverOptionText: (server: OldTpgServer) => string;
}

describe('every member has its pinned signature (a type-level test: `pnpm typecheck` compiles it)', () => {
  it('the types the members use are the pinned ones', () => {
    expectTypeOf<PlayerSource>().toEqualTypeOf<OldPlayerSource>();
    expectTypeOf<MapTheme>().toEqualTypeOf<OldMapTheme>();
    // and @tpg-kit/map's, which it is now (D46; maps.services.test.tsx checks it isn't a copy)
    expectTypeOf<MapTheme>().toEqualTypeOf<MapsMapTheme>();
    expectTypeOf<DiscordGuild>().toEqualTypeOf<OldDiscordGuild>();
    expectTypeOf<TpgServer>().toEqualTypeOf<OldTpgServer>();
    expectTypeOf<StoredUpload>().toEqualTypeOf<OldStoredData>();
    expectTypeOf<ReturnType<typeof loadFromStorage>>().toEqualTypeOf<OldStoredData | null>();
    expectTypeOf<EditorFile>().toEqualTypeOf<{ id: string; name: string; pointCount: number; modifiedAt: number }>();
    expectTypeOf<DatasetRecentEntry>().toEqualTypeOf<{ kind: 'player' | 'community' | 'file'; id: string; name: string; ts: number }>();
    expectTypeOf<PlayerSources['EDITOR_FILES_KEY']>().toEqualTypeOf<'tpg_datasets_index'>();
  });

  it('settings: the pinned ones, and distanceFormat', () => {
    expectTypeOf<keyof SettingsService>().toEqualTypeOf<keyof OldSettings | 'distanceFormat'>();
    expectTypeOf<SettingsService['playerSource']>().toEqualTypeOf<OldSettings['playerSource']>();
    expectTypeOf<SettingsService['mapTheme']>().toEqualTypeOf<OldSettings['mapTheme']>();
    expectTypeOf<SettingsService['formatDistance']>().toEqualTypeOf<(km: number, options?: { decimals?: number }) => string>();
    expectTypeOf<SettingsService['convertDistance']>().toEqualTypeOf<OldSettings['convertDistance']>();
    expectTypeOf<SettingsService['kmFromDisplay']>().toEqualTypeOf<OldSettings['kmFromDisplay']>();
    expectTypeOf<SettingsService['getDistanceUnitLabel']>().toEqualTypeOf<OldSettings['getDistanceUnitLabel']>();
    expectTypeOf<SettingsService['distanceFormat']>().toEqualTypeOf<() => DistanceFormatOptions>();
  });

  it('auth', () => {
    expectTypeOf<keyof AuthService>().toEqualTypeOf<keyof OldAuth>();
    expectTypeOf<AuthService['accessToken']>().toEqualTypeOf<OldAuth['accessToken']>();
    expectTypeOf<AuthService['isInServer']>().toEqualTypeOf<OldAuth['isInServer']>();
    expectTypeOf<AuthService['myTpgServers']>().toEqualTypeOf<OldAuth['myTpgServers']>();
    expectTypeOf<AuthService['ensureGuilds']>().toEqualTypeOf<OldAuth['ensureGuilds']>();
    expectTypeOf<AuthService['login']>().toEqualTypeOf<OldAuth['login']>();
  });

  it('sources', () => {
    expectTypeOf<keyof PlayerSources>().toEqualTypeOf<keyof OldSources>();
    expectTypeOf<PlayerSources['fetchPlayers']>().toEqualTypeOf<OldSources['fetchPlayers']>();
    expectTypeOf<PlayerSources['fetchPlayerData']>().toEqualTypeOf<OldSources['fetchPlayerData']>();
    expectTypeOf<PlayerSources['fetchUserList']>().toEqualTypeOf<OldSources['fetchUserList']>();
    expectTypeOf<PlayerSources['fetchUserPoints']>().toEqualTypeOf<OldSources['fetchUserPoints']>();
    expectTypeOf<PlayerSources['trackerReady']>().toEqualTypeOf<OldSources['trackerReady']>();
    expectTypeOf<PlayerSources['trackerUpdatesPaused']>().toEqualTypeOf<OldSources['trackerUpdatesPaused']>();
    expectTypeOf<PlayerSources['trackerAgeLabel']>().toEqualTypeOf<OldSources['trackerAgeLabel']>();
    expectTypeOf<PlayerSources['EDITOR_FILES_KEY']>().toEqualTypeOf<OldSources['EDITOR_FILES_KEY']>();
    expectTypeOf<PlayerSources['loadEditorFiles']>().toEqualTypeOf<OldSources['loadEditorFiles']>();
    expectTypeOf<PlayerSources['loadEditorFilePoints']>().toEqualTypeOf<OldSources['loadEditorFilePoints']>();
    expectTypeOf<PlayerSources['resolveEditorFileId']>().toEqualTypeOf<OldSources['resolveEditorFileId']>();
    expectTypeOf<PlayerSources['loadDatasetRecents']>().toEqualTypeOf<OldSources['loadDatasetRecents']>();
    expectTypeOf<PlayerSources['pushDatasetRecent']>().toEqualTypeOf<OldSources['pushDatasetRecent']>();
    expectTypeOf<PlayerSources['migrateLegacyFiles']>().toEqualTypeOf<OldSources['migrateLegacyFiles']>();
    expectTypeOf<PlayerSources['migrateLegacyFiles']>().toEqualTypeOf<() => Promise<{ files: number; points: number }>>();
    expectTypeOf<PlayerSources['loadDatasetIndex']>().toEqualTypeOf<OldSources['loadDatasetIndex']>();
    expectTypeOf<PlayerSources['loadDatasetPoints']>().toEqualTypeOf<OldSources['loadDatasetPoints']>();
    expectTypeOf<PlayerSources['saveToStorage']>().toEqualTypeOf<OldSources['saveToStorage']>();
    expectTypeOf<PlayerSources['loadFromStorage']>().toEqualTypeOf<OldSources['loadFromStorage']>();
  });

  it('aliases, servers, storage and api', () => {
    expectTypeOf<keyof AliasService>().toEqualTypeOf<keyof OldAliases>();
    expectTypeOf<AliasService['ensureAliasMap']>().toEqualTypeOf<OldAliases['ensureAliasMap']>();
    expectTypeOf<AliasService['allNamesFor']>().toEqualTypeOf<OldAliases['allNamesFor']>();
    expectTypeOf<keyof ServerRegistry>().toEqualTypeOf<keyof OldServers>();
    expectTypeOf<ServerRegistry['resolveServer']>().toEqualTypeOf<OldServers['resolveServer']>();
    expectTypeOf<ServerRegistry['serverOptionText']>().toEqualTypeOf<OldServers['serverOptionText']>();
    // storage is localStorage's three methods, so the shell can pass localStorage itself
    expectTypeOf<WidgetStorage>().toEqualTypeOf<Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>>();
    expectTypeOf<typeof localStorage>().toMatchTypeOf<WidgetStorage>();
    expectTypeOf<Services['api']>().toEqualTypeOf<ApiClient>();
    expectTypeOf<keyof Services>().toEqualTypeOf<'settings' | 'auth' | 'api' | 'sources' | 'aliases' | 'servers' | 'storage' | 'link'>();
  });

  it('link: a target and its parameters, the path or null (D45’s amendment; typed like the shell’s link())', () => {
    expectTypeOf<Services['link']>().toEqualTypeOf<(target: string, params?: Record<string, string | number>) => string | null>();
  });

  it('the mock is a whole Services', () => {
    expectTypeOf(createMockServices().services).toEqualTypeOf<Services>();
  });
});
