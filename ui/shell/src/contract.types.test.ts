// The shell fulfils the contracts the lower packages declared, pinned at the type
// level: `pnpm typecheck` compiles this file (and vitest runs it). A package that changes a contract
// fails here, so the shell changes with it.
//
// - The built Services (createServices, its type as built) satisfies @tpg-kit/widgets' Services
//   member by member, and auth's members are exactly AuthService's (D45).
// - The built MapSettings (createMapSettings) satisfies @tpg-kit/map's (D46), from the same function
//   types as Services.settings.
// - The UI platform the shell installs is D44's.
// - MapTheme is one type in the shell, the map and the widgets.
import type { MapSettings, MapStorage, MapTheme as MapsMapTheme } from '@tpg-kit/map';
import type { setUiPlatform, UiPlatform, UiStorage, UiStorageFailure } from '@tpg-kit/ui';
import type {
  AliasService,
  AuthService,
  PlayerSources,
  ServerRegistry,
  Services,
  SettingsService,
  WidgetStorage,
  MapTheme as WidgetsMapTheme,
} from '@tpg-kit/widgets';
import { describe, expectTypeOf, it } from 'vitest';
import type * as aliasesEntry from './aliases/index';
import type * as authEntry from './auth/index';
import type { createServerRegistry } from '@tpg-kit/base';
import type { link } from './link';
import type { uiPlatformFor } from './platform';
import type { createMapSettings, createServices } from './services';
import type * as settingsEntry from './settings/index';
import type { MapTheme as ShellMapTheme } from './settings/index';
import type * as sourcesEntry from './sources/index';
import type * as trackerEntry from './tracker/index';

type Built = ReturnType<typeof createServices>;
type BuiltMap = ReturnType<typeof createMapSettings>;

describe('the built Services (D45)', () => {
  it('satisfies @tpg-kit/widgets’ Services, and has exactly its members', () => {
    expectTypeOf<Built>().toMatchTypeOf<Services>();
    expectTypeOf<keyof Built>().toEqualTypeOf<keyof Services>();
  });

  it('settings: each member is the settings store’s export, of the contract’s type', () => {
    expectTypeOf<Built['settings']>().toMatchTypeOf<SettingsService>();
    expectTypeOf<keyof Built['settings']>().toEqualTypeOf<keyof SettingsService>();
    expectTypeOf<typeof settingsEntry.playerSource>().toMatchTypeOf<SettingsService['playerSource']>();
    expectTypeOf<ReturnType<typeof settingsEntry.playerSource>>().toEqualTypeOf<ReturnType<SettingsService['playerSource']>>();
    expectTypeOf<typeof settingsEntry.mapTheme>().toMatchTypeOf<SettingsService['mapTheme']>();
    expectTypeOf<typeof settingsEntry.distanceFormat>().toMatchTypeOf<SettingsService['distanceFormat']>();
    expectTypeOf<typeof settingsEntry.formatDistance>().toEqualTypeOf<SettingsService['formatDistance']>();
    expectTypeOf<typeof settingsEntry.convertDistance>().toEqualTypeOf<SettingsService['convertDistance']>();
    expectTypeOf<typeof settingsEntry.kmFromDisplay>().toEqualTypeOf<SettingsService['kmFromDisplay']>();
    expectTypeOf<typeof settingsEntry.getDistanceUnitLabel>().toEqualTypeOf<SettingsService['getDistanceUnitLabel']>();
  });

  it('auth: exactly widgets’ AuthService, member for member, from the sign-in’s exports', () => {
    expectTypeOf<keyof Built['auth']>().toEqualTypeOf<keyof AuthService>();
    // A signal's accessor is Solid 2's source accessor (an Accessor one can also refresh): it's the
    // contract's Accessor, with the same value.
    expectTypeOf<Built['auth']['accessToken']>().toMatchTypeOf<AuthService['accessToken']>();
    expectTypeOf<ReturnType<Built['auth']['accessToken']>>().toEqualTypeOf<ReturnType<AuthService['accessToken']>>();
    expectTypeOf<Built['auth']['isInServer']>().toEqualTypeOf<AuthService['isInServer']>();
    expectTypeOf<Built['auth']['login']>().toEqualTypeOf<AuthService['login']>();
    // The sign-in's guild and server types are @tpg-kit/base's, structurally the widgets' own.
    expectTypeOf<Built['auth']['myTpgServers']>().toMatchTypeOf<AuthService['myTpgServers']>();
    expectTypeOf<ReturnType<Built['auth']['myTpgServers']>>().toEqualTypeOf<ReturnType<AuthService['myTpgServers']>>();
    expectTypeOf<Built['auth']['ensureGuilds']>().toMatchTypeOf<AuthService['ensureGuilds']>();
    expectTypeOf<ReturnType<Built['auth']['ensureGuilds']>>().toEqualTypeOf<ReturnType<AuthService['ensureGuilds']>>();
    expectTypeOf<Pick<typeof authEntry, keyof AuthService>>().toMatchTypeOf<AuthService>();
  });

  it('api, sources, aliases, servers and storage', () => {
    expectTypeOf<Built['api']>().toEqualTypeOf<Services['api']>();
    expectTypeOf<Built['sources']>().toMatchTypeOf<PlayerSources>();
    expectTypeOf<keyof Built['sources']>().toEqualTypeOf<keyof PlayerSources>();
    expectTypeOf<typeof sourcesEntry.fetchPlayers>().toEqualTypeOf<PlayerSources['fetchPlayers']>();
    expectTypeOf<typeof sourcesEntry.fetchPlayerData>().toEqualTypeOf<PlayerSources['fetchPlayerData']>();
    expectTypeOf<typeof sourcesEntry.fetchUserList>().toEqualTypeOf<PlayerSources['fetchUserList']>();
    expectTypeOf<typeof sourcesEntry.fetchUserPoints>().toEqualTypeOf<PlayerSources['fetchUserPoints']>();
    expectTypeOf<typeof sourcesEntry.loadEditorFilePoints>().toEqualTypeOf<PlayerSources['loadEditorFilePoints']>();
    expectTypeOf<typeof sourcesEntry.loadDatasetPoints>().toEqualTypeOf<PlayerSources['loadDatasetPoints']>();
    expectTypeOf<typeof trackerEntry.trackerReady>().toMatchTypeOf<PlayerSources['trackerReady']>();
    expectTypeOf<typeof trackerEntry.trackerUpdatesPaused>().toMatchTypeOf<PlayerSources['trackerUpdatesPaused']>();
    expectTypeOf<typeof trackerEntry.trackerAgeLabel>().toMatchTypeOf<PlayerSources['trackerAgeLabel']>();
    expectTypeOf<Built['aliases']>().toMatchTypeOf<AliasService>();
    expectTypeOf<keyof Built['aliases']>().toEqualTypeOf<keyof AliasService>();
    expectTypeOf<typeof aliasesEntry.ensureAliasMap>().toEqualTypeOf<AliasService['ensureAliasMap']>();
    expectTypeOf<typeof aliasesEntry.allNamesFor>().toEqualTypeOf<AliasService['allNamesFor']>();
    expectTypeOf<Built['servers']>().toMatchTypeOf<ServerRegistry>();
    expectTypeOf<Built['storage']>().toEqualTypeOf<WidgetStorage>();
    expectTypeOf<Storage>().toMatchTypeOf<WidgetStorage>();
  });
});

describe('the built MapSettings (D46)', () => {
  it('satisfies @tpg-kit/map’s, and has exactly its members', () => {
    expectTypeOf<BuiltMap>().toMatchTypeOf<MapSettings>();
    expectTypeOf<keyof BuiltMap>().toEqualTypeOf<keyof MapSettings>();
  });

  it('shares Services.settings’ functions, and passes the settings accessor, the storage and onMapCreated', () => {
    expectTypeOf<BuiltMap['mapTheme']>().toEqualTypeOf<Built['settings']['mapTheme']>();
    expectTypeOf<BuiltMap['formatDistance']>().toEqualTypeOf<Built['settings']['formatDistance']>();
    expectTypeOf<BuiltMap['convertDistance']>().toEqualTypeOf<Built['settings']['convertDistance']>();
    expectTypeOf<BuiltMap['kmFromDisplay']>().toEqualTypeOf<Built['settings']['kmFromDisplay']>();
    expectTypeOf<BuiltMap['getDistanceUnitLabel']>().toEqualTypeOf<Built['settings']['getDistanceUnitLabel']>();
    expectTypeOf<typeof settingsEntry.settings>().toMatchTypeOf<MapSettings['settings']>();
    expectTypeOf<BuiltMap['storage']>().toMatchTypeOf<MapStorage>();
    expectTypeOf<BuiltMap['onMapCreated']>().toMatchTypeOf<NonNullable<MapSettings['onMapCreated']>>();
  });
});

describe('the UI platform (D44)', () => {
  it('is what setUiPlatform takes: optional storage, what to tell when it fails, and Twemoji folder; localStorage is a storage', () => {
    expectTypeOf<Parameters<typeof setUiPlatform>>().toEqualTypeOf<[platform: UiPlatform | null]>();
    expectTypeOf<UiPlatform>().toEqualTypeOf<{ storage?: UiStorage; onStorageError?: (failure: UiStorageFailure) => void; twemojiBaseUrl?: string }>();
    expectTypeOf<ReturnType<typeof uiPlatformFor>>().toEqualTypeOf<UiPlatform>();
    expectTypeOf<Storage>().toMatchTypeOf<UiStorage>();
  });
});

describe('MapTheme', () => {
  it('is one type in the shell, the map and the widgets', () => {
    expectTypeOf<ShellMapTheme>().toEqualTypeOf<MapsMapTheme>();
    expectTypeOf<WidgetsMapTheme>().toEqualTypeOf<MapsMapTheme>();
    expectTypeOf<ShellMapTheme>().toEqualTypeOf<WidgetsMapTheme>();
    expectTypeOf<typeof settingsEntry.defaultMapTheme>().toEqualTypeOf<MapsMapTheme>();
    expectTypeOf<ReturnType<Built['settings']['mapTheme']>>().toEqualTypeOf<MapsMapTheme>();
    expectTypeOf<ReturnType<BuiltMap['mapTheme']>>().toEqualTypeOf<MapsMapTheme>();
  });
});

// `satisfies` and toMatchTypeOf let a member through that is narrower than
// the contract (methods are bivariant: a wrapper that takes less, or returns more, still matches). So
// every built member is pinned to the contract's own type, exactly, as auth's are above.
describe('every built member is exactly the contract’s type', () => {
  it('Services.settings', () => {
    expectTypeOf<Built['settings']['playerSource']>().toEqualTypeOf<SettingsService['playerSource']>();
    expectTypeOf<Built['settings']['mapTheme']>().toEqualTypeOf<SettingsService['mapTheme']>();
    expectTypeOf<Built['settings']['distanceFormat']>().toEqualTypeOf<SettingsService['distanceFormat']>();
    expectTypeOf<Built['settings']['formatDistance']>().toEqualTypeOf<SettingsService['formatDistance']>();
    expectTypeOf<Built['settings']['convertDistance']>().toEqualTypeOf<SettingsService['convertDistance']>();
    expectTypeOf<Built['settings']['kmFromDisplay']>().toEqualTypeOf<SettingsService['kmFromDisplay']>();
    expectTypeOf<Built['settings']['getDistanceUnitLabel']>().toEqualTypeOf<SettingsService['getDistanceUnitLabel']>();
  });

  it('Services.auth', () => {
    expectTypeOf<Built['auth']['accessToken']>().toMatchTypeOf<AuthService['accessToken']>();
    expectTypeOf<ReturnType<Built['auth']['accessToken']>>().toEqualTypeOf<ReturnType<AuthService['accessToken']>>();
    expectTypeOf<Built['auth']['isInServer']>().toEqualTypeOf<AuthService['isInServer']>();
    expectTypeOf<Built['auth']['myTpgServers']>().toEqualTypeOf<AuthService['myTpgServers']>();
    expectTypeOf<Built['auth']['ensureGuilds']>().toEqualTypeOf<AuthService['ensureGuilds']>();
    expectTypeOf<Built['auth']['login']>().toEqualTypeOf<AuthService['login']>();
  });

  it('Services.sources', () => {
    type S = Built['sources'];
    expectTypeOf<S['fetchPlayers']>().toEqualTypeOf<PlayerSources['fetchPlayers']>();
    expectTypeOf<S['fetchPlayerData']>().toEqualTypeOf<PlayerSources['fetchPlayerData']>();
    expectTypeOf<S['fetchUserList']>().toEqualTypeOf<PlayerSources['fetchUserList']>();
    expectTypeOf<S['fetchUserPoints']>().toEqualTypeOf<PlayerSources['fetchUserPoints']>();
    expectTypeOf<S['trackerReady']>().toEqualTypeOf<PlayerSources['trackerReady']>();
    expectTypeOf<S['trackerUpdatesPaused']>().toEqualTypeOf<PlayerSources['trackerUpdatesPaused']>();
    expectTypeOf<S['trackerAgeLabel']>().toEqualTypeOf<PlayerSources['trackerAgeLabel']>();
    expectTypeOf<S['EDITOR_FILES_KEY']>().toEqualTypeOf<PlayerSources['EDITOR_FILES_KEY']>();
    expectTypeOf<S['loadEditorFiles']>().toEqualTypeOf<PlayerSources['loadEditorFiles']>();
    expectTypeOf<S['loadEditorFilePoints']>().toEqualTypeOf<PlayerSources['loadEditorFilePoints']>();
    expectTypeOf<S['resolveEditorFileId']>().toEqualTypeOf<PlayerSources['resolveEditorFileId']>();
    expectTypeOf<S['loadDatasetRecents']>().toEqualTypeOf<PlayerSources['loadDatasetRecents']>();
    expectTypeOf<S['pushDatasetRecent']>().toEqualTypeOf<PlayerSources['pushDatasetRecent']>();
    expectTypeOf<S['migrateLegacyFiles']>().toEqualTypeOf<PlayerSources['migrateLegacyFiles']>();
    expectTypeOf<S['loadDatasetIndex']>().toEqualTypeOf<PlayerSources['loadDatasetIndex']>();
    expectTypeOf<S['loadDatasetPoints']>().toEqualTypeOf<PlayerSources['loadDatasetPoints']>();
    expectTypeOf<S['saveToStorage']>().toEqualTypeOf<PlayerSources['saveToStorage']>();
    expectTypeOf<S['loadFromStorage']>().toEqualTypeOf<PlayerSources['loadFromStorage']>();
  });

  it('Services.api, aliases, servers and storage', () => {
    expectTypeOf<Built['api']>().toEqualTypeOf<Services['api']>();
    expectTypeOf<Built['aliases']['ensureAliasMap']>().toEqualTypeOf<AliasService['ensureAliasMap']>();
    expectTypeOf<Built['aliases']['allNamesFor']>().toEqualTypeOf<AliasService['allNamesFor']>();
    // The registry is @tpg-kit/base's (the sign-in's), which has more than the two members widgets read:
    // those two are pinned, and the rest is the base registry's own type.
    expectTypeOf<Built['servers']['resolveServer']>().toEqualTypeOf<ServerRegistry['resolveServer']>();
    expectTypeOf<Built['servers']['serverOptionText']>().toEqualTypeOf<ServerRegistry['serverOptionText']>();
    expectTypeOf<Built['servers']>().toEqualTypeOf<ReturnType<typeof createServerRegistry>>();
    expectTypeOf<Built['storage']>().toEqualTypeOf<WidgetStorage>();
  });

  it('Services.link (D45’s amendment)', () => {
    // The shell's own link(), the same function object (services-link.test.ts). Wider than the contract
    // by design: it also takes booleans, null and undefined as parameters; never narrower, and it
    // answers as the contract says.
    expectTypeOf<Built['link']>().toEqualTypeOf<typeof link>();
    expectTypeOf<Parameters<Services['link']>>().toMatchTypeOf<Parameters<Built['link']>>();
    expectTypeOf<ReturnType<Built['link']>>().toEqualTypeOf<ReturnType<Services['link']>>();
    expectTypeOf<ReturnType<Built['link']>>().toEqualTypeOf<string | null>();
  });

  it('MapSettings', () => {
    // Wider than the contract by design (D46): the map's settings member is typed as the part it reads,
    // and the shell passes the settings store's own accessor, which returns that part and more.
    expectTypeOf<BuiltMap['settings']>().toEqualTypeOf<typeof settingsEntry.settings>();
    expectTypeOf<ReturnType<BuiltMap['settings']>['tpgCopyTemplate']>().toEqualTypeOf<ReturnType<MapSettings['settings']>['tpgCopyTemplate']>();
    expectTypeOf<BuiltMap['mapTheme']>().toEqualTypeOf<MapSettings['mapTheme']>();
    expectTypeOf<BuiltMap['formatDistance']>().toEqualTypeOf<MapSettings['formatDistance']>();
    expectTypeOf<BuiltMap['convertDistance']>().toEqualTypeOf<MapSettings['convertDistance']>();
    expectTypeOf<BuiltMap['kmFromDisplay']>().toEqualTypeOf<MapSettings['kmFromDisplay']>();
    expectTypeOf<BuiltMap['getDistanceUnitLabel']>().toEqualTypeOf<MapSettings['getDistanceUnitLabel']>();
    expectTypeOf<BuiltMap['storage']>().toEqualTypeOf<MapSettings['storage']>();
    // The dev handle takes any map (platform.ts sets window.__tpgMap to it): wider than the map's, never narrower.
    expectTypeOf<BuiltMap['onMapCreated']>().toEqualTypeOf<(map: unknown) => void>();
    expectTypeOf<Parameters<NonNullable<MapSettings['onMapCreated']>>[0]>().toMatchTypeOf<Parameters<BuiltMap['onMapCreated']>[0]>();
  });
});
