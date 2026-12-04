// D74: a token another Discord app was issued signs nobody in, on every route, the check
// lib/auth.ts makes for all of them. On Miniflare,
// on the mock's world, whose Discord fake says which app each token was issued to: every request a
// signed-in caller makes, sent with their token from another app, is answered exactly as the same
// request signed out (status, the compared headers, the body), and the bucket is left as it was.
// With their own token, the same requests are answered as them. So a route that skipped the check
// would answer the foreign token as the person, and fail here.
import { BASE, BOT, CHALLONGE, SITE } from '@tpg-kit/client/contract';
import { boardSnapshot, CAST, type CastKey, createMockApi, MOCK_BACKUP, MOCK_LIVE, type MockControl, mockR2Objects } from '@tpg-kit/client/mock';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readWorkerConfig } from '../config.test-utils';
import { buildWorker, CLOCK_HEADER } from './build.test-utils';
import { TEST_SECRETS, worldBindings } from './contract-subject.test-utils';
import { listAll, type RunningWorker, startWorker } from './miniflare.test-utils';
import { COMPARED } from './replay-cases.test-utils';

interface Ask {
  who: CastKey;
  method: string;
  path: string;
  body?: unknown;
}

const json = JSON.stringify;
const ctx = MOCK_BACKUP.manifest.contextId;
/** Every route that reads who the caller is, as the person it's theirs to ask. */
const ASKS: Ask[] = [
  { who: 'owner', method: 'GET', path: '/me' },
  { who: 'owner', method: 'GET', path: '/aliases' },
  { who: 'owner', method: 'GET', path: '/csvs' },
  { who: 'member', method: 'GET', path: `/csvs/${CAST.owner.id}` },
  { who: 'member', method: 'GET', path: `/csvs/${CAST.owner.id}/meta` },
  { who: 'owner', method: 'GET', path: `/csvs/${CAST.owner.id}/meta` },
  { who: 'owner', method: 'PUT', path: '/csvs/me', body: { csv: 'lat,lng,name\n55.1,12.2,a\n', point_count: 1, countries: ['DK'], continents: ['EU'] } },
  { who: 'owner', method: 'PATCH', path: '/csvs/me', body: { visibility: 'private' } },
  { who: 'owner', method: 'DELETE', path: '/csvs/me' },
  { who: 'owner', method: 'GET', path: '/backups/me/contexts' },
  { who: 'owner', method: 'GET', path: `/backups/me/contexts/${ctx}` },
  { who: 'owner', method: 'PUT', path: `/backups/me/contexts/${ctx}`, body: { ...MOCK_BACKUP.manifest, updatedAt: 99 } },
  { who: 'owner', method: 'DELETE', path: `/backups/me/contexts/${ctx}` },
  { who: 'owner', method: 'HEAD', path: `/backups/me/blobs/${MOCK_BACKUP.blobHash}` },
  { who: 'owner', method: 'GET', path: `/backups/me/blobs/${MOCK_BACKUP.blobHash}` },
  { who: 'owner', method: 'PUT', path: `/backups/me/blobs/${MOCK_BACKUP.blobHash}`, body: MOCK_BACKUP.blob },
  { who: 'member', method: 'GET', path: '/seasons/synthetic-season-a.kml' },
  { who: 'owner', method: 'GET', path: '/leaderboards/hidden-cup' },
  { who: 'owner', method: 'GET', path: '/leaderboards/hidden-cup/meta' },
  { who: 'member', method: 'GET', path: '/leaderboards/list-cup/meta' },
  { who: 'member', method: 'GET', path: '/leaderboards/spring-cup.kml' },
  { who: 'member', method: 'GET', path: '/leaderboards/spring-cup/live' },
  { who: 'owner', method: 'PUT', path: '/leaderboards/spring-cup/live', body: { ...MOCK_LIVE } },
  { who: 'owner', method: 'DELETE', path: '/leaderboards/spring-cup/live' },
  { who: 'owner', method: 'PUT', path: '/leaderboards/new-cup', body: { title: 'New Cup', snapshot: boardSnapshot('New Cup', 'live', ['player-a'], 1) } },
  { who: 'owner', method: 'POST', path: '/leaderboards/open-cup/rename', body: { new_slug: 'renamed-cup' } },
  { who: 'owner', method: 'POST', path: '/leaderboards/spring-cup/listing', body: { listed: false } },
  { who: 'owner', method: 'DELETE', path: '/leaderboards/open-cup' },
  { who: 'member', method: 'GET', path: '/games-directory' },
  { who: 'admin', method: 'GET', path: '/leaderboards/spring-cup' },
  { who: 'admin', method: 'GET', path: '/admin/listing' },
  { who: 'admin', method: 'POST', path: '/admin/listing/pending-cup', body: { action: 'approve' } },
  { who: 'admin', method: 'POST', path: '/admin/leaderboards/spring-cup/status', body: { status: 'final' } },
];

interface Answer {
  status: number;
  headers: string;
  body: string;
}

/** A Worker on a fresh world, its control, and a way to ask it as anyone (or signed out). */
async function worldWorker(): Promise<{ control: MockControl; worker: RunningWorker; ask: (a: Ask, token: string | null) => Promise<Answer> }> {
  const { control } = createMockApi({ origin: SITE, baseUrl: BASE, botUrl: BOT, challongeBase: CHALLONGE });
  let state: Parameters<typeof mockR2Objects>[0] | undefined;
  control.edit((s) => {
    state = s;
  });
  const config = readWorkerConfig('local');
  const worker = await startWorker({
    script: await buildWorker(),
    compatibilityDate: config.compatibility_date!,
    compatibilityFlags: config.compatibility_flags,
    bindings: worldBindings(control),
    objects: await mockR2Objects(state!, { liveKeySecret: TEST_SECRETS.LIVE_KEY_SECRET }),
    outbound: (request) => control.outbound(request),
  });
  const ask = async (a: Ask, token: string | null): Promise<Answer> => {
    control.advance(10_000);
    const headers: Record<string, string> = { Origin: SITE, [CLOCK_HEADER]: String(control.clock.now()) };
    if (token) headers.Authorization = `Bearer ${token}`;
    const body = a.body === undefined ? undefined : typeof a.body === 'string' ? a.body : json(a.body);
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await worker.fetch(new Request(`${BASE}${a.path}`, { method: a.method, headers, ...(body === undefined ? {} : { body }) }));
    const kept = COMPARED.flatMap((n) => (res.headers.get(n) === null ? [] : [`${n}: ${res.headers.get(n)}`]));
    return { status: res.status, headers: kept.join(' | '), body: a.method === 'HEAD' ? '' : await res.text() };
  };
  return { control, worker, ask };
}

const label = (a: Ask) => `${a.who} ${a.method} ${a.path}`;
/** Each ask: signed out, with the caller's token from another app, and (on a second world) with their own. */
const results = new Map<string, { anon: Answer; foreign: Answer; own: Answer; ownAnon: Answer }>();
let bucketKept = false;
/** The asks whose foreign token Discord was never asked about: the ones that read no caller. */
const unchecked: string[] = [];
const running: RunningWorker[] = [];

beforeAll(async () => {
  // One world for the foreign tokens: signed out, then another app's token, request by request.
  const a = await worldWorker();
  running.push(a.worker);
  const before = await listAll(await a.worker.bucket());
  const foreign = new Map<CastKey, string>();
  const anon: Answer[] = [];
  const elsewhere: Answer[] = [];
  for (const ask of ASKS) {
    if (!foreign.has(ask.who)) foreign.set(ask.who, a.control.signIn(ask.who, { foreignApp: true }));
    anon.push(await a.ask(ask, null));
    const checks = () => a.control.requests().filter((r) => r.route === 'discord GET /oauth2/@me').length;
    const before = checks();
    elsewhere.push(await a.ask(ask, foreign.get(ask.who)!));
    if (checks() === before) unchecked.push(label(ask));
  }
  bucketKept = JSON.stringify(await listAll(await a.worker.bucket())) === JSON.stringify(before);
  // A second world for the callers' own tokens (their writes change it, so it's apart).
  const b = await worldWorker();
  running.push(b.worker);
  const own = new Map<CastKey, string>();
  for (const [i, ask] of ASKS.entries()) {
    if (!own.has(ask.who)) own.set(ask.who, b.control.tokenFor(ask.who));
    const ownAnon = await b.ask(ask, null);
    results.set(label(ask), { anon: anon[i], foreign: elsewhere[i], own: await b.ask(ask, own.get(ask.who)!), ownAnon });
  }
}, 120_000);

afterAll(async () => {
  for (const w of running) await w.dispose();
});

describe('a token another app was issued, on every signed-in route (D74, Miniflare)', () => {
  for (const ask of ASKS) {
    it(`${label(ask)}: answered as to someone signed out`, () => {
      const r = results.get(label(ask))!;
      expect(r.foreign).toEqual(r.anon);
    });
  }

  it('asked Discord which app each foreign token was issued to, but where no caller is read (a public CSV), and wrote nothing', () => {
    expect(unchecked).toEqual([`member GET /csvs/${CAST.owner.id}`]);
    expect(bucketKept).toBe(true);
  });

  it('with their own tokens, the same requests are answered as the person on almost every route (the test reaches the sign-in)', () => {
    const asPerson = ASKS.filter((a) => {
      const r = results.get(label(a))!;
      return JSON.stringify(r.own) !== JSON.stringify(r.ownAnon);
    });
    expect(asPerson.length).toBeGreaterThanOrEqual(ASKS.length - 2);
  });

  it('the live round: a member of its server with another app’s token is asked to sign in, and gets no round', () => {
    const r = results.get('member GET /leaderboards/spring-cup/live')!;
    expect(r.foreign.status).toBe(401);
    expect(JSON.parse(r.foreign.body)).toMatchObject({ code: 'sign_in' });
    expect(r.own.status).toBe(200);
  });

  it('a moderator reading a server’s board they aren’t in: with another app’s token, sign in; with their own, the board', () => {
    const r = results.get('admin GET /leaderboards/spring-cup')!;
    expect([r.foreign.status, JSON.parse(r.foreign.body).code]).toEqual([401, 'sign_in']);
    expect(r.own.status).toBe(200);
    // and no moderation either
    expect(results.get('admin GET /admin/listing')!.foreign.status).toBe(401);
  });

  it("a CSV route: another app's token sees what a stranger sees, never the owner's view, and changes nothing", () => {
    const meta = results.get(`owner GET /csvs/${CAST.owner.id}/meta`)!;
    expect(meta.foreign).toEqual(meta.anon);
    expect(meta.own.body === meta.anon.body).toBe(false);
    for (const write of ['owner PUT /csvs/me', 'owner PATCH /csvs/me', 'owner DELETE /csvs/me']) {
      const r = results.get(write)!;
      expect([write, r.foreign.status]).toEqual([write, 401]);
      expect(r.own.status < 300).toBe(true);
    }
  });
});
