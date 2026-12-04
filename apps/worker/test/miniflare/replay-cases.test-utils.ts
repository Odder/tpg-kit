// The Worker replayed (T-095): T-033c's probe, rebuilt for the Worker. Random request sequences
// over every route, each request signed in as one of the cast (or signed out, or with a dead token),
// played on a fresh world and a fresh Worker per sequence, in this package's harness: Miniflare, the
// mock's world in the bucket, the Worker's own requests answered by the world's fakes, the mock's
// clock (each request moves it on), and the codes the Worker mints from a seed (build.test-utils.ts).
// Now and then Discord can't say who is in which server for a few requests; a quarter of the requests
// repeat the one before at once, so the rate limits are met.
// What each request comes to is its status, the headers the contract suite compares, and its body
// (the text when it's short, else its SHA-256); after each sequence, a digest of the bucket.
//
// __fixtures__/replay-goldens.json holds each sequence's recorded answers; replay.test.ts plays them on
// the Worker and holds it to every answer and every bucket. TPG_RECORD_GOLDENS=1 re-records them
// through replay.test.ts.
//
// The sequences never tag a CSV with a registry id (D72): the contract suite's patch scenarios do.
import { createHash } from 'node:crypto';
import { SEASON_SHEETS } from '@tpg-kit/client';
import { BASE, BOT, CHALLONGE, CORS, SITE } from '@tpg-kit/client/contract';
import {
  boardSnapshot,
  CAST,
  type CastKey,
  createMockApi,
  MOCK_BACKUP,
  MOCK_CONTRACT_CODE,
  MOCK_IDS,
  MOCK_LIVE,
  MOCK_SHORT_CODE,
  type MockControl,
  mockContract,
  mockR2Objects,
} from '@tpg-kit/client/mock';
import { readWorkerConfig } from '../config.test-utils';
import { CLOCK_HEADER } from './build.test-utils';
import { TEST_SECRETS, worldBindings } from './contract-subject.test-utils';
import { listAll, startWorker } from './miniflare.test-utils';

/** How many sequences, and how many requests each. */
export const SEQUENCES = 48;
export const STEPS = 50;
/** The seed of the sequences, and of the codes the Worker mints. */
const SEED = 0x7095;

/** Who sends a request: one of the cast, nobody, or a token Discord doesn't know. */
type Actor = CastKey | 'anon' | 'dead';
const ACTORS: Actor[] = ['owner', 'member', 'outsider', 'admin', 'noScope', 'host', 'anon', 'dead'];

/** One request: its sender, method, path (`{short}` and `{fair}`: the sequence's last minted code), body, and how far the clock moves first. */
export interface Step {
  who: Actor;
  method: string;
  path: string;
  body?: string;
  advance: number;
  /** Discord can't say which servers someone is in (the mock's `discord({ guilds: 'unavailable' })`) while this one is sent. */
  guildsDown?: true;
}

/** What a request came to. */
export interface Answer {
  /** `#<sequence>.<step> <who>[/guilds-down] <method> <path>`. */
  req: string;
  status: number;
  /** The compared headers it carries, `name: value | …`. */
  headers: string;
  /** The body, or its SHA-256 and length when it's longer than 80 characters. */
  body: string;
}

/** A sequence's answers and the bucket at its end. */
export interface Played {
  answers: Answer[];
  bucket: string;
}

/** The headers the contract suite compares (contract.test-utils.ts COMPARED), as the Worker sends them. */
export const COMPARED = [
  'retry-after',
  'cache-control',
  'content-type',
  'content-disposition',
  'location',
  'vary',
  'cross-origin-resource-policy',
  'access-control-allow-origin',
  'access-control-allow-methods',
  'access-control-allow-headers',
  'access-control-max-age',
];

/** The CORS headers the Worker puts on an answer to the site's page (contract.test-utils.ts CORS), by lower-case name. */
const SITE_CORS = new Map(CORS.map(([name, value]) => [name.toLowerCase(), value]));
const hasSiteCors = (res: Response) => [...SITE_CORS].every(([name, value]) => res.headers.get(name) === value);

// ─── the sequences ───

/** mulberry32: a seeded stream of numbers in [0, 1). */
function stream(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const json = (value: unknown) => JSON.stringify(value);

const SLUGS = [
  'spring-cup',
  'autumn-cup',
  'open-cup',
  'hidden-cup',
  'list-cup',
  'pending-cup',
  'muted-cup',
  'winter-cup',
  'new-cup',
  'x-cup',
  'Bad Slug',
  'a'.repeat(70),
];
const CSV_IDS = [...Object.values(CAST).map((u) => u.id), MOCK_IDS[6], 'me', '12345', 'not-an-id'];
const CONTEXTS = [MOCK_BACKUP.manifest.contextId, 'ctx-1', 'ctx-2', 'bad id!'];
const BLOBS = ['blob one', 'blob two', MOCK_BACKUP.blob];
const HASHES = [...BLOBS.map(sha256), MOCK_BACKUP.blobHash, 'f'.repeat(64), 'F'.repeat(64)];
/** The two official seasons' sheets the passthrough serves (@tpg-kit/client's SEASON_SHEETS), as `<sheet>/<gid>`. */
const SHEETS = Object.values(SEASON_SHEETS).flatMap((seasons) => Object.values(seasons).map((s) => `${s.sheetId}/${s.gid}`));
const SEASONS = ['synthetic-season-a', 'mystery-gauntlet-season-1', 'nope', 'Bad%20Id'];
const SHORT_URLS = [
  `${SITE}/leaderboard/spring-cup`,
  'http://localhost:3000/analysis/proximity?s=abc',
  'https://evil.example.invalid/x',
  `${SITE.toUpperCase()}/Shouted`,
  `${SITE}:443/default-port`,
  ` ${SITE}/spaced `,
  `${SITE}\\@evil.example.invalid/x`,
  `${SITE}/${'x'.repeat(4100)}`,
];

/** A request of each kind the client makes, and some it doesn't: a maker per route, weighted by how often it runs. */
function makers(r: () => number): [number, () => Omit<Step, 'who' | 'advance'>][] {
  const pick = <T>(list: readonly T[]): T => list[Math.floor(r() * list.length)];
  const maybe = (p = 0.5) => r() < p;
  const slug = () => pick(SLUGS);
  const csv = () =>
    maybe(0.8)
      ? json({
          csv: pick(['lat,lng,name\n55.1,12.2,a\n40.5,-3.7,b\n', 'lat,lng\n1,2\n', 'not,a,csv']),
          point_count: pick([2, 1, -1]),
          countries: ['DK', 'ES'],
          continents: ['EU'],
          ...(maybe() ? { visibility: pick(['public', 'list', 'private', 'friends']) } : {}),
          ...(maybe(0.3) ? { allowed_users: pick([[CAST.member.id], ['player-b'], []]) } : {}),
        })
      : pick(['{', '{}', json({ csv: 'lat,lng\n1,2\n' })]);
  const patch = () =>
    pick([
      json({ visibility: pick(['public', 'list', 'private', 'friends']) }),
      json({ server: pick(['SERVER-A', 'SERVER-B', null, MOCK_IDS[6], 'nowhere']) }),
      json({ visibility: 'list', allowed_users: pick([[CAST.member.id], [CAST.outsider.id, CAST.outsider.id], ['x']]) }),
      '{',
    ]);
  const publish = () =>
    maybe(0.85)
      ? json({
          title: pick(['A Cup', 'Another Cup', '', 'T'.repeat(200)]),
          snapshot: boardSnapshot('A Cup', 'live', ['player-a', 'player-b'], 2),
          ...(maybe() ? { kml: '<kml/>' } : {}),
          ...(maybe() ? { visibility: pick(['public', 'list', 'private']) } : {}),
          ...(maybe(0.3) ? { allowed_users: [CAST.member.id] } : {}),
          ...(maybe() ? { server: pick(['SERVER-A', 'SERVER-B', 'nowhere']) } : {}),
          ...(maybe(0.3) ? { status: 'final' } : {}),
          round_count: 2,
          competitor_count: 2,
        })
      : pick(['{', json({ title: 'No snapshot' })]);
  const manifest = () => {
    const blob = pick(BLOBS);
    return maybe(0.85)
      ? json({ ...MOCK_BACKUP.manifest, contextId: pick(CONTEXTS), updatedAt: Math.floor(r() * 1e6), blobs: maybe() ? { [sha256(blob)]: blob.length } : {} })
      : pick(['{', json({ schemaVersion: 2 })]);
  };
  const live = () =>
    json(
      maybe(0.8)
        ? { guildId: pick(['guild-a', 'guild-b']), gameId: MOCK_LIVE.gameId, seasonId: MOCK_LIVE.seasonId, key: MOCK_LIVE.key, salt: MOCK_LIVE.salt }
        : { guildId: 'nowhere', gameId: 'game-1', seasonId: 'season-1', key: 'nope', salt: '' },
    );
  return [
    [3, () => ({ method: 'GET', path: '/me' })],
    [3, () => ({ method: 'GET', path: '/aliases' })],
    [
      2,
      () => ({
        method: 'POST',
        path: '/auth/refresh',
        body: pick([json({ refresh_token: '{refresh}' }), json({ refresh_token: '{refresh}' }), json({ refresh_token: 'refresh-nobody' }), '{', json({})]),
      }),
    ],
    [4, () => ({ method: 'GET', path: '/csvs' })],
    [5, () => ({ method: 'GET', path: `/csvs/${pick(CSV_IDS)}${maybe() ? '/meta' : ''}` })],
    [5, () => ({ method: 'PUT', path: '/csvs/me', body: csv() })],
    [5, () => ({ method: 'PATCH', path: '/csvs/me', body: patch() })],
    [2, () => ({ method: 'DELETE', path: '/csvs/me' })],
    [3, () => ({ method: 'POST', path: '/s', body: maybe(0.9) ? json({ url: pick(SHORT_URLS) }) : '{' })],
    [3, () => ({ method: 'GET', path: `/s/${pick(['{short}', '{short}', MOCK_SHORT_CODE, 'nope1234', 'bad!'])}` })],
    [2, () => ({ method: 'POST', path: '/fairdraw', body: maybe(0.8) ? json({ contract: mockContract() }) : json({ contract: { nope: 1 } }) })],
    [2, () => ({ method: 'GET', path: `/fairdraw/${pick(['{fair}', MOCK_CONTRACT_CODE, 'NoSuchDraw'])}` })],
    [2, () => ({ method: 'GET', path: `/official/${pick(['games', 'players', 'rounds/1', 'pending/2', 'rounds/x', 'admin'])}` })],
    [1, () => ({ method: 'GET', path: `/sheets/${pick([...SHEETS, 'x/0'])}` })],
    [3, () => ({ method: 'GET', path: '/backups/me/contexts' })],
    [3, () => ({ method: pick(['GET', 'DELETE', 'PATCH']), path: `/backups/me/contexts/${pick(CONTEXTS)}` })],
    [4, () => ({ method: 'PUT', path: `/backups/me/contexts/${pick(CONTEXTS)}`, body: manifest() })],
    [
      4,
      () => {
        const blob = pick(BLOBS);
        return maybe(0.6)
          ? { method: 'PUT', path: `/backups/me/blobs/${maybe(0.8) ? sha256(blob) : pick(HASHES)}`, body: blob }
          : { method: pick(['GET', 'HEAD', 'DELETE']), path: `/backups/me/blobs/${pick(HASHES)}` };
      },
    ],
    [3, () => ({ method: 'GET', path: `/seasons/${pick(SEASONS)}.kml` })],
    [
      2,
      () => ({
        method: 'GET',
        path: pick([
          `/seasons/${pick(SEASONS)}.json`,
          `/seasons/${pick(SEASONS)}/files.json`,
          `/seasons/synthetic-season-a/files/${pick(['README.md', 'players.csv', 'nope.csv'])}`,
        ]),
      }),
    ],
    [1, () => ({ method: 'GET', path: pick(['/tournaments/synthetic-cup-1.json', '/tournaments/nope.json', '/worldcup/config']) })],
    [3, () => ({ method: 'GET', path: '/games-directory' })],
    [2, () => ({ method: 'GET', path: '/admin/listing' })],
    [3, () => ({ method: 'POST', path: `/admin/listing/${slug()}`, body: json({ action: pick(['approve', 'feature', 'hide', 'clear', 'nope']) }) })],
    [2, () => ({ method: 'POST', path: `/admin/leaderboards/${slug()}/status`, body: json({ status: pick(['final', 'live', 'gone']) }) })],
    [3, () => ({ method: 'POST', path: `/leaderboards/${slug()}/listing`, body: maybe(0.9) ? json({ listed: maybe() }) : json({}) })],
    [6, () => ({ method: 'GET', path: `/leaderboards/${slug()}${pick(['', '/meta', '.kml', '/live'])}` })],
    [6, () => ({ method: 'PUT', path: `/leaderboards/${slug()}`, body: publish() })],
    [2, () => ({ method: 'DELETE', path: `/leaderboards/${slug()}` })],
    [3, () => ({ method: 'POST', path: `/leaderboards/${slug()}/rename`, body: json({ new_slug: pick(SLUGS) }) })],
    [2, () => ({ method: 'PUT', path: `/leaderboards/${slug()}/live`, body: live() })],
    [1, () => ({ method: 'DELETE', path: `/leaderboards/${slug()}/live` })],
    [2, () => ({ method: pick(['OPTIONS', 'PROPFIND', 'PATCH', 'POST']), path: pick(['/', '/csvs', '/nowhere', '/leaderboards/spring-cup/meta']) })],
    [1, () => ({ method: 'GET', path: pick(['/', '/nowhere', '/csvs/me', '/s', '/backups/me']) })],
  ];
}

/** The sequences, the same every time. */
export function sequences(): Step[][] {
  const r = stream(SEED);
  const table = makers(r);
  const total = table.reduce((n, [w]) => n + w, 0);
  const one = () => {
    let x = r() * total;
    for (const [w, make] of table) if ((x -= w) < 0) return make();
    return table[table.length - 1][1]();
  };
  return Array.from({ length: SEQUENCES }, () => {
    const steps: Step[] = [];
    // now and then Discord can't say who is in which server, for a few requests
    let down = 0;
    for (let i = 0; i < STEPS; i++) {
      // mostly seconds apart, sometimes minutes or a day (the caches, the tokens, the live round's windows)
      const advance = r() < 0.8 ? Math.floor(r() * 4000) : Math.floor(r() * (r() < 0.8 ? 600_000 : 86_400_000));
      if (down > 0) down--;
      else if (r() < 0.04) down = 1 + Math.floor(r() * 4);
      // a quarter of the time, the same request again at once (the rate limits)
      const last = steps[steps.length - 1];
      const step: Step =
        last && r() < 0.25 ? { ...last, advance: Math.floor(r() * 1500) } : { who: ACTORS[Math.floor(r() * ACTORS.length)], advance, ...one() };
      delete step.guildsDown;
      if (down > 0) step.guildsDown = true;
      steps.push(step);
    }
    return steps;
  });
}

// ─── playing a sequence ───

/** A sequence on a Worker: `script` bundles it for the sequence's world. */
export async function play(steps: Step[], index: number, script: (control: MockControl) => Promise<string>): Promise<Played> {
  const { control } = createMockApi({ origin: SITE, baseUrl: BASE, botUrl: BOT, challongeBase: CHALLONGE });
  let state: Parameters<typeof mockR2Objects>[0] | undefined;
  control.edit((s) => {
    state = s;
  });
  const config = readWorkerConfig('local');
  const worker = await startWorker({
    script: await script(control),
    compatibilityDate: config.compatibility_date!,
    compatibilityFlags: config.compatibility_flags,
    bindings: worldBindings(control),
    objects: await mockR2Objects(state!, { liveKeySecret: TEST_SECRETS.LIVE_KEY_SECRET }),
    outbound: (request) => control.outbound(request),
  });
  try {
    const tokens = new Map<Actor, string | null>([
      ['anon', null],
      ['dead', 'not-a-token'],
    ]);
    const tokenOf = (who: Actor) => {
      if (!tokens.has(who)) tokens.set(who, control.tokenFor(who as CastKey));
      return tokens.get(who)!;
    };
    const minted = { short: MOCK_SHORT_CODE, fair: MOCK_CONTRACT_CODE };
    const answers: Answer[] = [];
    for (const step of steps) {
      control.advance(step.advance);
      control.discord({ guilds: step.guildsDown ? 'unavailable' : 'ok' });
      const path = step.path.replace('{short}', minted.short).replace('{fair}', minted.fair);
      // a refresh token Discord issued the sender just now (signing the mock's client in mints one)
      let body = step.body;
      if (body?.includes('{refresh}')) {
        const refresh = step.who === 'anon' || step.who === 'dead' ? 'refresh-nobody' : (control.signIn(step.who), control.session()!.refreshToken);
        body = body.replace('{refresh}', refresh);
      }
      const token = tokenOf(step.who);
      const headers: Record<string, string> = { Origin: SITE, [CLOCK_HEADER]: String(control.clock.now()) };
      if (token) headers.Authorization = `Bearer ${token}`;
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      const res = await worker.fetch(new Request(`${BASE}${path}`, { method: step.method, headers, ...(body === undefined ? {} : { body }) }));
      const text = step.method === 'HEAD' ? '' : await res.text();
      if (res.status === 200 && (path === '/s' || path === '/fairdraw')) {
        const code = (JSON.parse(text) as { code?: unknown }).code;
        if (typeof code === 'string') minted[path === '/s' ? 'short' : 'fair'] = code;
      }
      // The compared headers, the CORS ones as one word when they're the site's (contract.test-utils.ts CORS).
      const kept: string[] = [];
      for (const name of COMPARED) {
        const value = res.headers.get(name);
        if (value !== null && !(SITE_CORS.get(name) === value && hasSiteCors(res))) kept.push(`${name}: ${value}`);
      }
      if (hasSiteCors(res)) kept.push('cors: the site’s');
      answers.push({
        req: `#${index}.${answers.length + 1} ${step.who}${step.guildsDown ? '/guilds-down' : ''} ${step.method} ${path.length > 120 ? `${path.slice(0, 120)}…` : path}`,
        status: res.status,
        headers: kept.join(' | '),
        body: text.length <= 80 ? text : `sha256:${sha256(text).slice(0, 16)} (${text.length} characters)`,
      });
    }
    const objects = await listAll(await worker.bucket());
    const bucket = `${objects.length} objects, sha256:${sha256(json(objects.map((o) => [o.key, o.etag, o.size]))).slice(0, 16)}`;
    return { answers, bucket };
  } finally {
    await worker.dispose();
  }
}

/** Every sequence on a Worker, `at` at a time. */
export async function playAll(script: (control: MockControl, index: number) => Promise<string>, at = 6): Promise<Played[]> {
  const all = sequences();
  const out: Played[] = new Array(all.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: at }, async () => {
      while (next < all.length) {
        const i = next++;
        out[i] = await play(all[i], i + 1, (control) => script(control, i + 1));
      }
    }),
  );
  return out;
}

/** The seed the Worker's codes come from in a sequence. */
export const randomSeed = (index: number) => SEED + index;

/** The router's routes (src/router.ts): a name for each, and what it matches. */
export const ROUTES: [string, RegExp][] = [
  ['POST /auth/refresh', /^POST \/auth\/refresh$/],
  ['GET /me', /^GET \/me$/],
  ['GET /aliases', /^GET \/aliases$/],
  ['GET /csvs', /^GET \/csvs$/],
  ['POST /s', /^POST \/s$/],
  ['GET /s/:code', /^GET \/s\/[^/]+$/],
  ['POST /fairdraw', /^POST \/fairdraw$/],
  ['GET /fairdraw/:code', /^GET \/fairdraw\/[^/]+$/],
  ['GET /official/*', /^GET \/official\/.+$/],
  ['GET /sheets/:sheet/:gid', /^GET \/sheets\/[\w-]+\/\d+$/],
  ['PUT /csvs/me', /^PUT \/csvs\/me$/],
  ['PATCH /csvs/me', /^PATCH \/csvs\/me$/],
  ['DELETE /csvs/me', /^DELETE \/csvs\/me$/],
  ['GET /csvs/:id/meta', /^GET \/csvs\/[^/]+\/meta$/],
  ['GET /csvs/:id', /^GET \/csvs\/(?!me$)[^/]+$/],
  ['GET /backups/me/contexts', /^GET \/backups\/me\/contexts$/],
  ['GET /backups/me/contexts/:ctx', /^GET \/backups\/me\/contexts\/[^/]+$/],
  ['PUT /backups/me/contexts/:ctx', /^PUT \/backups\/me\/contexts\/[^/]+$/],
  ['DELETE /backups/me/contexts/:ctx', /^DELETE \/backups\/me\/contexts\/[^/]+$/],
  ['HEAD /backups/me/blobs/:hash', /^HEAD \/backups\/me\/blobs\/[0-9a-f]{64}$/],
  ['GET /backups/me/blobs/:hash', /^GET \/backups\/me\/blobs\/[0-9a-f]{64}$/],
  ['PUT /backups/me/blobs/:hash', /^PUT \/backups\/me\/blobs\/[0-9a-f]{64}$/],
  ['GET /seasons/:id.kml', /^GET \/seasons\/[^/]+\.kml$/],
  ['GET /tournaments/:slug.json', /^GET \/tournaments\/[^/]+\.json$/],
  ['GET /worldcup/config', /^GET \/worldcup\/config$/],
  ['GET /seasons/:id/files.json', /^GET \/seasons\/[^/]+\/files\.json$/],
  ['GET /seasons/:id/files/:name', /^GET \/seasons\/[^/]+\/files\/[^/]+$/],
  ['GET /seasons/:id.json', /^GET \/seasons\/[^/]+\.json$/],
  ['GET /games-directory', /^GET \/games-directory$/],
  ['GET /admin/listing', /^GET \/admin\/listing$/],
  ['POST /admin/leaderboards/:slug/status', /^POST \/admin\/leaderboards\/[^/]+\/status$/],
  ['POST /admin/listing/:slug', /^POST \/admin\/listing\/[^/]+$/],
  ['POST /leaderboards/:slug/listing', /^POST \/leaderboards\/[^/]+\/listing$/],
  ['GET /leaderboards/:slug/meta', /^GET \/leaderboards\/[^/]+\/meta$/],
  ['GET /leaderboards/:slug.kml', /^GET \/leaderboards\/[^/]+\.kml$/],
  ['POST /leaderboards/:slug/rename', /^POST \/leaderboards\/[^/]+\/rename$/],
  ['GET /leaderboards/:slug/live', /^GET \/leaderboards\/[^/]+\/live$/],
  ['PUT /leaderboards/:slug/live', /^PUT \/leaderboards\/[^/]+\/live$/],
  ['DELETE /leaderboards/:slug/live', /^DELETE \/leaderboards\/[^/]+\/live$/],
  ['GET /leaderboards/:slug', /^GET \/leaderboards\/[^/.]+$/],
  ['PUT /leaderboards/:slug', /^PUT \/leaderboards\/[^/]+$/],
  ['DELETE /leaderboards/:slug', /^DELETE \/leaderboards\/[^/]+$/],
];

/** The route a request's line names, or null for one the router answers itself (a 404, a 405, the preflight). */
export function routeOf(req: string): string | null {
  const [, method, path] = /^#\S+ \S+ (\S+) (.*)$/.exec(req) ?? [];
  return ROUTES.find(([, re]) => re.test(`${method} ${path}`))?.[0] ?? null;
}
