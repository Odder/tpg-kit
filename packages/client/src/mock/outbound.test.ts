// A real Worker on the mock's world: `realWorker` gets the Worker's routes in the fake's
// place, and `control.outbound` answers the Worker's own requests (Discord's API, the upstreams, the
// bot) from the same world, through the same faults.
import { describe, expect, it } from 'vitest';
import { createMockApi, MOCK_DISCORD_APP_ID, MOCK_URLS } from './index';

const BASE = MOCK_URLS.worker;
const auth = (token: string) => ({ headers: { Authorization: `Bearer ${token}` } });
const discord = (path: string, init: RequestInit = {}) => new Request(`https://discord.com/api${path}`, init);

describe('realWorker', () => {
  it("gets the Worker's routes as a browser sends them, Origin set; a fault still answers in its place", async () => {
    const seen: string[] = [];
    const { control } = createMockApi({
      origin: 'https://site.example.invalid',
      realWorker: async (request) => {
        seen.push(`${request.method} ${request.url} ${request.headers.get('Origin')} ${request.method === 'PUT' ? await request.text() : ''}`.trim());
        return new Response('from the real one', { status: 299 });
      },
    });
    const res = await control.fetch(`${BASE}/csvs/me`, { method: 'PUT', body: 'a body' });
    expect([res.status, await res.text()]).toEqual([299, 'from the real one']);
    await control.fetch(`${BASE}/csvs`);
    expect(seen).toEqual([`PUT ${BASE}/csvs/me https://site.example.invalid a body`, `GET ${BASE}/csvs https://site.example.invalid`]);
    expect(control.requests().map((r) => r.route)).toEqual(['PUT /csvs/me', 'GET /csvs']);
    control.fail('GET /csvs', { status: 503, body: 'down' }, { times: 1 });
    const faulted = await control.fetch(`${BASE}/csvs`);
    expect([faulted.status, seen.length]).toEqual([503, 2]);
  });
});

describe("control.outbound: Discord's API", () => {
  it('says who a token is, and 401s one that expired', async () => {
    const { control } = createMockApi({ signedInAs: 'owner' });
    const token = control.session()!.token;
    const me = await control.outbound(discord('/users/@me', auth(token)));
    expect(me.status).toBe(200);
    expect(await me.json()).toMatchObject({ id: control.cast.owner.id, username: control.cast.owner.username });
    control.expireSession();
    expect((await control.outbound(discord('/users/@me', auth(token)))).status).toBe(401);
    expect((await control.outbound(discord('/users/@me'))).status).toBe(401);
  });

  it("keeps a 'worker *' fault off Discord's routes: the Worker's own requests to Discord answer as before; 'discord *' doesn't", async () => {
    const { control } = createMockApi({ signedInAs: 'member' });
    const token = control.session()!.token;
    const asks = () =>
      Promise.all([
        control.outbound(discord('/users/@me', auth(token))),
        control.outbound(discord('/users/@me/guilds?limit=200', auth(token))),
        control.outbound(discord('/oauth2/@me', auth(token))),
      ]);
    control.fail('worker *', { status: 503 });
    expect((await asks()).map((r) => r.status)).toEqual([200, 200, 200]);
    // the fault is still there, for the Worker's own routes
    expect((await control.fetch(`${BASE}/csvs`)).status).toBe(503);
    control.fail('discord *', { status: 502 }, { times: 3 });
    expect((await asks()).map((r) => r.status)).toEqual([502, 502, 502]);
    expect(
      control
        .requests()
        .filter((r) => r.from === 'worker')
        .map((r) => [r.route, r.faulted]),
    ).toEqual([
      ['discord GET /users/@me', false],
      ['discord GET /users/@me/guilds', false],
      ['discord GET /oauth2/@me', false],
      ['discord GET /users/@me', true],
      ['discord GET /users/@me/guilds', true],
      ['discord GET /oauth2/@me', true],
    ]);
  });

  it("lists a member's servers, 403s a session without the guilds scope, 503s while Discord is down", async () => {
    const { control } = createMockApi({ signedInAs: 'member' });
    const token = control.session()!.token;
    const list = (await (await control.outbound(discord('/users/@me/guilds?limit=200', auth(token)))).json()) as { id: string }[];
    expect(list.map((g) => g.id)).toEqual(control.cast.member.guilds);
    control.discord({ guilds: 'unavailable' });
    expect((await control.outbound(discord('/users/@me/guilds?limit=200', auth(token)))).status).toBe(503);
    control.discord({ guilds: 'ok' });
    control.updateUser('member', { guildsScope: false });
    expect((await control.outbound(discord('/users/@me/guilds?limit=200', auth(token)))).status).toBe(403);
  });

  it('names the app a token was issued to', async () => {
    const { control } = createMockApi({ signedInAs: 'owner' });
    const app = async () =>
      ((await (await control.outbound(discord('/oauth2/@me', auth(control.session()!.token)))).json()) as { application: { id: string } }).application.id;
    expect(await app()).toBe(MOCK_DISCORD_APP_ID);
    control.signIn('owner', { foreignApp: true });
    expect(await app()).not.toBe(MOCK_DISCORD_APP_ID);
  });

  it('renews a refresh token for the app, refuses a used one, and is a network failure when unreachable', async () => {
    const { control } = createMockApi({ signedInAs: 'owner' });
    const form = (refresh: string, clientId = MOCK_DISCORD_APP_ID) =>
      discord('/oauth2/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: clientId, client_secret: 'test-secret', grant_type: 'refresh_token', refresh_token: refresh }),
      });
    const refresh = control.session()!.refreshToken;
    const renewed = await control.outbound(form(refresh));
    expect(renewed.status).toBe(200);
    expect(await renewed.json()).toMatchObject({ token_type: 'Bearer' });
    const used = await control.outbound(form(refresh));
    expect([used.status, ((await used.json()) as { error: string }).error]).toEqual([400, 'invalid_grant']);
    expect((await control.outbound(form('anything', 'another-app'))).status).toBe(401);
    control.discord({ tokens: 'unreachable' });
    await expect(control.outbound(form('anything'))).rejects.toThrow(TypeError);
  });
});

describe('control.outbound: the upstreams and the bot', () => {
  it("answers the official API and Google Sheets from the world, through the passthroughs' faults", async () => {
    const { control } = createMockApi();
    const games = await control.outbound(new Request('https://travelpicsgame.com/api/v1/games'));
    expect(games.status).toBe(200);
    control.fail('official GET /games', { status: 429, body: 'slow down' }, { times: 1 });
    expect((await control.outbound(new Request('https://travelpicsgame.com/api/v1/games'))).status).toBe(429);
    control.fail('official GET /games', 'network', { times: 1 });
    await expect(control.outbound(new Request('https://travelpicsgame.com/api/v1/games'))).rejects.toThrow(TypeError);
    const sheet = await control.outbound(new Request('https://docs.google.com/spreadsheets/d/no-such-sheet/export?format=csv&gid=0'));
    expect(sheet.status).toBe(404);
    expect(
      control
        .requests()
        .filter((r) => r.from === 'worker')
        .map((r) => r.route),
    ).toEqual(['official GET /games', 'official GET /games', 'official GET /games', 'sheets GET /:sheetId/:gid']);
  });

  it("asks the bot at the bot's address, and can't reach anything else", async () => {
    const { control } = createMockApi();
    const res = await control.outbound(new Request(`${MOCK_URLS.bot}/v1/me`));
    expect(res.status).toBeGreaterThanOrEqual(400);
    control.fail('bot *', 'network');
    await expect(control.outbound(new Request(`${MOCK_URLS.bot}/v1/me`))).rejects.toThrow(TypeError);
    await expect(control.outbound(new Request('https://elsewhere.example.invalid/'))).rejects.toThrow(TypeError);
    expect(control.requests().at(-1)).toMatchObject({ from: 'worker', route: null, outcome: 'network' });
  });
});
