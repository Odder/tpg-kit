// The contract suite (contract.test-utils.ts) on both subjects: the real client over the scripted
// Worker double, whose answers are the Worker's own, and the mock. Every scenario must give
// the same outcome on both. Then the mutation check: the mock with one of its answers changed
// away from the Worker's fails the suite.
import { describe, expect, it } from 'vitest';
import { expected, mockSubject, type Outcome, scenarios, scriptedSubject, type Subject } from './contract.test-utils';

const SCENARIOS = scenarios();
/** For the repeated runs (the coverage and the mutation check): without the one that sleeps for seconds. */
const QUICK = SCENARIOS.filter((s) => !s.slow);

describe('the contract suite', () => {
  it('has about sixty scenarios, each named once, each answer citing where it comes from', () => {
    expect(SCENARIOS.length).toBeGreaterThanOrEqual(60);
    expect(new Set(SCENARIOS.map((s) => s.name)).size).toBe(SCENARIOS.length);
    for (const s of SCENARIOS) for (const e of s.script) if (typeof e.answer !== 'function') expect(e.answer.cite).not.toBe('');
  });

  for (const subject of [scriptedSubject(), mockSubject()] as Subject[]) {
    describe(subject.name, () => {
      for (const s of SCENARIOS) {
        it(s.name, async () => {
          expect(await subject.run(s)).toEqual(await expected(s));
        });
      }
    });
  }

  it('covers every Worker route the client calls, on the mock', async () => {
    const routes = new Set<string>();
    const subject = mockSubject(undefined, routes);
    for (const s of QUICK) await subject.run(s);
    const CALLED = [
      'GET /csvs',
      'GET /csvs/:id/meta',
      'GET /csvs/:id',
      'GET /me',
      'PUT /csvs/me',
      'PATCH /csvs/me',
      'DELETE /csvs/me',
      'GET /aliases',
      'PUT /leaderboards/:slug',
      'GET /leaderboards/:slug',
      'DELETE /leaderboards/:slug',
      'GET /leaderboards/:slug/meta',
      'GET /leaderboards/:slug.kml',
      'POST /leaderboards/:slug/rename',
      'POST /leaderboards/:slug/listing',
      'GET /leaderboards/:slug/live',
      'PUT /leaderboards/:slug/live',
      'DELETE /leaderboards/:slug/live',
      'GET /games-directory',
      'GET /admin/listing',
      'POST /admin/listing/:slug',
      'POST /admin/leaderboards/:slug/status',
      'GET /backups/me/contexts',
      'GET /backups/me/contexts/:ctx',
      'PUT /backups/me/contexts/:ctx',
      'DELETE /backups/me/contexts/:ctx',
      'HEAD /backups/me/blobs/:hash',
      'GET /backups/me/blobs/:hash',
      'PUT /backups/me/blobs/:hash',
      'POST /fairdraw',
      'GET /fairdraw/:code',
      'POST /s',
      'POST /auth/refresh',
      'GET /official/*',
      'GET /sheets/:sheetId/:gid',
      'GET /tournaments/:slug.json',
      'GET /worldcup/config',
      'GET /seasons/:id.json',
      'GET /seasons/:id/files.json',
    ];
    expect(CALLED.filter((r) => !routes.has(r))).toEqual([]);
  }, 30_000);
});

// ─── The mutation check ───

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
const BASE = 'https://api.example.invalid';
const pathOf = (url: string) => (url.startsWith(BASE) ? new URL(url).pathname : '');
const rewrite = async (res: Response, status: number, body: string | null, headers?: HeadersInit) =>
  new Response(body, { status, headers: headers ?? res.headers });

/** One answer of the mock's, changed away from the Worker's. */
const MUTATIONS: Record<string, (url: string, init: RequestInit | undefined, res: Response) => Promise<Response>> = {
  "the upload rate limit's words": async (url, init, res) =>
    init?.method === 'PUT' && pathOf(url) === '/csvs/me' && res.status === 429 ? rewrite(res, 429, 'Slow down', res.headers) : res,
  'a hidden CSV is a 403 instead of a 404': async (url, _init, res) =>
    /^\/csvs\/[^/]+(\/meta)?$/.test(pathOf(url)) && res.status === 404 ? rewrite(res, 403, 'Forbidden') : res,
  "a board's denial says reconnect for not_member": async (_url, _init, res) => {
    if (res.status !== 403 || !res.headers.get('Content-Type')?.includes('json')) return res;
    const text = await res.text();
    return rewrite(res, 403, text.replace('"not_member"', '"reconnect"'), res.headers);
  },
  'a 429 without its Retry-After': async (_url, _init, res) => {
    if (res.status !== 429) return res;
    const headers = new Headers(res.headers);
    headers.delete('Retry-After');
    return rewrite(res, 429, await res.text(), headers);
  },
  "the library hands out others' allow lists": async (url, init, res) => {
    if ((init?.method ?? 'GET') !== 'GET' || pathOf(url) !== '/csvs' || !res.ok) return res;
    const list = (await res.json()) as Record<string, unknown>[];
    return rewrite(res, 200, JSON.stringify(list.map((m) => ({ allowed_users: [], ...m }))), { 'Content-Type': 'application/json' });
  },
  'the directory in the wrong order': async (url, _init, res) => {
    if (pathOf(url) !== '/games-directory' || !res.ok) return res;
    const list = (await res.json()) as unknown[];
    return rewrite(res, 200, JSON.stringify(list.reverse()), { 'Content-Type': 'application/json' });
  },
  'missing blobs as a 400': async (url, init, res) =>
    init?.method === 'PUT' && pathOf(url).startsWith('/backups/me/contexts/') && res.status === 409 ? rewrite(res, 400, 'Missing blobs') : res,
  "a moderator's queue sent to anyone": async (url, _init, res) =>
    pathOf(url) === '/admin/listing' && res.status === 403 ? rewrite(res, 200, '[]', { 'Content-Type': 'application/json' }) : res,
  'the publish conflict loses its words': async (url, init, res) =>
    init?.method === 'PUT' && pathOf(url).startsWith('/leaderboards/') && res.status === 409 ? rewrite(res, 409, '') : res,
  "the passthrough doesn't relay the upstream's status": async (url, _init, res) =>
    pathOf(url).startsWith('/official/') && res.status === 429 ? rewrite(res, 404, 'Not found') : res,
  // What the client discards, which only the raw comparison sees (the audit's survivors first).
  "the listing toggle's 429 without its Retry-After (listing.ts:223-226)": async (url, _init, res) =>
    /^\/leaderboards\/[^/]+\/listing$/.test(pathOf(url)) && res.status === 429 ? withHeaders(res, (h) => h.delete('Retry-After')) : res,
  "patch-meta's 503 without its Retry-After (patch-meta.ts:85-88)": async (url, init, res) =>
    init?.method === 'PATCH' && pathOf(url) === '/csvs/me' && res.status === 503 ? withHeaders(res, (h) => h.delete('Retry-After')) : res,
  "the unavailable denial's Retry-After changed (scope.ts:64)": async (_url, _init, res) =>
    res.status === 503 && res.headers.get('Retry-After') === '5' && res.headers.get('Content-Type')?.includes('json')
      ? withHeaders(res, (h) => h.set('Retry-After', '6'))
      : res,
  'a denial without no-store (scope.ts:63)': async (_url, _init, res) =>
    (res.status === 401 || res.status === 403) && res.headers.get('Content-Type')?.includes('json') ? withHeaders(res, (h) => h.delete('Cache-Control')) : res,
  "a patched meta's Cache-Control (patch-meta.ts:113)": async (url, init, res) =>
    init?.method === 'PATCH' && res.ok && pathOf(url) === '/csvs/me' ? withHeaders(res, (h) => h.set('Cache-Control', 'no-cache')) : res,
  "a board's KML without its Content-Disposition (leaderboard/get.ts:112)": async (url, _init, res) =>
    pathOf(url).endsWith('.kml') && res.ok ? withHeaders(res, (h) => h.delete('Content-Disposition')) : res,
  'CORS for another origin (lib/cors.ts:56)': async (url, _init, res) =>
    pathOf(url) === '/aliases' ? withHeaders(res, (h) => h.set('Access-Control-Allow-Origin', 'https://elsewhere.example.invalid')) : res,
  'a Retry-After where the Worker sends none': async (url, init, res) =>
    init?.method === 'PUT' && pathOf(url) === '/csvs/me' && res.ok ? withHeaders(res, (h) => h.set('Retry-After', '1')) : res,
};

/** The same answer with its headers changed. */
async function withHeaders(res: Response, change: (headers: Headers) => void): Promise<Response> {
  const headers = new Headers(res.headers);
  change(headers);
  return new Response(res.status === 204 ? null : await res.text(), { status: res.status, headers });
}

const mutated =
  (change: (typeof MUTATIONS)[string]) =>
  (fetch: Fetch): Fetch =>
  async (url, init) =>
    change(url, init, await fetch(url, init));

async function failures(subject: Subject): Promise<string[]> {
  const failed: string[] = [];
  for (const s of QUICK) {
    let got: Outcome | Error;
    try {
      got = await subject.run(s);
    } catch (e) {
      got = e as Error;
    }
    const want = await expected(s);
    try {
      expect(got).toEqual(want);
    } catch {
      failed.push(s.name);
    }
  }
  return failed;
}

describe('the mutation check', () => {
  it('passes on the mock as it is (through the same wrapping)', async () => {
    expect(await failures(mockSubject((f) => f))).toEqual([]);
  }, 30_000);

  for (const [name, change] of Object.entries(MUTATIONS)) {
    it(`fails when ${name}`, async () => {
      expect((await failures(mockSubject(mutated(change)))).length).toBeGreaterThan(0);
    }, 30_000);
  }
});
