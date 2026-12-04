// @tpg-kit/browser/players: the tracker's IndexedDB store and its importer, the local CSV folder
// and the World Cup's manual roster matches.
//
// Importing it restores the saved local folder (local-folder.ts ends with `void initLocalFolder()`):
// with File System Access, that reads IndexedDB "tpg-local-folder".

export {
  clearAll,
  clearEverything,
  loadAliases,
  loadIndex,
  loadMeta,
  saveAliases,
  saveIndex,
  saveMeta,
} from './tracker-store';
export { createTrackerImporter, type ImportOptions, type ImportResult, type TrackerImporter } from './tracker-import';
export { fetchTrackers, type TrackerFetch } from './fetch-trackers';
export {
  LocalFolderError,
  clearLocalCache,
  disconnectFolder,
  initLocalFolder,
  isFileSystemAccessSupported,
  isLocalId,
  listLocalPlayers,
  loadLocalPlayerPoints,
  localFolderName,
  localFolderStatus,
  localIdToName,
  pickFolder,
  requestFolderPermission,
  type LocalFolderStatus,
} from './local-folder';
export { loadOverrides, saveOverride } from './overrides';
