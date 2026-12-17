// Public API of @tpg-kit/board: the public board's engine. The board core, the seasons and the
// pure parts of the games (see README.md).

// The baked, privacy-safe snapshot a host publishes, and its KML.
export {
  LEADERBOARD_PALETTE,
  LEADERBOARD_SCHEMA_VERSION,
  buildSnapshot,
  colorMapOf,
  competitorColor,
  engineDiffers,
  handGivenIn,
  hasComplexTargets,
  isTargetOnly,
  publishedScoring,
  resolveSnapshotRules,
  roundTargetsKML,
  rowKey,
  scoringIdentity,
  snapshotToKML,
  type BuildSnapshotArgs,
  type LeaderboardSnapshot,
  type SnapshotCompetitor,
  type SnapshotFormatRules,
  type SnapshotRound,
  type SnapshotRow,
  type SnapshotRules,
  type SnapshotScoring,
  type SnapshotScoringRules,
  type SnapshotTarget,
  type UpcomingDraw,
} from './snapshot';

// What a player goes by on a board (never a Discord id).
export {
  assertNoDiscordIds,
  bakePublicIds,
  mintBoardSalt,
  toPublicInputs,
  type PublicIds,
  type PublicInputs,
} from './public-ids';

// The round in play: the Worker's feed (the contract it shares with the Worker), and the fold
// that scores it in the viewer's browser.
export {
  livePlayerId,
  type LiveBoardInfo,
  type LiveFeed,
  type LiveFeedSetup,
  type LiveHandGiven,
  type LiveLatLon,
  type LivePost,
  type LiveRound,
  type LiveTarget,
} from './live-feed';
export { foldLiveRound, isDistanceOnly } from './live';
export { BOT_DECISION, targetsFromBot, type BotRoundTarget, type ToolTargets } from './bot-read';
export {
  SURVIVAL_LABEL,
  TARGET_ONLY_NOTE,
  fieldStandings,
  gauntletLive,
  isGauntlet,
  ladderPlaces,
  latestRound,
  liveRoundOrdinal,
  survivalLabel,
  survivalOf,
  type GauntletLive,
  type Survival,
} from './survival';
// The board's display helpers, which its pages and the Games pages share (D59): points and
// a round's summary as the board shows them, the 5K tallies, the live round's freshness and a
// competitor's round-by-round record.
export {
  fiveKCountriesFrom,
  fiveKHits,
  fiveKLeaders,
  fmtPts,
  is5K,
  playerHistory,
  roundSummary,
  updatedAgo,
  type FiveKCountry,
  type FiveKHit,
  type FiveKLeader,
  type PlayerRoundLine,
} from './display';

// The Scoring page's sandbox, and score breakdowns (both replay rounds through the real engine).
export {
  bearingOf,
  entriesFromRound,
  exampleEntries,
  nextExampleName,
  placeAtDistance,
  sandboxDistance,
  sandboxRoundOf,
  scoreSandbox,
  type SandboxEntry,
  type SandboxResult,
  type SandboxRound,
  type SandboxRow,
} from './sandbox';
export {
  breakdownFor,
  explainSandboxRow,
  roundBreakdowns,
  rulesForRound,
  seasonBreakdown,
  termColors,
  type Breakdown,
  type BreakdownLine,
  type BreakdownOptions,
} from './breakdown';

// Page meta, the seed pool, names and links.
export {
  BOARD_TABS,
  boardPageDescription,
  boardPageTitle,
  boardTabLabel,
  parseBoardPath,
  type BoardTabId,
} from './page-meta';
export { POOL_SEED_COUNT, bakePoolSeeds, decodePoolSeeds, encodePoolSeeds, poolGenerationOf } from './pool-seeds';

// The field strength: each competitor's coverage over the seed pool, its strength against the
// field, the format-aware seed and its territory (the Players, Seeds and Head-to-head tabs).
export {
  computeFieldStrength,
  matchupsFor,
  poolBounds,
  rowOf,
  strengthOf,
  territoryFor,
  type FieldPlayers,
  type FieldProgress,
  type FieldState,
  type FieldStrength,
  type PoolSource,
  type SeedKind,
} from './field-strength';
export { memberNames, rosterText, roundField } from './roster';
export { compareNames, nameMatches, romanize, searchKey } from './translit';
export {
  analyseRoundUrl,
  canPredict,
  coverageMatchupUrl,
  openRoundUrl,
  predictRoundUrl,
  type AnalyseLinkOptions,
} from './analyse-link';
export { discordAppUrl } from './discord-link';

// The seasons: a finished community season baked into one file (the Season Explorer's), the
// explorer's views over it, the stats page's tables and the season as a tracker KML.
export type { LatLng, SeasonFile, SeasonPlayer, SeasonPost, SeasonResult, SeasonRound, SeasonStats } from './season/types';
export {
  CONTINENTS,
  continentColor,
  coord,
  eliminationCount,
  eliminationRace,
  finderSpeedTable,
  finishLine,
  fmtDay,
  fmtHours,
  isTopQuarter,
  pct,
  placementPct,
  playerByName,
  playerRounds,
  resultLatLng,
  roundByN,
  roundNumbers,
  type PlayerRound,
  type RaceRow,
} from './season/derive';
export {
  DISTANCE_BANDS,
  cutRows,
  gameLog,
  hotSeatRows,
  meanPlacementShare,
  records,
  roundRows,
  seasonGrid,
  type CutRow,
  type GridCell,
  type GridMetric,
  type HotSeatRow,
  type LogRow,
  type RecordRow,
  type RecordTable,
  type RoundRow,
} from './season/tables';
export { seasonToKML } from './season/kml';

// The games directory's pure parts: the official API's shapes, season scoring from each
// submission's distance, the field-size corrections, display helpers and the official
// leaderboard sheets' parser. Fetching them is @tpg-kit/client's.
export type {
  ActiveRound,
  Game,
  RawGame,
  RawPending,
  RawPlayer,
  RawRound,
  RawSubmission,
  RawUserSubmission,
  Round,
  RoundPoints,
  ScoredSubmission,
  SeasonStanding,
  SeasonStandingsResult,
} from './games/types';
export {
  DISTANCE_DIVISOR,
  FIVE_K_BONUS,
  FIVE_K_KM,
  MAX_COMPONENT,
  TIER_BONUS,
  TIE_THRESHOLD_M,
  bonusPoints,
  computeSeasonStandings,
  distancePoints,
  rankingPoints,
  roundPoints,
  scoreRoundSubmissions,
} from './games/scoring';
export { FIELD_SIZE_OVERRIDES, officialFieldSize } from './games/corrections';
export { cleanDisplayName, flagCode, formatPoints, formatRoundDate, initials, normalizeName } from './games/format';
export { parseLeaderboardCsv, type ParsedSheet, type SheetRow } from './games/sheets';
