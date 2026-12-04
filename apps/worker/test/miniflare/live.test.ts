// The live round on the Worker in Miniflare (workerd, its R2 and its own Cache API), on the
// mock's world with Discord and the TPG bot the mock's fakes (control.outbound). test/live.test.ts
// checks the same rules in Node on a cache of its own; here the copy sits in the runtime's cache:
//   - each board's copy is its own: a second read within 45 s asks the bot nothing, and a board
//     given another board's setup byte for byte is still read afresh;
//   - a warm copy is never served to someone the access rule refuses;
//   - with no BOT_API, no LIVE_KEY_SECRET, or the preview's settings, the round says paused and no
//     bot is asked;
//   - every request the Worker makes is Discord's or the bot fake's, under the game's guild, with
//     the board's key.
import { createMockApi, MOCK_LIVE, type MockControl, type MockState, mockR2Objects } from '@tpg-kit/client/mock';
import { BOT, SITE } from '@tpg-kit/client/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readWorkerConfig } from '../config.test-utils';
import { buildWorker, CLOCK_HEADER } from './build.test-utils';
import { TEST_SECRETS, worldBindings } from './contract-subject.test-utils';
import { type R2BucketLike, type RunningWorker, startWorker } from './miniflare.test-utils';

const BASE = 'https://api.example.invalid';
const LIVE = `${BASE}/leaderboards/${MOCK_LIVE.slug}/live`;

type Bucket = R2BucketLike & { get(key: string): Promise<{ text(): Promise<string> } | null> };
type Who = 'owner' | 'member' | 'outsider' | 'admin' | 'noScope' | 'host';

interface World {
  worker: RunningWorker;
  bucket: Bucket;
  token(who: Who): string;
  now: number;
  /** Every request the Worker made of its own: method, url, Authorization. */
  asked: { method: string; url: string; auth: string | null }[];
}

let script: string;
const worlds: World[] = [];

/** The mock's world with `extra` bindings, and without those in `drop`. */
async function world(extra: Record<string, string> = {}, drop: string[] = []): Promise<World> {
  const config = readWorkerConfig('local');
  const { control } = createMockApi({ origin: SITE });
  let state: MockState | undefined;
  control.edit((s) => {
    state = s;
  });
  const asked: World['asked'] = [];
  const bindings = worldBindings(control, extra);
  for (const name of drop) delete bindings[name];
  const worker = await startWorker({
    script,
    compatibilityDate: config.compatibility_date!,
    compatibilityFlags: config.compatibility_flags,
    bindings,
    objects: await mockR2Objects(state!, { liveKeySecret: TEST_SECRETS.LIVE_KEY_SECRET }),
    outbound: (request) => {
      asked.push({ method: request.method, url: request.url, auth: request.headers.get('Authorization') });
      return (control as MockControl).outbound(request);
    },
  });
  const w: World = {
    worker,
    bucket: (await worker.bucket()) as Bucket,
    token: (who) => control.tokenFor(who),
    now: control.clock.now(),
    asked,
  };
  worlds.push(w);
  return w;
}

/** A request on the world's Worker, `after` ms past the world's start. */
async function call(w: World, method: string, url: string, who: Who | null, after = 0, body?: unknown) {
  const res = await w.worker.fetch(
    new Request(url, {
      method,
      headers: {
        Origin: SITE,
        [CLOCK_HEADER]: String(w.now + after),
        ...(who ? { Authorization: `Bearer ${w.token(who)}` } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  );
  return { status: res.status, cacheControl: res.headers.get('Cache-Control'), text: res.status === 204 ? '' : await res.text() };
}

const botAsked = (w: World) => w.asked.filter((r) => r.url.startsWith(BOT));
const SETUP = { guildId: MOCK_LIVE.guildId, gameId: MOCK_LIVE.gameId, seasonId: MOCK_LIVE.seasonId, key: MOCK_LIVE.key, salt: MOCK_LIVE.salt };

beforeAll(async () => {
  script = await buildWorker();
}, 120_000);

afterAll(async () => {
  // Every request any world's Worker made was Discord's API or the bot fake's, under the game's
  // guild and with the board's key.
  for (const w of worlds) {
    expect(w.asked.filter((r) => !r.url.startsWith('https://discord.com/api/') && !r.url.startsWith(`${BOT}/v1/guilds/${MOCK_LIVE.guildId}/`))).toEqual([]);
    for (const r of botAsked(w)) expect([r.method, r.auth]).toEqual(['GET', `Bearer ${MOCK_LIVE.key}`]);
  }
  await Promise.all(worlds.map((w) => w.worker.dispose()));
});

describe("the copy in workerd's cache", () => {
  let w: World;
  beforeAll(async () => {
    w = await world();
  }, 120_000);

  it("serves a member a board's copy for 45 s without asking the bot again", async () => {
    const first = await call(w, 'GET', LIVE, 'member');
    expect(first.status).toBe(200);
    expect(first.cacheControl).toBe('no-store, max-age=0');
    expect(JSON.parse(first.text)).toMatchObject({ asOf: w.now, round: { id: expect.any(String) } });
    const asked = botAsked(w).length;
    expect(asked).toBeGreaterThan(0);
    const again = await call(w, 'GET', LIVE, 'member', 10_000);
    expect(again.text).toBe(first.text);
    expect(botAsked(w).length).toBe(asked);
  });

  it("files a board's copy under its own slug, even for another board's very setup", async () => {
    const live = await w.bucket.get(`leaderboards/${MOCK_LIVE.slug}.live.json`);
    await w.bucket.put('leaderboards/pending-cup.live.json', await live!.text(), { httpMetadata: { contentType: 'application/json' } });
    const asked = botAsked(w).length;
    const copy = await call(w, 'GET', `${BASE}/leaderboards/pending-cup/live`, 'member', 20_000);
    expect(copy.status).toBe(200);
    expect(JSON.parse(copy.text)).toMatchObject({ asOf: w.now + 20_000 });
    expect(botAsked(w).length).toBeGreaterThan(asked);
    const after = botAsked(w).length;
    expect(JSON.parse((await call(w, 'GET', LIVE, 'member', 30_000)).text)).toMatchObject({ asOf: w.now });
    expect(botAsked(w).length).toBe(after);
  });

  it('never serves the warm copy to someone the access rule refuses, and asks the bot nothing for them', async () => {
    const asked = botAsked(w).length;
    const refused = [];
    for (const who of [null, 'outsider', 'admin', 'noScope'] as const) {
      const res = await call(w, 'GET', LIVE, who, 40_000);
      expect(res.cacheControl).toBe('no-store, max-age=0');
      refused.push(`${res.status} ${(JSON.parse(res.text) as { code: string }).code}`);
    }
    expect(refused).toEqual(['401 sign_in', '403 not_member', '403 not_member', '403 reconnect']);
    expect(botAsked(w).length).toBe(asked);
    expect((await call(w, 'GET', LIVE, 'owner', 40_000)).status).toBe(200);
  });
});

describe('paused, without the bot or the secret', () => {
  const paused = (at: number) => ({ asOf: at, round: null, paused: 'bot' });

  it('says paused: bot with no BOT_API, and asks no bot', async () => {
    const w = await world({}, ['BOT_API']);
    const res = await call(w, 'GET', LIVE, 'member');
    expect([res.status, JSON.parse(res.text)]).toEqual([200, paused(w.now)]);
    expect(botAsked(w)).toEqual([]);
  }, 120_000);

  it('says paused: bot with no LIVE_KEY_SECRET, refuses a new setup, and asks no bot', async () => {
    const w = await world({}, ['LIVE_KEY_SECRET']);
    const res = await call(w, 'GET', LIVE, 'member');
    expect([res.status, JSON.parse(res.text)]).toEqual([200, paused(w.now)]);
    expect((await call(w, 'PUT', LIVE, 'owner', 0, SETUP)).status).toBe(503);
    expect(botAsked(w)).toEqual([]);
  }, 120_000);

  it("says paused on the preview's settings (read only, no secrets, no bot), and takes no setup", async () => {
    const w = await world({ READ_ONLY: '1' }, ['BOT_API', 'LIVE_KEY_SECRET', 'DISCORD_CLIENT_SECRET', 'ADMIN_DISCORD_IDS']);
    const res = await call(w, 'GET', LIVE, 'member');
    expect([res.status, JSON.parse(res.text)]).toEqual([200, paused(w.now)]);
    const put = await call(w, 'PUT', LIVE, 'owner', 0, SETUP);
    expect([put.status, JSON.parse(put.text)]).toEqual([403, { code: 'read_only' }]);
    expect((await call(w, 'DELETE', LIVE, 'owner')).status).toBe(403);
    expect(botAsked(w)).toEqual([]);
  }, 120_000);
});
