// The fake TPG bot. The bot's own contract lives in its repository. The actions the host tool sends
// follow the bot's own list of them (its src/http/actions.ts and action-docs.ts): the
// fields each requires and what it answers, where those files say. The rest follows what the client
// expects of it (bot.ts, bot-types.ts) and what the Worker's live round reads (the Worker's
// leaderboard/live-bot.ts):
// - `POST /v1/auth/discord-token { token }` swaps a Discord token the fake Discord knows for a bot
//   session `{ token, expiresIn }`;
// - everything else under `/v1/` takes that session as `Authorization: Bearer`, or a game key
//   (`tpgb_…`, what a board's live round reads with), and answers JSON;
// - every refusal is `{ error: { code, message } }`, a 429 with `Retry-After` in seconds.
// The guild's members may read its games and seasons; a game's hosts (and the guild's admins) also
// read rounds with their hidden targets, submissions and photos, make keys and run actions.

import type { BotGame, BotKeyCreated, BotKeyRow, BotMe, BotRoundPosts, BotRoundView, BotSeason, BotSubmission } from '../bot-types';
import type { MockClock, MockRandom } from './clock';
import { validateBearer } from './discord';
import { json, type MockRequest, readJson } from './http';
import type { BotWorld, MockState } from './state';

export interface BotEnv {
  state: MockState;
  clock: MockClock;
  random: MockRandom;
}

/** A matched bot route: its name for faults, and its answer. */
export interface BotRoute {
  id: string;
  run(): Response;
}

const SESSION_SECONDS = 3600;
const PAGE_SIZE = 2;

const fail = (status: number, code: string, message: string, headers?: Record<string, string>) => json(status, { error: { code, message } }, headers);
const notFound = () => fail(404, 'not_found', "I don't have that.");

/** Who's asking: a bot session's user, or a game key's game. */
type Caller = { kind: 'user'; userId: string } | { kind: 'key'; guildId: string; gameId: string; scopes: string[] };

function callerOf(env: BotEnv, request: MockRequest): Caller | null {
  const header = request.headers.get('Authorization');
  const token = header?.match(/^Bearer\s+(.+)$/i)?.[1].trim();
  if (!token) return null;
  const session = env.state.bot.sessions.get(token);
  if (session) return session.expiresAt > env.clock.now() && env.state.users.has(session.userId) ? { kind: 'user', userId: session.userId } : null;
  for (const key of env.state.bot.keys.values()) {
    if (key.key !== token) continue;
    if (key.revokedAt || Date.parse(key.expiresAt) <= env.clock.now()) return null;
    return { kind: 'key', guildId: key.guildId, gameId: key.gameId, scopes: key.scopes };
  }
  return null;
}

const isHost = (bot: BotWorld, guildId: string, gameId: string, userId: string): boolean =>
  (bot.games.get(gameId)?.hosts.includes(userId) ?? false) || (bot.guilds.get(guildId)?.admins.includes(userId) ?? false);

const hostsAny = (bot: BotWorld, guildId: string, userId: string): boolean =>
  (bot.guilds.get(guildId)?.admins.includes(userId) ?? false) || [...bot.games.values()].some((g) => g.guildId === guildId && g.hosts.includes(userId));

/** The game a season or round belongs to. */
const gameOfSeason = (bot: BotWorld, seasonId: string) => bot.games.get(bot.seasons.get(seasonId)?.gameId ?? '');
const gameOfRound = (bot: BotWorld, roundId: string) => gameOfSeason(bot, bot.rounds.get(roundId)?.seasonId ?? '');

/** The bot's routes under its base URL. */
export function matchBot(env: BotEnv, request: MockRequest, path: string): BotRoute {
  const { method } = request;
  const bot = env.state.bot;
  const route = (pattern: string, run: () => Response): BotRoute => ({ id: `bot ${method} ${pattern}`, run });

  if (path === '/v1/auth/discord-token') {
    return route('/v1/auth/discord-token', () => {
      if (method !== 'POST') return fail(405, 'method_not_allowed', 'Use POST.');
      let token: unknown;
      try {
        token = (readJson(request) as { token?: unknown } | null)?.token;
      } catch {
        return fail(400, 'bad_request', "That isn't JSON.");
      }
      const user = typeof token === 'string' ? validateBearer(env.state, token) : null;
      if (!user) return fail(401, 'unauthorized', "Discord doesn't know that sign-in.");
      const session = `mock-bot-${bot.sessions.size + 1}-${Math.floor(env.random.next() * 0xffffff).toString(36)}`;
      bot.sessions.set(session, { userId: user.discord_id, expiresAt: env.clock.now() + SESSION_SECONDS * 1000 });
      return json(200, { token: session, expiresIn: SESSION_SECONDS });
    });
  }

  const caller = callerOf(env, request);
  const signedIn = (run: (c: Caller) => Response) => () => (caller ? run(caller) : fail(401, 'unauthorized', 'That session ran out.'));

  if (path === '/v1/me' && method === 'GET') {
    return route(
      '/v1/me',
      signedIn((c) => {
        if (c.kind !== 'user') return fail(403, 'forbidden', 'A key has no person behind it.');
        const user = env.state.users.get(c.userId)!;
        const me: BotMe = {
          userId: c.userId,
          servers: [...bot.guilds]
            .filter(([id]) => user.guilds.includes(id))
            .map(([id, g]) => ({
              id,
              name: g.name,
              admin: g.admins.includes(c.userId),
              canHost: hostsAny(bot, id, c.userId),
              games: [...bot.games.values()]
                .filter((game) => game.guildId === id && isHost(bot, id, game.id, c.userId))
                .map((game) => ({ id: game.id, title: game.title })),
            })),
        };
        return json(200, me);
      }),
    );
  }

  const m = path.match(/^\/v1\/guilds\/([^/]+)(\/.*)$/);
  if (!m) return route(path, () => notFound());
  const guildId = m[1];
  const rest = m[2];

  /** In the guild: a member (for `member`), a host of `gameId` (for `host`), or the key's own game. */
  const allowed = (c: Caller, need: 'member' | 'host', gameId: string | undefined): Response | null => {
    if (!bot.guilds.has(guildId)) return notFound();
    if (c.kind === 'key') {
      if (c.guildId !== guildId || (gameId && c.gameId !== gameId)) return fail(403, 'forbidden', "That key isn't for this game.");
      if (need === 'host' && !c.scopes.includes('read:submissions')) return fail(403, 'forbidden', "That key can't read submissions.");
      return null;
    }
    if (!env.state.users.get(c.userId)?.guilds.includes(guildId)) return fail(403, 'not_member', "You're not in this server.");
    if (need === 'host' && !(gameId ? isHost(bot, guildId, gameId, c.userId) : hostsAny(bot, guildId, c.userId))) {
      return fail(403, 'not_host', "You don't host this game.");
    }
    return null;
  };

  let p: RegExpMatchArray | null;
  if ((p = rest.match(/^\/games\/([^/]+)$/)) && method === 'GET') {
    const gameId = p[1];
    return route(
      '/v1/guilds/:guild/games/:game',
      signedIn((c) => {
        const refused = allowed(c, 'member', gameId);
        if (refused) return refused;
        const game = bot.games.get(gameId);
        if (!game || game.guildId !== guildId) return notFound();
        const view: BotGame = {
          id: game.id,
          title: game.title,
          status: game.status,
          seasons: [...bot.seasons.values()]
            .filter((s) => s.gameId === game.id)
            .map((s) => ({ id: s.id, number: s.number, title: s.title, status: s.status, thread_id: s.thread_id, ended_at: s.ended_at })),
        };
        return json(200, view);
      }),
    );
  }
  if ((p = rest.match(/^\/seasons\/([^/]+)$/)) && method === 'GET') {
    const seasonId = p[1];
    return route(
      '/v1/guilds/:guild/seasons/:season',
      signedIn((c) => {
        const game = gameOfSeason(bot, seasonId);
        const refused = allowed(c, 'member', game?.id);
        if (refused) return refused;
        const season = bot.seasons.get(seasonId);
        if (!season || game?.guildId !== guildId) return notFound();
        const view: BotSeason = {
          id: season.id,
          number: season.number,
          status: season.status,
          ended_at: season.ended_at,
          rounds: [...bot.rounds.values()]
            .filter((r) => r.seasonId === season.id)
            .map((r) => ({ id: r.id, ordinal: r.ordinal, title: r.title, status: r.status, closes_at: r.closes_at })),
        };
        return json(200, view);
      }),
    );
  }
  if ((p = rest.match(/^\/rounds\/([^/]+)$/)) && method === 'GET') {
    const roundId = p[1];
    return route(
      '/v1/guilds/:guild/rounds/:round',
      signedIn((c) => {
        const game = gameOfRound(bot, roundId);
        const refused = allowed(c, 'host', game?.id);
        if (refused) return refused;
        const round = bot.rounds.get(roundId);
        if (!round || game?.guildId !== guildId) return notFound();
        const view: BotRoundView = {
          id: round.id,
          ordinal: round.ordinal,
          title: round.title,
          status: round.status,
          opens_at: round.opens_at,
          closes_at: round.closes_at,
          targets: structuredClone(round.targets),
        };
        return json(200, view);
      }),
    );
  }
  if ((p = rest.match(/^\/rounds\/([^/]+)\/submissions$/)) && method === 'GET') {
    const roundId = p[1];
    return route(
      '/v1/guilds/:guild/rounds/:round/submissions',
      signedIn((c) => {
        const game = gameOfRound(bot, roundId);
        const refused = allowed(c, 'host', game?.id);
        if (refused) return refused;
        if (!bot.rounds.has(roundId) || game?.guildId !== guildId) return notFound();
        const all: BotSubmission[] = bot.submissions.get(roundId) ?? [];
        const cursor = request.url.searchParams.get('cursor');
        const from = cursor ? Number(cursor.replace(/^c/, '')) : 0;
        if (!Number.isInteger(from) || from < 0) return fail(400, 'bad_cursor', "That cursor isn't one of mine.");
        const page = all.slice(from, from + PAGE_SIZE);
        const next = from + PAGE_SIZE < all.length ? `c${from + PAGE_SIZE}` : null;
        return json(200, { submissions: structuredClone(page), nextCursor: next });
      }),
    );
  }
  if ((p = rest.match(/^\/photos\/([^/]+)$/)) && method === 'GET') {
    const photoId = p[1];
    return route(
      '/v1/guilds/:guild/photos/:photo',
      signedIn((c) => {
        const refused = allowed(c, 'host', undefined);
        if (refused) return refused;
        const photo = bot.photos.get(photoId);
        if (!photo || photo.guildId !== guildId) return fail(404, 'gone', 'That photo is no longer kept.');
        const size = request.url.searchParams.get('v') === 'full' ? 640 : 160;
        return new Response(photoSvg(photo.label, size), { status: 200, headers: { 'Content-Type': 'image/svg+xml' } });
      }),
    );
  }
  if ((p = rest.match(/^\/games\/([^/]+)\/events$/)) && method === 'GET') {
    const gameId = p[1];
    // The game's event feed, as the Worker's live read pages it (live-bot.ts): the events
    // after `after`, at most `limit` (100 by default), and the cursor that reaches the last one.
    return route(
      '/v1/guilds/:guild/games/:game/events',
      signedIn((c) => {
        const refused = allowed(c, 'host', gameId);
        if (refused) return refused;
        const game = bot.games.get(gameId);
        if (!game || game.guildId !== guildId) return notFound();
        const all = bot.events.get(gameId) ?? [];
        const q = request.url.searchParams;
        const limit = q.has('limit') ? Number(q.get('limit')) : 100;
        if (!Number.isInteger(limit) || limit < 1 || limit > 100) return fail(400, 'bad_limit', 'A limit is 1 to 100.');
        const after = q.get('after');
        const from = after === null ? 0 : all.findIndex((e) => e.id === after) + 1;
        if (after !== null && from === 0) return fail(400, 'bad_cursor', "That cursor isn't one of mine.");
        const events = all.slice(from, from + limit);
        return json(200, { events: structuredClone(events), cursor: events.length ? events[events.length - 1].id : after });
      }),
    );
  }
  if ((p = rest.match(/^\/games\/([^/]+)\/round-posts$/)) && method === 'GET') {
    const gameId = p[1];
    return route(
      '/v1/guilds/:guild/games/:game/round-posts',
      signedIn((c) => {
        const refused = allowed(c, 'host', gameId);
        if (refused) return refused;
        const game = bot.games.get(gameId);
        if (!game || game.guildId !== guildId) return notFound();
        const q = request.url.searchParams;
        const title = q.get('title') || 'This round';
        const lasts = Number(q.get('lastsMs'));
        const hours = Number.isFinite(lasts) && lasts > 0 ? Math.round(lasts / 3_600_000) : null;
        const posts: BotRoundPosts = {
          start: { on: game.posts.start, text: `${title} is open! Post your coordinates in this thread.${hours ? ` It closes in ${hours} h.` : ''}` },
          end: { on: game.posts.end, text: `${title} is closed. Results soon.` },
        };
        return json(200, posts);
      }),
    );
  }
  if ((p = rest.match(/^\/games\/([^/]+)\/keys$/))) {
    const gameId = p[1];
    if (method === 'POST') {
      return route(
        '/v1/guilds/:guild/games/:game/keys',
        signedIn((c) => {
          const refused = c.kind === 'key' ? fail(403, 'forbidden', 'A key can’t make keys.') : allowed(c, 'host', gameId);
          if (refused) return refused;
          if (!bot.games.has(gameId)) return notFound();
          let ask: { scopes?: unknown; days?: unknown };
          try {
            ask = (readJson(request) ?? {}) as typeof ask;
          } catch {
            return fail(400, 'bad_request', "That isn't JSON.");
          }
          const scopes = Array.isArray(ask.scopes) && ask.scopes.every((s) => typeof s === 'string') ? (ask.scopes as string[]) : null;
          const days = typeof ask.days === 'number' && ask.days >= 1 && ask.days <= 365 ? Math.floor(ask.days) : null;
          if (!scopes || scopes.length === 0 || !days) return fail(400, 'bad_request', 'A key needs its scopes and 1 to 365 days.');
          const n = bot.keys.size + 1;
          const secret = Array.from({ length: 24 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(env.random.next() * 36)]).join('');
          const key = `tpgb_${secret}`;
          const created: BotKeyCreated = {
            id: `key-${n}`,
            key,
            prefix: key.slice(0, 9),
            scopes,
            expiresAt: new Date(env.clock.now() + days * 86_400_000).toISOString(),
          };
          bot.keys.set(created.id, { id: created.id, key, prefix: created.prefix, guildId, gameId, scopes, expiresAt: created.expiresAt, revokedAt: null });
          return json(200, created);
        }),
      );
    }
    if (method === 'GET') {
      return route(
        '/v1/guilds/:guild/games/:game/keys',
        signedIn((c) => {
          const refused = allowed(c, 'host', gameId);
          if (refused) return refused;
          const keys: BotKeyRow[] = [...bot.keys.values()]
            .filter((k) => k.gameId === gameId && k.guildId === guildId)
            .map((k) => ({ id: k.id, expires_at: k.expiresAt, revoked_at: k.revokedAt }));
          return json(200, { keys });
        }),
      );
    }
  }
  if ((p = rest.match(/^\/keys\/([^/]+)\/revoke$/)) && method === 'POST') {
    const keyId = p[1];
    return route(
      '/v1/guilds/:guild/keys/:key/revoke',
      signedIn((c) => {
        const key = bot.keys.get(keyId);
        const refused = c.kind === 'key' ? fail(403, 'forbidden', 'A key can’t revoke keys.') : allowed(c, 'host', key?.gameId);
        if (refused) return refused;
        if (!key || key.guildId !== guildId) return notFound();
        if (!key.revokedAt) key.revokedAt = new Date(env.clock.now()).toISOString();
        return json(200, { ok: true });
      }),
    );
  }
  if ((p = rest.match(/^\/actions\/([^/]+)$/)) && method === 'POST') {
    const name = p[1];
    return route(
      '/v1/guilds/:guild/actions/:name',
      signedIn((c) => {
        const refused =
          c.kind === 'key' && !c.scopes.includes('act')
            ? fail(403, 'forbidden', "That key can't act.")
            : c.kind === 'user'
              ? allowed(c, 'host', undefined)
              : null;
        if (refused) return refused;
        const idempotency = request.headers.get('Idempotency-Key');
        if (!idempotency) return fail(400, 'idempotency_key_required', 'Every action needs an Idempotency-Key.');
        const before = bot.actions.get(idempotency);
        if (before) return before.name === name ? json(200, before.answer) : fail(409, 'idempotency_key_reused', 'That key was used for another action.');
        let body: unknown;
        try {
          body = readJson(request);
        } catch {
          return fail(400, 'bad_request', "That isn't JSON.");
        }
        const answer = runAction(env, guildId, name, (body ?? {}) as Record<string, unknown>, c);
        if (answer instanceof Response) return answer;
        bot.actions.set(idempotency, { name, guildId, body, answer });
        return json(200, answer);
      }),
    );
  }
  return route(rest, () => notFound());
}

/**
 * A host's decisions on a post (the host tool's Review): the status each leaves (and whether the player
 * is told a reason), or a held edit settled.
 */
const REVIEW_ACTIONS: Record<string, { status?: BotSubmission['status']; reason?: true; settles?: true }> = {
  'submission.verify': { status: 'verified' },
  'submission.reject': { status: 'rejected', reason: true },
  'submission.ignore': { status: 'ignored' },
  'submission.reopen': { status: 'seen' },
  'submission.request_edit': { status: 'needs_edit', reason: true },
  'submission.accept_edit': { settles: true },
  'submission.dismiss_edit': { settles: true },
};

const invalid = (message: string) => fail(400, 'invalid', message);

/** The actions the fake knows. Each changes the fake's world as its name says, and answers as the client reads it. */
function runAction(env: BotEnv, guildId: string, name: string, body: Record<string, unknown>, caller: Caller): unknown | Response {
  const bot = env.state.bot;
  const version = bot.actions.size + 1;
  // Without a round, as the host tool's bot store sends them: open a new round in the game's
  // running season with the title, targets and length sent, or close the game's open one. The
  // answers are what the store reads: the new round's id and whether a start post went up, and
  // whether a closing post did (the host's words, or the game's own when it has them on).
  if ((name === 'round.open' || name === 'round.close') && body.roundId === undefined) {
    const game = bot.games.get(String(body.gameId ?? ''));
    if (!game || game.guildId !== guildId) return notFound();
    const season = [...bot.seasons.values()].filter((s) => s.gameId === game.id && s.status === 'active').at(-1);
    if (!season) return fail(409, 'no_season', 'That game has no season running.');
    const inSeason = [...bot.rounds.values()].filter((r) => r.seasonId === season.id);
    const open = inSeason.find((r) => r.status === 'open');
    const now = new Date(env.clock.now()).toISOString();
    if (name === 'round.close') {
      if (!open) return fail(409, 'no_open_round', "There's no round open in that game.");
      open.status = 'closed';
      open.closes_at = now;
      return { outcome: typeof body.text === 'string' || game.posts.end ? 'posted' : 'none' };
    }
    if (open) return fail(409, 'round_open', `${open.title} is still open. End it first.`);
    const id = `round-${bot.rounds.size + 1}`;
    const ordinal = inSeason.length + 1;
    const title = typeof body.title === 'string' ? body.title : `Round ${ordinal}`;
    const lastsMs = typeof body.lastsMs === 'number' ? body.lastsMs : null;
    const sent = (Array.isArray(body.targets) ? body.targets : []) as { type?: string; at?: unknown; path?: unknown; ext?: unknown }[];
    const targets = sent.map((t, position) => ({
      id: `${id}-target-${position + 1}`,
      position,
      geometry: t.type === 'line' ? { type: 'line', path: t.path } : { type: 'point', at: t.at },
      visibility: 'public',
      ...(t.ext ? { ext: t.ext } : {}),
    }));
    bot.rounds.set(id, {
      id,
      seasonId: season.id,
      ordinal,
      title,
      status: 'open',
      opens_at: now,
      closes_at: lastsMs ? new Date(env.clock.now() + lastsMs).toISOString() : null,
      targets,
    });
    bot.submissions.set(id, []);
    return { roundId: id, title, posted: typeof body.text === 'string' || (game.posts.start && body.quiet !== true) ? 'ok' : 'off' };
  }
  if (name === 'round.open' || name === 'round.close') {
    const round = bot.rounds.get(String(body.roundId ?? ''));
    if (!round || gameOfRound(bot, round.id)?.guildId !== guildId) return notFound();
    round.status = name === 'round.open' ? 'open' : 'closed';
    if (name === 'round.open') round.opens_at = new Date(env.clock.now()).toISOString();
    return name === 'round.open' ? { roundId: round.id, title: round.title, posted: 'ok' } : { version };
  }
  if (name === 'season.create') {
    const game = bot.games.get(String(body.gameId ?? ''));
    if (!game || game.guildId !== guildId) return notFound();
    const number = [...bot.seasons.values()].filter((s) => s.gameId === game.id).length + 1;
    const id = `season-${bot.seasons.size + 1}`;
    bot.seasons.set(id, { id, gameId: game.id, number, title: null, status: 'active', thread_id: `thread-${id}`, ended_at: null });
    return { ok: true, seasonId: id, number, gameTitle: game.title };
  }
  if (name === 'submission.review') return { version };
  // A host's decision on a post, as the host tool's Review sends them: the post as the body
  // names it, at the version the host saw (required, as the bot requires it); its status (and the reason
  // the player is told, 3 to 200 characters; a verified post needs a coordinate), a held edit accepted
  // (the player's edit applied) or dismissed, or its coordinate moved. Each moves the post to its next
  // version, as a sync reads it back.
  const decided = REVIEW_ACTIONS[name];
  if (decided || name === 'entry.correct') {
    const found = [...bot.submissions.entries()]
      .flatMap(([roundId, posts]) => posts.map((post, at) => ({ roundId, post, at })))
      .find((p) => p.post.id === body.submissionId);
    if (!found || gameOfRound(bot, found.roundId)?.guildId !== guildId) return notFound();
    if (typeof body.expected_version !== 'number') return invalid('expected_version is required: the version of the post you looked at.');
    if (body.expected_version !== found.post.version) return fail(409, 'stale', 'That post has changed since you looked. Have another look.');
    const reason = typeof body.reason === 'string' ? body.reason : null;
    if (decided?.reason && (!reason || reason.trim().length < 3 || reason.trim().length > 200)) return invalid('A reason is 3 to 200 characters.');
    if (name === 'submission.verify' && !found.post.entries.some((e) => e.effective.lat !== null && e.effective.lon !== null))
      return invalid('It needs a coordinate.');
    const post = { ...found.post, version: found.post.version + 1 };
    if (decided?.status) Object.assign(post, { status: decided.status, reason });
    if (decided?.settles) {
      const edit = bot.heldEdits.get(post.id);
      if (edit && name === 'submission.accept_edit') Object.assign(post, { text: edit.text, entries: structuredClone(edit.entries) });
      bot.heldEdits.delete(post.id);
      post.heldEdit = false;
    }
    if (name === 'entry.correct') {
      const number = typeof body.entryNumber === 'number' ? body.entryNumber : null;
      const index = number === null ? 0 : number - 1; // the host tool numbers a post's entries from 1, in the order the bot lists them
      const lat = Number(body.lat);
      const lon = Number(body.lon);
      const entry = post.entries[index];
      post.entries = entry
        ? post.entries.map((e, i) => (i === index ? { ...e, corrected: { lat, lon }, effective: { ...e.effective, lat, lon } } : e))
        : [
            {
              id: `${post.id}-entry-1`,
              position: 0,
              corrected: { lat, lon },
              effective: { lat, lon, player: null },
              observedName: null,
              viaMention: false,
              sourceLine: `${lat}, ${lon}`,
            },
          ];
    }
    bot.submissions.get(found.roundId)?.splice(found.at, 1, post);
    return { version: post.version };
  }
  // What the host tool's Communications page and Round bar send through the bot: a message in
  // the game's thread (`{ posted }`), a reminder pinging the people named while a round is open, its words
  // optional (`{ pinged, pingedRole, posted }`), a closed round's results, once a round (`{ posted }`), and
  // a fix to the bot's own start, end or results post about a round, the latest round's when none is
  // named (`{}`). The fake keeps no thread: whatever it's asked to post goes out at once ('ok').
  if (name === 'round.announce' || name === 'round.remind' || name === 'round.edit_post' || name === 'round.post_results') {
    if (name === 'round.edit_post' && !['start', 'end', 'results'].includes(String(body.kind))) return invalid('kind has to be start, end or results.');
    const game = bot.games.get(String(body.gameId ?? ''));
    if (!game || game.guildId !== guildId) return notFound();
    if (name !== 'round.remind' && (typeof body.text !== 'string' || !body.text.trim())) return invalid("There's nothing to post.");
    if (name === 'round.announce') return { posted: 'ok' };
    const season = [...bot.seasons.values()].filter((s) => s.gameId === game.id && s.status === 'active').at(-1);
    const inSeason = season ? [...bot.rounds.values()].filter((r) => r.seasonId === season.id) : [];
    if (name === 'round.remind') {
      if (!inSeason.some((r) => r.status === 'open')) return fail(409, 'no_open_round', "There's no round open in that game.");
      return { pinged: Array.isArray(body.userIds) ? body.userIds.length : 0, pingedRole: body.pingRole === true, posted: 'ok' };
    }
    if (name === 'round.post_results') {
      if (typeof body.roundId !== 'string') return invalid('Say which round: roundId.');
      const round = bot.rounds.get(body.roundId);
      if (!round || gameOfRound(bot, round.id)?.id !== game.id) return notFound();
      if (round.status !== 'closed') return fail(409, 'round_not_closed', `${round.title} hasn't closed yet.`);
      if (round.resultsPosted) return fail(409, 'results_posted', `${round.title}'s results are up already.`);
      round.resultsPosted = true;
      return { posted: 'ok' };
    }
    const round = body.roundId === undefined ? inSeason.at(-1) : bot.rounds.get(String(body.roundId));
    if (!round || gameOfRound(bot, round.id)?.id !== game.id) return notFound();
    return {};
  }
  // A game started in a thread, its season 1 there and the person asking its host (`game.create`), and
  // a game renamed by one of its hosts (`game.rename`), as the host tool's bot card sends them.
  // People only. A title is 1 to 100 characters. The bot's answer to a rename isn't in the files read:
  // the fake answers the game and its new title, what the bot store reads.
  if (name === 'game.create' || name === 'game.rename') {
    if (caller.kind !== 'user') return fail(403, 'forbidden', 'That takes a person, not a key.');
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    if (!title || title.length > 100) return invalid('A title is 1 to 100 characters.');
    if (name === 'game.rename') {
      const game = bot.games.get(String(body.gameId ?? ''));
      if (!game || game.guildId !== guildId) return notFound();
      if (!isHost(bot, guildId, game.id, caller.userId)) return fail(403, 'not_host', "You don't host this game.");
      game.title = title;
      return { gameId: game.id, title };
    }
    // The thread as its link (Copy Link in Discord) or its id: the id is the link's last part.
    const threadId = typeof body.thread === 'string' ? body.thread.trim().split('/').filter(Boolean).at(-1) : undefined;
    if (!threadId) return invalid("That isn't a thread.");
    if ([...bot.seasons.values()].some((s) => s.thread_id === threadId)) return fail(409, 'thread_taken', 'That thread already has a game.');
    const gameId = `game-${bot.games.size + 1}`;
    const seasonId = `season-${bot.seasons.size + 1}`;
    bot.games.set(gameId, { id: gameId, guildId, title, status: 'active', hosts: [caller.userId], posts: { start: true, end: false } });
    bot.seasons.set(seasonId, { id: seasonId, gameId, number: 1, title: null, status: 'active', thread_id: threadId, ended_at: null });
    return { gameId, title, seasonId, seasonNumber: 1, threadId };
  }
  return fail(404, 'unknown_action', "I don't know that action.");
}

/** A placeholder photo: a grey square with its label. */
function photoSvg(label: string, size: number): string {
  const safe = label.replace(/[<>&"]/g, '');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 160 160"><rect width="160" height="160" fill="#334155"/><text x="80" y="86" font-family="sans-serif" font-size="14" fill="#e2e8f0" text-anchor="middle">${safe}</text></svg>`;
}
