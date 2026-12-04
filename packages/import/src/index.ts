// Public API of @tpg-kit/import: points from text, players, the CSV editor's datasets, the host's
// thread and submission parsers and the community CSV checks. What touches the browser (file streams, localStorage, IndexedDB,
// the DOM) is @tpg-kit/browser's; the dataset parse worker's handler and client are here (D37, D39),
// with the app's Worker. The location identifier and the land check read @tpg-kit/geocoder, whose
// platform the app installs first (setGeocoderPlatform, D31).

// Points from text: CSV, Excel/TSV name lists, Discord pastes.
export {
  DEFAULT_RADIUS_KM,
  analyzeColumnTypes,
  detectColumnsFromHeaders,
  isLikelyHeader,
  parseCSV,
  parseLine,
  preprocessLine,
  toCSV,
  type ColumnMapping,
  type ParseOptions,
} from './csv-parser';
export {
  isValidGroupMember,
  isValidPlayerMatch,
  isValidTeamMatch,
  loadMatchedGroups,
  loadMatchedPlayers,
  loadMatchedTeams,
  matchGroupsToUsers,
  matchPlayersToUsers,
  matchTeamsToUsers,
  parseExcelGroups,
  parseExcelPlayers,
  parseExcelTeams,
  type ExcelGroupMemberRow,
  type ExcelGroupRow,
  type ExcelPlayerRow,
  type ExcelTeamRow,
  type LoadedGroup,
  type LoadedGroupMember,
  type LoadedPlayer,
  type LoadedTeam,
  type MatchedGroupMember,
  type MatchedGroupRow,
  type MatchedPlayerRow,
  type MatchedTeamRow,
  type PlayerSource,
} from './excel-parser';
export {
  cleanUsername,
  deduplicateSubmissions,
  extractSubmissions,
  hasImageIndicator,
  parseCoordinatesFromText,
  parseDiscordMessages,
  type DiscordMessage,
  type ParsedSubmission,
} from './discord-parser';

// What a paste into a smart input is: the roster's (a thread, names or a query), and what the
// target field offers for the coordinates it found.
export { classifyRosterPaste, type RosterPaste } from './roster-paste';
export {
  targetPasteActions,
  targetPasteHint,
  type TargetPasteAction,
  type TargetPasteContext,
  type TargetPasteEntry,
} from './target-paste';

// Players: the player shape, fuzzy search, rosters, the official API importer.
export type { User } from './user';
export {
  fuzzySearchPlayers,
  fuzzySearchPlayersScored,
  fuzzySearchUsers,
  relevanceScore,
  relevanceThreshold,
  type ScoredPlayer,
} from './player-search';
export { loadRosterFromNames, matchRosterNames, playerFromUser, type RosterPlayer } from './roster';
export {
  rankByRelevance,
  searchDatasetSources,
  type DatasetSourceGroup,
  type DatasetSources,
  type RankedHit,
} from './source-search';
export {
  fetchOfficialGames,
  fetchOfficialRows,
  type OfficialApi,
  type OfficialImportOptions,
  type OfficialImportResult,
  type OfficialProgress,
} from './official-import';
export { formatOccurrence, type PointOccurrence } from './game-registry';
export type { AbortSignalLike, FetchInitLike, FetchLike, FetchResponseLike } from './fetch';

// Datasets: the CSV editor's lossless tables.
export {
  NO_ROLES,
  type Dataset,
  type DatasetMeta,
  type ImportFormat,
  type ImportReport,
  type ParsedImport,
  type PlayerLink,
  type Roles,
  type SheetSource,
} from './types';
export { CELL_SEP, cleanCell, sniffDelimiter, stripBom, tokenize } from './tokenize';
export { detect, headerKind, profileColumn, type ColumnProfile, type Detection } from './detect';
export {
  coordinateQuery,
  coordinatesIn,
  decimalsOf,
  formatDeg,
  isIntegerText,
  parseCoordCell,
  parseNum,
} from './coords';
export {
  derivePositions,
  parseDelimited,
  parseGeoJson,
  parseImport,
  parseKml,
  positionOf,
  tableFromPoints,
  toCsv,
  type Positions,
} from './import';
export {
  addColumn,
  appendRows,
  deleteRows,
  duplicates,
  ensurePositionColumns,
  fieldColumns,
  indexOfId,
  isPlaced,
  moveRow,
  nameAt,
  openWorking,
  placedCount,
  pointAt,
  popColumn,
  positionChanges,
  rederiveAll,
  restoreRows,
  rowCount,
  setCells,
  setRoles,
  toPoints,
  type CellChange,
  type Patch,
  type RemovedRows,
  type Working,
} from './working';
export {
  SHARE_HINT,
  SHEET_KEY_HEADER,
  carryRoles,
  fetchSheet,
  isSheetUrl,
  mergeSheet,
  newSheetSource,
  prepareRefresh,
  rowSheetKey,
  sheetKeyColumn,
  sheetRows,
  sheetTitleFrom,
  type SheetMergeOutcome,
} from './sheet-link';
export {
  MERGE_METERS,
  rowSpotKey,
  spotOccurrences,
  spotsFrom,
  syncWithTracker,
  trackerKeyColumn,
  type Spot,
  type SyncOutcome,
} from './player-link';
export {
  KEY_HEADER,
  ROUNDS_HEADER,
  ROUNDS_SEPARATOR,
  groupRoundsByServer,
  isTrackerColumn,
  roundsFromCells,
  spotKey,
  trackerRoundsOf,
  withTrackerRounds,
  type RoundGroup,
} from './tracker-rounds';
export { nearestIndices } from './nearest';
export { settleOrder, type OrderVerdict } from './land';

// Country labels for coordinates ("🇫🇷 France"), over @tpg-kit/geocoder. getCountryName and
// countryCodeToFlag, which the module re-exports, are @tpg-kit/geo's: import them from there.
export {
  areBoundariesLoaded,
  enrichPointsWithLocation,
  identifyLocation,
  identifyLocations,
  identifyLocationsBatch,
  preloadBoundaries,
  type LocationInfo,
} from './location-identifier';

// The midpoint share text: {{variable}} templates over a result and its labels.
export { DEFAULT_TPG_TEMPLATE, buildTemplateData, renderTemplate, type TemplateContext } from './tpg-template';

// The dataset parse worker (D37): the handler the app's Worker entry routes to, its client, and the
// yield between chunks of big work.
export { createParseHandler, type ParsePost } from './parse-worker';
export {
  createParseClient,
  type ParseClient,
  type ParsedFile,
  type ParseRequest,
  type ParseResponse,
  type ParseWorkerLike,
} from './parse-client';
export { CHUNKY_ROWS, yieldToMain } from './yield';

// The host's submissions: pasted Discord threads and spreadsheet pastes.
export type {
  BotRowInfo,
  BotStatus,
  ParsedThreadMessage,
  ScoreAs,
  SubmissionEntry,
  ThreadMessage,
} from './thread-types';
export { extractEntries, messageFingerprint, parseThread, parseThreadText } from './discord-thread';
export {
  buildCsvMessages,
  csvToMessages,
  inferColumnRoles,
  // import.ts has a parseDelimited of its own (any delimited text → a dataset table)
  parseDelimited as parseDelimitedSubmissions,
  type ColumnRole,
  type CsvSubmissionResult,
  type DelimitedTable,
  type Delimiter,
} from './csv-submissions';

// Community CSVs (My CSV and the publish picker): a point list as the CSV that gets published, and
// the checks it passes first, the canonical form the Worker re-checks and stores, and the CSV-
// injection guard on every cell.
export { buildCanonicalCsv, CanonicalCsvError, type BuildResult } from './community/build-canonical-csv';
export { sanitizeCell, sanitizeRow } from './community/sanitize-csv';
export { MAX_BYTES, MAX_ROWS, validateCommunityCsv } from './community/validate-csv';
export type { ValidationResult } from './community/types';
export { pointsToPublishCsv } from './community/points-csv';
// Who may be on an allow list: the rule the Worker enforces, shared with it (D72).
export { DISCORD_ID_RE, MAX_ALLOWED_USERS } from './community/allow-list';
