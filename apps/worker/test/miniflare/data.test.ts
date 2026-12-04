// The site's R2 data on the Worker in Miniflare (workerd and its R2; D68), on the mock's world with
// Discord the mock's (control.outbound):
//   - the season's tracker KML, built from the bucket, answers byte for byte what the golden holds
//     for the same synthetic season (__fixtures__/data-goldens.json), and follows a new upload at once;
//   - the alias map in D68's form (its ids gone, its order kept) answers what the golden holds: the
//     same version, the same players;
//   - the five data routes are public (D42) and serve what the bucket holds, no-store; the downloads'
//     list names only the files the bucket holds; and no segment reaches an object outside its
//     route's prefix (the alias map, for the signed-in only, above all).
import { createMockApi, type MockState, mockR2Objects } from '@tpg-kit/client/mock';
import { SITE } from '@tpg-kit/client/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { goldenRecorder, recording } from '../../../../tooling/vitest/goldens.test-utils';
import goldens from '../__fixtures__/data-goldens.json';
import { readWorkerConfig } from '../config.test-utils';
import {
  ALIAS_CASES,
  d68Form,
  KML_CASES,
  SEASON_ID,
  SEASON_JSON,
  SERVICE_KEY,
  SERVICE_KEY_SECRET,
  SYNTHETIC_ALIAS_MAP,
  serviceKeyHash,
} from './data-cases.test-utils';
import { buildWorker } from './build.test-utils';
import { TEST_SECRETS, worldBindings } from './contract-subject.test-utils';
import { type R2BucketLike, type RunningWorker, startWorker } from './miniflare.test-utils';

const BASE = 'https://api.example.invalid';
type Golden = { status: number; headers: [string, string][]; body: string };
const GOLDENS = goldens as unknown as Record<string, Golden>;
const recorder = goldenRecorder(import.meta.url, '../__fixtures__/data-goldens.json', { ids: [...KML_CASES, ...ALIAS_CASES].map((c) => c.id) });

let worker: RunningWorker;
let bucket: R2BucketLike & { delete(key: string): Promise<void> };
/** The data cases' tokens, as the mock's cast. */
let tokenOf: (token: string | undefined) => string | undefined;

beforeAll(async () => {
  const script = await buildWorker();
  const config = readWorkerConfig('local');
  const { control } = createMockApi({ origin: SITE });
  const cast: Record<string, string> = {
    'member-token': control.tokenFor('member'),
    'outsider-token': control.tokenFor('outsider'),
    'admin-token': control.tokenFor('admin'),
  };
  tokenOf = (token) => (token === undefined ? undefined : (cast[token] ?? token));
  let state: MockState | undefined;
  control.edit((s) => {
    state = s;
  });
  worker = await startWorker({
    script,
    compatibilityDate: config.compatibility_date!,
    compatibilityFlags: config.compatibility_flags,
    bindings: worldBindings(control, { [SERVICE_KEY_SECRET]: await serviceKeyHash() }),
    objects: await mockR2Objects(state!, { liveKeySecret: TEST_SECRETS.LIVE_KEY_SECRET }),
    outbound: (request) => control.outbound(request),
  });
  bucket = (await worker.bucket()) as typeof bucket;
}, 120_000);

afterAll(async () => {
  await worker?.dispose();
});

const get = (path: string, token?: string) =>
  worker.fetch(new Request(`${BASE}${path}`, { headers: { Origin: SITE, ...(token ? { Authorization: `Bearer ${token}` } : {}) } }));

/**
 * Record mode: an answer as the golden keeps it (its status, the headers the golden names, every header for
 * a case it lacks, and its body); otherwise false. The golden names the headers the handler sets, which
 * is what expectGolden compares: the Worker around a handler sets more.
 */
async function recordGolden(id: string, res: Response): Promise<boolean> {
  if (!recording()) return false;
  const names = GOLDENS[id]?.headers.map(([name]) => name) ?? [...res.headers.keys()].sort();
  return recorder.record(id, { status: res.status, headers: names.map((name) => [name, res.headers.get(name)]), body: await res.text() });
}

/** An answer against a golden: its status, each header it names, and its body, byte for byte. */
async function expectGolden(res: Response, golden: Golden) {
  expect(res.status).toBe(golden.status);
  for (const [name, value] of golden.headers) expect([name, res.headers.get(name)]).toEqual([name, value]);
  expect(await res.text()).toBe(golden.body);
}

describe("GET /seasons/:id.kml, built from the bucket's season", () => {
  it('answers byte for byte what the golden holds for the season, whoever asks', async () => {
    await bucket.put(`data/seasons/${SEASON_ID}.json`, SEASON_JSON, { httpMetadata: { contentType: 'application/json' } });
    for (const c of KML_CASES) {
      const res = await get(`/seasons/${c.season}.kml`, tokenOf(c.token));
      if (!(await recordGolden(c.id, res))) await expectGolden(res, GOLDENS[c.id]);
    }
    if (!recording()) expect(GOLDENS['kml: a service key'].body).toContain('<name>Round 5 — ');
    expect(KML_CASES.some((c) => c.token === SERVICE_KEY)).toBe(true);
  });

  it.skipIf(recording())('follows a new upload at once, and a season taken away is a 404', async () => {
    const season = JSON.parse(SEASON_JSON) as { title: string };
    await bucket.put(`data/seasons/${SEASON_ID}.json`, JSON.stringify({ ...season, title: 'Renamed Season' }));
    const renamed = await (await get(`/seasons/${SEASON_ID}.kml`, SERVICE_KEY)).text();
    expect(renamed).toContain('<name>Renamed Season — Season ');
    expect(renamed).not.toBe(GOLDENS['kml: a service key'].body);
    await bucket.put(`data/seasons/${SEASON_ID}.json`, SEASON_JSON);
    expect(await (await get(`/seasons/${SEASON_ID}.kml`, SERVICE_KEY)).text()).toBe(GOLDENS['kml: a service key'].body);
    await bucket.delete(`data/seasons/${SEASON_ID}.json`);
    expect((await get(`/seasons/${SEASON_ID}.kml`, SERVICE_KEY)).status).toBe(404);
  });

  it("is a 503, no-store, when the season's file isn't a season", async () => {
    for (const broken of ['{"rounds": [', '{"title":"no rounds"}', 'null', '{"community":"SERVER-A","title":"T","season":1,"rounds":[{"n":1}]}']) {
      await bucket.put('data/seasons/broken-season.json', broken);
      const res = await get('/seasons/broken-season.kml', SERVICE_KEY);
      expect([res.status, res.headers.get('Cache-Control'), await res.text()]).toEqual([503, 'no-store', 'Season unavailable']);
    }
  });
});

describe("GET /aliases, the map in D68's form", () => {
  it('answers what the golden holds for the map: the same version and players', async () => {
    await bucket.put('data/aliases.json', JSON.stringify(d68Form(SYNTHETIC_ALIAS_MAP)), { httpMetadata: { contentType: 'application/json' } });
    const stored = JSON.stringify(d68Form(SYNTHETIC_ALIAS_MAP));
    expect(stored).not.toMatch(/\d{17,20}/);
    for (const c of ALIAS_CASES) {
      const res = await get('/aliases', tokenOf(c.token));
      if (!(await recordGolden(c.id, res))) await expectGolden(res, GOLDENS[c.id]);
    }
  });
});

describe('the data routes (D42: public, no-store, what the bucket holds)', () => {
  const asStored = async (path: string, token?: string) => {
    const res = await get(path, token);
    return { status: res.status, type: res.headers.get('Content-Type'), cache: res.headers.get('Cache-Control'), body: await res.text() };
  };

  it('serve each object as stored, to anyone, the same with or without a token', async () => {
    const objects: [string, string, string][] = [
      ['/tournaments/cup-x.json', 'data/tournaments/cup-x.json', '{ "slug": "cup-x",\n  "matches": [] }\n'],
      ['/worldcup/config', 'data/worldcup/config.json', '{"pageUrl":"https://example.invalid/p","csvUrl":"https://example.invalid/c"}'],
      ['/seasons/season-x.json', 'data/seasons/season-x.json', '{ "id": "season-x", "rounds": [] }'],
    ];
    for (const [path, key, body] of objects) {
      await bucket.put(key, body, { httpMetadata: { contentType: 'text/plain' } });
      const want = { status: 200, type: 'application/json', cache: 'no-store, max-age=0', body };
      expect(await asStored(path)).toEqual(want);
      expect(await asStored(path, tokenOf('member-token'))).toEqual(want);
      expect(await asStored(path, 'not-a-token')).toEqual(want);
    }
  });

  it('are a plain 404 where the bucket has nothing', async () => {
    const none = { status: 404, type: 'text/plain;charset=UTF-8', cache: null, body: 'Not found' };
    await bucket.delete('data/worldcup/config.json');
    for (const path of [
      '/tournaments/no-cup.json',
      '/worldcup/config',
      '/seasons/no-season.json',
      '/seasons/no-season/files.json',
      '/seasons/no-season/files/a.csv',
    ]) {
      expect(await asStored(path)).toEqual(none);
    }
  });

  it('list only the downloads the bucket holds, and the season file when the season is there', async () => {
    const entry = (name: unknown) => ({ name, title: `T ${String(name)}`, about: 'a', rows: 1, bytes: 2, columns: [] });
    await bucket.put(
      'data/seasons/season-y/files.json',
      JSON.stringify({
        files: [entry('a.csv'), entry('gone.csv'), entry('README.md'), entry('season-y.json'), entry('other.json'), entry(7), null],
        extra: true,
      }),
    );
    await bucket.put('data/seasons/season-y/files/a.csv', 'x,y\n1,2\n');
    await bucket.put('data/seasons/season-y/files/README.md', '# y\n');
    const listed = async () => ((await (await get('/seasons/season-y/files.json')).json()) as { files: { name: unknown }[] }).files;
    expect(await listed()).toEqual([entry('a.csv'), entry('README.md')]);
    await bucket.put('data/seasons/season-y.json', '{"id":"season-y","rounds":[]}');
    expect(await listed()).toEqual([entry('a.csv'), entry('README.md'), entry('season-y.json')]);
    const res = await get('/seasons/season-y/files.json');
    expect([res.headers.get('Content-Type'), res.headers.get('Cache-Control')]).toEqual(['application/json', 'no-store, max-age=0']);
    await bucket.put('data/seasons/season-y/files.json', '{"files": ');
    expect([(await get('/seasons/season-y/files.json')).status]).toEqual([503]);
  });

  it('serve a download with the type it was uploaded with (by its name, when it has none)', async () => {
    await bucket.put('data/seasons/season-z/files/rounds.csv', 'a\n', { httpMetadata: { contentType: 'text/csv; charset=utf-8' } });
    await bucket.put('data/seasons/season-z/files/README.md', '# z\n');
    expect(await asStored('/seasons/season-z/files/rounds.csv')).toEqual({
      status: 200,
      type: 'text/csv; charset=utf-8',
      cache: 'no-store, max-age=0',
      body: 'a\n',
    });
    expect((await asStored('/seasons/season-z/files/README.md')).type).toBe('text/markdown; charset=utf-8');
  });

  it("never reach an object outside their route's prefix: the alias map stays behind GET /aliases", async () => {
    await bucket.put('data/aliases.json', JSON.stringify(d68Form(SYNTHETIC_ALIAS_MAP)));
    await bucket.put('data/seasons/season-w.json', '{"id":"season-w","rounds":[]}');
    const paths = [
      '/tournaments/..%2Faliases.json',
      '/tournaments/%2E%2E%2Faliases.json',
      '/seasons/..%2Faliases.json',
      '/seasons/..%2Faliases.kml',
      '/seasons/season-w%2Ffiles.json',
      '/seasons/season-w/files/..%2F..%2Faliases.json',
      '/seasons/season-w/files/%2E%2E%2F%2E%2E%2Faliases.json',
      '/seasons/season-w/files/.hidden',
      '/seasons/%E0%A4%A.json',
      '/seasons/%2Fseason-w.json',
    ];
    for (const path of paths) {
      const got = await asStored(path, tokenOf('member-token'));
      expect([path, got.status, got.body.includes('canonical_name')]).toEqual([path, 404, false]);
    }
  });
});
