import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../types';
import type { LeaderboardMeta } from './types';

// Server membership is a permission: a board published to a Discord server is
// only served to that server's members (plus its owner and the moderators),
// the Games directory only lists your own servers' boards, and you can only
// publish into a server you're in. All of it checked here, not in the browser.

const CG = 'guild-a';
const DGG = 'guild-b';

// The known TPG servers are synthetic ids under the labels and the alias the cases name, as in
// lib/guilds.test.ts (D24: no real guild id in a test).
vi.mock('cellery/servers', () => ({
  TPG_SERVERS: [
    { id: 'guild-a', label: 'CG', name: 'Server A', aliases: ['cgcord'] },
    { id: 'guild-b', label: 'DGG', name: 'Server B', aliases: [] },
  ],
}));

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

function user(token: string, id: string, guilds: ReadonlySet<string> | 'no-scope' | 'unavailable') {
  users[token] = { discord_id: id, username: id, global_name: null, avatar: null };
  guildAnswers[token] = guilds;
}

function request(token?: string): Request {
  return new Request('https://api.test/x', token ? { headers: { Authorization: `Bearer ${token}` } } : {});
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

/** A tiny in-memory R2 bucket: enough for get / list / put. */
function bucket(objects: Record<string, unknown>) {
  const store = new Map(Object.entries(objects).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  return {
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

function env(objects: Record<string, unknown> = {}, admins = 'admin'): Env {
  return { CSV_BUCKET: bucket(objects) as unknown as R2Bucket, ADMIN_DISCORD_IDS: admins };
}

beforeEach(() => {
  for (const k of Object.keys(users)) delete users[k];
  for (const k of Object.keys(guildAnswers)) delete guildAnswers[k];
  user('cg-member', 'm1', new Set([CG]));
  user('dgg-member', 'm2', new Set([DGG]));
  user('nowhere', 'm3', new Set());
  user('owner', 'owner', new Set());
  user('admin', 'admin', new Set());
  user('legacy', 'm4', 'no-scope');
  user('flaky', 'm5', 'unavailable');
});

describe('boardScope', () => {
  it('reads the server a board was published to, aliases included', async () => {
    const { boardScope } = await import('./scope');
    expect(boardScope(meta('a', { server: 'CGCORD' }))).toMatchObject({ kind: 'server', server: { id: CG } });
    expect(boardScope(meta('a', { server: 'DGG' }))).toMatchObject({ kind: 'server', server: { id: DGG } });
  });

  it('leaves a board with no server open, as its owner made it', async () => {
    const { boardScope } = await import('./scope');
    expect(boardScope(meta('a'))).toEqual({ kind: 'open' });
  });

  it('knows where the pre-server boards ran, but not a slug reclaimed later', async () => {
    const { boardScope } = await import('./scope');
    expect(boardScope(meta('scandinavia-tpg', { created_ms: Date.UTC(2026, 6, 8) }))).toMatchObject({
      kind: 'server',
      server: { id: CG },
    });
    expect(boardScope(meta('scandinavia-tpg'))).toEqual({ kind: 'open' });
  });

  it("fails closed on a server it doesn't know", async () => {
    const { boardScope } = await import('./scope');
    expect(boardScope(meta('a', { server: 'Some Other Discord' }))).toEqual({ kind: 'unknown', label: 'Some Other Discord' });
  });
});

describe('checkBoardScope', () => {
  const cgBoard = meta('cg-board', { server: 'CG' });

  async function check(token: string | undefined, board = cgBoard) {
    const { checkBoardScope } = await import('./scope');
    const res = await checkBoardScope(request(token), env(), board);
    if (!res) return 'ok';
    const body = (await res.json()) as { code: string };
    return `${res.status} ${body.code}`;
  }

  it('lets members, the owner and moderators in', async () => {
    expect(await check('cg-member')).toBe('ok');
    expect(await check('owner')).toBe('ok');
    expect(await check('admin')).toBe('ok');
  });

  it('keeps everyone else out, and says why without naming the server', async () => {
    expect(await check('dgg-member')).toBe('403 not_member');
    expect(await check('nowhere')).toBe('403 not_member');
    expect(await check(undefined)).toBe('401 sign_in');
    expect(await check('legacy')).toBe('403 reconnect');
    expect(await check('flaky')).toBe('503 unavailable');
  });

  it('lets anyone see a board that is in no server', async () => {
    expect(await check(undefined, meta('open-board'))).toBe('ok');
  });

  it('lets nobody but the owner see a board in an unknown server', async () => {
    const odd = meta('odd', { server: 'Some Other Discord' });
    expect(await check('cg-member', odd)).toBe('403 not_member');
    expect(await check('owner', odd)).toBe('ok');
  });
});

describe('GET /leaderboards/:slug', () => {
  const objects = {
    'leaderboards/dgg-board.meta.json': meta('dgg-board', { server: 'DGG' }),
    'leaderboards/dgg-board.json': { title: 'DGG board' },
    'leaderboards/secret.meta.json': meta('secret', { server: 'DGG', visibility: 'private' }),
    'leaderboards/secret.json': { title: 'secret' },
  };

  it("serves a server's board to its members only", async () => {
    const { handleGetLeaderboard } = await import('./get');
    expect((await handleGetLeaderboard(env(objects), 'dgg-board', request('dgg-member'))).status).toBe(200);
    expect((await handleGetLeaderboard(env(objects), 'dgg-board', request('cg-member'))).status).toBe(403);
    expect((await handleGetLeaderboard(env(objects), 'dgg-board', request())).status).toBe(401);
  });

  it("still hides a private board from members (the owner's choice comes first)", async () => {
    const { handleGetLeaderboard } = await import('./get');
    expect((await handleGetLeaderboard(env(objects), 'secret', request('dgg-member'))).status).toBe(404);
    expect((await handleGetLeaderboard(env(objects), 'secret', request('owner'))).status).toBe(200);
  });

  it('gates the KML and the meta the same way', async () => {
    const { handleGetLeaderboardKml, handleGetLeaderboardMeta } = await import('./get');
    const withKml = { ...objects, 'leaderboards/dgg-board.kml': '<kml/>' };
    expect((await handleGetLeaderboardKml(env(withKml), 'dgg-board', request('cg-member'))).status).toBe(403);
    expect((await handleGetLeaderboardKml(env(withKml), 'dgg-board', request('dgg-member'))).status).toBe(200);
    expect((await handleGetLeaderboardMeta(env(objects), 'dgg-board', request())).status).toBe(401);
  });

  it('tells the owner whether their board is on the Games page', async () => {
    const { handleGetLeaderboardMeta } = await import('./get');
    const listed = {
      ...objects,
      'leaderboards/dgg-board.meta.json': meta('dgg-board', { server: 'DGG', listed: true }),
      'games-directory/moderation.json': { 'dgg-board': { state: 'approved', discord_id: 'owner' } },
    };
    const res = await handleGetLeaderboardMeta(env(listed), 'dgg-board', request('owner'));
    expect(((await res.json()) as { on_games?: boolean }).on_games).toBe(true);
    const asMember = await handleGetLeaderboardMeta(env(listed), 'dgg-board', request('dgg-member'));
    expect((await asMember.json()) as object).not.toHaveProperty('on_games');
  });
});

describe('GET /games-directory', () => {
  const objects = {
    'leaderboards/cg-board.meta.json': meta('cg-board', { server: 'CGCORD', listed: true }),
    'leaderboards/dgg-board.meta.json': meta('dgg-board', { server: 'DGG', listed: true }),
    'leaderboards/no-server.meta.json': meta('no-server', { listed: true }),
    'leaderboards/scandinavia-tpg.meta.json': meta('scandinavia-tpg', { listed: true, created_ms: Date.UTC(2026, 6, 8) }),
    'games-directory/moderation.json': {
      'cg-board': 'approved',
      'dgg-board': 'approved',
      'no-server': 'approved',
      'scandinavia-tpg': 'approved',
    },
  };

  async function slugs(token?: string) {
    const { handleGamesDirectory } = await import('./listing');
    const res = await handleGamesDirectory(request(token), env(objects));
    return ((await res.json()) as { slug: string; server?: string }[]).map((e) => `${e.slug}:${e.server}`).sort();
  }

  it("lists only the boards of servers you're in", async () => {
    expect(await slugs('cg-member')).toEqual(['cg-board:CG', 'scandinavia-tpg:CG']);
    expect(await slugs('dgg-member')).toEqual(['dgg-board:DGG']);
  });

  it("lists nothing when you're in no server, signed out, or can't be checked", async () => {
    expect(await slugs('nowhere')).toEqual([]);
    expect(await slugs()).toEqual([]);
    expect(await slugs('legacy')).toEqual([]);
  });

  it('refuses rather than guessing when Discord is unreachable', async () => {
    const { handleGamesDirectory } = await import('./listing');
    expect((await handleGamesDirectory(request('flaky'), env(objects))).status).toBe(503);
  });

  it("won't take a listing request for a board that is in no server", async () => {
    const { handleSetListing } = await import('./listing');
    const e = env({ 'leaderboards/a.meta.json': meta('a') });
    const req = new Request('https://api.test/x', {
      method: 'POST',
      headers: { Authorization: 'Bearer owner' },
      body: JSON.stringify({ listed: true }),
    });
    expect((await handleSetListing(req, e, 'a')).status).toBe(400);
  });
});

describe('publishing into a server', () => {
  async function server(raw: unknown, token: string) {
    const { publishServer } = await import('./publish');
    const out = await publishServer(raw, token);
    return out instanceof Response ? out.status : out;
  }

  it("stores the canonical label of a server you're in", async () => {
    expect(await server('cgcord', 'cg-member')).toBe('CG');
    expect(await server('DGG', 'dgg-member')).toBe('DGG');
  });

  it("refuses a server you're not in, or one nobody knows", async () => {
    expect(await server('DGG', 'cg-member')).toBe(403);
    expect(await server('Some Other Discord', 'cg-member')).toBe(400);
    expect(await server('CG', 'legacy')).toBe(403);
    expect(await server('CG', 'flaky')).toBe(503);
  });

  it('needs no membership to publish into no server', async () => {
    expect(await server(undefined, 'nowhere')).toBe('');
    expect(await server('  ', 'nowhere')).toBe('');
  });
});
