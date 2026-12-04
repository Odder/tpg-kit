// createApiClient: one typed client for the community Worker, built from what the site passes in
// (its Worker, the session's token, fetch), never from stores or env. Each namespace is a
// backend; the extras on it are helpers bound to this client. Beside the
// Worker's own API: the games (the official API and its sheets, through the Worker's
// passthroughs), the TPG bot, tournaments (Challonge, through the site's own passthrough) and the
// R2 data the Worker serves (tournament snapshots, the World Cup's config, the seasons).
//
// The mock (createMockApi) is this same client over a fake Worker (D40).

import { type AuthSession, withAuth } from './auth-fetch';
import { sendRefresh } from './auth-refresh';
import { type BackupBackend, createBackupBackend } from './backups';
import { type PublishedBoardState, readPublishedBoard } from './board-settings';
import { createBotApi } from './bot';
import { type CommunityBackend, createCommunityBackend } from './community';
import { type ContractBackend, createContractBackend, verifyUrl } from './fairdraw';
import { type ApiFetch, resolveFetch } from './fetch';
import { type AggregateApi, createAggregate } from './games/aggregate';
import { createOfficialApi, type OfficialApi } from './games/api';
import { type GamesCache, NO_GAMES_CACHE } from './games/cache';
import { type CommunityBoardsApi, createCommunityBoards, type DirectoryStorage, type ServerLabel } from './games/community';
import { createSheets, type SheetsApi } from './games/sheets';
import { createLeaderboardBackend, type LeaderboardBackend, leaderboardKmlUrl } from './leaderboards';
import { type BoardLoader, type LiveFeedResult, type LoadResult, loadBoardVersion, loadLiveFeed, loadSnapshot } from './load';
import { createSeasonsApi, type SeasonsApi } from './seasons';
import { createShortLinkBackend, type ShortLinkBackend, shortenUrl } from './short-links';
import { createTournamentsApi, type TournamentsApi } from './tournaments';
import { createWorldCupApi, type WorldCupApi } from './worldcup';

/** Which backend a client talks to: the site's Worker, or the mock's fake one. */
export type ApiKind = 'worker' | 'mock';

export interface ApiClientOptions extends AuthSession {
  /** The community Worker (the site config's backend URL). */
  baseUrl: string;
  /** Default: the global fetch, looked up at each call. */
  fetch?: ApiFetch;
  /** What `kind` reports. Default 'worker'. */
  kind?: ApiKind;
  /** The official TPG API's passthrough. Default: the Worker's `/official` (the dev server's is `/tpg-official`). */
  officialBase?: string;
  /** The official sheets' passthrough. Default: the Worker's `/sheets` (the dev server's is `/tpg-sheets`). */
  sheetsBase?: string;
  /** The Challonge passthrough. Default `/challonge`, the site's own Pages Function (the dev server's is `/tpg-challonge`). */
  challongeBase?: string;
  /** The TPG bot's API. Without one, the bot can't be reached. */
  botUrl?: string;
  /** The Games cache: @tpg-kit/browser/caches, as it is. Without one, every read goes out. */
  gamesCache?: GamesCache;
  /** Where the games directory's last good answer is kept: a browser's localStorage. Without one, nowhere. */
  storage?: DirectoryStorage;
  /** The servers registry's label for a stored server value. Default: the value as stored, trimmed. */
  serverLabel?: ServerLabel;
}

export interface LeaderboardsApi extends LeaderboardBackend {
  /** A board's combined-rounds KML on the Worker. */
  kmlUrl(slug: string): string;
  /** The board as the signed-in user may see it. */
  loadSnapshot(slug: string): Promise<LoadResult>;
  /** The round in play. */
  loadLiveFeed(slug: string): Promise<LiveFeedResult>;
  /** When the board was last published, or null. */
  loadBoardVersion(slug: string): Promise<number | null>;
  /** What the publish form starts from. */
  readPublishedBoard(slug: string | undefined): Promise<PublishedBoardState>;
}

export interface FairDrawApi extends ContractBackend {
  /** The verify page's link for a code, on this site's origin. */
  verifyUrl(code: string): string;
}

export interface ShortLinksApi extends ShortLinkBackend {
  /** Mint a short link and return its full URL. */
  shorten(longUrl: string): Promise<string>;
  /** Where `/s/:code` sends the browser: the Worker, which redirects. */
  redirectUrl(code: string): string;
}

export interface AuthApi {
  /**
   * POST /auth/refresh with a Discord refresh token. Resolves with the Worker's answer as it is
   * (the shell's session reads it); rejects when the Worker can't be reached.
   */
  refresh(refreshToken: string, signal: AbortSignal): Promise<Response>;
}

/** The Games section's reads (its fetchers and loaders), on this client. */
export type GamesApi = OfficialApi &
  SheetsApi &
  AggregateApi &
  CommunityBoardsApi & {
    /** Drop a Games cache entry. */
    invalidateGamesCache(key: string): void;
  };

/** The TPG bot, with a bot session of this client's own. */
export type BotApi = ReturnType<typeof createBotApi>['botApi'] & {
  /** The bot's API, without a trailing slash. */
  readonly baseUrl: string;
  /** The same post on the bot's own site. */
  siteUrl(guildId: string, roundId: string, submissionId?: string): string;
  /** Forget the bot session, as whoever it belonged to has signed out. */
  forgetSession(): void;
};

export interface ApiClient {
  readonly kind: ApiKind;
  /** The Worker, as it was passed in. */
  readonly baseUrl: string;
  readonly community: CommunityBackend;
  readonly leaderboards: LeaderboardsApi;
  readonly backups: BackupBackend;
  readonly fairdraw: FairDrawApi;
  readonly shortLinks: ShortLinksApi;
  readonly auth: AuthApi;
  readonly games: GamesApi;
  readonly bot: BotApi;
  readonly tournaments: TournamentsApi;
  readonly worldcup: WorldCupApi;
  readonly seasons: SeasonsApi;
  /**
   * Run an authenticated call with a fresh token, renewing and retrying once on a 401
   * (auth-fetch.ts's withAuth). Null when the user isn't, or can no longer be, signed in.
   */
  withAuth<T>(op: (token: string) => Promise<T>): Promise<T | null>;
}

export function createApiClient(options: ApiClientOptions): ApiClient {
  const { baseUrl, getToken, refresh } = options;
  const fetch = resolveFetch(options.fetch);
  const session: AuthSession = {
    getToken: () => getToken(),
    refresh: (rejectedToken) => refresh(rejectedToken),
  };
  const apiUrl = baseUrl.replace(/\/$/, '');

  const boards = createLeaderboardBackend(baseUrl, fetch);
  const loader: BoardLoader = { backend: boards, getToken: session.getToken, apiUrl, fetch };
  const leaderboards: LeaderboardsApi = Object.assign(boards, {
    kmlUrl: (slug: string) => leaderboardKmlUrl(baseUrl, slug),
    loadSnapshot: (slug: string) => loadSnapshot(loader, slug),
    loadLiveFeed: (slug: string) => loadLiveFeed(loader, slug),
    loadBoardVersion: (slug: string) => loadBoardVersion(loader, slug),
    readPublishedBoard: (slug: string | undefined) => readPublishedBoard(loader, slug),
  });

  const shortLinks: ShortLinksApi = Object.assign(createShortLinkBackend(baseUrl, fetch), {
    shorten: (longUrl: string) => shortenUrl(shortLinks, longUrl),
    redirectUrl: (code: string) => `${apiUrl}/s/${encodeURIComponent(code)}`,
  });

  const gamesCache = options.gamesCache ?? NO_GAMES_CACHE;
  const official = createOfficialApi(options.officialBase ?? `${apiUrl}/official`, fetch, gamesCache);
  const sheets = createSheets(options.sheetsBase ?? `${apiUrl}/sheets`, fetch, gamesCache, official);
  const games: GamesApi = {
    ...official,
    ...sheets,
    ...createAggregate(official, sheets),
    ...createCommunityBoards(boards, session.getToken, options.serverLabel ?? storedLabel, options.storage ?? NO_STORAGE),
    invalidateGamesCache: (key) => gamesCache.invalidate(key),
  };

  const botUrl = (options.botUrl ?? '').replace(/\/$/, '');
  const { botApi, botSiteUrl, forgetBotSession } = createBotApi(botUrl, options.botUrl ? fetch : noBot, session.getToken);
  const bot: BotApi = Object.assign(botApi, { baseUrl: botUrl, siteUrl: botSiteUrl, forgetSession: forgetBotSession });

  return {
    kind: options.kind ?? 'worker',
    baseUrl,
    community: createCommunityBackend(baseUrl, fetch),
    leaderboards,
    backups: createBackupBackend(baseUrl, fetch),
    fairdraw: Object.assign(createContractBackend(baseUrl, fetch), { verifyUrl }),
    shortLinks,
    auth: { refresh: (refreshToken, signal) => sendRefresh(fetch, baseUrl, refreshToken, signal) },
    withAuth: (op) => withAuth(session, op),
    games,
    bot,
    tournaments: createTournamentsApi(options.challongeBase ?? '/challonge', fetch, apiUrl),
    worldcup: createWorldCupApi(fetch, apiUrl),
    seasons: createSeasonsApi(fetch, apiUrl),
  };
}

/** A stored server value as its label when there's no registry to resolve it: trimmed, blank as none. */
const storedLabel: ServerLabel = (labelOrId) => labelOrId?.trim() || undefined;

/** No storage: nothing is kept, so nothing comes back. */
const NO_STORAGE: DirectoryStorage = { getItem: () => null, setItem: () => {} };

/** The bot's fetch when the site has no bot: it can't be reached, and nothing goes out. */
const noBot: ApiFetch = () => Promise.reject(new TypeError('No TPG bot is configured'));
