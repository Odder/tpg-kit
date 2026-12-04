// Two things about the boards on the Worker in Miniflare (workerd and its R2), on the mock's world with
// Discord the mock's (control.outbound), which test/boards.test.ts checks on a bucket of its own:
//   - a snapshot is stored as the client baked it (its JSON text, the engine field included, D48)
//     and served byte for byte: an object R2 already holds comes back as it is, never re-serialised,
//     and a rename moves it as it is;
//   - the listing webhook never fires without its secret (the preview has none, D69): the only
//     requests the Worker makes are Discord's. With one, a request in the queue pings it once.
import { createMockApi, type MockControl, type MockState, mockR2Objects } from '@tpg-kit/client/mock';
import { SITE } from '@tpg-kit/client/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readWorkerConfig } from '../config.test-utils';
import { buildWorker, CLOCK_HEADER } from './build.test-utils';
import { TEST_SECRETS, worldBindings } from './contract-subject.test-utils';
import { type R2BucketLike, type RunningWorker, startWorker } from './miniflare.test-utils';

const BASE = 'https://api.example.invalid';
const WEBHOOK = 'https://webhook.example.invalid/listing';

type Bucket = R2BucketLike & { get(key: string): Promise<{ text(): Promise<string>; httpMetadata?: { contentType?: string } } | null> };

interface World {
  worker: RunningWorker;
  bucket: Bucket;
  tokens: Record<'owner' | 'member', string>;
  /** Every request the Worker made of its own: "<METHOD> <url>". */
  asked: string[];
  /** The webhook's bodies. */
  posted: unknown[];
}

let script: string;
const worlds: World[] = [];
let clock = Date.UTC(2026, 10, 20, 12);

async function world(extra: Record<string, string> = {}): Promise<World> {
  const config = readWorkerConfig('local');
  const { control } = createMockApi({ origin: SITE });
  let state: MockState | undefined;
  control.edit((s) => {
    state = s;
  });
  const asked: string[] = [];
  const posted: unknown[] = [];
  const outbound = async (request: Request) => {
    asked.push(`${request.method} ${request.url}`);
    if (request.url === WEBHOOK) {
      posted.push(await request.json());
      return new Response(null, { status: 204 });
    }
    return (control as MockControl).outbound(request);
  };
  const worker = await startWorker({
    script,
    compatibilityDate: config.compatibility_date!,
    compatibilityFlags: config.compatibility_flags,
    bindings: worldBindings(control, extra),
    objects: await mockR2Objects(state!, { liveKeySecret: TEST_SECRETS.LIVE_KEY_SECRET }),
    outbound,
  });
  const w: World = {
    worker,
    bucket: (await worker.bucket()) as Bucket,
    tokens: { owner: control.tokenFor('owner'), member: control.tokenFor('member') },
    asked,
    posted,
  };
  worlds.push(w);
  return w;
}

/** A request on the world's Worker, a minute after the last one (the publish and listing limits). */
function call(w: World, method: string, path: string, token: string | null, body?: string) {
  clock += 60_000;
  return w.worker.fetch(
    new Request(`${BASE}${path}`, {
      method,
      headers: {
        Origin: SITE,
        [CLOCK_HEADER]: String(clock),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body }),
    }),
  );
}

const bytes = async (res: Response) => Buffer.from(await res.arrayBuffer());

beforeAll(async () => {
  script = await buildWorker();
}, 120_000);

afterAll(async () => {
  await Promise.all(worlds.map((w) => w.worker.dispose()));
});

describe('a snapshot, byte for byte', () => {
  let w: World;
  beforeAll(async () => {
    w = await world();
  }, 120_000);

  /** As the client bakes one: its own key order, unicode and escapes, numbers, and the engine (D48). */
  const snapshot = {
    version: 3,
    title: 'Fresh Cup — round 2 ✓ 🏁',
    status: 'live',
    engine: { name: '@tpg-kit/scoring', version: '0.4.1' },
    rounds: [{ id: 'r1', rows: [{ player: 'player-a', points: 12.5, distance_m: 1234.25, note: 'naïve "quote" \\ slash\n' }] }],
    z: null,
    a: [],
  };

  it('stores the JSON the client sent, and serves those bytes', async () => {
    const text = JSON.stringify(snapshot);
    const res = await call(w, 'PUT', '/leaderboards/fresh-cup', w.tokens.owner, JSON.stringify({ title: 'Fresh Cup', snapshot, kml: '<kml>fresh ✓</kml>' }));
    expect(res.status).toBe(200);
    const object = await w.bucket.get('leaderboards/fresh-cup.json');
    expect(await object!.text()).toBe(text);
    expect(object!.httpMetadata?.contentType).toBe('application/json');
    const got = await call(w, 'GET', '/leaderboards/fresh-cup', null);
    expect(got.status).toBe(200);
    expect((await bytes(got)).equals(Buffer.from(text, 'utf8'))).toBe(true);
    const kml = await call(w, 'GET', '/leaderboards/fresh-cup.kml', null);
    expect((await bytes(kml)).equals(Buffer.from('<kml>fresh ✓</kml>', 'utf8'))).toBe(true);
  });

  it('serves what R2 holds as it is, and a rename moves it as it is', async () => {
    // Not what JSON.stringify would write: spaces, a trailing newline, an escape, 1.50.
    const odd = '{ "b" : 1,\n  "a": [1.50, "\\u00e9", "é"] }\n';
    await w.bucket.put('leaderboards/open-cup.json', odd, { httpMetadata: { contentType: 'application/json' } });
    expect((await bytes(await call(w, 'GET', '/leaderboards/open-cup', null))).equals(Buffer.from(odd, 'utf8'))).toBe(true);
    const moved = await call(w, 'POST', '/leaderboards/open-cup/rename', w.tokens.owner, JSON.stringify({ new_slug: 'open-cup-2' }));
    expect(moved.status).toBe(200);
    expect((await bytes(await call(w, 'GET', '/leaderboards/open-cup-2', null))).equals(Buffer.from(odd, 'utf8'))).toBe(true);
    expect((await call(w, 'GET', '/leaderboards/open-cup', null)).status).toBe(404);
  });
});

describe('the listing webhook', () => {
  /** Publish a board of the owner's into SERVER-A, and ask for it to be listed. */
  async function askToList(w: World) {
    const published = await call(
      w,
      'PUT',
      '/leaderboards/new-cup',
      w.tokens.owner,
      JSON.stringify({ title: 'New Cup', snapshot: { v: 1 }, server: 'SERVER-A' }),
    );
    expect(published.status).toBe(200);
    const asked = await call(w, 'POST', '/leaderboards/new-cup/listing', w.tokens.owner, JSON.stringify({ listed: true }));
    expect(asked.status).toBe(200);
    expect(((await asked.json()) as { listed?: boolean }).listed).toBe(true);
  }

  it('never fires without its secret: the Worker asks Discord and nothing else', async () => {
    const w = await world();
    await askToList(w);
    expect(w.asked.length).toBeGreaterThan(0);
    expect(w.asked.filter((a) => !/^GET https:\/\/discord\.com\/api\//.test(a))).toEqual([]);
    expect(w.posted).toEqual([]);
  }, 120_000);

  it('pings it once, mentions off, when the secret is set', async () => {
    const w = await world({ LISTING_WEBHOOK_URL: WEBHOOK });
    await askToList(w);
    expect(w.asked.filter((a) => a.includes('webhook'))).toEqual([`POST ${WEBHOOK}`]);
    expect(w.posted).toMatchObject([{ allowed_mentions: { parse: [] }, flags: 4 }]);
  }, 120_000);
});
