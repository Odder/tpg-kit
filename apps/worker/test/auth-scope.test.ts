// Who the caller is and what they may see: lib/auth.ts (a Discord token, resolved at Discord
// and kept a minute; a service key never sent there), lib/admins.ts (the moderators: the
// ADMIN_DISCORD_IDS secret and nothing else) and leaderboard/scope.ts with lib/guilds.ts (a server's
// things are for its members, its owner and the moderators). Discord is a fake here, the mock's
// servers are the known ones (no real id in a test, D24), and every module is fresh per test, so
// no token or server list carries over.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/types';

vi.mock('cellery/servers', () => ({
  TPG_SERVERS: [
    { id: 'guild-a', label: 'SERVER-A', name: 'Server A', aliases: ['server-a-cord'] },
    { id: 'guild-b', label: 'SERVER-B', name: 'Server B', aliases: [] },
  ],
}));

const OWNER = '100000000000000001';
const MEMBER = '100000000000000002';
const OUTSIDER = '100000000000000003';
const ADMIN = '100000000000000004';
const NO_SCOPE = '100000000000000005';

/** The site's Discord app, and another one (D74). */
const SITE_APP = 'site-app';
const OTHER_APP = 'another-app';

/** Discord's accounts, by token, and the app each token was issued to (the site's, unless it says). */
const ACCOUNTS: Record<string, { id: string; username: string; guilds: string[]; guildsScope: boolean; app?: string }> = {
  't-member-elsewhere': { id: MEMBER, username: 'player-b', guilds: ['guild-x', 'guild-a'], guildsScope: true, app: OTHER_APP },
  't-admin-elsewhere': { id: ADMIN, username: 'player-d', guilds: [], guildsScope: true, app: OTHER_APP },
  't-owner': { id: OWNER, username: 'player-a', guilds: ['guild-b'], guildsScope: true },
  't-member': { id: MEMBER, username: 'player-b', guilds: ['guild-x', 'guild-a'], guildsScope: true },
  't-outsider': { id: OUTSIDER, username: 'player-c', guilds: ['guild-x'], guildsScope: true },
  't-admin': { id: ADMIN, username: 'player-d', guilds: [], guildsScope: true },
  't-no-scope': { id: NO_SCOPE, username: 'player-e', guilds: ['guild-a'], guildsScope: false },
};

let discord: { guilds: 'ok' | 'down'; me: 'ok' | 'down' | 'unreachable'; app: 'ok' | 'down' | 'unreachable' | 'garbled' };
/** Every request the code under test makes, as "GET <url>". */
let asked: string[];

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

async function fakeDiscord(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = input instanceof Request ? input.url : String(input);
  asked.push(`${init?.method ?? 'GET'} ${url}`);
  const token = new Headers(init?.headers).get('Authorization')?.replace(/^Bearer /, '') ?? '';
  const account = ACCOUNTS[token];
  if (url === 'https://discord.com/api/users/@me') {
    if (discord.me === 'unreachable') throw new TypeError('Failed to fetch');
    if (discord.me === 'down') return json(502, { message: 'Bad Gateway' });
    return account ? json(200, { id: account.id, username: account.username, global_name: null, avatar: null }) : json(401, { message: '401: Unauthorized' });
  }
  if (url === 'https://discord.com/api/users/@me/guilds?limit=200') {
    if (discord.guilds === 'down') return json(503, { message: 'Service Unavailable' });
    if (!account) return json(401, { message: '401: Unauthorized' });
    if (!account.guildsScope) return json(403, { message: 'Missing Access' });
    return json(
      200,
      account.guilds.map((id) => ({ id, name: id })),
    );
  }
  if (url === 'https://discord.com/api/oauth2/@me') {
    if (discord.app === 'unreachable') throw new TypeError('Failed to fetch');
    if (discord.app === 'down') return json(502, { message: 'Bad Gateway' });
    if (discord.app === 'garbled') return new Response('not json{', { status: 200 });
    return account ? json(200, { application: { id: account.app ?? SITE_APP }, user: { id: account.id } }) : json(401, { message: '401: Unauthorized' });
  }
  throw new Error(`nothing else is asked: ${url}`);
}

const env = (ADMIN_DISCORD_IDS?: string) => ({ CSV_BUCKET: {} as R2Bucket, ...(ADMIN_DISCORD_IDS === undefined ? {} : { ADMIN_DISCORD_IDS }) }) as Env;
const MODERATORS = env(` ${ADMIN} ,,`);
const as = (token?: string) => new Request('https://api.example.invalid/x', token ? { headers: { Authorization: `Bearer ${token}` } } : {});

let auth: typeof import('../src/lib/auth');
let admins: typeof import('../src/lib/admins');
let scope: typeof import('../src/leaderboard/scope');

beforeEach(async () => {
  discord = { guilds: 'ok', me: 'ok', app: 'ok' };
  asked = [];
  vi.stubGlobal('fetch', vi.fn(fakeDiscord));
  vi.resetModules();
  auth = await import('../src/lib/auth');
  admins = await import('../src/lib/admins');
  scope = await import('../src/leaderboard/scope');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('validateBearer: a token is who Discord says it is', () => {
  it('asks Discord once, then keeps the answer for a minute', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.UTC(2030, 2, 14, 12, 0, 0));
    expect(await auth.validateBearer('t-member')).toEqual({ discord_id: MEMBER, username: 'player-b', global_name: null, avatar: null });
    vi.setSystemTime(Date.UTC(2030, 2, 14, 12, 0, 59));
    await auth.validateBearer('t-member');
    expect(asked).toHaveLength(1);
    vi.setSystemTime(Date.UTC(2030, 2, 14, 12, 1, 1));
    await auth.validateBearer('t-member');
    expect(asked).toHaveLength(2);
  });

  it("never sends a service key to Discord, and it's nobody", async () => {
    expect(await auth.validateBearer('tpgsk_some-service-key')).toBeNull();
    expect(await auth.validateBearer(null)).toBeNull();
    expect(asked).toEqual([]);
  });

  it("is nobody when Discord won't take the token, can't be reached or fails, and none of that is kept", async () => {
    expect(await auth.validateBearer('t-unknown')).toBeNull();
    discord.me = 'unreachable';
    expect(await auth.validateBearer('t-member')).toBeNull();
    discord.me = 'down';
    expect(await auth.validateBearer('t-member')).toBeNull();
    discord.me = 'ok';
    expect((await auth.validateBearer('t-member'))?.discord_id).toBe(MEMBER);
    expect(asked).toHaveLength(4);
  });

  it("doesn't ask which app a token is while the Worker has no client id (the local one)", async () => {
    expect((await auth.validateBearer('t-member-elsewhere'))?.discord_id).toBe(MEMBER);
    auth.useClientId({});
    auth.useClientId({ DISCORD_CLIENT_ID: '' });
    expect((await auth.validateBearer('t-admin-elsewhere'))?.discord_id).toBe(ADMIN);
    expect(asked.filter((a) => a.includes('oauth2'))).toEqual([]);
  });

  it('reads a Bearer header, and nothing else', () => {
    const header = (value: string) => new Request('https://api.example.invalid/x', { headers: { Authorization: value } });
    expect(auth.extractBearer(header('Bearer t-1'))).toBe('t-1');
    expect(auth.extractBearer(header('bearer   t-1  '))).toBe('t-1');
    expect(auth.extractBearer(header('Basic t-1'))).toBeNull();
    expect(auth.extractBearer(as())).toBeNull();
  });
});

describe("validateBearer with the site's client id (D74): a token another app was issued is nobody", () => {
  beforeEach(() => {
    auth.useClientId({ DISCORD_CLIENT_ID: SITE_APP });
  });

  it("takes the site's own tokens, asks which app once, and keeps the answer for a minute with the user", async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.UTC(2030, 2, 14, 12, 0, 0));
    expect((await auth.validateBearer('t-member'))?.discord_id).toBe(MEMBER);
    await auth.validateBearer('t-member');
    expect(asked).toEqual(['GET https://discord.com/api/users/@me', 'GET https://discord.com/api/oauth2/@me']);
    vi.setSystemTime(Date.UTC(2030, 2, 14, 12, 1, 1));
    await auth.validateBearer('t-member');
    expect(asked).toHaveLength(4);
  });

  it("is nobody for another app's token, the moderators' included, and keeps nothing of it", async () => {
    for (const token of ['t-member-elsewhere', 't-admin-elsewhere', 't-member-elsewhere']) expect(await auth.validateBearer(token), token).toBeNull();
    // asked afresh each time: a refusal is never kept
    expect(asked.filter((a) => a.includes('oauth2'))).toHaveLength(3);
    expect(await auth.validateBearer('t-admin')).not.toBeNull();
  });

  it("fails closed when Discord can't say which app: down, unreachable or garbled, and none of that is kept", async () => {
    for (const state of ['down', 'unreachable', 'garbled'] as const) {
      discord.app = state;
      expect(await auth.validateBearer('t-member'), state).toBeNull();
    }
    discord.app = 'ok';
    expect((await auth.validateBearer('t-member'))?.discord_id).toBe(MEMBER);
  });

  it('never serves a user kept without the check once the Worker has an app, nor one kept for another app', async () => {
    auth.useClientId({});
    expect((await auth.validateBearer('t-member-elsewhere'))?.discord_id).toBe(MEMBER);
    auth.useClientId({ DISCORD_CLIENT_ID: SITE_APP });
    expect(await auth.validateBearer('t-member-elsewhere')).toBeNull();
    auth.useClientId({ DISCORD_CLIENT_ID: OTHER_APP });
    expect((await auth.validateBearer('t-member-elsewhere'))?.discord_id).toBe(MEMBER);
    auth.useClientId({ DISCORD_CLIENT_ID: SITE_APP });
    expect(await auth.validateBearer('t-member-elsewhere')).toBeNull();
  });

  it('refuses it everywhere the sign-in is asked: checkScope sees nobody signed in, so a member of the server gets "sign in"', async () => {
    const refused = await scope.checkScope(as('t-member-elsewhere'), env(), scope.serverScope('SERVER-A'), null);
    expect([refused?.status, await refused?.json()]).toEqual([401, { code: 'sign_in', message: expect.any(String) }]);
    // a moderator with another app's token reads no server's thing either
    const mod = await scope.checkScope(as('t-admin-elsewhere'), MODERATORS, scope.serverScope('SERVER-A'), null);
    expect(mod?.status).toBe(401);
    expect(await scope.checkScope(as('t-member'), env(), scope.serverScope('SERVER-A'), null)).toBeNull();
  });
});

describe('the moderators: the ADMIN_DISCORD_IDS secret, and only that', () => {
  it('reads the comma-separated ids, trimmed, blanks skipped', () => {
    expect([...admins.adminIds(env(` ${ADMIN} , ${OWNER},,`))]).toEqual([ADMIN, OWNER]);
    expect(admins.isAdmin(MODERATORS, ADMIN)).toBe(true);
    expect(admins.isAdmin(MODERATORS, OWNER)).toBe(false);
  });

  it('has nobody without it, and no id is a moderator by being blank', () => {
    expect(admins.isAdmin(env(), ADMIN)).toBe(false);
    expect(admins.isAdmin(env(''), ADMIN)).toBe(false);
    expect(admins.isAdmin(env(','), '')).toBe(false);
    expect(admins.isAdmin(MODERATORS, null)).toBe(false);
  });
});

describe('serverScope: what a server label names', () => {
  it('a known server by its label, an alias or its id; nothing for a blank; and a label nobody knows', () => {
    const server = { kind: 'server', server: expect.objectContaining({ id: 'guild-a', label: 'SERVER-A' }) };
    expect(scope.serverScope('SERVER-A')).toEqual(server);
    expect(scope.serverScope(' server-a-cord ')).toEqual(server);
    expect(scope.serverScope('guild-a')).toEqual(server);
    expect(scope.serverScope(undefined)).toEqual({ kind: 'open' });
    expect(scope.serverScope('  ')).toEqual({ kind: 'open' });
    expect(scope.serverScope('NOT-A-SERVER')).toEqual({ kind: 'unknown', label: 'NOT-A-SERVER' });
  });
});

describe("checkScope: a server's things are for its members, its owner and the moderators", () => {
  const inA = () => scope.serverScope('SERVER-A');
  const refusal = async (res: Response | null) =>
    res && { status: res.status, body: await res.json(), cache: res.headers.get('Cache-Control'), retryAfter: res.headers.get('Retry-After') };

  it('lets anyone see what is in no server, without asking Discord', async () => {
    expect(await scope.checkScope(as(), MODERATORS, { kind: 'open' }, OWNER)).toBeNull();
    expect(asked).toEqual([]);
  });

  it("asks a signed-out caller, or one with a token Discord won't take, to sign in", async () => {
    const signIn = {
      status: 401,
      body: { code: 'sign_in', message: 'This board belongs to a Discord server. Sign in so I can check you are in it.' },
      cache: 'no-store, max-age=0',
      retryAfter: null,
    };
    expect(await refusal(await scope.checkScope(as(), MODERATORS, inA(), OWNER))).toEqual(signIn);
    expect(await refusal(await scope.checkScope(as('t-unknown'), MODERATORS, inA(), OWNER))).toEqual(signIn);
  });

  it("lets a member in, and refuses someone who isn't one", async () => {
    expect(await scope.checkScope(as('t-member'), MODERATORS, inA(), OWNER)).toBeNull();
    expect(await refusal(await scope.checkScope(as('t-outsider'), MODERATORS, inA(), OWNER))).toEqual({
      status: 403,
      body: { code: 'not_member', message: "This board belongs to a Discord server you're not in." },
      cache: 'no-store, max-age=0',
      retryAfter: null,
    });
  });

  it("asks for a reconnect when the token can't list servers, and says when Discord can't", async () => {
    expect(await refusal(await scope.checkScope(as('t-no-scope'), MODERATORS, inA(), OWNER))).toMatchObject({ status: 403, body: { code: 'reconnect' } });
    discord.guilds = 'down';
    expect(await refusal(await scope.checkScope(as('t-member'), MODERATORS, inA(), OWNER))).toEqual({
      status: 503,
      body: { code: 'unavailable', message: "Couldn't check your Discord servers just now. Try again in a moment." },
      cache: 'no-store, max-age=0',
      retryAfter: '5',
    });
  });

  it("lets the owner and the moderators in without being in it, and without asking for anyone's servers", async () => {
    expect(await scope.checkScope(as('t-owner'), MODERATORS, inA(), OWNER)).toBeNull();
    expect(await scope.checkScope(as('t-admin'), MODERATORS, inA(), OWNER)).toBeNull();
    expect(asked.filter((a) => a.includes('/guilds'))).toEqual([]);
  });

  it('makes nobody a moderator but by the secret', async () => {
    expect(await refusal(await scope.checkScope(as('t-admin'), env(), inA(), OWNER))).toMatchObject({ status: 403, body: { code: 'not_member' } });
    expect(await refusal(await scope.checkScope(as('t-admin'), env(OWNER), inA(), null))).toMatchObject({ status: 403, body: { code: 'not_member' } });
  });

  it('fails closed on a label nobody knows: only the owner and the moderators get in', async () => {
    const unknown = scope.serverScope('NOT-A-SERVER');
    expect(await refusal(await scope.checkScope(as('t-member'), MODERATORS, unknown, OWNER))).toMatchObject({ status: 403, body: { code: 'not_member' } });
    expect(await scope.checkScope(as('t-owner'), MODERATORS, unknown, OWNER)).toBeNull();
    expect(await scope.checkScope(as('t-admin'), MODERATORS, unknown, OWNER)).toBeNull();
  });

  it('has no owner for something nobody owns (a season): a missing owner id matches nobody', async () => {
    expect(await refusal(await scope.checkScope(as('t-outsider'), MODERATORS, inA(), null))).toMatchObject({ status: 403, body: { code: 'not_member' } });
  });

  it('takes a caller already resolved, without asking Discord who they are again', async () => {
    const user = { discord_id: MEMBER, username: 'player-b', global_name: null, avatar: null };
    expect(await scope.checkScope(as('t-member'), MODERATORS, inA(), OWNER, user)).toBeNull();
    expect(asked).toEqual(['GET https://discord.com/api/users/@me/guilds?limit=200']);
  });
});
