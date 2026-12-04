// @tpg-kit/browser/datasets: the CSV editor's saved datasets (an index in localStorage, the content
// in IndexedDB through ../storage/kv), the old editor's files, a sheet refresh with the editor
// closed, the pickers' dataset list and recents, CSV and geo files from disk.
//
// Importing it reads nothing: legacy's migration runs when migrateLegacyFiles() is called.

export {
  DATASET_INDEX_KEY,
  datasetFromPoints,
  deleteDatasetContent,
  loadDataset,
  loadIndex,
  metaOf,
  newDatasetId,
  removeMeta,
  saveDataset,
  upsertMeta,
} from './store';
export {
  LEGACY_FILES_KEY,
  datasetFromLegacy,
  datasetIdForLegacy,
  legacyStatuses,
  loadLegacyFiles,
  migrateLegacyFiles,
  parseLegacyBundle,
  recordCopy,
  type LegacyFile,
  type LegacyState,
  type LegacyStatus,
} from './legacy';
export { refreshSavedFromSheet, type RefreshOutcome } from './sheet-refresh';
export {
  EDITOR_FILES_KEY,
  loadDatasetRecents,
  loadEditorFiles,
  pushDatasetRecent,
  resolveEditorFileId,
  type DatasetRecentEntry,
  type EditorFile,
} from './dataset-sources';
export {
  loadFromStorage,
  parseCSVFromFile,
  saveToStorage,
  setCsvBytesParser,
  type CsvBytesParser,
} from './csv-file';
export { fetchMyMapsGeoJson, isMyMapsUrl, parseGeoFile, parseGeoJson, parseKml, parseKmz } from './geo-file-parser';
