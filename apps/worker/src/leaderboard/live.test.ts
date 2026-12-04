import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { livePlayerId, type LiveFeed, type LiveFeedSetup } from '@tpg-kit/board/live-feed';
import { route } from '../router';
import type { Env } from '../types';
import { handleDeleteLeaderboard } from './delete';
import { handleDeleteLive, handleGetLive, handlePutLive } from './live';
import { readLiveRound, toLivePosts, toLiveTargets, type BotRead } from './live-bot';
import { _resetLiveRefreshes } from './live-cache';
import { handleRenameLeaderboard } from './rename';
import type { LeaderboardMeta } from './types';

// The round in play: only members of the game's Discord server get it, the bot
// key stays sealed, and nothing leaves but the fields the contract lists.

const CG = 'guild-a';
const DGG = 'guild-b';
const GAME = '01JGAME0000000000000000AAA';
const SEASON = '01JSEASON000000000000000AA';
const ROUND = '01JROUND0000000000000000AA';
const PINNED_ROUND = '01JROUNDOLD00000000000000A';
const KEY = 'tpgb_thisIsTheBotKeyAndItMustNeverLeave0123456';
const SALT = 'c2FsdC1mb3ItdGhlLWJvYXJkLTEyMzQ1Ng';
const SECRET = 'a-long-random-secret-for-the-tests';
const T0 = Date.UTC(2026, 10, 8, 12, 0, 0);
const POSTED = '2026-11-08T10:00:00.000Z';
const CLOSES = '2026-11-08T18:00:00.000Z';

const PLAYER_A_ID = '100000000000000001';
const PLAYER_B_ID = '100000000000000002';
const playerA = { id: 'player-row-a', discordUserId: PLAYER_A_ID, username: 'player_a_username', globalName: 'Player A Global', nick: 'Player A Nick' };
const playerB = { id: 'player-row-b', discordUserId: PLAYER_B_ID, username: 'player_b_username', globalName: 'Player B Global', nick: null };

/** token → user; token → TPG guild ids (or why we can't tell). */
const users: Record<string, { discord_id: string; username: string; global_name: null; avatar: null }> = {};
const guildAnswers: Record<string, ReadonlySet<string> | 'no-scope' | 'unavailable'> = {};

vi.mock('../lib/auth', () => ({
  extractBearer: (request: Request) => request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '') ?? null,
  validateBearer: async (token: string | null) => (token ? (users[token] ?? null) : null),
}));
vi.mock('../lib/guilds', () => ({
  tpgGuildIds: async (token: string) => guildAnswers[token] ?? new Set(),
  knownGuildIds: async (token: string | null) => {
    const a = token ? guildAnswers[token] : undefined;
    return a && typeof a !== 'string' ? a : null;
  },
}));
// The known TPG servers are synthetic ids under the labels the cases name, as in scope.test.ts
// (D24: no real guild id in a test).
vi.mock('cellery/servers', () => ({
  TPG_SERVERS: [
    { id: 'guild-a', label: 'CG', name: 'Server A', aliases: [] },
    { id: 'guild-b', label: 'DGG', name: 'Server B', aliases: [] },
  ],
}));

function user(token: string, id: string, guilds: ReadonlySet<string> | 'no-scope' | 'unavailable') {
  users[token] = { discord_id: id, username: id, global_name: null, avatar: null };
  guildAnswers[token] = guilds;
}

function request(token?: string, init: RequestInit = {}): Request {
  const headers = token ? { Authorization: `Bearer ${token}` } : undefined;
  return new Request('https://api.test/x', { ...init, headers });
}

function meta(slug: string, extra: Partial<LeaderboardMeta> = {}): LeaderboardMeta {
  return {
    schema_version: 1,
    slug,
    discord_id: 'owner',
    display_name: 'Owner',
    title: slug,
    status: 'live',
    round_count: 1,
    competitor_count: 1,
    created_ms: Date.UTC(2026, 9, 20),
    last_updated_ms: 1,
    visibility: 'public',
    ...extra,
  };
}

/** A tiny in-memory R2 bucket. */
function bucket(objects: Record<string, unknown>) {
  const store = new Map(Object.entries(objects).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  return {
    store,
    async get(key: string) {
      const v = store.get(key);
      if (v === undefined) return null;
      return { body: v, json: async () => JSON.parse(v), text: async () => v };
    },
    async list({ prefix }: { prefix: string }) {
      return { objects: [...store.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false };
    },
    async put(key: string, value: string) {
      store.set(key, value);
    },
    async delete(key: string) {
      store.delete(key);
    },
  };
}

const BOARD = 'cg-board';
const LIVE_OBJECT = `leaderboards/${BOARD}.live.json`;
const META_OBJECT = `leaderboards/${BOARD}.meta.json`;

function env(objects: Record<string, unknown> = {}, extra: Partial<Env> = {}): Env {
  return {
    CSV_BUCKET: bucket({
      [META_OBJECT]: meta(BOARD, { server: 'CG' }),
      [`leaderboards/${BOARD}.json`]: { title: 'CG board' },
      ...objects,
    }) as unknown as R2Bucket,
    ADMIN_DISCORD_IDS: 'admin',
    LIVE_KEY_SECRET: SECRET,
    BOT_API: 'https://bot.test/',
    ...extra,
  };
}

const stored = (e: Env) => (e.CSV_BUCKET as unknown as ReturnType<typeof bucket>).store;

const setup = (over: Partial<Record<keyof LiveFeedSetup, unknown>> = {}) => ({
  guildId: CG,
  gameId: GAME,
  seasonId: SEASON,
  key: KEY,
  salt: SALT,
  ...over,
});

const putRequest = (token: string | undefined, body: unknown) =>
  request(token, { method: 'PUT', body: typeof body === 'string' ? body : JSON.stringify(body) });

async function configured(objects: Record<string, unknown> = {}, extra: Partial<Env> = {}): Promise<Env> {
  const e = env(objects, extra);
  const res = await handlePutLive(putRequest('owner', setup()), e, BOARD);
  expect(res.status).toBe(204);
  return e;
}

// ─── The bot and the colo's cache, in memory ─────────────────

function entry(id: string, over: Record<string, unknown> = {}) {
  return {
    id,
    position: 1,
    raw: { lat: 1, lon: 2, player: playerA },
    corrected: null,
    effective: { lat: 10.5, lon: 20.25, player: playerA },
    observedName: 'player-a-observed',
    viaMention: false,
    sourceLine: 'canary-source-line',
    sourceKind: 'canary-source-kind',
    photoId: 'canary-entry-photo-id',
    ...over,
  };
}

function submission(over: Record<string, unknown> = {}) {
  return {
    id: 'canary-submission-id',
    history: 'canary-history',
    print: 'canary-print',
    messageId: 'canary-message-id',
    source: 'canary-source',
    author: playerA,
    postedAt: POSTED,
    timing: 'on_time',
    isForward: false,
    status: 'seen',
    reason: 'canary-reason',
    statusBy: 'canary-status-by',
    statusAt: POSTED,
    priorStatus: 'canary-prior-status',
    editedAfterReview: false,
    heldEdit: false,
    heldText: 'canary-held-text',
    flood: false,
    version: 1,
    text: 'canary-post-text',
    entries: [entry('entry-1')],
    photos: [{ id: 'canary-photo-id', width: 1, height: 1, isSpoiler: false, state: 'canary-state' }],
    ...over,
  };
}

const CANARIES = [PLAYER_A_ID, 'player_a_username', 'Player A Global', 'player-a-observed', 'player-row-a', 'canary-'];

interface FakeBot {
  season: unknown;
  round: unknown;
  pages: { submissions: unknown[]; nextCursor: string | null }[];
  events: { id: string; action: string }[];
}

let bot: FakeBot;
/** Paths after /v1/guilds/<g>, in the order they were asked. */
let botCalls: string[];
let botAuth: (string | undefined)[];
let botFailure: ((path: string) => Response | null) | null;

function freshBot(): FakeBot {
  return {
    season: {
      id: SEASON,
      game_id: GAME,
      thread_id: 'canary-thread-id',
      rounds: [
        { id: PINNED_ROUND, ordinal: 1, title: 'Old', status: 'closed' },
        { id: ROUND, ordinal: 2, title: 'Current', status: 'open' },
        { id: 'scheduled-round', ordinal: 3, title: 'Later', status: 'scheduled' },
      ],
    },
    round: {
      id: ROUND,
      season_id: 'canary-season-row',
      game_id: 'canary-game-row',
      ordinal: 2,
      title: 'Round 2',
      sub_season: 'canary-sub-season',
      status: 'open',
      opens_at: POSTED,
      closes_at: CLOSES,
      opened_at: POSTED,
      closed_at: null,
      counts: { 'canary-count': 1 },
      targets: [
        { id: 'canary-target-1', position: 0, geometry: { type: 'point', at: { lat: 1, lon: 2 }, note: 'canary-geometry' }, ext: null, visibility: 'public' },
        {
          id: 'canary-target-2',
          position: 1,
          geometry: { type: 'point', at: { lat: 3, lon: 4 } },
          ext: { shape: 'circle', radiusKm: 5, note: 'canary-ext' },
          visibility: 'public',
        },
        {
          id: 'canary-target-3',
          position: 2,
          geometry: {
            type: 'line',
            path: [
              { lat: 5, lon: 6 },
              { lat: 7, lon: 8 },
            ],
          },
          ext: null,
          visibility: 'public',
        },
        { id: 'canary-target-4', position: 3, geometry: { type: 'point', at: { lat: 77, lon: 88 } }, ext: null, visibility: 'hidden' },
        {
          id: 'canary-target-5',
          position: 4,
          geometry: {
            type: 'area',
            area: [
              { lat: 9, lon: 9 },
              { lat: 9, lon: 10 },
              { lat: 10, lon: 10 },
            ],
          },
          ext: null,
          visibility: 'public',
        },
        { id: 'canary-target-6', position: 5, geometry: { type: 'point', at: { lat: 66, lon: 55 } }, ext: null },
      ],
    },
    pages: [{ submissions: [submission()], nextCursor: null }],
    events: [
      { id: 'ev-1', action: 'round.open' },
      { id: 'ev-2', action: 'submission.capture' },
    ],
  };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });

async function botAnswer(input: string, init?: RequestInit): Promise<Response> {
  const url = new URL(input);
  const prefix = `/v1/guilds/${CG}`;
  const path = `${url.pathname.slice(prefix.length)}${url.search}`;
  botCalls.push(path);
  botAuth.push((init?.headers as Record<string, string> | undefined)?.Authorization);

  const failure = botFailure?.(path);
  if (failure) return failure;

  if (!url.href.startsWith(`https://bot.test${prefix}/`)) return json({}, 404);
  const route = url.pathname.slice(prefix.length);
  if (route === `/games/${GAME}/events`) {
    const after = url.searchParams.get('after');
    const limit = Number(url.searchParams.get('limit')) || 100;
    const events = bot.events.filter((e) => !after || e.id > after).slice(0, limit);
    return json({ events, cursor: events.at(-1)?.id ?? after ?? null });
  }
  if (route === `/seasons/${SEASON}`) return json(bot.season);
  if (route === `/rounds/${ROUND}`) return json(bot.round);
  if (route === `/rounds/${ROUND}/submissions`) {
    const cursor = url.searchParams.get('cursor');
    return json(bot.pages[cursor ? Number(cursor) : 0]);
  }
  return json({}, 404);
}

const fetchMock = vi.fn(botAnswer);

function fakeCache() {
  const store = new Map<string, { body: string; expires: number }>();
  return {
    store,
    match: vi.fn(async (key: string) => {
      const hit = store.get(key);
      return hit && hit.expires > Date.now() ? new Response(hit.body) : undefined;
    }),
    put: vi.fn(async (key: string, res: Response) => {
      const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get('Cache-Control') ?? '')?.[1] ?? 0);
      store.set(key, { body: await res.text(), expires: Date.now() + maxAge * 1000 });
    }),
  };
}

let cache: ReturnType<typeof fakeCache>;

const advance = (ms: number) => vi.setSystemTime(Date.now() + ms);

async function get(e: Env, token?: string, slug = BOARD) {
  const res = await handleGetLive(e, slug, request(token));
  return { status: res.status, cacheControl: res.headers.get('Cache-Control'), text: await res.text() };
}

async function feed(e: Env, token = 'cg-member'): Promise<LiveFeed> {
  const out = await get(e, token);
  expect(out.status).toBe(200);
  return JSON.parse(out.text) as LiveFeed;
}

async function code(e: Env, token?: string) {
  const out = await get(e, token);
  if (out.status === 200) return 'ok';
  try {
    return `${out.status} ${(JSON.parse(out.text) as { code: string }).code}`;
  } catch {
    return String(out.status);
  }
}

beforeEach(() => {
  for (const k of Object.keys(users)) delete users[k];
  for (const k of Object.keys(guildAnswers)) delete guildAnswers[k];
  user('cg-member', 'm1', new Set([CG]));
  user('dgg-member', 'm2', new Set([DGG]));
  user('nowhere', 'm3', new Set());
  user('owner', 'owner', new Set());
  user('owner-in-cg', 'owner', new Set([CG]));
  user('owner-legacy', 'owner', 'no-scope');
  user('owner-flaky', 'owner', 'unavailable');
  user('admin', 'admin', new Set());
  user('legacy', 'm4', 'no-scope');
  user('flaky', 'm5', 'unavailable');

  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(T0);
  bot = freshBot();
  botCalls = [];
  botAuth = [];
  botFailure = null;
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
  cache = fakeCache();
  vi.stubGlobal('caches', { default: cache });
  _resetLiveRefreshes();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ─── Who gets it ─────────────────────────────────────────────

describe('GET /leaderboards/:slug/live: the access rule', () => {
  it("serves a member of the game's server", async () => {
    const e = await configured();
    expect(await code(e, 'cg-member')).toBe('ok');
  });

  it("goes by the board's own visibility first: a private board 404s for a member", async () => {
    const e = await configured({ [META_OBJECT]: meta(BOARD, { server: 'CG', visibility: 'private' }) });
    expect(await code(e, 'cg-member')).toBe('404');
    expect(await code(e)).toBe('404');
  });

  it("goes by the board's server scope next, and refuses in the usual words", async () => {
    const e = await configured();
    expect(await code(e)).toBe('401 sign_in');
    expect(await code(e, 'dgg-member')).toBe('403 not_member');
    expect(await code(e, 'nowhere')).toBe('403 not_member');
    expect(await code(e, 'legacy')).toBe('403 reconnect');
    expect(await code(e, 'flaky')).toBe('503 unavailable');
  });

  it('404s a board with no live setup, for a member too', async () => {
    expect(await code(env(), 'cg-member')).toBe('404');
  });

  it('404s a board that does not exist, and a slug that is not one', async () => {
    expect((await get(env(), 'cg-member', 'no-such-board')).status).toBe(404);
    expect((await get(env(), 'cg-member', 'a.b')).status).toBe(404);
  });

  it('refuses a board with no server, even though the board is public to anyone', async () => {
    const e = await configured();
    stored(e).set(META_OBJECT, JSON.stringify(meta(BOARD)));
    expect(await code(e)).toBe('403 not_member');
    expect(await code(e, 'cg-member')).toBe('403 not_member');
    expect(await code(e, 'owner')).toBe('403 not_member');
    expect(await code(e, 'admin')).toBe('403 not_member');
  });

  it('refuses a board since published to another server', async () => {
    const e = await configured();
    stored(e).set(META_OBJECT, JSON.stringify(meta(BOARD, { server: 'DGG' })));
    expect(await code(e, 'dgg-member')).toBe('403 not_member');
    expect(await code(e, 'owner-in-cg')).toBe('403 not_member');
  });

  it('refuses a board on a server the registry does not know', async () => {
    const e = await configured();
    stored(e).set(META_OBJECT, JSON.stringify(meta(BOARD, { server: 'Some Other Discord' })));
    expect(await code(e, 'owner')).toBe('403 not_member');
    expect(await code(e, 'admin')).toBe('403 not_member');
  });

  it("refuses an owner or a moderator who isn't a member: no bypass", async () => {
    const e = await configured();
    expect(await code(e, 'owner')).toBe('403 not_member');
    expect(await code(e, 'admin')).toBe('403 not_member');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('serves an owner who is a member', async () => {
    const e = await configured();
    expect(await code(e, 'owner-in-cg')).toBe('ok');
  });

  it('asks an owner to reconnect, or to try again, when their membership cannot be checked', async () => {
    const e = await configured();
    expect(await code(e, 'owner-legacy')).toBe('403 reconnect');
    expect(await code(e, 'owner-flaky')).toBe('503 unavailable');
  });

  it('touches neither the cache nor the bot until the caller has passed', async () => {
    const e = await configured();
    await feed(e);
    cache.match.mockClear();
    fetchMock.mockClear();
    advance(120_000);
    for (const token of [undefined, 'dgg-member', 'owner', 'admin', 'legacy', 'flaky']) await get(e, token);
    expect(cache.match).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('answers no-store every time, refusals and 404s included', async () => {
    const e = await configured();
    for (const out of [await get(e, 'cg-member'), await get(e, 'dgg-member'), await get(e), await get(env(), 'cg-member')]) {
      expect(out.cacheControl).toContain('no-store');
    }
  });
});

// ─── Turning it on and off ───────────────────────────────────

describe('PUT /leaderboards/:slug/live', () => {
  it('stores the setup for the owner and answers with nothing', async () => {
    const e = env();
    const res = await handlePutLive(putRequest('owner', setup()), e, BOARD);
    expect(res.status).toBe(204);
    expect(await res.text()).toBe('');
    expect(stored(e).has(LIVE_OBJECT)).toBe(true);
  });

  it('keeps the key and salt encrypted, and out of the meta', async () => {
    const e = await configured();
    const raw = stored(e).get(LIVE_OBJECT)!;
    expect(raw).not.toContain(KEY);
    expect(raw).not.toContain(SALT);
    expect(raw).not.toContain(btoa(KEY).replace(/=+$/, ''));
    expect(JSON.parse(raw)).toMatchObject({ guildId: CG, gameId: GAME, seasonId: SEASON });
    expect(Object.keys(JSON.parse(raw)).sort()).toEqual(['gameId', 'guildId', 'iv', 'sealed', 'seasonId']);
    expect(stored(e).get(META_OBJECT)).toBe(JSON.stringify(meta(BOARD, { server: 'CG' })));
  });

  it('seals with a new IV each time', async () => {
    const e = await configured();
    const before = JSON.parse(stored(e).get(LIVE_OBJECT)!) as { iv: string; sealed: string };
    await handlePutLive(putRequest('owner', setup()), e, BOARD);
    const after = JSON.parse(stored(e).get(LIVE_OBJECT)!) as { iv: string; sealed: string };
    expect(after.iv).not.toBe(before.iv);
    expect(after.sealed).not.toBe(before.sealed);
  });

  it('is owner only', async () => {
    const e = env();
    expect((await handlePutLive(putRequest(undefined, setup()), e, BOARD)).status).toBe(401);
    expect((await handlePutLive(putRequest('cg-member', setup()), e, BOARD)).status).toBe(403);
    expect((await handlePutLive(putRequest('admin', setup()), e, BOARD)).status).toBe(403);
    expect(stored(e).has(LIVE_OBJECT)).toBe(false);
  });

  it('needs the board to exist and the slug to be one', async () => {
    expect((await handlePutLive(putRequest('owner', setup()), env(), 'no-such-board')).status).toBe(404);
    expect((await handlePutLive(putRequest('owner', setup()), env(), 'a.b')).status).toBe(400);
  });

  it("answers 503 when there's no secret to encrypt with, and stores nothing", async () => {
    const e = env({}, { LIVE_KEY_SECRET: undefined });
    expect((await handlePutLive(putRequest('owner', setup()), e, BOARD)).status).toBe(503);
    expect(stored(e).has(LIVE_OBJECT)).toBe(false);
  });

  it('checks the shape of every field', async () => {
    const bad: Record<string, unknown>[] = [
      { guildId: undefined },
      { guildId: 7 },
      { guildId: 'guild-x' },
      { gameId: undefined },
      { gameId: 7 },
      { gameId: '' },
      { gameId: '../../keys' },
      { seasonId: undefined },
      { seasonId: { a: 1 } },
      { seasonId: 'a/b' },
      { key: undefined },
      { key: 7 },
      { key: 'not-a-bot-key' },
      { key: 'tpgb_' },
      { key: `tpgb_${'a'.repeat(96)}` },
      { salt: undefined },
      { salt: 7 },
      { salt: 'too-short' },
      { salt: 'has spaces and is long enough to pass' },
      { salt: 'plus+and/slash+are+not+base64url+x' },
      { salt: 'a'.repeat(200) },
      { salt: 'a'.repeat(25) },
    ];
    for (const over of bad) {
      const e = env();
      const res = await handlePutLive(putRequest('owner', setup(over)), e, BOARD);
      expect([over, res.status]).toEqual([over, 400]);
      expect(stored(e).has(LIVE_OBJECT)).toBe(false);
    }
  });

  it('refuses a body that is not JSON', async () => {
    expect((await handlePutLive(putRequest('owner', '{nope'), env(), BOARD)).status).toBe(400);
    expect((await handlePutLive(putRequest('owner', 'null'), env(), BOARD)).status).toBe(400);
  });

  it("refuses a game in another server from the board's, in plain words", async () => {
    const e = env();
    const res = await handlePutLive(putRequest('owner', setup({ guildId: DGG })), e, BOARD);
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('same server');
    expect(stored(e).has(LIVE_OBJECT)).toBe(false);
  });

  it('refuses a board in no server, or one the registry does not know', async () => {
    const open = env({ [META_OBJECT]: meta(BOARD) });
    const odd = env({ [META_OBJECT]: meta(BOARD, { server: 'Some Other Discord' }) });
    expect((await handlePutLive(putRequest('owner', setup()), open, BOARD)).status).toBe(400);
    expect((await handlePutLive(putRequest('owner', setup()), odd, BOARD)).status).toBe(400);
  });

  it('never stores a field it was not asked to keep', async () => {
    const e = env();
    await handlePutLive(putRequest('owner', setup({ extra: 'canary-extra' } as never)), e, BOARD);
    expect(stored(e).get(LIVE_OBJECT)).not.toContain('canary-extra');
  });
});

describe('DELETE /leaderboards/:slug/live', () => {
  it('removes it, for the owner only', async () => {
    const e = await configured();
    const del = (token?: string) => handleDeleteLive(request(token, { method: 'DELETE' }), e, BOARD);
    expect((await del()).status).toBe(401);
    expect((await del('cg-member')).status).toBe(403);
    expect((await del('admin')).status).toBe(403);
    expect(stored(e).has(LIVE_OBJECT)).toBe(true);
    expect((await del('owner')).status).toBe(204);
    expect(stored(e).has(LIVE_OBJECT)).toBe(false);
    expect((await del('owner')).status).toBe(204);
    expect((await get(e, 'cg-member')).status).toBe(404);
  });

  it('leaves the board itself alone', async () => {
    const e = await configured();
    await handleDeleteLive(request('owner', { method: 'DELETE' }), e, BOARD);
    expect(stored(e).has(META_OBJECT)).toBe(true);
    expect(stored(e).has(`leaderboards/${BOARD}.json`)).toBe(true);
  });
});

describe('deleting and renaming a board', () => {
  it('takes the live setup with it when the board is deleted', async () => {
    const e = await configured();
    const res = await handleDeleteLeaderboard(request('owner', { method: 'DELETE' }), e, BOARD);
    expect(res.status).toBe(204);
    expect(stored(e).has(LIVE_OBJECT)).toBe(false);
  });

  const rename = (e: Env, slug = BOARD, newSlug = 'cg-renamed') =>
    handleRenameLeaderboard(request('owner', { method: 'POST', body: JSON.stringify({ new_slug: newSlug }) }), e, slug);

  it('moves the live setup when the board is renamed, and it still opens', async () => {
    const e = await configured();
    const before = stored(e).get(LIVE_OBJECT);
    expect((await rename(e)).status).toBe(200);
    expect(stored(e).has(LIVE_OBJECT)).toBe(false);
    expect(stored(e).get('leaderboards/cg-renamed.live.json')).toBe(before);
    const out = await get(e, 'cg-member', 'cg-renamed');
    expect(out.status).toBe(200);
    expect((JSON.parse(out.text) as LiveFeed).paused).toBeUndefined();
    expect(botAuth.every((header) => header === `Bearer ${KEY}`)).toBe(true);
  });

  it('renames a board without a live setup just the same', async () => {
    const e = env();
    expect((await rename(e)).status).toBe(200);
    expect(stored(e).has('leaderboards/cg-renamed.live.json')).toBe(false);
  });
});

describe('the key stays in', () => {
  it('appears in no answer from any route', async () => {
    const e = await configured({}, { LIVE_KEY_SECRET: SECRET });
    const call = (path: string, method = 'GET', token = 'owner-in-cg', body?: string) =>
      route(new Request(`https://api.test${path}`, { method, headers: { Authorization: `Bearer ${token}` }, body }), e);

    const answers = await Promise.all([
      call(`/leaderboards/${BOARD}/live`),
      call(`/leaderboards/${BOARD}/meta`),
      call(`/leaderboards/${BOARD}`),
      call(`/leaderboards/${BOARD}.live`),
      call(`/leaderboards/${BOARD}.live.json`),
      call(`/leaderboards/${BOARD}.live/meta`),
      call(`/leaderboards/${BOARD}/live`, 'PUT', 'owner', JSON.stringify(setup())),
      call(`/leaderboards/${BOARD}/live`, 'PUT', 'cg-member', JSON.stringify(setup())),
      call(`/leaderboards/${BOARD}/live`, 'POST'),
    ]);
    for (const res of answers) {
      const text = await res.text();
      const headers = JSON.stringify([...res.headers.entries()]);
      expect(text + headers).not.toContain(KEY);
      expect(text + headers).not.toContain(SALT);
      expect(text).not.toContain('sealed');
    }
  });

  it('routes the three methods, and answers 405 to any other', async () => {
    const e = await configured();
    const call = (method: string, token: string, body?: string) =>
      route(new Request(`https://api.test/leaderboards/${BOARD}/live`, { method, headers: { Authorization: `Bearer ${token}` }, body }), e);
    expect((await call('GET', 'cg-member')).status).toBe(200);
    expect((await call('POST', 'owner')).status).toBe(405);
    expect((await call('PUT', 'owner', JSON.stringify(setup()))).status).toBe(204);
    expect((await call('DELETE', 'owner')).status).toBe(204);
  });

  it('never serves the stored object under a slug that looks like its name', async () => {
    const e = await configured();
    const res = await route(new Request(`https://api.test/leaderboards/${BOARD}.live`, { headers: { Authorization: 'Bearer owner-in-cg' } }), e);
    expect(res.status).toBe(404);
  });

  it('never logs the key, the salt, a name or a coordinate', async () => {
    const lines: unknown[][] = [];
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        lines.push(args);
      });
    }
    const e = await configured();
    await feed(e);
    advance(61_000);
    botFailure = () => json({ error: { message: `canary-bot-error Player A Nick ${KEY}` } }, 500);
    await feed(e);
    advance(61_000);
    botFailure = () => {
      throw new Error(`Player A Nick 10.5 ${KEY}`);
    };
    await feed(e);

    const written = JSON.stringify(lines.map((args) => args.map((a) => (a instanceof Error ? a.message : a))));
    expect(lines.length).toBeGreaterThan(0);
    for (const secret of [KEY, SALT, 'Player A', '10.5', '20.25', 'canary-']) expect(written).not.toContain(secret);
  });
});

// ─── What leaves ─────────────────────────────────────────────

describe('the allowlist', () => {
  const read: BotRead = async (path) => {
    if (path.startsWith('/seasons/')) return bot.season;
    if (path.endsWith('/submissions')) return bot.pages[0];
    return bot.round;
  };

  it('builds exactly the contract, from a response full of everything else', async () => {
    const round = await readLiveRound(read, SEASON, SALT);
    expect(round).toEqual({
      id: ROUND,
      title: 'Round 2',
      status: 'open',
      closesAt: CLOSES,
      targets: [
        { type: 'point', at: { lat: 1, lon: 2 } },
        { type: 'point', at: { lat: 3, lon: 4 }, ext: { shape: 'circle', radiusKm: 5 } },
        {
          type: 'line',
          path: [
            { lat: 5, lon: 6 },
            { lat: 7, lon: 8 },
          ],
        },
      ],
      posts: [
        {
          id: 'entry-1',
          player: await livePlayerId(PLAYER_A_ID, SALT),
          name: 'Player A Nick',
          lat: 10.5,
          lon: 20.25,
          at: POSTED,
          verified: false,
          late: false,
        },
      ],
    });
  });

  it('lets none of the rest through (canary)', async () => {
    const json = JSON.stringify(await readLiveRound(read, SEASON, SALT));
    for (const canary of CANARIES) expect(json).not.toContain(canary);
    expect(json).not.toContain(KEY);
    expect(json).not.toContain(SALT);
  });

  it('lets none of it through the route either', async () => {
    const e = await configured();
    const text = (await get(e, 'cg-member')).text;
    for (const canary of CANARIES) expect(text).not.toContain(canary);
  });

  describe("a mention the bot couldn't look up, where the name is only an id (canary)", () => {
    const ID = '100000000000000007';
    const nobody = { id: 'player-row', discordUserId: ID, username: ID, globalName: null, nick: null };
    const only = (player: unknown, observedName: string | null, author: unknown = playerB) =>
      toLivePosts([submission({ author, entries: [entry('e', { effective: { lat: 1, lon: 1, player }, observedName })] })], SALT);

    it('never sends it as a name, and keeps the player they are', async () => {
      const posts = await only(nobody, ID);
      expect(posts).toHaveLength(1);
      expect(posts[0]).toMatchObject({ name: 'A player', player: await livePlayerId(ID, SALT) });
      expect(JSON.stringify(posts)).not.toContain(ID);
    });

    it('skips it at every step of the fallback', async () => {
      const name = async (person: object, observedName: string | null = 'Typed') => (await only({ discordUserId: ID, ...person }, observedName))[0].name;
      expect(await name({ nick: ID, globalName: 'G', username: 'U' })).toBe('G');
      expect(await name({ nick: ID, globalName: ID, username: 'U' })).toBe('U');
      expect(await name({ nick: ID, globalName: ID, username: ID })).toBe('Typed');
      expect(await name({ nick: ID, globalName: ID, username: ID }, ID)).toBe('A player');
      expect(await name({ nick: ID, globalName: ID, username: ID }, null)).toBe('A player');
    });

    it('skips it on a post with only a typed name too, still not crediting the author', async () => {
      const [post] = await only(null, ID);
      expect(post).toMatchObject({ name: 'A player', player: null });
      expect(JSON.stringify(post)).not.toContain(ID);
    });

    it('stays out of what the route sends', async () => {
      bot.pages = [
        { submissions: [submission({ entries: [entry('e', { effective: { lat: 1, lon: 1, player: nobody }, observedName: ID })] })], nextCursor: null },
      ];
      const e = await configured();
      const text = (await get(e, 'cg-member')).text;
      expect(text).toContain('A player');
      expect(text).not.toContain(ID);
    });

    it('leaves a real name that happens to be digits alone', async () => {
      expect((await only({ discordUserId: ID, nick: '12345' }, null))[0].name).toBe('12345');
    });
  });

  it('drops hidden targets, areas, and anything without a plain public visibility', () => {
    const targets = toLiveTargets((bot.round as { targets: unknown }).targets);
    expect(JSON.stringify(targets)).not.toContain('77');
    expect(JSON.stringify(targets)).not.toContain('66');
    expect(targets.map((t) => t.type)).toEqual(['point', 'point', 'line']);
  });

  it('builds new objects, so a new bot field cannot ride along', async () => {
    const [post] = await toLivePosts([submission({ somethingNew: 'canary-new' })], SALT);
    expect(Object.keys(post).sort()).toEqual(['at', 'id', 'lat', 'late', 'lon', 'name', 'player', 'verified']);
  });

  it('takes the ordered name: nick, then global name, then username', async () => {
    const name = async (person: object) =>
      (await toLivePosts([submission({ entries: [entry('e', { effective: { lat: 1, lon: 1, player: { discordUserId: '333', ...person } } })] })], SALT))[0]
        .name;
    expect(await name({ nick: 'N', globalName: 'G', username: 'U' })).toBe('N');
    expect(await name({ nick: null, globalName: 'G', username: 'U' })).toBe('G');
    expect(await name({ nick: null, globalName: null, username: 'U' })).toBe('U');
  });

  it('says who with livePlayerId, salted per board', async () => {
    const [post] = await toLivePosts([submission()], SALT);
    expect(post.player).toBe(await livePlayerId(PLAYER_A_ID, SALT));
    const [other] = await toLivePosts([submission()], 'b3RoZXItc2FsdC1mb3ItYW5vdGhlci1ib2FyZA');
    expect(other.player).not.toBe(post.player);
    expect(post.player).toMatch(/^p-h-/);
  });

  it("falls back to the post's author only when the entry has no observed name", async () => {
    const [byAuthor] = await toLivePosts(
      [submission({ author: playerB, entries: [entry('e', { effective: { lat: 1, lon: 1, player: null }, observedName: null })] })],
      SALT,
    );
    expect(byAuthor).toMatchObject({ name: 'Player B Global', player: await livePlayerId(PLAYER_B_ID, SALT) });

    const [typed] = await toLivePosts(
      [submission({ author: playerB, entries: [entry('e', { effective: { lat: 1, lon: 1, player: null }, observedName: 'Typed Name' })] })],
      SALT,
    );
    expect(typed).toMatchObject({ name: 'Typed Name', player: null });
  });

  it('prefers whoever the entry is assigned to over its author', async () => {
    const [post] = await toLivePosts([submission({ author: playerB, entries: [entry('e', { effective: { lat: 1, lon: 1, player: playerA } })] })], SALT);
    expect(post.name).toBe('Player A Nick');
  });

  it('skips an entry with no coordinate, or nobody behind it', async () => {
    const posts = await toLivePosts(
      [
        submission({
          author: null,
          entries: [
            entry('no-lat', { effective: { lat: null, lon: 1, player: playerA } }),
            entry('no-lon', { effective: { lat: 1, lon: null, player: playerA } }),
            entry('nonsense', { effective: { lat: 200, lon: 1, player: playerA } }),
            entry('nobody', { effective: { lat: 1, lon: 1, player: null }, observedName: null }),
            entry('fine', { effective: { lat: 1, lon: 1, player: playerA } }),
          ],
        }),
      ],
      SALT,
    );
    expect(posts.map((p) => p.id)).toEqual(['fine']);
  });

  it('counts only the submissions the Host tool counts, and marks which are checked', async () => {
    const statuses = ['seen', 'verified', 'incomplete', 'rejected', 'ignored', 'needs_edit', 'withdrawn', 'something_new', undefined];
    const posts = await toLivePosts(
      statuses.map((status, index) => submission({ status, entries: [entry(`entry-${status}-${index}`)] })),
      SALT,
    );
    expect(posts.map((p) => [p.id, p.verified])).toEqual([
      ['entry-seen-0', false],
      ['entry-verified-1', true],
    ]);
  });

  it('marks a late post, and only a late post', async () => {
    const posts = await toLivePosts(
      [submission({ timing: 'late', entries: [entry('late')] }), submission({ timing: 'on_time', entries: [entry('on-time')] })],
      SALT,
    );
    expect(posts.map((p) => [p.id, p.late])).toEqual([
      ['late', true],
      ['on-time', false],
    ]);
  });

  it('gives one post per coordinate', async () => {
    const posts = await toLivePosts([submission({ entries: [entry('a'), entry('b')] })], SALT);
    expect(posts.map((p) => p.id)).toEqual(['a', 'b']);
  });
});

describe('reading the round', () => {
  it('takes the highest ordinal that has started, closed or open', async () => {
    bot.season = {
      rounds: [
        { id: ROUND, ordinal: 4, status: 'closed' },
        { id: PINNED_ROUND, ordinal: 2, status: 'open' },
        { id: 'later', ordinal: 9, status: 'scheduled' },
      ],
    };
    bot.round = { ...(bot.round as object), status: 'closed' };
    const e = await configured();
    expect((await feed(e)).round).toMatchObject({ id: ROUND, status: 'closed' });
  });

  it('says round: null when none has started', async () => {
    bot.season = { rounds: [{ id: 'later', ordinal: 1, status: 'scheduled' }] };
    const e = await configured();
    const out = await feed(e);
    expect(out).toEqual({ asOf: T0, round: null });
    expect(botCalls.some((call) => call.includes('/rounds/'))).toBe(false);
  });

  it('keeps every post by following the cursor', async () => {
    bot.pages = [
      { submissions: [submission({ entries: [entry('p1')] })], nextCursor: '1' },
      { submissions: [submission({ entries: [entry('p2')] })], nextCursor: '2' },
      { submissions: [submission({ entries: [entry('p3')] })], nextCursor: null },
    ];
    const e = await configured();
    expect((await feed(e)).round!.posts.map((p) => p.id)).toEqual(['p1', 'p2', 'p3']);
  });

  it("pauses rather than scoring half a round when the cursor doesn't end", async () => {
    bot.pages = Array.from({ length: 40 }, (_, i) => ({ submissions: [submission()], nextCursor: String(i + 1) }));
    const e = await configured();
    expect(await feed(e)).toEqual({ asOf: T0, round: null, paused: 'bot' });
    expect(botCalls.filter((call) => call.includes('/submissions')).length).toBe(20);
  });

  it('reads with the decrypted key', async () => {
    const e = await configured();
    await feed(e);
    expect(botAuth.length).toBeGreaterThan(0);
    expect(new Set(botAuth)).toEqual(new Set([`Bearer ${KEY}`]));
  });

  it('says paused: bot when BOT_API is unset, and asks no bot', async () => {
    const e = await configured({}, { BOT_API: undefined });
    expect(await feed(e)).toEqual({ asOf: T0, round: null, paused: 'bot' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

// ─── Caching and load ────────────────────────────────────────

describe('the cache', () => {
  const FULL = [`/games/${GAME}/events?limit=100`, `/seasons/${SEASON}`, `/rounds/${ROUND}`, `/rounds/${ROUND}/submissions`];

  it('asks for the cursor before the read, so nothing lands behind it', async () => {
    const e = await configured();
    await feed(e);
    expect(botCalls).toEqual(FULL);
  });

  it('serves a copy under 45 seconds old without asking the bot', async () => {
    const e = await configured();
    const first = await feed(e);
    botCalls.length = 0;
    advance(44_000);
    expect(await feed(e)).toEqual(first);
    expect(botCalls).toEqual([]);
  });

  it('asks only the event feed after that, and refreshes the copy if nothing is new', async () => {
    const e = await configured();
    const first = await feed(e);
    botCalls.length = 0;
    advance(46_000);

    const second = await feed(e);
    expect(botCalls).toEqual([`/games/${GAME}/events?limit=100&after=ev-2`]);
    expect(second.round).toEqual(first.round);
    expect(second.asOf).toBe(T0 + 46_000);

    botCalls.length = 0;
    advance(44_000);
    await feed(e);
    expect(botCalls).toEqual([]);
  });

  it('reads the round again when anything is new', async () => {
    const e = await configured();
    await feed(e);
    bot.events.push({ id: 'ev-3', action: 'submission.verify' });
    bot.pages = [{ submissions: [submission({ status: 'verified' })], nextCursor: null }];
    botCalls.length = 0;
    advance(61_000);

    const out = await feed(e);
    expect(botCalls).toEqual([`/games/${GAME}/events?limit=100&after=ev-2`, `/seasons/${SEASON}`, `/rounds/${ROUND}`, `/rounds/${ROUND}/submissions`]);
    expect(out.round!.posts[0].verified).toBe(true);
  });

  it("reads again on someone's erasure, which is only a player.* event", async () => {
    const e = await configured();
    expect((await feed(e)).round!.posts).toHaveLength(1);
    bot.events.push({ id: 'ev-3', action: 'player.erased' });
    bot.pages = [{ submissions: [], nextCursor: null }];
    advance(61_000);
    expect((await feed(e)).round!.posts).toHaveLength(0);
  });

  it('moves the cursor on, so the same event only counts once', async () => {
    const e = await configured();
    await feed(e);
    bot.events.push({ id: 'ev-3', action: 'submission.capture' });
    advance(61_000);
    await feed(e);
    botCalls.length = 0;
    advance(61_000);
    await feed(e);
    expect(botCalls).toEqual([`/games/${GAME}/events?limit=100&after=ev-3`]);
  });

  it('walks a long history to the newest event', async () => {
    bot.events = Array.from({ length: 250 }, (_, i) => ({ id: `ev-${String(i).padStart(4, '0')}`, action: 'submission.capture' }));
    const e = await configured();
    await feed(e);
    expect(botCalls.filter((call) => call.includes('/events')).length).toBe(3);
    botCalls.length = 0;
    advance(61_000);
    await feed(e);
    expect(botCalls).toEqual([`/games/${GAME}/events?limit=100&after=ev-0249`]);
  });

  it('caps the walk, and carries on from there next time', async () => {
    bot.events = Array.from({ length: 1500 }, (_, i) => ({ id: `ev-${String(i).padStart(4, '0')}`, action: 'submission.capture' }));
    const e = await configured();
    await feed(e);
    expect(botCalls.filter((call) => call.includes('/events')).length).toBe(10);
    botCalls.length = 0;
    advance(61_000);
    await feed(e);
    expect(botCalls[0]).toBe(`/games/${GAME}/events?limit=100&after=ev-0999`);
    expect(botCalls.some((call) => call.includes('/submissions'))).toBe(true);
  });

  it('shares one refresh between concurrent requests', async () => {
    const e = await configured();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    fetchMock.mockImplementationOnce(async (input: string, init?: RequestInit) => {
      await gate;
      return botAnswer(input, init);
    });

    const requests = [feed(e), feed(e), feed(e)];
    await new Promise((resolve) => setTimeout(resolve, 0));
    release();
    const answers = await Promise.all(requests);
    expect(answers[1]).toEqual(answers[0]);
    expect(answers[2]).toEqual(answers[0]);
    expect(botCalls.filter((call) => call.includes('/seasons/')).length).toBe(1);
    expect(botCalls.filter((call) => call.includes('/events')).length).toBe(1);
  });

  it('files the copy under the setup, so a new setup reads afresh', async () => {
    const e = await configured();
    await feed(e);
    expect(await handlePutLive(putRequest('owner', setup()), e, BOARD)).toHaveProperty('status', 204);
    botCalls.length = 0;
    await feed(e);
    expect(botCalls).toEqual(FULL);
  });

  it('keeps no key in the cache, and files nothing under a guessable public URL', async () => {
    const e = await configured();
    await feed(e);
    const [[key, value]] = [...cache.store];
    expect(key.startsWith('https://tpg-live.invalid/')).toBe(true);
    expect(value.body).not.toContain(KEY);
    expect(value.body).not.toContain(SALT);
  });

  it('sets a max-age within the time a copy may be kept', async () => {
    const e = await configured();
    await feed(e);
    const [, value] = [...cache.store][0];
    expect(value.expires - T0).toBeLessThanOrEqual(10 * 60_000);
  });
});

// ─── When the bot can't be read ──────────────────────────────

describe('paused', () => {
  const down =
    (status = 500, headers: Record<string, string> = {}) =>
    () =>
      json({ error: { code: 'internal', message: 'canary-bot-error' } }, status, headers);

  it('serves the last copy with paused: bot when the bot fails', async () => {
    const e = await configured();
    const first = await feed(e);
    advance(61_000);
    botFailure = down();
    const out = await feed(e);
    expect(out).toEqual({ ...first, paused: 'bot' });
  });

  it('says round: null with paused: bot when there is no copy', async () => {
    botFailure = down();
    const e = await configured();
    expect(await feed(e)).toEqual({ asOf: T0, round: null, paused: 'bot' });
  });

  it('counts a network failure and a nonsense answer as the bot failing', async () => {
    const e = await configured();
    botFailure = () => {
      throw new Error('network');
    };
    expect((await feed(e)).paused).toBe('bot');
    advance(61_000);
    botFailure = () => new Response('<html>not json</html>');
    expect((await feed(e)).paused).toBe('bot');
    advance(61_000);
    botFailure = (path) => (path.includes('/seasons/') ? json({ nope: true }) : null);
    expect((await feed(e)).paused).toBe('bot');
  });

  it('says paused: key on a 401 and stops serving the last copy, as a host who revokes a key expects', async () => {
    const e = await configured();
    await feed(e);
    advance(61_000);
    botFailure = down(401);
    expect(await feed(e)).toEqual({ asOf: T0 + 61_000, round: null, paused: 'key' });
  });

  it('drops the copy from the cache too, on a key that has stopped working', async () => {
    const e = await configured();
    await feed(e);
    expect([...cache.store][0][1].body).toContain('Player A Nick');
    advance(61_000);
    botFailure = down(403);
    await feed(e);
    expect([...cache.store][0][1].body).not.toContain('Player A Nick');
    // Asked again within the fresh window: still nothing to show.
    botCalls.length = 0;
    advance(30_000);
    expect(await feed(e)).toEqual({ asOf: T0 + 91_000, round: null, paused: 'key' });
    expect(botCalls).toEqual([]);
  });

  it('reads the whole round again if the same key starts working again', async () => {
    const e = await configured();
    await feed(e);
    advance(61_000);
    botFailure = down(401);
    await feed(e);
    advance(61_000);
    botFailure = null;
    const out = await feed(e);
    expect(out.paused).toBeUndefined();
    expect(out.round!.posts).toHaveLength(1);
  });

  it('says paused: key on a 401 with no copy too', async () => {
    botFailure = down(401);
    const e = await configured();
    expect(await feed(e)).toEqual({ asOf: T0, round: null, paused: 'key' });
  });

  it('says paused: key on a 403, as the key has lost its rights', async () => {
    botFailure = (path) => (path.includes('/submissions') ? down(403)() : null);
    const e = await configured();
    expect((await feed(e)).paused).toBe('key');
  });

  it("never passes on the bot's own words", async () => {
    const e = await configured();
    await feed(e);
    for (const status of [401, 403, 404, 429, 500, 502]) {
      advance(11 * 60_000);
      botFailure = down(status);
      expect((await get(e, 'cg-member')).text).not.toContain('canary-bot-error');
    }
  });

  it('remembers a failure until the copy is due a check, so a down bot is not asked per request', async () => {
    const e = await configured();
    await feed(e);
    advance(61_000);
    botFailure = down();
    await feed(e);
    botCalls.length = 0;
    advance(44_000);
    expect((await feed(e)).paused).toBe('bot');
    expect(botCalls).toEqual([]);
  });

  it('remembers a failure with no copy too', async () => {
    botFailure = down();
    const e = await configured();
    await feed(e);
    botCalls.length = 0;
    advance(30_000);
    expect(await feed(e)).toEqual({ asOf: T0 + 30_000, round: null, paused: 'bot' });
    expect(botCalls).toEqual([]);
  });

  it('clears the pause once the bot answers again', async () => {
    const e = await configured();
    await feed(e);
    advance(61_000);
    botFailure = down();
    await feed(e);
    advance(61_000);
    botFailure = null;
    const out = await feed(e);
    expect(out.paused).toBeUndefined();
    expect(out.asOf).toBe(T0 + 122_000);
  });

  it('keeps the cursor from before a failed read, so its changes are not skipped', async () => {
    const e = await configured();
    await feed(e);
    bot.events.push({ id: 'ev-3', action: 'submission.capture' });
    botFailure = (path) => (path.includes('/seasons/') ? down()() : null);
    advance(61_000);
    await feed(e);

    botFailure = null;
    botCalls.length = 0;
    advance(61_000);
    await feed(e);
    expect(botCalls[0]).toBe(`/games/${GAME}/events?limit=100&after=ev-2`);
    expect(botCalls).toContain(`/seasons/${SEASON}`);
  });

  it("respects a 429's Retry-After by serving the copy and not asking", async () => {
    const e = await configured();
    const first = await feed(e);
    advance(61_000);
    botFailure = down(429, { 'Retry-After': '120' });
    expect(await feed(e)).toEqual({ ...first, paused: 'bot' });

    botCalls.length = 0;
    advance(100_000);
    expect(await feed(e)).toEqual({ ...first, paused: 'bot' });
    expect(botCalls).toEqual([]);

    botFailure = null;
    advance(25_000);
    const out = await feed(e);
    expect(out.paused).toBeUndefined();
    expect(botCalls.length).toBeGreaterThan(0);
  });

  it('respects a Retry-After with no copy to serve', async () => {
    botFailure = down(429, { 'Retry-After': '120' });
    const e = await configured();
    await feed(e);
    botCalls.length = 0;
    advance(100_000);
    expect(await feed(e)).toEqual({ asOf: T0 + 100_000, round: null, paused: 'bot' });
    expect(botCalls).toEqual([]);
  });

  it('waits a minute when a 429 does not say how long', async () => {
    const e = await configured();
    await feed(e);
    advance(61_000);
    botFailure = down(429);
    await feed(e);
    botCalls.length = 0;
    advance(59_000);
    await feed(e);
    expect(botCalls).toEqual([]);
  });

  it('does not serve a copy past ten minutes, however long the bot is down', async () => {
    const e = await configured();
    await feed(e);
    botFailure = down();
    for (let minute = 1; minute <= 9; minute++) {
      advance(61_000);
      expect((await feed(e)).round).not.toBeNull();
    }
    advance(120_000);
    const out = await feed(e);
    expect(out.round).toBeNull();
    expect(out.paused).toBe('bot');
    const [, value] = [...cache.store][0];
    expect(value.body).not.toContain('Player A Nick');
  });

  it('never keeps a copy past ten minutes under a long Retry-After either', async () => {
    const e = await configured();
    await feed(e);
    advance(5 * 60_000);
    botFailure = down(429, { 'Retry-After': '3600' });
    await feed(e);
    advance(6 * 60_000);
    expect((await feed(e)).round).toBeNull();
  });

  it('says paused: bot if the secret has gone missing, and paused: key if it changed', async () => {
    const gone = await configured();
    delete gone.LIVE_KEY_SECRET;
    expect(await feed(gone)).toEqual({ asOf: T0, round: null, paused: 'bot' });
    expect(botCalls).toEqual([]);

    cache.store.clear();
    const changed = await configured();
    changed.LIVE_KEY_SECRET = 'a-different-secret-altogether';
    expect(await feed(changed)).toEqual({ asOf: T0, round: null, paused: 'key' });
    expect(botCalls).toEqual([]);
  });

  it('still serves a fresh copy without needing the secret', async () => {
    const e = await configured();
    const first = await feed(e);
    delete e.LIVE_KEY_SECRET;
    advance(30_000);
    expect(await feed(e)).toEqual(first);
  });
});
