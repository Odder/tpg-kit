// Two things the contract suite doesn't reach, on the Worker in Miniflare (workerd and its
// R2), on the mock's world with Discord the mock's (control.outbound):
//   - GET /aliases reads the map from R2 (D68): names only, whatever else the object holds, under the
//     version the bundled map had; built once per version of the object, and a 503 rather than an
//     empty map when there's none;
//   - PATCH /csvs/me's server tag (D72): an id the registry holds is taken (the mock's aren't
//     snowflakes), a snowflake it doesn't hold or a label is refused, and tagging still needs you to
//     be in the server.
import { createMockApi, type MockState, mockR2Objects } from '@tpg-kit/client/mock';
import { SITE } from '@tpg-kit/client/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readWorkerConfig } from '../config.test-utils';
import { buildWorker } from './build.test-utils';
import { TEST_SECRETS, worldBindings } from './contract-subject.test-utils';
import { type R2BucketLike, type RunningWorker, startWorker } from './miniflare.test-utils';

const BASE = 'https://api.example.invalid';
const ALIASES = 'data/aliases.json';

/** The djb2 version the Worker gives the map. */
function versionOf(players: unknown): string {
  const s = JSON.stringify(players);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

let worker: RunningWorker;
let bucket: R2BucketLike & { delete(key: string): Promise<void> };
let tokens: Record<'member' | 'outsider', string>;

beforeAll(async () => {
  const script = await buildWorker();
  const config = readWorkerConfig('local');
  const { control } = createMockApi({ origin: SITE });
  tokens = { member: control.tokenFor('member'), outsider: control.tokenFor('outsider') };
  let state: MockState | undefined;
  control.edit((s) => {
    state = s;
  });
  worker = await startWorker({
    script,
    compatibilityDate: config.compatibility_date!,
    compatibilityFlags: config.compatibility_flags,
    bindings: worldBindings(control),
    objects: await mockR2Objects(state!, { liveKeySecret: TEST_SECRETS.LIVE_KEY_SECRET }),
    outbound: (request) => control.outbound(request),
  });
  bucket = (await worker.bucket()) as typeof bucket;
}, 120_000);

afterAll(async () => {
  await worker?.dispose();
});

const call = (method: string, path: string, token: string | null, body?: unknown) =>
  worker.fetch(
    new Request(`${BASE}${path}`, {
      method,
      headers: { Origin: SITE, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  );
const aliases = async () => {
  const res = await call('GET', '/aliases', tokens.member);
  return { status: res.status, cache: res.headers.get('Cache-Control'), body: res.status === 200 ? await res.json() : await res.text() };
};

describe('GET /aliases, from R2', () => {
  const players = [
    { canonical_name: 'player-a', aliases: ['player-a-alt'] },
    { canonical_name: 'player-b', aliases: ['player-bee'] },
  ];

  it('serves names and aliases only, under the version the bundled map had', async () => {
    await bucket.put(
      ALIASES,
      JSON.stringify({
        players: [
          { canonical_name: 'player-a', aliases: ['player-a-alt'], discord_id: '100000000000000001' },
          { canonical_name: '', aliases: [] },
          { id: '100000000000000002', canonical_name: 'player-b', aliases: ['player-bee', 7, null] },
        ],
        discord_ids: ['100000000000000001'],
      }),
    );
    const got = await aliases();
    expect(got).toEqual({ status: 200, cache: 'private, max-age=3600', body: { version: versionOf(players), players } });
    expect(JSON.stringify(got.body)).not.toMatch(/\d{17}/);
  });

  it('reads a record keyed by Discord id the same way', async () => {
    await bucket.put(ALIASES, JSON.stringify({ players: { '100000000000000001': players[0], '100000000000000002': players[1] } }));
    expect((await aliases()).body).toEqual({ version: versionOf(players), players });
  });

  it('keeps the map while the object is the same, and follows it when it changes', async () => {
    const first = await aliases();
    expect(first.status).toBe(200);
    expect(await aliases()).toEqual(first);
    await bucket.put(ALIASES, JSON.stringify({ players: [players[1]] }));
    expect((await aliases()).body).toEqual({ version: versionOf([players[1]]), players: [players[1]] });
  });

  it("is a 503, never an empty map, when R2 has none or one that doesn't read", async () => {
    const unavailable = { status: 503, cache: 'no-store', body: 'Alias map unavailable' };
    await bucket.put(ALIASES, '{"players": [');
    expect(await aliases()).toEqual(unavailable);
    await bucket.delete(ALIASES);
    expect(await aliases()).toEqual(unavailable);
    // reads, but isn't a map: the list without its wrapper, no players, nobody in it
    for (const notAMap of [JSON.stringify(players), '{}', '{"players":null}', 'null', '{"players":"x"}', '{"players":[]}']) {
      await bucket.put(ALIASES, notAMap);
      expect(await aliases()).toEqual(unavailable);
    }
    await bucket.put(ALIASES, JSON.stringify({ players }));
    expect((await aliases()).status).toBe(200);
  });

  it('is for the signed-in only', async () => {
    expect((await call('GET', '/aliases', null)).status).toBe(401);
    expect((await call('GET', '/aliases', 'not-a-token')).status).toBe(401);
  });
});

describe("PATCH /csvs/me's server tag", () => {
  const patch = async (server: unknown, token = tokens.member) => {
    const res = await call('PATCH', '/csvs/me', token, { server });
    return {
      status: res.status,
      body: res.headers.get('Content-Type') === 'application/json' ? ((await res.json()) as { server?: string }).server : await res.text(),
    };
  };

  it("takes an id the registry holds, and then only from a member (D72: the mock's ids aren't snowflakes)", async () => {
    expect(await patch('guild-a')).toEqual({ status: 200, body: 'guild-a' });
    expect(await patch('guild-b')).toEqual({ status: 403, body: "You're not in SERVER-B, so you can't tag your CSV with it" });
  });

  it("refuses a server's label, and a snowflake that is no known server", async () => {
    expect(await patch('SERVER-A')).toEqual({ status: 400, body: 'server must be a Discord guild id (or null to clear)' });
    expect(await patch('1'.repeat(18))).toEqual({ status: 400, body: 'That is not a known TPG Discord server' });
  });

  it('clears it with null, as anyone may', async () => {
    expect(await patch(null)).toEqual({ status: 200, body: undefined });
  });
});
