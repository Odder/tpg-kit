// The contracts the lower packages declared, built from the shell's stores (D45, D46, D47). ShellApp
// builds both once, after the site install, and provides them around the routes:
//
// - createServices(): @tpg-kit/widgets' Services. Each member is the store's own export (the same
//   function objects, under the same names): the settings, the sign-in, the site's API client, the
//   player sources, the alias map, the site's servers registry (the one the sign-in reads), the
//   browser's localStorage, and link() (D45's amendment: the widgets' links to other tools' pages).
// - createMapSettings(): @tpg-kit/map's MapSettings, from the same function objects as
//   Services.settings (so a widget and a map component read one theme and one unit), plus the
//   settings accessor, the same storage, and the platform's onMapCreated (the dev handle).
//
// The storage is localStorage looked up at each call, inside the caller's own try: where it's blocked
// or missing, the call throws there.

import {
  EDITOR_FILES_KEY,
  loadDatasetRecents,
  loadEditorFiles,
  loadFromStorage,
  loadIndex,
  migrateLegacyFiles,
  pushDatasetRecent,
  resolveEditorFileId,
  saveToStorage,
} from '@tpg-kit/browser/datasets';
import type { MapSettings } from '@tpg-kit/map';
import type { Services, WidgetStorage } from '@tpg-kit/widgets';
import { allNamesFor, ensureAliasMap } from './aliases/aliases';
import { siteApi, siteServers } from './api/site-api';
import { accessToken, ensureGuilds, isInServer, login, myTpgServers } from './auth/community-auth';
import { link } from './link';
import { onMapCreated } from './platform';
import { convertDistance, distanceFormat, formatDistance, getDistanceUnitLabel, kmFromDisplay, mapTheme, playerSource, settings } from './settings/settings';
import { loadEditorFilePoints } from './sources/dataset-sources';
import { fetchPlayerData, fetchPlayers, fetchUserList, fetchUserPoints } from './sources/players';
import { loadDatasetPoints } from './sources/points';
import { trackerAgeLabel, trackerReady, trackerUpdatesPaused } from './tracker/tracker';

/** The browser's localStorage, looked up at each call (Services.storage and MapSettings.storage). */
export const siteStorage: WidgetStorage = {
  getItem: (key) => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
  removeItem: (key) => localStorage.removeItem(key),
};

/** The widgets' Services (D45), from the shell's stores. Call it after the site install. Its type is what's built (contract.types.test.ts pins it member by member). */
export function createServices() {
  return {
    settings: { playerSource, mapTheme, distanceFormat, formatDistance, convertDistance, kmFromDisplay, getDistanceUnitLabel },
    auth: { accessToken, isInServer, myTpgServers, ensureGuilds, login },
    api: siteApi(),
    sources: {
      fetchPlayers,
      fetchPlayerData,
      fetchUserList,
      fetchUserPoints,
      trackerReady,
      trackerUpdatesPaused,
      trackerAgeLabel,
      EDITOR_FILES_KEY,
      loadEditorFiles,
      loadEditorFilePoints,
      resolveEditorFileId,
      loadDatasetRecents,
      pushDatasetRecent,
      migrateLegacyFiles,
      loadDatasetIndex: loadIndex,
      loadDatasetPoints,
      saveToStorage,
      loadFromStorage,
    },
    aliases: { ensureAliasMap, allNamesFor },
    servers: siteServers(),
    storage: siteStorage,
    link,
  } satisfies Services;
}

/** The map's MapSettings (D46), from the same functions as Services.settings. */
export function createMapSettings() {
  return { settings, mapTheme, formatDistance, convertDistance, kmFromDisplay, getDistanceUnitLabel, storage: siteStorage, onMapCreated } satisfies MapSettings;
}
