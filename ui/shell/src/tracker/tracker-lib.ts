// What the tracker store imports from the tracker library, in one module the store's test mocks (tracker-scope.test.ts):
//
// - @tpg-kit/tracker: the pure half (the sheet's facets, search, the alias-map edits, suggestions);
// - @tpg-kit/browser/players: the IndexedDB store and the trackers sheet's fetch;
// - runImport: the site's one tracker importer (./importer.ts: trackerImporter(), over the site's parse Worker),
//   made on first use, its module loaded then.
//
// The sheet and the maps are read with the site's fetch (siteFetch()): on a Worker site the
// global fetch; on a mock site the mock backend's
// network, which serves its own trackers sheet and maps, so an import there never leaves the mock.

import { fetchTrackers as fetchTrackersWith, type ImportOptions, type ImportResult, type TrackerFetch } from '@tpg-kit/browser/players';
import type { ImportProgress, TrackerRow } from '@tpg-kit/tracker';
import { siteFetch } from '../api/site-api';
import { trackerImporter } from './importer';

/** The site's fetch, looked up at each call (the site is installed by then). */
const sheetFetch: TrackerFetch = (url, init) => siteFetch()(url, init);

export {
  summarizeTrackers,
  byHandleMap,
  searchUsers,
  addAlias,
  removeAlias,
  removeGroup,
  detectAliasGroups,
  type PlayerIndex,
  type AliasMap,
  type ImportMeta,
  type ImportProgress,
  type ImportRow,
  type SearchResult,
  type IndexedUser,
  type TrackerRow,
  type TrackerFacets,
  type Facet,
  type AliasSuggestion,
} from '@tpg-kit/tracker';
export {
  loadIndex,
  saveIndex,
  loadAliases,
  saveAliases,
  loadMeta,
  saveMeta,
  clearAll,
  type ImportOptions,
  type ImportResult,
} from '@tpg-kit/browser/players';

/** fetchTrackers, with the site's fetch. */
export function fetchTrackers(sheetUrl: string, signal?: AbortSignal): Promise<TrackerRow[]> {
  return fetchTrackersWith(sheetUrl, signal, sheetFetch);
}

/** runImport, on the site's importer, with the site's fetch. Async: a failure (no site installed included) is a rejection. */
export async function runImport(opts: ImportOptions, onProgress?: (p: ImportProgress) => void): Promise<ImportResult> {
  const importer = await trackerImporter();
  return importer.runImport({ ...opts, fetch: sheetFetch }, onProgress);
}
