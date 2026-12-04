// The mock's own behaviour: the control API (people, worlds, faults, latency, the clock, reading the
// state), what it serves beyond the client's calls (the Fair Draw relays, the short-link redirect, a
// season's KML), every gallery state the README lists, and that its world is synthetic (D24). What
// each Worker route answers is the contract suite's (contract.test.ts).
import { createHash } from 'node:crypto';
import { contractRounds, fetchContractBeacon, hexToBytes, runContract, sha256, bytesToHex } from '@tpg-kit/fairdraw';
import { buildBracket, forecastBracket, fromSnapshot, TOURNAMENTS, toSnapshot } from '@tpg-kit/bracket';
import { createRng, parseWorldCupCsv, runTournamentSimulation } from '@tpg-kit/worldcup';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { snapshotToKML } from '@tpg-kit/board';
import { createTrackerImporter, fetchTrackers } from '@tpg-kit/browser/players';
import { fetchSheet } from '@tpg-kit/import';
import { BotApiError, CommunityApiError } from '../index';
import {
  boardSnapshot,
  CAST,
  createMockApi,
  MOCK_AREA_MAP,
  DRAND_ROUNDS,
  MOCK_BACKUP,
  MOCK_DATASET_SHEET,
  MOCK_EXPLORER_SEASON,
  MOCK_IDS,
  MOCK_SEASON_TOURNAMENTS,
  MOCK_SHORT_CODE,
  MOCK_TRACKERS,
  MOCK_TRACKERS_SHEET,
  MOCK_URLS,
  MOCK_WORLDCUP,
  mockContract,
  mockPlayerName,
  myMapsLink,
  RECORDED_DRAW_TIME,
  trackerMaps,
} from './index';

const g = globalThis as { window?: unknown };
beforeEach(() => {
  g.window = { location: { origin: MOCK_URLS.origin } };
});
afterEach(() => {
  delete g.window;
  vi.restoreAllMocks();
});

describe('createMockApi', () => {
  it('is the real client over the fakes, signed out, in the full world', async () => {
    const { api, control } = createMockApi();
    expect(api.kind).toBe('mock');
    expect(api.baseUrl).toBe(MOCK_URLS.worker);
    expect(control.session()).toBeNull();
    expect((await api.community.listCsvs()).length).toBe(2);
    expect(control.requests().map((r) => r.route)).toEqual(['GET /csvs']);
  });

  it('starts signed in when asked, and the client hands out that session', async () => {
    const { api, control } = createMockApi({ signedInAs: 'owner' });
    expect(control.session()?.userId).toBe(CAST.owner.id);
    expect(await api.withAuth((t) => api.community.getCurrentUser(t))).toMatchObject({ discord_id: CAST.owner.id, username: 'player-a' });
  });

  it('takes its URLs and origin as options, and a site without a bot', async () => {
    const { api, control } = createMockApi({
      origin: 'http://tpg.localhost:5200/',
      baseUrl: 'https://worker.example.invalid/',
      botUrl: null,
      signedInAs: 'member',
    });
    expect(control.origin).toBe('http://tpg.localhost:5200');
    expect(await api.shortLinks.shorten('http://tpg.localhost:5200/a')).toMatch(/^http:\/\/tpg\.localhost:5200\/s\/[A-Za-z0-9]{7}$/);
    await expect(api.bot.me()).rejects.toMatchObject({ status: 0, code: 'offline' });
    expect(control.requests()[0].url).toBe('https://worker.example.invalid/s');
  });

  it('runs the same way every time: the same steps, the same codes and tokens', async () => {
    const run = async () => {
      const { api, control } = createMockApi({ signedInAs: 'member' });
      const link = await api.shortLinks.create(`${MOCK_URLS.origin}/x`);
      const draw = await api.fairdraw.put(mockContract());
      await api.community.uploadCsv({ csv: 'lat,lng\n1,2\n', point_count: 1, countries: [], continents: [] }, control.session()!.token);
      return { link, code: draw.code, session: control.session(), state: control.state() };
    };
    expect(await run()).toEqual(await run());
  });
});

describe('people', () => {
  it('has the cast, and one allowlisted id left for registerUser', () => {
    const { control } = createMockApi();
    expect(Object.values(control.cast).map((u) => u.id)).toEqual(MOCK_IDS.slice(0, 6));
    const added = control.registerUser({ username: 'player-g', guilds: ['guild-c'] });
    expect(added.id).toBe(MOCK_IDS[6]);
    expect(() => control.registerUser({ username: 'player-h' })).toThrow(/All seven/);
  });

  it('refuses ids outside the synthetic series, and ids in use', () => {
    const { control } = createMockApi();
    expect(() => control.registerUser({ id: 'not-a-mock-id', username: 'x' })).toThrow(/isn't one of the synthetic ids/);
    expect(() => control.registerUser({ id: MOCK_IDS[0], username: 'x' })).toThrow(/in use/);
    expect(() => control.registerUser({ username: 'x', guilds: ['guild-a', '42'] })).toThrow(/aren't numbers/);
    expect(() => control.updateUser('member', { guilds: ['42'] })).toThrow(/aren't numbers/);
  });

  it('signs in and out, and a registered person can sign in', async () => {
    const { api, control } = createMockApi();
    control.registerUser({ username: 'player-g', guilds: ['guild-a'] });
    control.signIn(MOCK_IDS[6]);
    expect((await api.leaderboards.loadSnapshot('spring-cup')).status).toBe('ok');
    control.signOut();
    expect(await api.leaderboards.loadSnapshot('spring-cup')).toEqual({ status: 'denied', reason: 'sign_in' });
  });

  it('renews an expired session through POST /auth/refresh, and a revoked one signs out', async () => {
    const { api, control } = createMockApi({ signedInAs: 'owner' });
    const first = control.session()!.token;
    control.expireSession();
    expect(await api.withAuth((t) => api.backups.list(t))).toHaveLength(1);
    expect(control.session()!.token).not.toBe(first);
    expect(control.requests().map((r) => `${r.route} ${r.outcome}`)).toEqual([
      'GET /backups/me/contexts 401',
      'POST /auth/refresh 200',
      'GET /backups/me/contexts 200',
    ]);
    control.revokeSession();
    expect(await api.withAuth((t) => api.backups.list(t))).toBeNull();
    expect(control.session()).toBeNull();
  });

  it("changes someone's servers and scope", async () => {
    const { api, control } = createMockApi({ signedInAs: 'outsider' });
    expect(await api.leaderboards.loadSnapshot('spring-cup')).toEqual({ status: 'denied', reason: 'not_member' });
    control.updateUser('outsider', { guilds: ['guild-a'] });
    expect((await api.leaderboards.loadSnapshot('spring-cup')).status).toBe('ok');
    control.updateUser('outsider', { guildsScope: false });
    expect(await api.leaderboards.loadSnapshot('spring-cup')).toEqual({ status: 'denied', reason: 'reconnect' });
  });
});

describe('the world', () => {
  it('resets to the empty world, and back', async () => {
    const { api, control } = createMockApi({ signedInAs: 'owner' });
    control.reset('empty');
    expect(control.session()).toBeNull();
    const t = control.signIn('owner');
    expect(await api.community.listCsvs(t)).toEqual([]);
    expect(await api.leaderboards.directory(t)).toEqual([]);
    expect(await api.backups.list(t)).toEqual([]);
    expect(await api.leaderboards.get('spring-cup', t)).toBeNull();
    await expect(api.seasons.load('synthetic-season-a')).rejects.toThrow('Unknown season: synthetic-season-a');
    control.reset();
    expect(await api.community.listCsvs()).toHaveLength(2);
  });

  it('can be edited directly, and read as plain data', async () => {
    const { api, control } = createMockApi();
    control.edit((s) => s.csvs.clear());
    expect(await api.community.listCsvs()).toEqual([]);
    const state = control.state() as { csvs: object; boards: Record<string, unknown> };
    expect(state.csvs).toEqual({});
    expect(Object.keys(state.boards)).toContain('spring-cup');
    expect(JSON.parse(JSON.stringify(state))).toEqual(state);
  });

  it("moves its clock, and the Worker's rate limits with it", async () => {
    const { api, control } = createMockApi({ signedInAs: 'owner' });
    const t = control.session()!.token;
    const csv = { csv: 'lat,lng\n1,2\n', point_count: 1, countries: [], continents: [] };
    await api.community.uploadCsv(csv, t);
    await expect(api.community.uploadCsv(csv, t)).rejects.toMatchObject({ status: 429, retryAfterMs: 5000 });
    control.advance(2_000);
    await expect(api.community.uploadCsv(csv, t)).rejects.toMatchObject({ status: 429, retryAfterMs: 3000 });
    control.advance(3_000);
    expect((await api.community.uploadCsv(csv, t)).last_updated_ms).toBe(control.clock.now());
  });

  it('serves the seeded backup, whose hashes are right', () => {
    expect(createHash('sha256').update(MOCK_BACKUP.blob).digest('hex')).toBe(MOCK_BACKUP.blobHash);
    expect(createHash('sha256').update(MOCK_BACKUP.manifest.yaml).digest('hex')).toBe(MOCK_BACKUP.manifest.contentHash);
    expect(MOCK_BACKUP.manifest.blobs[MOCK_BACKUP.blobHash]).toBe(new TextEncoder().encode(MOCK_BACKUP.blob).length);
  });

  it("answers a known player's submissions with an empty list when they have none, and an unknown id with a 404", async () => {
    const { api } = createMockApi();
    expect((await api.games.fetchUserSubmissions(CAST.owner.id)).map((s) => [s.game, s.round])).toEqual([
      [1, 1],
      [1, 4],
    ]);
    for (const who of ['member', 'outsider', 'admin', 'noScope', 'host'] as const) expect(await api.games.fetchUserSubmissions(CAST[who].id)).toEqual([]);
    await expect(api.games.fetchUserSubmissions(MOCK_IDS[6])).rejects.toThrow(`HTTP 404 for submissions/user/${MOCK_IDS[6]}`);
  });
});

describe('faults and latency', () => {
  it('answers a route with any status, for good or a number of times', async () => {
    const { api, control } = createMockApi();
    control.fail('GET /csvs', { status: 500, body: 'Internal error' }, { times: 1 });
    await expect(api.community.listCsvs()).rejects.toThrow('List failed: 500');
    expect(await api.community.listCsvs()).toHaveLength(2);
    control.fail('GET /csvs', { status: 502 });
    await expect(api.community.listCsvs()).rejects.toThrow('List failed: 502');
    await expect(api.community.listCsvs()).rejects.toThrow('List failed: 502');
    control.clearFaults();
    expect(await api.community.listCsvs()).toHaveLength(2);
  });

  it('a body and headers come through (a 429 with Retry-After)', async () => {
    const { api, control } = createMockApi({ signedInAs: 'member' });
    control.fail('PUT /csvs/me', { status: 429, body: 'Too many uploads — slow down', headers: { 'Retry-After': '9' } });
    await expect(
      api.community.uploadCsv({ csv: 'lat,lng\n1,2\n', point_count: 1, countries: [], continents: [] }, control.session()!.token),
    ).rejects.toMatchObject({
      message: 'Upload failed: 429 — Too many uploads — slow down',
      retryAfterMs: 9000,
    });
  });

  it('a network failure, and malformed JSON', async () => {
    const { api, control } = createMockApi();
    control.fail('GET /csvs', 'network', { times: 1 });
    await expect(api.community.listCsvs()).rejects.toBeInstanceOf(TypeError);
    control.fail('GET /csvs', 'malformed', { times: 1 });
    await expect(api.community.listCsvs()).rejects.toBeInstanceOf(SyntaxError);
    expect(control.requests().map((r) => [r.outcome, r.faulted])).toEqual([
      ['network', true],
      [200, true],
    ]);
  });

  it('a whole service, or everything: the bot down, the site offline', async () => {
    const { api, control } = createMockApi({ signedInAs: 'member' });
    control.fail('bot *', 'network');
    await expect(api.bot.me()).rejects.toEqual(new BotApiError(0, 'offline', "I can't reach the TPG bot right now. I'll keep trying."));
    expect(await api.leaderboards.loadLiveFeed('spring-cup')).toMatchObject({ status: 'ok', feed: { round: null, paused: 'bot' } });
    control.fail('*', 'network');
    expect(await api.leaderboards.loadLiveFeed('spring-cup')).toEqual({ status: 'unreachable' });
    expect(await api.games.fetchCommunityBoards()).toHaveLength(5);
  });

  it("a fault on the official API comes through the Worker's passthrough", async () => {
    const { api, control } = createMockApi();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    control.fail('official GET /pending/:game', { status: 404, body: 'Not found' });
    expect(await api.games.fetchPending(1)).toEqual([]);
    expect(
      control
        .requests()
        .filter((r) => r.from === 'worker')
        .map((r) => r.route),
    ).toEqual(['official GET /pending/:game']);
  });

  it('adds latency, and never answers until the request is aborted', async () => {
    const { api, control } = createMockApi();
    control.latency(30, 'GET /csvs');
    const started = Date.now();
    await api.community.listCsvs();
    expect(Date.now() - started).toBeGreaterThanOrEqual(25);
    control.latency('never', 'official GET /games');
    control.latency('never', 'GET /official/*');
    const ctl = new AbortController();
    const pending = api.games.fetchGames(ctl.signal);
    ctl.abort();
    await expect(pending).rejects.toThrow('aborted');
    expect(control.requests().at(-1)?.outcome).toBe('aborted');
  });

  it("can't reach a host nobody fakes", async () => {
    const { control } = createMockApi();
    await expect(control.fetch('https://elsewhere.example.invalid/x')).rejects.toBeInstanceOf(TypeError);
    expect(control.requests().at(-1)).toMatchObject({ route: null, outcome: 'network' });
  });
});

describe('beyond the client', () => {
  it("verifies a Fair Draw on the relays' recorded round: real public randomness", async () => {
    const { api, control } = createMockApi();
    const contract = (await api.fairdraw.get('MockDraw1'))!;
    expect(contract.target.drawTimeUtc).toBe(new Date(RECORDED_DRAW_TIME).toISOString());
    expect(contractRounds(contract)).toEqual([DRAND_ROUNDS[0].round]);
    const beacon = await fetchContractBeacon(contract, { fetch: control.fetch });
    expect(beacon.randomness).toEqual([bytesToHex(sha256(hexToBytes(DRAND_ROUNDS[0].signature)))]);
    expect(beacon.relays).toHaveLength(4);
    expect(await runContract(contract, beacon.randomness)).toHaveLength(2);
  });

  it("a round the relays haven't got fails the beacon", async () => {
    const { control } = createMockApi();
    const contract = { ...mockContract(), target: { ...mockContract().target, drawTimeUtc: '2030-01-01T00:00:00.000Z' } };
    await expect(fetchContractBeacon(contract, { fetch: control.fetch })).rejects.toThrow(/only 0 relay\(s\) matched/);
  });

  it('follows a short link: a 302 to where it points', async () => {
    const { api, control } = createMockApi();
    const res = await control.fetch(api.shortLinks.redirectUrl(MOCK_SHORT_CODE), { redirect: 'manual' });
    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe(`${MOCK_URLS.origin}/analysis/proximity?s=mock-share`);
    expect((await control.fetch(api.shortLinks.redirectUrl('NopeAbc'))).status).toBe(404);
  });

  it("serves a season's KML to its server's members, and its downloads to anyone", async () => {
    const { api, control } = createMockApi();
    expect((await control.fetch(api.seasons.kmlUrl('synthetic-season-a'))).status).toBe(401);
    const member = control.tokenFor('member');
    const kml = await control.fetch(api.seasons.kmlUrl('synthetic-season-a'), { headers: { Authorization: `Bearer ${member}` } });
    expect(kml.status).toBe(200);
    expect(await kml.text()).toContain('<kml');
    const [rounds] = await api.seasons.downloads('synthetic-season-a');
    expect(await (await control.fetch(rounds.url)).text()).toBe('round,label,country\n1,Round 1,FR\n2,Final,IT\n');
  });

  it("answers a browser's preflight, and puts the Worker's CORS headers on every answer", async () => {
    const { control } = createMockApi();
    expect((await control.fetch(`${MOCK_URLS.worker}/csvs`, { method: 'OPTIONS' })).status).toBe(204);
    const res = await control.fetch(`${MOCK_URLS.worker}/csvs`);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(MOCK_URLS.origin);
    expect(res.headers.get('Cross-Origin-Resource-Policy')).toBe('cross-origin');
  });

  it("reads the round in play as the Worker does: the bot's event feed first, then the season, the round and its posts", async () => {
    const { api, control } = createMockApi({ signedInAs: 'member' });
    expect((await api.leaderboards.loadLiveFeed('spring-cup')).status).toBe('ok');
    const reads = () =>
      control
        .requests()
        .filter((r) => r.from === 'worker')
        .map((r) => `${r.route} ${new URL(r.url).search}`);
    expect(reads()).toEqual([
      'bot GET /v1/guilds/:guild/games/:game/events ?limit=100',
      'bot GET /v1/guilds/:guild/seasons/:season ',
      'bot GET /v1/guilds/:guild/rounds/:round ',
      'bot GET /v1/guilds/:guild/rounds/:round/submissions ',
      'bot GET /v1/guilds/:guild/rounds/:round/submissions ?cursor=c2',
    ]);
  });

  it("pages the event feed (100 at a time) and pauses on a feed that isn't one", async () => {
    const { api, control } = createMockApi({ signedInAs: 'member' });
    control.setBotEvents(
      'game-1',
      Array.from({ length: 150 }, () => ({ type: 'submission.created' })),
    );
    expect((await api.leaderboards.loadLiveFeed('spring-cup')).status).toBe('ok');
    expect(
      control
        .requests()
        .filter((r) => r.route?.endsWith('/events'))
        .map((r) => new URL(r.url).search),
    ).toEqual(['?limit=100', '?limit=100&after=event-2s']);
    control.fail('bot GET /v1/guilds/:guild/games/:game/events', 'malformed', { times: 1 });
    expect(await api.leaderboards.loadLiveFeed('spring-cup')).toMatchObject({ status: 'ok', feed: { round: null, paused: 'bot' } });
    control.fail('bot GET /v1/guilds/:guild/games/:game/events', { status: 200, body: { events: [{ id: 'x' }], cursor: null } }, { times: 1 });
    expect(await api.leaderboards.loadLiveFeed('spring-cup')).toMatchObject({ feed: { round: null, paused: 'bot' } });
  });

  it("the event feed itself: a host's or a game key's, after a cursor", async () => {
    const { control } = createMockApi();
    control.setBotEvents('game-1', [{ type: 'round.open' }, { type: 'submission.created' }]);
    const read = (query: string, key = 'tpgb_mocklivekeyaaaaaaaaaaaa') =>
      control.fetch(`${MOCK_URLS.bot}/v1/guilds/guild-a/games/game-1/events${query}`, { headers: { Authorization: `Bearer ${key}` } });
    expect(await (await read('?limit=100')).json()).toMatchObject({ events: [{ id: 'event-1' }, { id: 'event-2' }], cursor: 'event-2' });
    expect(await (await read('?limit=100&after=event-2')).json()).toEqual({ events: [], cursor: 'event-2' });
    expect((await read('?after=nope')).status).toBe(400);
    expect((await read('', 'tpgb_unknown')).status).toBe(401);
  });

  it("the bot's photos, keys and the live round's reading of them", async () => {
    const { api, control } = createMockApi({ signedInAs: 'owner' });
    const photo = await api.bot.photo('guild-a', 'photo-1', 'thumb');
    expect(photo.type).toBe('image/svg+xml');
    const key = await api.bot.createGameKey('guild-a', 'game-1', { scopes: ['read:submissions'], days: 30 });
    expect(key.key).toMatch(/^tpgb_/);
    expect((await api.bot.gameKeys('guild-a', 'game-1')).map((k) => k.id)).toEqual(['key-1', key.id]);
    await api.bot.revokeKey('guild-a', 'key-1');
    // The board's live round reads with key-1, which the bot now refuses.
    control.signIn('member');
    expect(await api.leaderboards.loadLiveFeed('spring-cup')).toMatchObject({ status: 'ok', feed: { round: null, paused: 'key' } });
  });

  it('an action with the same Idempotency-Key is answered once', async () => {
    const { api, control } = createMockApi({ signedInAs: 'owner' });
    await api.bot.action('guild-a', 'round.close', { roundId: 'round-2' });
    expect((control.state() as { bot: { rounds: Record<string, { status: string }> } }).bot.rounds['round-2'].status).toBe('closed');
    await expect(api.bot.action('guild-a', 'nope', {})).rejects.toMatchObject({ status: 404, code: 'unknown_action' });
  });

  it("opens and closes a game's round without naming one, as the host tool's bot store does", async () => {
    const { api, control } = createMockApi({ signedInAs: 'host' });
    const rounds = () =>
      (control.state() as { bot: { rounds: Record<string, { status: string; title: string; closes_at: string | null; targets: unknown[] }> } }).bot.rounds;
    await expect(api.bot.action('guild-a', 'round.open', { gameId: 'game-1', title: 'Round 4', targets: [] })).rejects.toMatchObject({
      status: 409,
      code: 'round_open',
    });
    expect(await api.bot.action('guild-a', 'round.close', { gameId: 'game-1' })).toEqual({ outcome: 'none' });
    expect(rounds()['round-2'].status).toBe('closed');
    await expect(api.bot.action('guild-a', 'round.close', { gameId: 'game-1' })).rejects.toMatchObject({ status: 409, code: 'no_open_round' });
    const opened = await api.bot.action('guild-a', 'round.open', {
      gameId: 'game-1',
      title: 'Round 4',
      lastsMs: 3_600_000,
      quiet: true,
      targets: [
        { type: 'point', at: { lat: 1, lon: 2 } },
        {
          type: 'line',
          path: [
            { lat: 0, lon: 0 },
            { lat: 1, lon: 1 },
          ],
        },
      ],
    });
    expect(opened).toEqual({ roundId: 'round-4', title: 'Round 4', posted: 'off' });
    expect(rounds()['round-4']).toMatchObject({ status: 'open', title: 'Round 4', closes_at: '2030-03-14T13:00:00.000Z' });
    expect(rounds()['round-4'].targets).toEqual([
      { id: 'round-4-target-1', position: 0, geometry: { type: 'point', at: { lat: 1, lon: 2 } }, visibility: 'public' },
      {
        id: 'round-4-target-2',
        position: 1,
        geometry: {
          type: 'line',
          path: [
            { lat: 0, lon: 0 },
            { lat: 1, lon: 1 },
          ],
        },
        visibility: 'public',
      },
    ]);
    expect(await api.bot.action('guild-a', 'round.close', { gameId: 'game-1', text: 'That was it.' })).toEqual({ outcome: 'posted' });
    await expect(api.bot.action('guild-a', 'round.open', { gameId: 'game-9' })).rejects.toMatchObject({ status: 404 });
  });

  it("takes a host's decisions on a post, as the host tool's Review sends them", async () => {
    const { api, control } = createMockApi({ signedInAs: 'host' });
    const post = (id: string) =>
      (
        control.state() as {
          bot: {
            submissions: Record<
              string,
              {
                id: string;
                status: string;
                reason: string | null;
                version: number;
                heldEdit: boolean;
                entries: { effective: { lat: number; lon: number } }[];
              }[]
            >;
          };
        }
      ).bot.submissions['round-2'].find((p) => p.id === id);
    expect(await api.bot.action('guild-a', 'submission.verify', { submissionId: 'sub-3', expected_version: 1 })).toEqual({ version: 2 });
    expect(post('sub-3')).toMatchObject({ status: 'verified', reason: null, version: 2 });
    await expect(api.bot.action('guild-a', 'submission.reject', { submissionId: 'sub-3', expected_version: 1, reason: 'Too late' })).rejects.toMatchObject({
      status: 409,
      code: 'stale',
    });
    expect(await api.bot.action('guild-a', 'submission.reject', { submissionId: 'sub-3', expected_version: 2, reason: 'Not in the area' })).toEqual({
      version: 3,
    });
    expect(post('sub-3')).toMatchObject({ status: 'rejected', reason: 'Not in the area' });
    expect(await api.bot.action('guild-a', 'submission.reopen', { submissionId: 'sub-3', expected_version: 3 })).toEqual({ version: 4 });
    expect(post('sub-3')?.status).toBe('seen');
    expect(await api.bot.action('guild-a', 'submission.request_edit', { submissionId: 'sub-5', expected_version: 1, reason: 'Which spot?' })).toEqual({
      version: 2,
    });
    expect(post('sub-5')).toMatchObject({ status: 'needs_edit', reason: 'Which spot?' });
    expect(await api.bot.action('guild-a', 'submission.ignore', { submissionId: 'sub-2', expected_version: 1 })).toEqual({ version: 2 });
    expect(post('sub-2')?.status).toBe('ignored');
    expect(await api.bot.action('guild-a', 'submission.accept_edit', { submissionId: 'sub-2', expected_version: 2 })).toEqual({ version: 3 });
    expect(post('sub-2')).toMatchObject({ status: 'ignored', heldEdit: false });
    expect(await api.bot.action('guild-a', 'entry.correct', { submissionId: 'sub-2', expected_version: 3, lat: 41.9, lon: 12.5 })).toEqual({ version: 4 });
    expect(post('sub-2')?.entries[0].effective).toMatchObject({ lat: 41.9, lon: 12.5 });
    await expect(api.bot.action('guild-a', 'submission.verify', { submissionId: 'sub-99', expected_version: 1 })).rejects.toMatchObject({ status: 404 });
  });

  it("takes them as the bot's actions.ts does: the version required, a reason of 3 to 200, a coordinate to verify, a held edit applied", async () => {
    const { api, control } = createMockApi({ signedInAs: 'host' });
    const post = (id: string) =>
      (
        control.state() as {
          bot: {
            submissions: Record<
              string,
              { id: string; text: string | null; version: number; heldEdit: boolean; entries: { effective: { lat: number | null; lon: number | null } }[] }[]
            >;
          };
        }
      ).bot.submissions['round-2'].find((p) => p.id === id);
    await expect(api.bot.action('guild-a', 'submission.verify', { submissionId: 'sub-3' })).rejects.toMatchObject({ status: 400, code: 'invalid' });
    for (const reason of [undefined, 'No', ' x ', 'x'.repeat(201)]) {
      await expect(api.bot.action('guild-a', 'submission.reject', { submissionId: 'sub-3', expected_version: 1, reason })).rejects.toMatchObject({
        status: 400,
        code: 'invalid',
      });
    }
    expect(await api.bot.action('guild-a', 'submission.request_edit', { submissionId: 'sub-3', expected_version: 1, reason: 'Who?' })).toEqual({ version: 2 });
    control.edit((state) => {
      const posts = state.bot.submissions.get('round-2')!;
      posts.splice(
        posts.findIndex((p) => p.id === 'sub-5'),
        1,
        { ...posts.find((p) => p.id === 'sub-5')!, entries: [], heldEdit: true },
      );
      state.bot.heldEdits.set('sub-5', {
        text: '41.6, 12.1',
        entries: [
          {
            id: 'entry-5b',
            position: 0,
            corrected: null,
            effective: { lat: 41.6, lon: 12.1, player: null },
            observedName: null,
            viaMention: false,
            sourceLine: '41.6, 12.1',
          },
        ],
      });
    });
    await expect(api.bot.action('guild-a', 'submission.verify', { submissionId: 'sub-5', expected_version: 1 })).rejects.toMatchObject({
      status: 400,
      code: 'invalid',
    });
    expect(await api.bot.action('guild-a', 'submission.accept_edit', { submissionId: 'sub-5', expected_version: 1 })).toEqual({ version: 2 });
    expect(post('sub-5')).toMatchObject({ text: '41.6, 12.1', heldEdit: false, entries: [{ effective: { lat: 41.6, lon: 12.1 } }] });
    expect(await api.bot.action('guild-a', 'submission.verify', { submissionId: 'sub-5', expected_version: 2 })).toEqual({ version: 3 });
  });

  it("starts a game in a thread and renames one, as the host tool's bot card does: people only", async () => {
    const { api, control } = createMockApi({ signedInAs: 'host' });
    const created = await api.bot.action('guild-a', 'game.create', { thread: 'https://discord.com/channels/guild-a/thread-9', title: ' Cup B ' });
    expect(created).toEqual({ gameId: 'game-2', title: 'Cup B', seasonId: 'season-2', seasonNumber: 1, threadId: 'thread-9' });
    expect(await api.bot.game('guild-a', 'game-2')).toMatchObject({
      title: 'Cup B',
      seasons: [{ id: 'season-2', number: 1, status: 'active', thread_id: 'thread-9' }],
    });
    await expect(api.bot.action('guild-a', 'game.create', { thread: 'thread-9', title: 'Cup C' })).rejects.toMatchObject({ status: 409 });
    await expect(api.bot.action('guild-a', 'game.create', { thread: 'thread-8', title: '' })).rejects.toMatchObject({ status: 400, code: 'invalid' });
    expect(await api.bot.action('guild-a', 'game.rename', { gameId: 'game-1', title: 'Game One' })).toEqual({ gameId: 'game-1', title: 'Game One' });
    expect(await api.bot.game('guild-a', 'game-1')).toMatchObject({ title: 'Game One' });
    await expect(api.bot.action('guild-a', 'game.rename', { gameId: 'game-1', title: 'x'.repeat(101) })).rejects.toMatchObject({
      status: 400,
      code: 'invalid',
    });
    const { key } = await api.bot.createGameKey('guild-a', 'game-1', { scopes: ['act'], days: 1 });
    const asKey = await control.fetch(`${MOCK_URLS.bot}/v1/guilds/guild-a/actions/game.rename`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Idempotency-Key': 'by-key', 'Content-Type': 'application/json' },
      body: JSON.stringify({ gameId: 'game-1', title: 'By a key' }),
    });
    expect(asKey.status).toBe(403);
  });

  it("takes the messages the host tool's Communications page sends through the bot", async () => {
    const { api, control } = createMockApi({ signedInAs: 'host' });
    expect(await api.bot.action('guild-a', 'round.announce', { gameId: 'game-1', text: 'Thanks for playing!' })).toEqual({ posted: 'ok' });
    expect(await api.bot.action('guild-a', 'round.remind', { gameId: 'game-1', text: 'Still waiting on you', userIds: ['a', 'b'], confirmed: true })).toEqual({
      pinged: 2,
      pingedRole: false,
      posted: 'ok',
    });
    // The words are optional (the bot then says its own).
    expect(await api.bot.action('guild-a', 'round.remind', { gameId: 'game-1' })).toEqual({ pinged: 0, pingedRole: false, posted: 'ok' });
    expect(await api.bot.action('guild-a', 'round.edit_post', { gameId: 'game-1', kind: 'start', text: 'Round 2 is open', roundId: 'round-2' })).toEqual({});
    expect(await api.bot.action('guild-a', 'round.edit_post', { gameId: 'game-1', kind: 'end', text: 'Round 2 is closed' })).toEqual({});
    await expect(api.bot.action('guild-a', 'round.edit_post', { gameId: 'game-1', kind: 'rules', text: 'x', roundId: 'round-2' })).rejects.toMatchObject({
      status: 400,
      code: 'invalid',
    });
    await expect(api.bot.action('guild-a', 'round.edit_post', { gameId: 'game-1', kind: 'start', text: 'x', roundId: 'round-9' })).rejects.toMatchObject({
      status: 404,
    });
    await expect(api.bot.action('guild-a', 'round.announce', { gameId: 'game-1', text: '  ' })).rejects.toMatchObject({ status: 400 });
    // A closed round's results, once.
    await expect(api.bot.action('guild-a', 'round.post_results', { gameId: 'game-1', roundId: 'round-2', text: 'Results' })).rejects.toMatchObject({
      status: 409,
    });
    expect(await api.bot.action('guild-a', 'round.post_results', { gameId: 'game-1', roundId: 'round-1', text: 'Results' })).toEqual({ posted: 'ok' });
    await expect(api.bot.action('guild-a', 'round.post_results', { gameId: 'game-1', roundId: 'round-1', text: 'Results' })).rejects.toMatchObject({
      status: 409,
    });
    await expect(api.bot.action('guild-a', 'round.post_results', { gameId: 'game-1', text: 'Results' })).rejects.toMatchObject({
      status: 400,
      code: 'invalid',
    });
    await expect(api.bot.action('guild-a', 'round.announce', { gameId: 'game-9', text: 'Hello' })).rejects.toMatchObject({ status: 404 });
    // No round open: a reminder has no one to wait on.
    control.edit((state) => {
      for (const round of state.bot.rounds.values()) if (round.status === 'open') round.status = 'closed';
    });
    await expect(api.bot.action('guild-a', 'round.remind', { gameId: 'game-1', text: 'Hurry', userIds: [] })).rejects.toMatchObject({
      status: 409,
      code: 'no_open_round',
    });
  });
});

describe('the World Cup: a whole cup, which the forecast runs on', () => {
  const data = () => parseWorldCupCsv(MOCK_WORLDCUP.csv, 0);

  it("17 groups of four, player-a to player-bp with the cast's six first; 102 group matches, 84 played; no knockout fixture yet", () => {
    const d = data();
    expect([...d.groups.keys()]).toEqual([...'ABCDEFGHIJKLMNOPQ'].map((g) => `Group ${g}`));
    expect([...d.groups.values()].map((m) => m.length)).toEqual(Array(17).fill(4));
    expect(d.players.map((p) => p.name)).toEqual(Array.from({ length: 68 }, (_, i) => mockPlayerName(i)));
    expect(d.players.map((p) => p.name).slice(0, 6)).toEqual(Object.values(CAST).map((u) => u.username));
    expect([d.totalGroupMatches, d.playedGroupMatches, d.scheduledKnockoutMatches]).toEqual([102, 84, 0]);
    // the mock serves it at the config's URL
    expect(createMockApi().control.state().webCsv).toMatchObject({ [MOCK_WORLDCUP.config.csvUrl]: MOCK_WORLDCUP.csv });
  });

  it('forecasts: the knockout fills its 32 places from the 17 groups, and someone wins', async () => {
    const d = data();
    const r = createRng(7);
    const rows = d.players.map(() => Float64Array.from({ length: 24 }, () => 50 + 3000 * r()));
    const sim = await runTournamentSimulation(
      { players: d.players, rows, seedCount: 24, matches: d.matches, groups: d.groups },
      { iterations: 40, rngSeed: 1 },
    );
    expect(sim.players).toHaveLength(68);
    expect(sim.players.reduce((s, p) => s + p.pAdvance, 0)).toBeCloseTo(32);
    expect(sim.players.reduce((s, p) => s + p.pChampion, 0)).toBeCloseTo(1);
  });
});

describe("the registry's two seasons: brackets the Tournament page reads on the mock", () => {
  it('serves each slug off Challonge and from the Worker: Season 3 underway (23 entrants), Season 2 complete (12)', async () => {
    expect(MOCK_SEASON_TOURNAMENTS.map((t) => t.slug)).toEqual(TOURNAMENTS.map((t) => t.slug));
    const { api, control } = createMockApi();
    const shapes = [];
    for (const want of MOCK_SEASON_TOURNAMENTS) {
      const live = await api.tournaments.load(want.slug);
      expect(toSnapshot(live)).toEqual({ ...want, fetchedAt: live.fetchedAt });
      expect(live.fromSnapshot).toBeUndefined();
      shapes.push([
        live.name,
        live.season,
        live.state,
        live.participants.length,
        live.matches.filter((m) => m.state === 'complete').length,
        live.matches.length,
      ]);
      expect(live.participants.map((p) => p.name)).toEqual(Array.from({ length: live.participants.length }, (_, i) => mockPlayerName(i)));
    }
    expect(shapes).toEqual([
      ['TPG Tournament — Season 3', 3, 'underway', 23, 9, 22],
      ['TPG Tournament — Season 2', 2, 'complete', 12, 11, 11],
    ]);
    // Challonge down: the Worker's snapshot, the same bracket
    control.fail('challonge *', { status: 503 });
    const snap = await api.tournaments.load('tpgtournament3');
    expect(snap.fromSnapshot).toBe(true);
    expect(toSnapshot({ ...snap, fromSnapshot: undefined })).toEqual({ ...MOCK_SEASON_TOURNAMENTS[0], fromSnapshot: undefined });
  });

  it('are single-elimination brackets the forecast solves: one final, a play-in round where the field is short, and someone wins', () => {
    for (const t of MOCK_SEASON_TOURNAMENTS) {
      const bracket = buildBracket(fromSnapshot(t));
      const n = bracket.participants.length;
      const even = new Float64Array(n * n).fill(0.5);
      const champion = forecastBracket(bracket, even).champion;
      expect(champion.reduce((s, p) => s + p, 0)).toBeCloseTo(1);
      if (t.state === 'complete') expect(Math.max(...champion)).toBe(1);
    }
    const [s3] = MOCK_SEASON_TOURNAMENTS;
    expect(s3.matches.filter((m) => m.round === 1)).toHaveLength(7);
    expect(s3.matches.filter((m) => m.state === 'open').length).toBeGreaterThan(0);
  });
});

describe("the tracker's upstreams: the trackers sheet and its maps, which an import reads on the mock", () => {
  // A made-up sheet link, as a site's config names its trackers sheet (with a tab).
  const SHEET = 'https://docs.google.com/spreadsheets/d/sheet-test-1/edit#gid=7';
  const kmlUrl = (mid: string) => `https://www.google.com/maps/d/kml?mid=${mid}&forcekml=1`;
  const CAST_NAMES = Object.values(CAST)
    .map((u) => u.username)
    .sort();

  it("serves its trackers sheet at the site's sheet, in the export's format, and no other sheet or tab", async () => {
    const { control } = createMockApi({ trackersSheetUrl: SHEET });
    const rows = await fetchTrackers(SHEET, undefined, control.fetch);
    expect(rows.map((r) => [r.Game, r.Season, r['Discord server'], r.Host])).toEqual(MOCK_TRACKERS.map((t) => [t.game, t.season, t.server, t.host]));
    expect(rows.map((r) => r.Link)).toEqual([
      myMapsLink('mock-alpha-1'),
      myMapsLink('mock-alpha-2'),
      myMapsLink('mock-beta-1'),
      `${MOCK_URLS.worker}/leaderboards/spring-cup.kml`,
      myMapsLink('mock-gamma-1'),
      myMapsLink('mock-delta-1'),
    ]);
    expect(rows.every((r) => r['Range start'] === '1')).toBe(true);
    expect(control.requests().at(-1)).toMatchObject({
      url: 'https://docs.google.com/spreadsheets/d/sheet-test-1/export?format=csv&gid=7',
      route: 'sheets GET /spreadsheets/d/:id/export',
      outcome: 200,
    });
    // another sheet, or another tab of this one, or this sheet's export at another origin: nobody here owns it
    await expect(fetchTrackers('https://docs.google.com/spreadsheets/d/sheet-test-2/edit#gid=7', undefined, control.fetch)).rejects.toBeInstanceOf(TypeError);
    await expect(fetchTrackers('https://docs.google.com/spreadsheets/d/sheet-test-1/edit#gid=8', undefined, control.fetch)).rejects.toBeInstanceOf(TypeError);
    await expect(control.fetch('https://sheets.example.org/spreadsheets/d/sheet-test-1/export?format=csv&gid=7')).rejects.toBeInstanceOf(TypeError);
    expect(
      control
        .requests()
        .slice(-3)
        .map((r) => [r.url, r.route]),
    ).toEqual([
      ['https://docs.google.com/spreadsheets/d/sheet-test-2/export?format=csv&gid=7', null],
      ['https://docs.google.com/spreadsheets/d/sheet-test-1/export?format=csv&gid=8', null],
      ['https://sheets.example.org/spreadsheets/d/sheet-test-1/export?format=csv&gid=7', null],
    ]);
    // a fault on Google Sheets reaches it; the empty world has no sheet
    control.fail('sheets *', { status: 500 }, { times: 1 });
    await expect(fetchTrackers(SHEET, undefined, control.fetch)).rejects.toThrow('Could not load the trackers sheet (HTTP 500).');
    control.reset('empty');
    await expect(fetchTrackers(SHEET, undefined, control.fetch)).rejects.toThrow('Could not load the trackers sheet (HTTP 404).');
  });

  it("without the site's sheet, serves it at its own made-up one", async () => {
    const { control } = createMockApi();
    expect(control.urls.trackersSheet).toBe(MOCK_TRACKERS_SHEET);
    expect(await fetchTrackers(MOCK_TRACKERS_SHEET, undefined, control.fetch)).toHaveLength(MOCK_TRACKERS.length);
    expect(control.requests()[0].url).toBe('https://docs.google.com/spreadsheets/d/mock-trackers-sheet/export?format=csv');
  });

  it("serves each map's KML by its mid, the boards' generator over the cast; a mid it hasn't got is a 404", async () => {
    const { control } = createMockApi();
    const res = await control.fetch(kmlUrl('mock-alpha-1'));
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('application/vnd.google-earth.kml+xml');
    const kml = await res.text();
    expect(kml).toBe(trackerMaps().get('mock-alpha-1'));
    expect(kml).toBe(
      snapshotToKML(
        boardSnapshot(
          'Alpha TPG · Season 1',
          'final',
          Object.values(CAST).map((u) => u.username),
          3,
        ),
      ),
    );
    expect([...trackerMaps().keys()]).toEqual(['mock-alpha-1', 'mock-alpha-2', 'mock-beta-1', 'mock-gamma-1', 'mock-delta-1']);
    expect((await control.fetch(kmlUrl('mock-nothing'))).status).toBe(404);
    expect((await control.fetch('https://www.google.com/maps/d/kml')).status).toBe(404);
    expect(control.requests().map((r) => r.route)).toEqual(['mymaps GET /maps/d/kml', 'mymaps GET /maps/d/kml', 'mymaps GET /maps/d/kml']);
    // a 'worker *' fault leaves My Maps alone; 'mymaps *' doesn't
    control.fail('worker *', { status: 503 });
    expect((await control.fetch(kmlUrl('mock-beta-1'))).status).toBe(200);
    control.fail('mymaps *', { status: 503 }, { times: 1 });
    expect((await control.fetch(kmlUrl('mock-beta-1'))).status).toBe(503);
  });

  it('serves the map of areas (the polygon filter and the KML overlay) beside them: two simple shapes and a marker', async () => {
    const { control } = createMockApi();
    expect(MOCK_AREA_MAP.url).toBe('https://www.google.com/maps/d/viewer?mid=mock-area-1');
    const res = await control.fetch(kmlUrl(MOCK_AREA_MAP.mid));
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('application/vnd.google-earth.kml+xml');
    expect(await res.text()).toBe(MOCK_AREA_MAP.kml);
    expect(control.requests().map((r) => r.route)).toEqual(['mymaps GET /maps/d/kml']);
    // a box, a triangle (closed rings) and one point: nothing else
    expect([...MOCK_AREA_MAP.kml.matchAll(/<coordinates>([^<]+)<\/coordinates>/g)].map((m) => m[1])).toEqual([
      '2,48,0 3,48,0 3,49,0 2,49,0 2,48,0',
      '12,41,0 13,41,0 12.5,42,0 12,41,0',
      '-0.1246,51.5007,0',
    ]);
    // not a tracker's map: the trackers sheet doesn't list it
    expect(trackerMaps().has(MOCK_AREA_MAP.mid)).toBe(false);
  });

  it('a whole import over its network finds the cast, in every map, and asks nobody it does not fake', async () => {
    const { control } = createMockApi({ trackersSheetUrl: SHEET, signedInAs: 'owner' });
    const token = control.session()!.token;
    const { index, meta } = await createTrackerImporter().runImport({
      sheetUrl: SHEET,
      fetch: control.fetch,
      headersFor: (url) => (new URL(url).origin === MOCK_URLS.worker ? { Authorization: `Bearer ${token}` } : undefined),
    });
    expect(index.users.map((u) => u.h).sort()).toEqual(CAST_NAMES);
    expect([...index.games].sort()).toEqual(['Alpha TPG', 'Beta TPG', 'Delta TPG', 'Gamma TPG', 'Spring Cup']);
    expect(meta).toMatchObject({ trackerCount: 6, fetchedCount: 6, failedCount: 0 });
    const asked = control.requests();
    expect(asked.every((r) => r.route !== null && r.outcome === 200)).toBe(true);
    expect(asked.map((r) => r.route)).toEqual([
      'sheets GET /spreadsheets/d/:id/export',
      ...Array(3).fill('mymaps GET /maps/d/kml'),
      'GET /leaderboards/:slug.kml',
      ...Array(2).fill('mymaps GET /maps/d/kml'),
    ]);
  });
});

describe('the gallery states (README, "Gallery states")', () => {
  it('signed out', async () => {
    const { api } = createMockApi();
    expect(await api.leaderboards.loadSnapshot('spring-cup')).toEqual({ status: 'denied', reason: 'sign_in' });
    expect(await api.leaderboards.directory(null)).toEqual([]);
    await expect(api.bot.me()).rejects.toMatchObject({ code: 'signed_out' });
  });

  it('signed in as the owner, a member, a non-member, an admin, and without the guilds scope', async () => {
    const reading = async (who: 'owner' | 'member' | 'outsider' | 'admin' | 'noScope') => {
      const { api } = createMockApi({ signedInAs: who });
      return [
        (await api.leaderboards.loadSnapshot('spring-cup')).status,
        (await api.games.fetchCommunityBoards()).length,
        (await api.leaderboards.readPublishedBoard('spring-cup')).known,
      ];
    };
    expect(await reading('owner')).toEqual(['ok', 3, true]);
    expect(await reading('member')).toEqual(['ok', 2, true]);
    expect(await reading('outsider')).toEqual(['denied', 0, false]);
    expect(await reading('admin')).toEqual(['ok', 1, true]);
    expect(await reading('noScope')).toEqual(['denied', 0, false]);
  });

  it('empty and seeded', async () => {
    expect(await createMockApi({ seed: 'empty' }).api.community.listCsvs()).toEqual([]);
    expect(await createMockApi().api.community.listCsvs()).toHaveLength(2);
  });

  it('every error the client shows, by a fault or by the world', async () => {
    const { api, control } = createMockApi({ signedInAs: 'member' });
    const t = control.session()!.token;
    control.fail('GET /leaderboards/:slug', { status: 500, body: 'Internal error' }, { times: 1 });
    expect(await api.leaderboards.loadSnapshot('spring-cup')).toEqual({ status: 'error', message: 'Load failed: 500' });
    expect(await api.leaderboards.loadSnapshot('no-such-cup')).toEqual({ status: 'notFound' });
    await expect(api.leaderboards.publish('pending-cup', { title: 'x', snapshot: boardSnapshot('x', 'live', ['player-b'], 1) }, t)).rejects.toEqual(
      new CommunityApiError('409 — That leaderboard URL is already taken', 409),
    );
    control.discord({ guilds: 'unavailable' });
    await expect(api.leaderboards.directory(t)).rejects.toThrow('Directory failed: 503');
    control.discord({ guilds: 'ok', tokens: 'unreachable' });
    expect((await api.auth.refresh(control.session()!.refreshToken, new AbortController().signal)).status).toBe(502);
  });
});

describe("the Season Explorer's season: the cast over five rounds, under the explorer's id", () => {
  it('is served under the explorer’s id, with its five downloads', async () => {
    const { api, control } = createMockApi();
    const season = await api.seasons.load('mystery-gauntlet-season-1');
    expect(season).toEqual(MOCK_EXPLORER_SEASON);
    const files = await api.seasons.downloads('mystery-gauntlet-season-1');
    expect(files.map((f) => f.name)).toEqual(['rounds.csv', 'results.csv', 'players.csv', 'README.md', 'mystery-gauntlet-season-1.json']);
    for (const f of files) {
      const res = await control.fetch(f.url);
      expect(res.status, f.name).toBe(200);
      expect((await res.text()).length, f.name).toBe(f.bytes);
    }
    const [rounds] = files;
    expect(rounds.rows).toBe(5);
  });

  it("is played by the cast's six, and the cut holds: after each round the worst three-round average goes out", () => {
    const s = MOCK_EXPLORER_SEASON;
    expect(s.players.map((p) => p.name).sort()).toEqual(
      Object.values(CAST)
        .map((u) => u.username)
        .sort(),
    );
    expect(s.players.map((p) => [p.name, p.place])).toEqual([
      ['player-b', 1],
      ['player-c', 2],
      ['player-a', 3],
      ['player-e', 4],
      ['player-d', 5],
      ['player-f', 6],
    ]);
    expect(s.winner).toBe('player-b');
    expect(s.finalists).toEqual(['player-b', 'player-c']);
    const rankOf = (n: number, p: string) => s.rounds[n - 1].results.find((x) => x.p === p)?.rank;
    for (const r of s.rounds.slice(0, -1)) {
      const avg = new Map(
        r.results.map((x) => {
          const ranks = [r.n - 2, r.n - 1, r.n]
            .filter((k) => k >= 1)
            .map((k) => rankOf(k, x.p))
            .filter((v): v is number => v != null);
          return [x.p, ranks.reduce((a, b) => a + b, 0) / ranks.length];
        }),
      );
      const worst = Math.max(...avg.values());
      const tied = [...avg].filter(([, v]) => v === worst).map(([p]) => p);
      expect(r.out, `round ${r.n}`).toEqual(tied.length > 1 ? r.tiebreak!.out : tied);
    }
    expect(s.rounds.map((r) => [r.n, r.alive, r.finders.length, !!r.tiebreak, r.results.some((x) => x.fiveK), r.inThread])).toEqual([
      [1, 6, 1, false, false, false],
      [2, 5, 2, true, false, true],
      [3, 4, 2, false, true, true],
      [4, 3, 0, false, false, true],
      [5, 2, 1, false, false, true],
    ]);
  });
});

describe('D24: the world is synthetic', () => {
  it('holds no number that looks like a Discord id but the allowlisted ones, and no guild id that is a number', () => {
    const { control } = createMockApi();
    const text = JSON.stringify(control.state());
    const ids = new Set(text.match(/\d{17,20}/g) ?? []);
    expect([...ids].filter((id) => !(MOCK_IDS as readonly string[]).includes(id))).toEqual([]);
    const servers = (control.state() as { servers: { id: string }[] }).servers;
    expect(servers.every((s) => !/^\d+$/.test(s.id))).toBe(true);
  });

  it('links only to example.invalid, the drand relays, the namespaces and icons a KML names, and My Maps maps with made-up ids', () => {
    const { control } = createMockApi();
    const urls = JSON.stringify(control.state()).match(/https?:\/\/[^"'\s)\\,]+/g) ?? [];
    const hosts = new Set(urls.filter((u) => !/^https:\/\/www\.google\.com\/maps\/d\/viewer\?mid=mock-[a-z0-9-]+$/.test(u)).map((u) => new URL(u).hostname));
    const allowed = (h: string) =>
      h.endsWith('.example.invalid') ||
      ['api.drand.sh', 'api2.drand.sh', 'api3.drand.sh', 'drand.cloudflare.com', 'www.w3.org', 'www.opengis.net', 'www.gstatic.com'].includes(h);
    expect([...hosts].filter((h) => !allowed(h))).toEqual([]);
    // the trackers sheet's maps: every one a My Maps link to one of the mock's own maps
    expect(urls.filter((u) => u.startsWith('https://www.google.com/')).sort()).toEqual(
      MOCK_TRACKERS.flatMap((t) => ('mid' in t.map ? [myMapsLink(t.map.mid)] : [])).sort(),
    );
  });
});

describe('a Google Sheet a dataset follows, which the CSV editor reads on the mock', () => {
  const { url, title, csv } = MOCK_DATASET_SHEET;

  it("serves its CSV export with the title Google gives the file, as the editor's fetchSheet reads it", async () => {
    const { control } = createMockApi();
    expect(await fetchSheet(url, control.fetch)).toEqual({ text: csv, title });
    expect(control.requests()).toMatchObject([
      {
        url: 'https://docs.google.com/spreadsheets/d/mock-dataset-sheet/export?format=csv&gid=0',
        route: 'sheets GET /spreadsheets/d/:id/export?gid',
        outcome: 200,
      },
    ]);
    // made up: five spots, the last without a location
    expect(
      csv
        .split('\r\n')
        .slice(1, -1)
        .map((l) => l.split(',')[0]),
    ).toEqual(['Spot A', 'Spot B', 'Spot C', 'Spot D', 'Spot E']);
  });

  it('answers no other sheet or tab (not shared: a TypeError, which fetchSheet says), takes faults, and the empty world has none', async () => {
    const { control } = createMockApi();
    const notShared = "I couldn't open that sheet — it's probably not shared yet.";
    await expect(fetchSheet('https://docs.google.com/spreadsheets/d/mock-dataset-sheet/edit#gid=5', control.fetch)).rejects.toThrow(notShared);
    await expect(fetchSheet('https://docs.google.com/spreadsheets/d/another-sheet/edit', control.fetch)).rejects.toThrow(notShared);
    expect(control.requests().map((r) => r.route)).toEqual([null, null]);
    control.fail('sheets *', { status: 500 }, { times: 1 });
    await expect(fetchSheet(url, control.fetch)).rejects.toThrow('Google answered 500');
    control.reset('empty');
    await expect(fetchSheet(url, control.fetch)).rejects.toThrow(notShared);
  });
});
