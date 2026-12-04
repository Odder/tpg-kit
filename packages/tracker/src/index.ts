// Public API of @tpg-kit/tracker: the tracker import's core, with its pool of parse Workers (D37,
// D39). Fetching the trackers sheet and the maps, the importer that drives
// the pool, and the IndexedDB store are @tpg-kit/browser's (./players).

export * from './types';
export { parseCsv } from './csv';
export { parseKml } from './kml';
export type { KmlRow } from './kml';
export { sheetCsvUrl, extractMid, directKmlUrl, summarizeTrackers } from './trackers';
export type { TrackerFacets, Facet } from './trackers';
export { buildIndex } from './index-build';
// The import pipeline's abort error: @tpg-kit/browser's tracker importer and @tpg-kit/import's
// official-import throw the same class.
export { ImportAbortedError } from './errors';
// The import's parse pool (the app's Workers, each routing to the handler) and the handler.
export { createTrackerParseClient } from './parse-client';
export type { TrackerParseClient, TrackerParseClientOptions, TrackerParseWorker } from './parse-client';
export { createTrackerParseHandler } from './parse-worker';
export type { ParseReq as TrackerParseRequest, ParseRes as TrackerParseResponse, TrackerParsePost } from './parse-worker';
export { searchUsers, resolveGroup, byHandleMap, levenshtein } from './search';
export type { SearchResult, Candidate, AliasGroup } from './search';
export { addAlias, removeAlias, removeGroup } from './aliases';
export { detectAliasGroups } from './auto-alias';
export type { AliasSuggestion, AliasSuggestionMember } from './auto-alias';
export { combineWithDiscord } from './combine-aliases';
// The Discord alias index: in-game name → handle, handle → aliases.
export { buildAliasIndex, resolveHandle, aliasesForHandle } from './alias-index';
export type { RedactedAlias, AliasMapPayload, AliasIndex } from './alias-index';
export { cleanDisplay, normalizeHandle, stem } from './normalize';
export { clusterByProximity, distanceMeters } from './proximity';
export {
  exportZip,
  exportGeoJson,
  exportGameStateZip,
  buildGameStateDocs,
  guessesCsv,
  answersCsv,
  aliasesCsv,
  toGeoJson,
  makeZip,
} from './export';
export type { GameStateDoc } from './export';
