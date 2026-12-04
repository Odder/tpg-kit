/**
 * Calls to the TPG bot. The Discord login this site already has is swapped for a
 * short session on the bot, kept only in memory, and swapped again when it runs out.
 * Photos come back as bytes for a `blob:` URL, as no link grants access to one.
 */
import type { ApiFetch } from './fetch';
import type { BotGame, BotKeyCreated, BotKeyRow, BotMe, BotRoundPosts, BotRoundView, BotSeason, BotSubmission } from './bot-types';

export class BotApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly retryAfterSeconds: number | null = null,
  ) {
    super(message);
    this.name = 'BotApiError';
  }
}

/** Most of what can go wrong here is a person-sized problem, so it's said like one. */
const unreachable = () => new BotApiError(0, 'offline', "I can't reach the TPG bot right now. I'll keep trying.");

async function failure(response: Response): Promise<BotApiError> {
  const retryAfter = Number(response.headers.get('Retry-After')) || null;
  try {
    const { error } = (await response.json()) as { error: { code: string; message: string } };
    return new BotApiError(response.status, error.code, error.message, retryAfter);
  } catch {
    return new BotApiError(response.status, 'internal', 'The TPG bot had a problem. Nothing was lost, so try again in a moment.', retryAfter);
  }
}

/**
 * The TPG bot at `BOT_API` (no trailing slash), through `fetch`, with this site's Discord login
 * from `ensureFreshToken` (the session's getToken). Its bot session is this client's own, kept
 * only in memory.
 */
export function createBotApi(BOT_API: string, fetch: ApiFetch, ensureFreshToken: () => Promise<string | null>) {
  let session: { token: string; expiresAt: number } | null = null;
  let exchanging: Promise<string> | null = null;

  async function exchange(): Promise<string> {
    const discordToken = await ensureFreshToken();
    if (!discordToken) throw new BotApiError(401, 'signed_out', 'Sign in with Discord to use the TPG bot.');
    let response: Response;
    try {
      response = await fetch(`${BOT_API}/v1/auth/discord-token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: discordToken }),
      });
    } catch {
      throw unreachable();
    }
    if (!response.ok) throw await failure(response);
    const answer = (await response.json()) as { token: string; expiresIn: number };
    // A minute early, so a request never sets off with a session about to end.
    session = { token: answer.token, expiresAt: Date.now() + (answer.expiresIn - 60) * 1000 };
    return answer.token;
  }

  function sessionToken(): Promise<string> {
    if (session && Date.now() < session.expiresAt) return Promise.resolve(session.token);
    exchanging ??= exchange().finally(() => {
      exchanging = null;
    });
    return exchanging;
  }

  async function send(path: string, init: RequestInit = {}): Promise<Response> {
    const attempt = async () => fetch(`${BOT_API}${path}`, { ...init, headers: { ...init.headers, Authorization: `Bearer ${await sessionToken()}` } });
    let response: Response;
    try {
      response = await attempt();
      if (response.status === 401) {
        session = null;
        response = await attempt();
      }
    } catch (error) {
      throw error instanceof BotApiError ? error : unreachable();
    }
    if (!response.ok) throw await failure(response);
    return response;
  }

  const json = async <T>(path: string, init?: RequestInit): Promise<T> => (await send(path, init)).json() as Promise<T>;

  /** A page at a time, and rounds aren't long: this only stops something going badly wrong. */
  const MAX_PAGES = 50;

  const botApi = {
    me: () => json<BotMe>('/v1/me'),
    game: (guildId: string, gameId: string) => json<BotGame>(`/v1/guilds/${guildId}/games/${gameId}`),
    season: (guildId: string, seasonId: string) => json<BotSeason>(`/v1/guilds/${guildId}/seasons/${seasonId}`),
    /** A round with its targets, hidden ones included, as a host sees it. */
    round: (guildId: string, roundId: string) => json<BotRoundView>(`/v1/guilds/${guildId}/rounds/${roundId}`),

    /** What the bot would post itself when a round like this opens and closes. It posts nothing. */
    roundPosts(guildId: string, gameId: string, ask: { title?: string; lastsMs?: number; lat?: number; lon?: number }): Promise<BotRoundPosts> {
      const query = new URLSearchParams();
      for (const [key, value] of Object.entries(ask)) if (value !== undefined && value !== '') query.set(key, String(value));
      const search = query.toString();
      return json<BotRoundPosts>(`/v1/guilds/${guildId}/games/${gameId}/round-posts${search ? `?${search}` : ''}`);
    },

    async submissions(guildId: string, roundId: string): Promise<BotSubmission[]> {
      const all: BotSubmission[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < MAX_PAGES; page++) {
        const query: string = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
        const answer: { submissions: BotSubmission[]; nextCursor: string | null } = await json(`/v1/guilds/${guildId}/rounds/${roundId}/submissions${query}`);
        all.push(...answer.submissions);
        cursor = answer.nextCursor;
        if (!cursor) break;
      }
      return all;
    },

    /** Every read is on the record at the bot, so only ever ask for what someone is looking at. */
    async photo(guildId: string, photoId: string, variant: 'thumb' | 'full'): Promise<Blob> {
      return (await send(`/v1/guilds/${guildId}/photos/${photoId}?v=${variant}`)).blob();
    },

    /**
     * A key for one game. Not an action on the bot's side, so no retry can find it in a table of old
     * answers. The key in the answer is only ever handed on: don't keep it, and don't log it.
     */
    createGameKey: (guildId: string, gameId: string, ask: { scopes: string[]; days: number }) =>
      json<BotKeyCreated>(`/v1/guilds/${guildId}/games/${gameId}/keys`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(ask),
      }),

    /** Every key this game has had, with whether it still works. For a game's hosts, and never the keys themselves. */
    gameKeys: (guildId: string, gameId: string) => json<{ keys: BotKeyRow[] }>(`/v1/guilds/${guildId}/games/${gameId}/keys`).then((answer) => answer.keys),

    revokeKey: (guildId: string, keyId: string) => json<{ ok: boolean }>(`/v1/guilds/${guildId}/keys/${keyId}/revoke`, { method: 'POST' }),

    /** One named change. The key belongs to this one attempt, so a retry can't do it twice. */
    action: <T = { version?: number; replySkipped?: boolean }>(guildId: string, name: string, body: object) =>
      json<T>(`/v1/guilds/${guildId}/actions/${name}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify(body),
      }),
  };

  /** The same post on the bot's own site, which has the photo's full history. */
  const botSiteUrl = (guildId: string, roundId: string, submissionId?: string) =>
    `${BOT_API}/g/${guildId}/round/${roundId}${submissionId ? `/post/${submissionId}` : ''}`;

  /** Forget the session, as whoever it belonged to has signed out. */
  function forgetBotSession(): void {
    session = null;
  }

  return { botApi, botSiteUrl, forgetBotSession };
}

export const discordPostUrl = (guildId: string, threadId: string, messageId: string) => `https://discord.com/channels/${guildId}/${threadId}/${messageId}`;
