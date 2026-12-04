// The boards, through the Worker's entry on an in-memory bucket, with Discord a fake: who may
// publish, rename and delete a board, and into which server; the Games-page listing and its
// moderation (the moderators are the ADMIN_DISCORD_IDS secret and nothing else, on a token issued to
// this app); a snapshot stored and served byte for byte, as the client baked it (D48); and the
// listing webhook, which never fires without its secret.
// The mock's servers are the known ones (no real id in a test, D24), and every module is fresh per
// test, so no token or server list carries over.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/types';

vi.mock('cellery/servers', () => ({
  TPG_SERVERS: [
    { id: 'guild-a', label: 'SERVER-A', name: 'Server A', aliases: ['server-a-cord'] },
    { id: 'guild-b', label: 'SERVER-B', name: 'Server B', aliases: [] },
  ],
}));

const OWNER = '100000000000000001';
const HOST = '100000000000000002';
const MOD = '100000000000000003';
const PLAYER = '100000000000000004';
const NO_SCOPE = '100000000000000005';
const APP = 'app-ours';
const WEBHOOK = 'https://webhook.example.invalid/listing';

/** Discord's accounts, by token: whose, which servers, and which app issued it. */
const ACCOUNTS: Record<string, { id: string; username: string; guilds: string[]; guildsScope: boolean; app: string }> = {
  't-owner': { id: OWNER, username: 'player-a', guilds: ['guild-a'], guildsScope: true, app: APP },
  't-host': { id: HOST, username: 'player-b', guilds: ['guild-a', 'guild-b'], guildsScope: true, app: APP },
  't-mod': { id: MOD, username: 'player-c', guilds: [], guildsScope: true, app: APP },
  't-mod-elsewhere': { id: MOD, username: 'player-c', guilds: [], guildsScope: true, app: 'app-theirs' },
  't-player': { id: PLAYER, username: 'player-d', guilds: ['guild-x'], guildsScope: true, app: APP },
  't-no-scope': { id: NO_SCOPE, username: 'player-e', guilds: ['guild-a'], guildsScope: false, app: APP },
};

let discord: 'ok' | 'down';
let webhook: 'ok' | 'down';
/** Every request the Worker makes, as "<METHOD> <url>", and the webhook's bodies. */
let asked: string[];
let posted: unknown[];

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

async function outside(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = input instanceof Request ? input.url : String(input);
  asked.push(`${init?.method ?? 'GET'} ${url}`);
  const token = new Headers(init?.headers).get('Authorization')?.replace(/^Bearer /, '') ?? '';
  const account = ACCOUNTS[token];
  if (url === 'https://discord.com/api/users/@me') {
    return account ? json(200, { id: account.id, username: account.username, global_name: null, avatar: null }) : json(401, { message: '401: Unauthorized' });
  }
  if (url === 'https://discord.com/api/users/@me/guilds?limit=200') {
    if (discord === 'down') return json(503, { message: 'Service Unavailable' });
    if (!account) return json(401, { message: '401: Unauthorized' });
    if (!account.guildsScope) return json(403, { message: 'Missing Access' });
    return json(
      200,
      account.guilds.map((id) => ({ id, name: id })),
    );
  }
  if (url === 'https://discord.com/api/oauth2/@me') {
    return account ? json(200, { application: { id: account.app } }) : json(401, { message: '401: Unauthorized' });
  }
  if (url === WEBHOOK) {
    if (webhook === 'down') throw new TypeError('Failed to fetch');
    posted.push(JSON.parse(String(init?.body)));
    return new Response(null, { status: 204 });
  }
  throw new Error(`nothing else is asked: ${url}`);
}

/** An in-memory R2 bucket: what each key holds, as the bytes it was given, and every write. */
function memoryBucket(initial: Record<string, unknown>) {
  const store = new Map<string, { body: string; contentType?: string }>();
  for (const [key, value] of Object.entries(initial)) store.set(key, { body: typeof value === 'string' ? value : JSON.stringify(value) });
  const writes: string[] = [];
  /** Keys R2 can't read just now: their `get` throws, as R2's does when it can't answer. */
  const unreadable = new Set<string>();
  const bucket = {
    async get(key: string) {
      if (unreadable.has(key)) throw new Error('R2 could not read the object');
      const o = store.get(key);
      if (!o) return null;
      return { body: o.body, text: async () => o.body, json: async () => JSON.parse(o.body) };
    },
    async put(key: string, value: string, options?: { httpMetadata?: { contentType?: string } }) {
      writes.push(`put ${key}`);
      store.set(key, { body: value, contentType: options?.httpMetadata?.contentType });
      return {};
    },
    async delete(key: string) {
      writes.push(`delete ${key}`);
      store.delete(key);
    },
    async list({ prefix = '' }: { prefix?: string } = {}) {
      const keys = [...store.keys()].filter((k) => k.startsWith(prefix)).sort();
      return { objects: keys.map((key) => ({ key })), truncated: false };
    },
  };
  return { bucket, store, writes, unreadable };
}

let worker: typeof import('../src/index').default;
let r2: ReturnType<typeof memoryBucket>;
let env: Env;

/** The world: a bucket holding `objects`, the moderators and the app, and the webhook if `hook`. */
function world(objects: Record<string, unknown> = {}, extra: Partial<Env> = {}) {
  r2 = memoryBucket(objects);
  env = { CSV_BUCKET: r2.bucket as unknown as R2Bucket, ADMIN_DISCORD_IDS: MOD, DISCORD_CLIENT_ID: APP, ...extra } as Env;
}

async function call(method: string, path: string, token?: string, body?: unknown) {
  const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await worker.fetch(
    new Request(`https://api.example.invalid${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    }),
    env,
  );
  const text = res.status === 204 ? '' : await res.text();
  return { status: res.status, text, headers: res.headers, json: () => JSON.parse(text) };
}

const stored = (key: string) => r2.store.get(key)?.body;
const storedJson = (key: string) => JSON.parse(stored(key)!);

function meta(slug: string, extra: Record<string, unknown> = {}) {
  return {
    schema_version: 1,
    slug,
    discord_id: OWNER,
    display_name: 'player-a',
    title: slug,
    status: 'live',
    round_count: 1,
    competitor_count: 2,
    created_ms: Date.UTC(2026, 10, 1),
    last_updated_ms: Date.UTC(2026, 10, 1),
    visibility: 'public',
    ...extra,
  };
}

/** A board of OWNER's at `slug`, with its snapshot, KML and live key. */
function board(slug: string, extra: Record<string, unknown> = {}) {
  return {
    [`leaderboards/${slug}.meta.json`]: meta(slug, extra),
    [`leaderboards/${slug}.json`]: `{"title":"${slug}","rounds":[]}`,
    [`leaderboards/${slug}.kml`]: `<kml>${slug}</kml>`,
    [`leaderboards/${slug}.live.json`]: '{"sealed":"opaque"}',
  };
}

/** A snapshot as the client bakes it: key order, unicode, numbers, the engine field (D48). */
const SNAPSHOT = {
  version: 3,
  title: 'Spring Cup — round 2 ✓',
  status: 'live',
  engine: { name: '@tpg-kit/scoring', version: '0.4.1' },
  rounds: [{ id: 'r1', rows: [{ player: 'player-a', points: 12.5, distance_m: 1234.25, note: 'naïve "quote" \\ slash' }] }],
  z: null,
  a: [],
};

const NOW = Date.UTC(2026, 10, 20, 12);

beforeEach(async () => {
  discord = 'ok';
  webhook = 'ok';
  asked = [];
  posted = [];
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.stubGlobal('fetch', vi.fn(outside));
  vi.resetModules();
  worker = (await import('../src/index')).default;
  world();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('publishing a board', () => {
  const payload = (extra: Record<string, unknown> = {}) => ({
    title: 'Spring Cup',
    snapshot: SNAPSHOT,
    kml: '<kml>spring</kml>',
    round_count: 2,
    competitor_count: 9,
    ...extra,
  });

  it('is for the signed-in', async () => {
    expect((await call('PUT', '/leaderboards/spring-cup', undefined, payload())).status).toBe(401);
    expect((await call('PUT', '/leaderboards/spring-cup', 't-nobody', payload())).status).toBe(401);
    expect(r2.writes).toEqual([]);
  });

  it('stores the snapshot as the client baked it, the engine field included, and serves it byte for byte', async () => {
    const res = await call('PUT', '/leaderboards/spring-cup', 't-owner', payload());
    expect(res.status).toBe(200);
    expect(stored('leaderboards/spring-cup.json')).toBe(JSON.stringify(SNAPSHOT));
    expect(stored('leaderboards/spring-cup.kml')).toBe('<kml>spring</kml>');
    const got = await call('GET', '/leaderboards/spring-cup');
    expect(got.status).toBe(200);
    expect(got.text).toBe(JSON.stringify(SNAPSHOT));
    expect(got.headers.get('Content-Type')).toBe('application/json');
    expect(got.headers.get('Cache-Control')).toBe('no-store, max-age=0');
    expect((await call('GET', '/leaderboards/spring-cup.kml')).text).toBe('<kml>spring</kml>');
  });

  it('writes the meta from the token and the checked payload, nothing else', async () => {
    const res = await call(
      'PUT',
      '/leaderboards/spring-cup',
      't-owner',
      payload({
        server: 'server-a-cord',
        accent: '#a855f7',
        format_label: '  Standard  ',
        season: 2.7,
        discord_id: HOST,
        display_name: 'someone',
        listed: true,
        admin_final: true,
      }),
    );
    expect(res.json()).toEqual({
      schema_version: 1,
      slug: 'spring-cup',
      discord_id: OWNER,
      display_name: 'player-a',
      title: 'Spring Cup',
      status: 'live',
      round_count: 2,
      competitor_count: 9,
      created_ms: NOW,
      last_updated_ms: NOW,
      visibility: 'public',
      server: 'SERVER-A',
      accent: '#a855f7',
      format_label: 'Standard',
      season: 2,
    });
    expect(storedJson('leaderboards/spring-cup.meta.json')).toEqual(res.json());
  });

  it("refuses someone else's slug, and writes nothing", async () => {
    world(board('spring-cup'));
    vi.setSystemTime(NOW + 60_000);
    const before = new Map(r2.store);
    expect(await call('PUT', '/leaderboards/spring-cup', 't-host', payload())).toMatchObject({ status: 409, text: 'That leaderboard URL is already taken' });
    expect(r2.writes).toEqual([]);
    expect(r2.store).toEqual(before);
  });

  it("fails closed when the slug's meta can't be read", async () => {
    world({ 'leaderboards/spring-cup.meta.json': '{"discord_id":' });
    expect((await call('PUT', '/leaderboards/spring-cup', 't-host', payload())).status).toBe(503);
    expect(r2.writes).toEqual([]);
  });

  it('lets the owner update it in place, at most every 3 s, keeping when it was created', async () => {
    world(board('spring-cup', { last_updated_ms: NOW - 1_000 }));
    const fast = await call('PUT', '/leaderboards/spring-cup', 't-owner', payload());
    expect(fast.status).toBe(429);
    expect(fast.headers.get('Retry-After')).toBe('2');
    expect(r2.writes).toEqual([]);
    vi.setSystemTime(NOW + 2_000);
    const res = await call('PUT', '/leaderboards/spring-cup', 't-owner', payload());
    expect(res.status).toBe(200);
    expect(res.json()).toMatchObject({ created_ms: Date.UTC(2026, 10, 1), last_updated_ms: NOW + 2_000 });
  });

  it("publishes into a server only for its members, and says why it won't", async () => {
    const into = async (server: string, token: string) => {
      const res = await call('PUT', '/leaderboards/spring-cup', token, payload({ server }));
      return `${res.status} ${res.status === 200 ? res.json().server : res.text}`;
    };
    expect(await into('SERVER-B', 't-owner')).toBe("403 You're not in SERVER-B, so you can't publish a board to it");
    expect(await into('SERVER-A', 't-no-scope')).toBe('403 Reconnect Discord so I can check which servers you are in');
    expect(await into('Some Other Discord', 't-owner')).toBe('400 Unknown Discord server "Some Other Discord"');
    discord = 'down';
    expect(await into('SERVER-B', 't-host')).toBe("503 Couldn't check your Discord servers just now — try again in a moment");
    expect(r2.writes).toEqual([]);
    discord = 'ok';
    expect(await into('guild-b', 't-host')).toBe('200 SERVER-B');
  });

  it('keeps an ended board ended: the one thing it changes in a snapshot', async () => {
    world(board('spring-cup', { admin_final: true, status: 'final' }));
    vi.setSystemTime(NOW + 60_000);
    const res = await call('PUT', '/leaderboards/spring-cup', 't-owner', payload({ status: 'live' }));
    expect(res.json()).toMatchObject({ status: 'final', admin_final: true });
    expect(stored('leaderboards/spring-cup.json')).toBe(JSON.stringify({ ...SNAPSHOT, status: 'final' }));
  });

  it('keeps a listing request while the board stays public, and drops it when it does not', async () => {
    world(board('spring-cup', { listed: true, listing_toggled_ms: NOW - 5_000, server: 'SERVER-A' }));
    vi.setSystemTime(NOW + 60_000);
    expect((await call('PUT', '/leaderboards/spring-cup', 't-owner', payload())).json()).toMatchObject({ listed: true, listing_toggled_ms: NOW - 5_000 });
    vi.setSystemTime(NOW + 120_000);
    const hidden = (await call('PUT', '/leaderboards/spring-cup', 't-owner', payload({ visibility: 'list', allowed_users: [HOST, HOST] }))).json();
    expect(hidden).toMatchObject({ visibility: 'list', allowed_users: [HOST], listing_toggled_ms: NOW - 5_000 });
    expect(hidden).not.toHaveProperty('listed');
  });

  it('drops a stale KML when a publish brings none', async () => {
    world(board('spring-cup'));
    vi.setSystemTime(NOW + 60_000);
    await call('PUT', '/leaderboards/spring-cup', 't-owner', payload({ kml: undefined }));
    expect(stored('leaderboards/spring-cup.kml')).toBeUndefined();
    expect((await call('GET', '/leaderboards/spring-cup.kml')).status).toBe(404);
  });
});

describe('deleting a board', () => {
  it('is for its owner alone, the moderators included', async () => {
    world({ ...board('spring-cup'), 'games-directory/moderation.json': { 'spring-cup': { state: 'approved', discord_id: OWNER } } });
    expect((await call('DELETE', '/leaderboards/spring-cup')).status).toBe(401);
    expect(await call('DELETE', '/leaderboards/spring-cup', 't-host')).toMatchObject({ status: 403, text: 'Not your leaderboard' });
    expect((await call('DELETE', '/leaderboards/spring-cup', 't-mod')).status).toBe(403);
    expect(r2.writes).toEqual([]);
    expect((await call('DELETE', '/leaderboards/spring-cup', 't-owner')).status).toBe(204);
    expect([...r2.store.keys()]).toEqual(['games-directory/moderation.json']);
    expect(storedJson('games-directory/moderation.json')).toEqual({});
  });

  it("is a 204 when there's nothing there, and a 409 when its meta can't be read", async () => {
    world({ 'leaderboards/broken.meta.json': 'not json' });
    expect((await call('DELETE', '/leaderboards/spring-cup', 't-owner')).status).toBe(204);
    expect((await call('DELETE', '/leaderboards/broken', 't-owner')).status).toBe(409);
    expect(r2.writes).toEqual([]);
  });
});

describe('renaming a board', () => {
  it('is for its owner alone, the moderators included', async () => {
    world(board('spring-cup'));
    expect((await call('POST', '/leaderboards/spring-cup/rename', undefined, { new_slug: 'spring-cup-2' })).status).toBe(401);
    expect((await call('POST', '/leaderboards/spring-cup/rename', 't-host', { new_slug: 'spring-cup-2' })).status).toBe(403);
    expect((await call('POST', '/leaderboards/spring-cup/rename', 't-mod', { new_slug: 'spring-cup-2' })).status).toBe(403);
    expect(r2.writes).toEqual([]);
  });

  it('moves every object byte for byte, the meta under its new slug, and the decision with it', async () => {
    world({
      ...board('spring-cup', { server: 'SERVER-A', listed: true }),
      'games-directory/moderation.json': { 'spring-cup': { state: 'featured', discord_id: OWNER } },
    });
    const before = {
      snapshot: stored('leaderboards/spring-cup.json'),
      kml: stored('leaderboards/spring-cup.kml'),
      live: stored('leaderboards/spring-cup.live.json'),
    };
    const res = await call('POST', '/leaderboards/spring-cup/rename', 't-owner', { new_slug: 'Summer-Cup' });
    expect(res.status).toBe(200);
    expect(res.json()).toEqual({ ...meta('spring-cup', { server: 'SERVER-A', listed: true }), slug: 'summer-cup' });
    expect({
      snapshot: stored('leaderboards/summer-cup.json'),
      kml: stored('leaderboards/summer-cup.kml'),
      live: stored('leaderboards/summer-cup.live.json'),
    }).toEqual(before);
    expect([...r2.store.keys()].filter((k) => k.includes('spring-cup'))).toEqual([]);
    expect(storedJson('games-directory/moderation.json')).toEqual({ 'summer-cup': { state: 'featured', discord_id: OWNER } });
  });

  it("won't clobber a board, even the owner's own", async () => {
    world({ ...board('spring-cup'), ...board('summer-cup') });
    expect(await call('POST', '/leaderboards/spring-cup/rename', 't-owner', { new_slug: 'summer-cup' })).toMatchObject({
      status: 409,
      text: 'That leaderboard URL is already taken',
    });
    expect(r2.writes).toEqual([]);
  });

  it('answers the current meta for the same slug, and refuses a slug it would not take', async () => {
    world(board('spring-cup'));
    expect((await call('POST', '/leaderboards/spring-cup/rename', 't-owner', { new_slug: 'spring-cup' })).json()).toEqual(meta('spring-cup'));
    expect((await call('POST', '/leaderboards/spring-cup/rename', 't-owner', { new_slug: '-x' })).status).toBe(400);
    expect((await call('POST', '/leaderboards/spring-cup/rename', 't-owner', '{')).status).toBe(400);
    expect((await call('POST', '/leaderboards/no-board/rename', 't-owner', { new_slug: 'other' })).status).toBe(404);
    expect(r2.writes).toEqual([]);
  });
});

describe('the moderators', () => {
  const objects = () => ({ ...board('spring-cup', { server: 'SERVER-A', listed: true }), 'games-directory/moderation.json': {} });

  it('are the ADMIN_DISCORD_IDS secret and nothing else', async () => {
    world(objects());
    expect((await call('GET', '/admin/listing', 't-mod')).status).toBe(200);
    expect(await call('GET', '/admin/listing', 't-owner')).toMatchObject({ status: 403, text: 'Forbidden' });
    expect((await call('GET', '/admin/listing')).status).toBe(401);
    world(objects(), { ADMIN_DISCORD_IDS: undefined });
    expect((await call('GET', '/admin/listing', 't-mod')).status).toBe(403);
    world(objects(), { ADMIN_DISCORD_IDS: ` ${PLAYER} , ${MOD},` });
    expect((await call('GET', '/admin/listing', 't-mod')).status).toBe(200);
  });

  it("don't moderate with a token another app was issued: it signs nobody in (D74, lib/auth.ts)", async () => {
    world(objects());
    expect(await call('POST', '/admin/listing/spring-cup', 't-mod-elsewhere', { action: 'approve' })).toMatchObject({
      status: 401,
      text: 'Unauthorized',
    });
    expect(r2.writes).toEqual([]);
    // Without DISCORD_CLIENT_ID set, the app isn't checked.
    world(objects(), { DISCORD_CLIENT_ID: undefined });
    expect((await call('POST', '/admin/listing/spring-cup', 't-mod-elsewhere', { action: 'approve' })).status).toBe(200);
    expect(asked.filter((a) => a.includes('oauth2'))).toEqual(['GET https://discord.com/api/oauth2/@me']);
  });

  it('bind a decision to the owner it was made for, so a reclaimed slug goes back to the queue', async () => {
    world(objects());
    expect((await call('POST', '/admin/listing/spring-cup', 't-mod', { action: 'approve' })).json()).toEqual({ slug: 'spring-cup', moderation: 'approved' });
    expect(storedJson('games-directory/moderation.json')).toEqual({ 'spring-cup': { state: 'approved', discord_id: OWNER } });
    expect((await call('GET', '/games-directory', 't-host')).json().map((e: { slug: string }) => e.slug)).toEqual(['spring-cup']);
    // Someone else's board at the slug, its decision left behind (delete's cleanup is best-effort).
    r2.store.set('leaderboards/spring-cup.meta.json', { body: JSON.stringify(meta('spring-cup', { server: 'SERVER-A', listed: true, discord_id: HOST })) });
    expect((await call('GET', '/games-directory', 't-host')).json()).toEqual([]);
    expect((await call('GET', '/admin/listing', 't-mod')).json()).toMatchObject([{ slug: 'spring-cup', moderation: 'pending' }]);
  });

  it('list what they approve or feature, featured first; what they hide, never', async () => {
    world({
      ...board('spring-cup', { server: 'SERVER-A', listed: true, last_updated_ms: 3 }),
      ...board('autumn-cup', { server: 'SERVER-A', listed: true, last_updated_ms: 1 }),
      ...board('winter-cup', { server: 'SERVER-A', last_updated_ms: 2 }),
      ...board('muted-cup', { server: 'SERVER-A', listed: true }),
    });
    await call('POST', '/admin/listing/spring-cup', 't-mod', { action: 'approve' });
    await call('POST', '/admin/listing/autumn-cup', 't-mod', { action: 'feature' });
    await call('POST', '/admin/listing/winter-cup', 't-mod', { action: 'approve' });
    await call('POST', '/admin/listing/muted-cup', 't-mod', { action: 'hide' });
    // Approving a board that never asked lists it.
    expect(storedJson('leaderboards/winter-cup.meta.json').listed).toBe(true);
    // With no moderation file yet, the seed (listing.ts: five boards approved from day one, unbound)
    // is where the first decision starts from, and it is kept.
    const saved = storedJson('games-directory/moderation.json') as Record<string, unknown>;
    expect(Object.values(saved).filter((v) => v === 'approved')).toHaveLength(5);
    expect(Object.keys(saved)).toHaveLength(9);
    const directory = (await call('GET', '/games-directory', 't-owner')).json();
    expect(directory.map((e: { slug: string; featured?: boolean }) => `${e.slug}${e.featured ? ' (featured)' : ''}`)).toEqual([
      'autumn-cup (featured)',
      'spring-cup',
      'winter-cup',
    ]);
    expect(Object.keys(directory[1]).sort()).toEqual(['competitor_count', 'last_updated_ms', 'round_count', 'server', 'slug', 'status', 'title']);
    expect((await call('GET', '/games-directory', 't-player')).json()).toEqual([]);
    expect((await call('GET', '/games-directory')).json()).toEqual([]);
  });

  it("refuse every decision while the moderation file can't be read (D75): a 503, and the file and the boards as they were", async () => {
    for (const bad of ['{corrupt', 'null', '[]', '"approved"']) {
      world({
        ...board('spring-cup', { server: 'SERVER-A', listed: true }),
        ...board('winter-cup', { server: 'SERVER-A' }),
        'games-directory/moderation.json': bad,
      });
      for (const [slug, action] of [
        ['spring-cup', 'approve'],
        ['winter-cup', 'feature'],
        ['spring-cup', 'hide'],
        ['spring-cup', 'clear'],
      ]) {
        const r = await call('POST', `/admin/listing/${slug}`, 't-mod', { action });
        expect([bad, action, r.status, r.headers.get('Cache-Control')]).toEqual([bad, action, 503, 'no-store, max-age=0']);
      }
      // nothing wrote: the file is the bytes it was, and the board that never asked isn't listed
      expect(stored('games-directory/moderation.json')).toBe(bad);
      expect(r2.writes).toEqual([]);
      expect(storedJson('leaderboards/winter-cup.meta.json').listed).toBeUndefined();
      // and nothing reads as if it were the seed: the queue and the Games page answer 503 too
      expect((await call('GET', '/admin/listing', 't-mod')).status).toBe(503);
      expect((await call('GET', '/games-directory', 't-owner')).status).toBe(503);
      expect(stored('games-directory/moderation.json')).toBe(bad);
    }
  });

  it("refuse every decision while R2 can't read the file at all (D75): a read error isn't a missing file, so the seed never stands in", async () => {
    world({
      ...board('spring-cup', { server: 'SERVER-A', listed: true }),
      ...board('winter-cup', { server: 'SERVER-A' }),
      'games-directory/moderation.json': { 'spring-cup': 'hidden' },
    });
    r2.unreadable.add('games-directory/moderation.json');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      for (const [slug, action] of [
        ['spring-cup', 'approve'],
        ['winter-cup', 'feature'],
        ['spring-cup', 'clear'],
      ]) {
        const r = await call('POST', `/admin/listing/${slug}`, 't-mod', { action });
        expect([action, r.status, r.headers.get('Cache-Control')]).toEqual([action, 503, 'no-store, max-age=0']);
      }
      expect(r2.writes).toEqual([]);
      expect(storedJson('leaderboards/winter-cup.meta.json').listed).toBeUndefined();
      expect((await call('GET', '/admin/listing', 't-mod')).status).toBe(503);
      expect((await call('GET', '/games-directory', 't-owner')).status).toBe(503);
    } finally {
      warn.mockRestore();
    }
    // once R2 answers again, the next decision starts from the file's, not the seed's
    r2.unreadable.clear();
    expect((await call('POST', '/admin/listing/winter-cup', 't-mod', { action: 'approve' })).status).toBe(200);
    const saved = storedJson('games-directory/moderation.json') as Record<string, unknown>;
    expect(saved['spring-cup']).toBe('hidden');
    expect(Object.keys(saved).sort()).toEqual(['spring-cup', 'winter-cup']);
  });

  it("keep a board's own routes working while it can't be read, the file never touched: a listing request, the owner's meta, a rename, a delete", async () => {
    const BAD = '{corrupt';
    const objects = () => ({
      ...board('spring-cup', { server: 'SERVER-A' }),
      ...board('winter-cup', { server: 'SERVER-A' }),
      'games-directory/moderation.json': BAD,
    });
    world(objects(), { LISTING_WEBHOOK_URL: WEBHOOK });
    // a request it can't call approved waits in the queue, so the moderators are told
    expect((await call('POST', '/leaderboards/spring-cup/listing', 't-owner', { listed: true })).status).toBe(200);
    expect(posted).toHaveLength(1);
    expect((await call('GET', '/leaderboards/spring-cup/meta', 't-owner')).json()).toMatchObject({ on_games: false });
    expect((await call('POST', '/leaderboards/spring-cup/rename', 't-owner', { new_slug: 'summer-cup' })).status).toBe(200);
    expect((await call('DELETE', '/leaderboards/winter-cup', 't-owner')).status).toBe(204);
    expect(stored('games-directory/moderation.json')).toBe(BAD);
    expect(r2.writes.filter((w) => w.includes('games-directory'))).toEqual([]);
  });

  it('take a board off with clear, and touch nothing for a slug with no board', async () => {
    world({
      ...board('spring-cup', { server: 'SERVER-A', listed: true }),
      'games-directory/moderation.json': { 'spring-cup': 'approved', 'gone-cup': 'hidden' },
    });
    expect((await call('POST', '/admin/listing/gone-cup', 't-mod', { action: 'approve' })).status).toBe(404);
    expect((await call('POST', '/admin/listing/gone-cup', 't-mod', { action: 'clear' })).json()).toEqual({ slug: 'gone-cup', moderation: 'pending' });
    expect((await call('POST', '/admin/listing/spring-cup', 't-mod', { action: 'clear' })).json()).toEqual({ slug: 'spring-cup', moderation: 'pending' });
    expect(storedJson('games-directory/moderation.json')).toEqual({});
    expect((await call('POST', '/admin/listing/spring-cup', 't-mod', { action: 'delete' })).status).toBe(400);
  });

  it("end a host's board for good, and can reopen it", async () => {
    world(board('spring-cup'));
    expect((await call('POST', '/admin/leaderboards/spring-cup/status', 't-owner', { status: 'final' })).status).toBe(403);
    expect((await call('POST', '/admin/leaderboards/spring-cup/status', 't-mod', { status: 'final' })).json()).toEqual({ slug: 'spring-cup', status: 'final' });
    expect(storedJson('leaderboards/spring-cup.meta.json')).toMatchObject({ status: 'final', admin_final: true, last_updated_ms: Date.UTC(2026, 10, 1) });
    expect(storedJson('leaderboards/spring-cup.json')).toEqual({ title: 'spring-cup', rounds: [], status: 'final' });
    await call('POST', '/admin/leaderboards/spring-cup/status', 't-mod', { status: 'live' });
    expect(storedJson('leaderboards/spring-cup.meta.json')).not.toHaveProperty('admin_final');
  });
});

describe('a listing request', () => {
  const ask = (listed: boolean, token = 't-owner', slug = 'spring-cup') => call('POST', `/leaderboards/${slug}/listing`, token, { listed });

  it('is for the owner of a public board in a server', async () => {
    world({ ...board('spring-cup', { server: 'SERVER-A' }), ...board('secret-cup', { server: 'SERVER-A', visibility: 'private' }), ...board('open-cup') });
    expect((await ask(true, 't-host')).status).toBe(403);
    expect((await ask(true, 't-mod')).status).toBe(403);
    expect(await ask(true, 't-owner', 'secret-cup')).toMatchObject({ status: 400, text: 'Only public boards can be listed on the Games page' });
    expect((await ask(true, 't-owner', 'open-cup')).status).toBe(400);
    expect(r2.writes).toEqual([]);
    expect((await ask(true)).json()).toMatchObject({ listed: true, listing_toggled_ms: NOW });
  });

  it('changes at most once a minute', async () => {
    world(board('spring-cup', { server: 'SERVER-A' }));
    await ask(true);
    vi.setSystemTime(NOW + 15_000);
    const fast = await ask(false);
    expect(fast.status).toBe(429);
    expect(fast.headers.get('Retry-After')).toBe('45');
    vi.setSystemTime(NOW + 60_000);
    expect((await ask(false)).json()).not.toHaveProperty('listed');
  });
});

describe('the listing webhook', () => {
  const ask = () => call('POST', '/leaderboards/spring-cup/listing', 't-owner', { listed: true });

  it('never fires without its secret', async () => {
    world(board('spring-cup', { server: 'SERVER-A' }));
    expect((await ask()).status).toBe(200);
    expect(asked.filter((a) => !a.startsWith('GET https://discord.com/api/'))).toEqual([]);
  });

  it('pings the moderators once for a request that will wait in the queue, mentions and embeds off', async () => {
    world(board('spring-cup', { server: 'SERVER-A', title: 'Cup @everyone' }), { LISTING_WEBHOOK_URL: WEBHOOK });
    expect((await ask()).status).toBe(200);
    expect(asked.filter((a) => a.includes('webhook'))).toEqual([`POST ${WEBHOOK}`]);
    expect(posted).toMatchObject([{ allowed_mentions: { parse: [] }, flags: 4 }]);
    expect((posted[0] as { content: string }).content).toContain('**Cup @everyone** by player-a');
  });

  it('links to the site ALLOWED_ORIGINS names first, and to nothing when it names none (config, not a fixed address)', async () => {
    world(board('spring-cup', { server: 'SERVER-A', title: 'Cup' }), {
      LISTING_WEBHOOK_URL: WEBHOOK,
      ALLOWED_ORIGINS: 'https://site.example.invalid/, https://other.example.invalid',
    });
    expect((await ask()).status).toBe(200);
    expect((posted[0] as { content: string }).content).toBe(
      '📋 Games-page listing request: **Cup** by player-a\nBoard: <https://site.example.invalid/leaderboard/spring-cup>\nReview: <https://site.example.invalid/admin>',
    );
    posted.length = 0;
    world(board('spring-cup', { server: 'SERVER-A', title: 'Cup' }), { LISTING_WEBHOOK_URL: WEBHOOK });
    expect((await ask()).status).toBe(200);
    expect((posted[0] as { content: string }).content).toBe('📋 Games-page listing request: **Cup** by player-a');
  });

  it("stays quiet for a board that's already approved, and a webhook that fails fails nothing", async () => {
    world(
      { ...board('spring-cup', { server: 'SERVER-A' }), 'games-directory/moderation.json': { 'spring-cup': { state: 'approved', discord_id: OWNER } } },
      { LISTING_WEBHOOK_URL: WEBHOOK },
    );
    await ask();
    expect(asked.filter((a) => a.includes('webhook'))).toEqual([]);
    world(board('spring-cup', { server: 'SERVER-A' }), { LISTING_WEBHOOK_URL: WEBHOOK });
    webhook = 'down';
    expect((await ask()).json()).toMatchObject({ listed: true });
  });
});

describe('reading a board', () => {
  it("gives the owner their full meta, whether it's on the Games page included, and others the public part", async () => {
    world({
      ...board('spring-cup', { server: 'SERVER-A', listed: true, listing_toggled_ms: 5, visibility: 'public' }),
      'games-directory/moderation.json': { 'spring-cup': { state: 'approved', discord_id: OWNER } },
    });
    expect((await call('GET', '/leaderboards/spring-cup/meta', 't-owner')).json()).toEqual({
      ...meta('spring-cup', { server: 'SERVER-A', listed: true, listing_toggled_ms: 5 }),
      on_games: true,
    });
    const asMember = (await call('GET', '/leaderboards/spring-cup/meta', 't-host')).json();
    expect(asMember).not.toHaveProperty('discord_id');
    expect(asMember).not.toHaveProperty('listing_toggled_ms');
    expect(asMember).not.toHaveProperty('on_games');
  });

  it("hides a list board from anyone not on it, and lets those on it in (loadAndAuthorize's order: visibility, then server)", async () => {
    world(board('list-cup', { server: 'SERVER-A', visibility: 'list', allowed_users: [HOST, PLAYER] }));
    expect((await call('GET', '/leaderboards/list-cup')).status).toBe(404);
    expect((await call('GET', '/leaderboards/list-cup', 't-no-scope')).status).toBe(404);
    expect((await call('GET', '/leaderboards/list-cup', 't-host')).status).toBe(200);
    // On the list, but not in the board's server.
    expect((await call('GET', '/leaderboards/list-cup', 't-player')).status).toBe(403);
  });
});
