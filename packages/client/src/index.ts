// @tpg-kit/client: one typed client for the community Worker's API, and for what the site reads
// beside it (the games, the TPG bot, Challonge, the World Cup's CSV). An adapter: it reaches the
// network through fetch, and reads no store and no env (docs/architecture.md, "Layers").

export {
  type AuthApi,
  type ApiClient,
  type ApiClientOptions,
  type ApiKind,
  type BotApi,
  createApiClient,
  type FairDrawApi,
  type GamesApi,
  type LeaderboardsApi,
  type ShortLinksApi,
} from './client';
export { type ApiFetch, resolveFetch } from './fetch';
export { type AuthSession, withAuth } from './auth-fetch';
export { authRefreshUrl, sendRefresh } from './auth-refresh';

// The wire types: what the Worker sends and takes.
export type {
  CommunityCsvListEntry,
  CommunityCsvMeta,
  CommunityMetaPatchPayload,
  CommunitySessionUser,
  CommunityUploadPayload,
  DisplayNameSource,
  Visibility,
} from './types';
export type { AliasMapPayload, RedactedAlias } from './aliases';
export type { BackupListEntry, BackupManifest, BackupStats } from './backup-types';

// Community CSVs (the library and My CSV).
export { type CommunityBackend, CommunityApiError, createCommunityBackend } from './community';

// Published boards.
export {
  type AdminListingEntry,
  type BoardDenial,
  BoardDeniedError,
  createLeaderboardBackend,
  type DirectoryEntry,
  isValidSlug,
  type LeaderboardBackend,
  leaderboardKmlUrl,
  type LeaderboardMeta,
  type LeaderboardPublishPayload,
  type ListingAction,
  type ListingModeration,
  slugify,
} from './leaderboards';
export {
  type BoardLoader,
  type LiveFeedResult,
  type LoadResult,
  loadBoardVersion,
  loadLiveFeed,
  loadSnapshot,
} from './load';
export { type PublishedBoardState, readPublishedBoard, seededVisibility } from './board-settings';

// The Host tool's cloud backups.
export { type BackupBackend, BackupApiError, createBackupBackend } from './backups';

// Fair Draw contracts.
export { type ContractBackend, createContractBackend, type StoredContract, verifyUrl } from './fairdraw';

// Short links.
export { createShortLinkBackend, type ShortLinkBackend, type ShortLinkResult, shortenUrl } from './short-links';

// The games: the official TPG API and its leaderboard sheets (through the Worker's passthroughs),
// the Games pages' loaders and the community boards. Instances are api.games; these are the pure
// parts, the types and each part's factory.
export { createOfficialApi, GamesApiError, type OfficialApi, runPool } from './games/api';
export { type GamesCache, NO_GAMES_CACHE } from './games/cache';
export {
  createSheets,
  hasSeasonSheet,
  SEASON_SHEETS,
  type SheetRoundResult,
  type SheetSeason,
  type SheetsApi,
} from './games/sheets';
export {
  type AggregateApi,
  createAggregate,
  type GameSummary,
  isLiveRound,
  ongoingRound,
  roundsInSeason,
  type SeasonProgress,
  seasonsOf,
  type StandingsResult,
} from './games/aggregate';
export {
  type CommunityBoard,
  type CommunityBoardsApi,
  communityBoardsByServer,
  createCommunityBoards,
  type DirectoryStorage,
  type ServerLabel,
} from './games/community';

// The TPG bot.
export { BotApiError, createBotApi, discordPostUrl } from './bot';
export type {
  BotEntry,
  BotGame,
  BotGameCreated,
  BotKeyCreated,
  BotKeyRow,
  BotMe,
  BotPerson,
  BotPhoto,
  BotRoundOpened,
  BotRoundPosts,
  BotRoundView,
  BotSeason,
  BotSeasonCreated,
  BotSubmission,
} from './bot-types';

// Tournaments (Challonge, and the snapshots on the Worker), the World Cup and the seasons.
export { createTournamentsApi, type TournamentsApi } from './tournaments';
export { createWorldCupApi, type WorldCupApi, type WorldCupConfig } from './worldcup';
export { createSeasonsApi, type SeasonDownload, type SeasonsApi } from './seasons';
