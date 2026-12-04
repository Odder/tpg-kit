// The request-equivalence cases: every call the client makes to the community Worker, on
// generated inputs, each answered by canned responses, and what each call sent and gave back.
//
// The digests in client.golden.test.ts are a recording: these same cases run through a reference
// implementation of the client's modules, in memory (TypeScript stripped by esbuild), with
// - the Worker as every module's backend, a fresh module graph per base;
// - the global fetch being the recorder below, and Date.now pinned per case;
// - its auth store answered by the AuthScript below (ensureFreshToken → getToken,
//   refreshAccessToken → refresh) for the modules that read it, except the refresh request's own
//   cases, which ran the real store (its session in a stubbed localStorage);
// - the imports no Worker path uses stubbed (the servers registry, the kv store), and the board's
//   KML and the Fair Draw hash taken from @tpg-kit/board and @tpg-kit/fairdraw;
// - `window.location.origin` stubbed, as the runner below does for the client.
// So a passing test says: for the same inputs and the same answers from the Worker, the client
// sends the same requests (URL, method, headers in order, credentials, cache, body, signal) and
// gives the same results and errors (class, name, message, status, Retry-After, denial reason).
//
// Everything is synthetic (D24): player-a, the 100000000000000001 series, made-up slugs, codes,
// hashes and contracts. A digest is SHA-256 over the canonical text below, written with the
// letters a-p for the hex digits 0-f.

import { createHash } from 'node:crypto';
import type { ApiClient } from './client';

const letters = (hex: string) => hex.replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[Number.parseInt(c, 16)]);
export const digest = (text: string): string => letters(createHash('sha256').update(text).digest('hex'));

/** An order-keeping text for a value: an object in its own key order, absent and undefined apart. */
export function canon(v: unknown): string {
  if (v === null) return 'null';
  if (v === undefined) return 'undef';
  if (typeof v === 'number') return Object.is(v, -0) ? 'n:-0' : `n:${v}`;
  if (typeof v === 'string') return `s:${JSON.stringify(v)}`;
  if (typeof v === 'boolean') return `b:${v}`;
  if (typeof v === 'function') return 'fn';
  if (typeof AbortSignal !== 'undefined' && v instanceof AbortSignal) return `signal(${v.aborted})`;
  if (typeof URLSearchParams !== 'undefined' && v instanceof URLSearchParams) return `params(${v.toString()})`;
  if (typeof Response !== 'undefined' && v instanceof Response) return `response(${v.status})`;
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (v instanceof Map) return `Map{${[...v].map(([k, x]) => `${canon(k)}=>${canon(x)}`).join(',')}}`;
  return `{${Object.keys(v as object)
    .map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`)
    .join(',')}}`;
}

// ─── The two Workers, the clock and the site ───

export const BASES = ['https://api.example.invalid', 'https://api.example.invalid/'] as const;
export const SITE_ORIGIN = 'https://site.example.invalid';
/** 2030-03-14T12:00:00Z. */
export const FIXED_NOW = Date.UTC(2030, 2, 14, 12, 0, 0);

// ─── Canned answers ───

type Canned = { status: number; body: string | null; headers?: [string, string][] } | 'network';

const HEX = 'ab'.repeat(32);
const OK_OBJECT = {
  schema_version: 1,
  slug: 'spring-cup',
  title: 'Spring Cup',
  code: 'AbcDefG',
  short_url: `${SITE_ORIGIN}/s/AbcDefG`,
  moderation: 'approved',
  status: 'final',
  contract: { version: 'tpg-draw', note: 'round three' },
  missingBlobs: [HEX],
  visibility: 'list',
  allowed_users: ['358', '649'],
  last_updated_ms: FIXED_NOW,
};
const json = (status: number, body: unknown, headers: [string, string][] = []): Canned => ({
  status,
  body: JSON.stringify(body),
  headers: [['Content-Type', 'application/json'], ...headers],
});
const text = (status: number, body: string, headers: [string, string][] = []): Canned => ({ status, body, headers });

/**
 * The answers every call is tried with: the Worker's statuses, its two body kinds, and failures.
 * Where an answer is the Worker's own, the comment names the file of apps/worker/src that sends
 * it; the others are synthetic, to try the client on what the Worker doesn't send (an HTTP-date
 * Retry-After, an empty body). The contract suite (contract.test-utils.ts) builds on the cited ones.
 */
export const RESPONSES: Record<string, Canned> = {
  okJson: json(200, OK_OBJECT), // synthetic: every field any call reads
  okArray: json(200, [OK_OBJECT, { ...OK_OBJECT, slug: 'autumn-cup', featured: true }]), // synthetic
  okText: text(200, 'lat,lng,description\n48.8584,2.2945,Eiffel Tower\n'), // a canonical CSV (routes/get.ts)
  okNoSpecHash: json(200, { code: 'AbcDefG' }), // fairdraw/create.ts
  okSpecHash: json(200, { code: 'AbcDefG', spec_hash: 'feedface' }), // synthetic: what the client's comment expects
  noContent: { status: 204, body: null }, // routes/delete.ts, backup/delete.ts, leaderboard/live.ts
  malformed: text(200, 'not json{'), // synthetic
  bad400: text(400, 'Invalid JSON body'), // routes/upload.ts (and every write route)
  unauthorized401: text(401, 'Unauthorized'), // routes/me.ts (and every authenticated route)
  signIn401: json(401, { code: 'sign_in', message: 'This board belongs to a Discord server. Sign in so I can check you are in it.' }, [
    ['Cache-Control', 'no-store, max-age=0'],
  ]), // leaderboard/scope.ts
  reconnect403: json(403, { code: 'reconnect', message: 'Reconnect Discord so I can check which servers you are in.' }, [
    ['Cache-Control', 'no-store, max-age=0'],
  ]), // scope.ts
  notMember403: json(403, { code: 'not_member', message: "This board belongs to a Discord server you're not in." }, [['Cache-Control', 'no-store, max-age=0']]), // scope.ts
  forbidden403: text(403, 'Not your leaderboard'), // leaderboard/delete.ts, rename.ts, listing.ts, live.ts
  notFound404: text(404, 'Not found'), // router.ts, routes/get.ts
  conflict409: text(409, 'That leaderboard URL is already taken'), // leaderboard/publish.ts, rename.ts
  missingBlobs409: json(409, { missingBlobs: [HEX, 'cd'.repeat(32)] }), // backup/put-manifest.ts
  emptyConflict409: { status: 409, body: '' }, // synthetic
  tooLarge413: text(413, 'Canonical CSV is 2097152 bytes; limit is 1048576'), // routes/upload.ts
  rateSeconds429: text(429, 'Too many uploads — slow down', [['Retry-After', '7']]), // upload.ts's words (its own wait is at most 5 s)
  rateDate429: text(429, 'Publishing too fast — slow down', [['Retry-After', new Date(FIXED_NOW + 30_000).toUTCString()]]), // publish.ts's words; the Worker's Retry-After is seconds
  ratePast429: text(429, 'Too many backups — slow down', [['Retry-After', new Date(FIXED_NOW - 30_000).toUTCString()]]), // put-manifest.ts's words; synthetic date
  rateBare429: text(429, 'Changing the listing too fast — wait a moment'), // listing.ts's words, without its Retry-After
  internal500: text(500, 'Internal error'), // index.ts
  emptyInternal500: { status: 500, body: '' }, // synthetic
  gateway502: text(502, 'Upstream fetch failed'), // routes/official.ts, routes/sheets.ts
  unavailable503: json(503, { code: 'unavailable', message: "Couldn't check your Discord servers just now. Try again in a moment." }, [
    ['Cache-Control', 'no-store, max-age=0'],
    ['Retry-After', '5'],
  ]), // leaderboard/scope.ts
  network: 'network',
};
const ALL = Object.keys(RESPONSES);

/** The live feed's own answers: two good shapes and three that aren't a feed. */
export const FEEDS: Record<string, Canned> = {
  feedIdle: json(200, { asOf: FIXED_NOW, round: null }),
  feedRound: json(200, { asOf: FIXED_NOW, round: { posts: [], targets: [] } }),
  feedNoAsOf: json(200, { round: null }),
  feedBadRound: json(200, { asOf: FIXED_NOW, round: { posts: [] } }),
  feedNull: json(200, null),
};

function toResponse(c: Canned): Response {
  if (c === 'network') throw new TypeError('fetch failed');
  return new Response(c.body, { status: c.status, headers: c.headers });
}

// ─── The recorder and the session ───

export interface Recorder {
  /** The fetch both clients call: it logs every request and answers with the next canned one. */
  fetch: (input: string, init?: RequestInit) => Promise<Response>;
  log: string[];
  answers: Canned[];
}

export function createRecorder(): Recorder {
  const rec: Recorder = {
    log: [],
    answers: [],
    fetch: async (...args: [string, RequestInit?]) => {
      rec.log.push(`fetch(${args.length}) ${canon(args[0])} ${canon(args[1])}`);
      const next = rec.answers.length > 1 ? rec.answers.shift()! : (rec.answers[0] ?? RESPONSES.internal500);
      return toResponse(next);
    },
  };
  return rec;
}

export interface AuthScript {
  getToken(): Promise<string | null>;
  refresh(rejectedToken?: string): Promise<boolean>;
  /** The tokens getToken hands out in turn (then null), and refresh's answers in turn (then false). */
  set(tokens: (string | null)[], refreshes: boolean[]): void;
}

export function createAuthScript(log: () => string[]): AuthScript {
  let tokens: (string | null)[] = [];
  let refreshes: boolean[] = [];
  return {
    async getToken() {
      const t = tokens.length ? tokens.shift()! : null;
      log().push(`getToken → ${canon(t)}`);
      return t;
    },
    async refresh(rejectedToken?: string) {
      const ok = refreshes.length ? refreshes.shift()! : false;
      log().push(`refresh(${canon(rejectedToken)}) → ${ok}`);
      return ok;
    },
    set(t, r) {
      tokens = [...t];
      refreshes = [...r];
    },
  };
}

// ─── The surface under test, in the reference modules' shape ───

type Fn = (...args: never[]) => unknown;
export interface Impl {
  community: Record<'listCsvs' | 'getMeta' | 'getCsv' | 'getCurrentUser' | 'uploadCsv' | 'patchMeta' | 'deleteCsv' | 'getAliases', Fn>;
  leaderboards: Record<
    | 'publish'
    | 'setLive'
    | 'clearLive'
    | 'get'
    | 'getMeta'
    | 'getKml'
    | 'rename'
    | 'remove'
    | 'directory'
    | 'setListed'
    | 'adminListing'
    | 'moderate'
    | 'adminSetStatus',
    Fn
  >;
  kmlUrl(slug: string): string;
  slugify(input: string): string;
  isValidSlug(slug: string): boolean;
  loadSnapshot(slug: string): Promise<unknown>;
  loadLiveFeed(slug: string): Promise<unknown>;
  loadBoardVersion(slug: string): Promise<unknown>;
  readPublishedBoard(slug: string | undefined): Promise<unknown>;
  seededVisibility(meta: never): unknown;
  backups: Record<'list' | 'getManifest' | 'putManifest' | 'hasBlob' | 'putBlob' | 'getBlob' | 'deleteBackup', Fn>;
  fairdraw: Record<'put' | 'get' | 'verifyUrl', Fn>;
  shortLinks: Record<'create' | 'shorten' | 'redirectUrl', Fn>;
  /** Send the auth refresh for a session holding this refresh token. */
  refreshRequest(refreshToken: string): Promise<unknown>;
  withAuth(op: (token: string) => Promise<unknown>): Promise<unknown>;
  /** The impl's own error classes, by name. */
  errors: Record<string, new (...args: never[]) => Error>;
}

/** The new client in that shape, with the package's pure helpers and error classes. */
export function implFromClient(api: ApiClient, pkg: Pick<Impl, 'errors' | 'slugify' | 'isValidSlug' | 'seededVisibility'>): Impl {
  const lb = api.leaderboards;
  return {
    community: api.community as unknown as Impl['community'],
    leaderboards: lb as unknown as Impl['leaderboards'],
    kmlUrl: (slug) => lb.kmlUrl(slug),
    slugify: pkg.slugify,
    isValidSlug: pkg.isValidSlug,
    loadSnapshot: (slug) => lb.loadSnapshot(slug),
    loadLiveFeed: (slug) => lb.loadLiveFeed(slug),
    loadBoardVersion: (slug) => lb.loadBoardVersion(slug),
    readPublishedBoard: (slug) => lb.readPublishedBoard(slug),
    seededVisibility: pkg.seededVisibility,
    backups: api.backups as unknown as Impl['backups'],
    fairdraw: api.fairdraw as unknown as Impl['fairdraw'],
    shortLinks: api.shortLinks as unknown as Impl['shortLinks'],
    refreshRequest: (refreshToken) => api.auth.refresh(refreshToken, AbortSignal.timeout(15 * 1000)),
    withAuth: (op) => api.withAuth(op),
    errors: pkg.errors,
  };
}

// ─── The cases ───

/** One call: an operation, its arguments (left out = not passed), the answers, the session. */
export interface GoldenCase {
  group: string;
  args: unknown[];
  answers: Canned[];
  tokens?: (string | null)[];
  refreshes?: boolean[];
}

/** The synthetic ids (allowlisted, D18). */
const USERS = ['100000000000000001', '100000000000000002', '100000000000000003'];
const user = (n: 1 | 2 | 3) => USERS[n - 1];
const TOKENS: unknown[][] = [[], [null], [''], ['tok-a']];
const IDS = [user(1), 'a b/c?d#é', 'me'];
const SLUGS = ['spring-cup', 'a b/ø?x'];

const snapshot = (title: string, withRound: boolean) => ({
  schemaVersion: 1,
  title,
  status: 'live',
  competitors: [],
  rounds: withRound
    ? [
        {
          index: 1,
          name: 'Opening',
          targetMode: 'point',
          targets: [{ coord: { lat: 48.8584, lng: 2.2945 } }],
          rows: [{ name: 'player-a', players: ['player-a'], coord: { lat: 48.85, lng: 2.29 }, sourceCoords: [], distanceKm: 1.25, rank: 1, points: 90 }],
        },
      ]
    : [],
});

const manifest = (contextId: string) => ({
  schemaVersion: 1,
  contextId,
  name: 'Spring Cup',
  updatedAt: FIXED_NOW,
  deviceLabel: 'Firefox · Linux',
  stats: { rounds: 2, lockedRounds: 1, submissions: 9, players: 4, teams: 0, hasPublished: true },
  contentHash: HEX,
  blobs: { [HEX]: 12 },
  yaml: 'title: Spring Cup\n',
});

const contract = (note: string) => ({ version: 'tpg-draw', drawTimeUtc: '2030-03-14T19:00:00Z', note, rounds: [7, 8] });

/** Each operation crossed with every canned answer (or its own), for each argument list. */
function cross(group: string, argLists: unknown[][], answers = ALL.map((k) => RESPONSES[k]), session?: Pick<GoldenCase, 'tokens' | 'refreshes'>): GoldenCase[] {
  return argLists.flatMap((args) => answers.map((a) => ({ group, args, answers: [a], ...session })));
}

export function goldenCases(): GoldenCase[] {
  const c: GoldenCase[] = [];
  const tokenA = 'tok-a';

  // community
  c.push(...cross('community.listCsvs', TOKENS));
  for (const op of ['getMeta', 'getCsv'])
    c.push(
      ...cross(
        `community.${op}`,
        IDS.flatMap((id) => [[id], [id, tokenA]]),
      ),
    );
  c.push(...cross('community.getCurrentUser', [[null], [''], [tokenA]]));
  c.push(
    ...cross('community.uploadCsv', [
      [{ csv: 'lat,lng\n1,2\n', point_count: 1, countries: ['FR'], continents: ['EU'] }, tokenA],
      [{ csv: 'lat,lng,name\n-1.5,2,"Ø, ü"\n', point_count: 1, countries: [], continents: [], visibility: 'list', allowed_users: [user(2), user(3)] }, tokenA],
    ]),
  );
  c.push(
    ...cross('community.patchMeta', [
      [{ visibility: 'private' }, tokenA],
      [{ visibility: 'list', allowed_users: [user(2)], server: null }, tokenA],
      [{}, tokenA],
    ]),
  );
  c.push(...cross('community.deleteCsv', [[tokenA]]));
  c.push(...cross('community.getAliases', [[''], [tokenA]]));

  // leaderboards
  c.push(
    ...cross(
      'leaderboards.publish',
      SLUGS.map((s, i) => [
        s,
        {
          title: 'Spring Cup',
          snapshot: snapshot(i ? 'Cup & <Co> "Ø"' : 'Spring Cup', i === 1),
          status: 'final',
          visibility: 'list',
          allowed_users: [user(2)],
          server: 'SERVER-A',
          accent: '#22c55e',
          format_label: 'Gauntlet',
          season: 2,
        },
        tokenA,
      ]),
    ),
  );
  c.push(
    ...cross(
      'leaderboards.setLive',
      SLUGS.map((s) => [s, { guildId: 'guild-a', gameId: 'game-a', seasonId: 'season-a', key: 'key-a', salt: 'salt-a' }, tokenA]),
    ),
  );
  c.push(
    ...cross(
      'leaderboards.clearLive',
      SLUGS.map((s) => [s, tokenA]),
    ),
  );
  for (const op of ['get', 'getMeta', 'getKml'])
    c.push(
      ...cross(
        `leaderboards.${op}`,
        SLUGS.flatMap((s) => [[s], [s, null], [s, tokenA]]),
      ),
    );
  c.push(
    ...cross('leaderboards.rename', [
      [SLUGS[0], 'autumn-cup', tokenA],
      [SLUGS[1], 'a b', tokenA],
    ]),
  );
  c.push(
    ...cross(
      'leaderboards.remove',
      SLUGS.map((s) => [s, tokenA]),
    ),
  );
  c.push(...cross('leaderboards.directory', [[], [null], [tokenA]]));
  c.push(
    ...cross('leaderboards.setListed', [
      [SLUGS[0], true, tokenA],
      [SLUGS[1], false, tokenA],
    ]),
  );
  c.push(...cross('leaderboards.adminListing', [[tokenA]]));
  c.push(
    ...cross(
      'leaderboards.moderate',
      (['approve', 'feature', 'hide', 'clear'] as const).map((a, i) => [SLUGS[i % 2], a, tokenA]),
    ),
  );
  c.push(
    ...cross('leaderboards.adminSetStatus', [
      [SLUGS[0], 'final', tokenA],
      [SLUGS[1], 'live', tokenA],
    ]),
  );

  // the loaders: the session's token, then the request
  const feedAnswers = [...ALL.map((k) => RESPONSES[k]), ...Object.values(FEEDS)];
  for (const tokens of [[null], [tokenA]]) {
    for (const op of ['loadSnapshot', 'loadBoardVersion'])
      c.push(
        ...cross(
          op,
          SLUGS.map((s) => [s]),
          undefined,
          { tokens },
        ),
      );
    c.push(
      ...cross(
        'loadLiveFeed',
        SLUGS.map((s) => [s]),
        feedAnswers,
        { tokens },
      ),
    );
    c.push(...cross('readPublishedBoard', [[undefined], [SLUGS[0]], [SLUGS[1]]], undefined, { tokens }));
  }

  // backups
  c.push(...cross('backups.list', [[tokenA]]));
  for (const op of ['getManifest', 'deleteBackup'])
    c.push(
      ...cross(`backups.${op}`, [
        [tokenA, 'ctx-one'],
        [tokenA, 'a b/c'],
      ]),
    );
  c.push(
    ...cross('backups.putManifest', [
      [tokenA, manifest('ctx-one')],
      [tokenA, manifest('a b/c')],
    ]),
  );
  for (const op of ['hasBlob', 'getBlob'])
    c.push(
      ...cross(`backups.${op}`, [
        [tokenA, HEX],
        [tokenA, 'NOT-HEX'],
      ]),
    );
  c.push(
    ...cross('backups.putBlob', [
      [tokenA, HEX, 'line one\nø\n'],
      [tokenA, 'NOT-HEX', ''],
    ]),
  );

  // Fair Draw and short links
  c.push(...cross('fairdraw.put', [[contract('round three')], [contract('Ø & <draw>')]]));
  c.push(...cross('fairdraw.get', [['AbcDefG'], ['a b/c']]));
  for (const op of ['create', 'shorten'])
    c.push(...cross(`shortLinks.${op}`, [[`${SITE_ORIGIN}/analysis/proximity?s=abc`], ['https://elsewhere.example.invalid/x y']]));

  // the auth refresh's request (what's done with the answer is the shell's)
  for (const rt of ['refresh-a', 'refresh "ø"']) c.push({ group: 'auth.refresh', args: [rt], answers: [json(400, { error: 'invalid_grant' })] });

  // withAuth: renew and retry once on a 401 only
  const flows: Array<[string, (string | null)[], boolean[], string[]]> = [
    ['ok first time', [tokenA], [], ['okJson']],
    ['signed out', [], [], ['okJson']],
    ['401 then renewed', [tokenA, 'tok-b'], [true], ['unauthorized401', 'okJson']],
    ['401, renewal fails', [tokenA], [false], ['unauthorized401', 'okJson']],
    ['401, renewed but no token after', [tokenA, null], [true], ['unauthorized401', 'okJson']],
    ['401 twice', [tokenA, 'tok-b'], [true], ['unauthorized401', 'unauthorized401']],
    ['401 then 429', [tokenA, 'tok-b'], [true], ['unauthorized401', 'rateSeconds429']],
    ['403 passes', [tokenA], [true], ['forbidden403']],
    ['denial 401 is a 401', [tokenA, 'tok-b'], [true], ['signIn401', 'okJson']],
    ['500 passes', [tokenA], [true], ['internal500']],
    ['network passes', [tokenA], [true], ['network']],
  ];
  for (const [label, tokens, refreshes, answers] of flows) {
    for (const op of ['community.uploadCsv', 'leaderboards.get', 'backups.putManifest']) {
      c.push({ group: 'withAuth', args: [label, op], answers: answers.map((k) => RESPONSES[k]), tokens, refreshes });
    }
  }

  // the pure helpers (no request)
  for (const s of [...SLUGS, 'Spring Cup!', '--Ø--', 'a', '', 'x'.repeat(80), 'ab', 'A1-b2']) {
    c.push(
      { group: 'pure', args: ['kmlUrl', s], answers: [] },
      { group: 'pure', args: ['slugify', s], answers: [] },
      { group: 'pure', args: ['isValidSlug', s], answers: [] },
    );
    c.push({ group: 'pure', args: ['verifyUrl', s], answers: [] }, { group: 'pure', args: ['redirectUrl', s], answers: [] });
  }
  for (const meta of [
    { visibility: 'private' },
    { visibility: 'list', allowed_users: ['358', '649'] },
    { visibility: 'list' },
    {},
    { visibility: 'public', allowed_users: ['358'] },
  ]) {
    c.push({ group: 'pure', args: ['seededVisibility', meta], answers: [] });
  }
  return c;
}

// ─── Running them ───

function outcomeOf(value: unknown): string {
  return `ok ${canon(value)}`;
}

function failureOf(e: unknown, impl: Impl): string {
  const err = e as Error & { status?: unknown; retryAfterMs?: unknown; reason?: unknown };
  const classes = [
    ...Object.entries(impl.errors)
      .filter(([, cls]) => e instanceof cls)
      .map(([n]) => n),
    ...(e instanceof SyntaxError ? ['SyntaxError'] : []),
    ...(e instanceof TypeError ? ['TypeError'] : []),
    ...(e instanceof Error ? ['Error'] : []),
  ];
  return `threw ${canon({ classes, name: err?.name, message: err?.message, status: err?.status, retryAfterMs: err?.retryAfterMs, reason: err?.reason })}`;
}

async function invoke(impl: Impl, c: GoldenCase): Promise<unknown> {
  const [ns, name] = c.group.split('.');
  const args = c.args as never[];
  if (ns === 'community' || ns === 'leaderboards' || ns === 'backups' || ns === 'fairdraw' || ns === 'shortLinks') {
    const target = impl[ns] as Record<string, Fn>;
    return (target[name] as (...a: never[]) => unknown).apply(target, args);
  }
  if (c.group === 'auth.refresh') return impl.refreshRequest(c.args[0] as string);
  if (c.group === 'withAuth') {
    const [op] = c.args.slice(1) as string[];
    const payload = { csv: 'lat,lng\n1,2\n', point_count: 1, countries: [], continents: [] };
    return impl.withAuth((token) => {
      if (op === 'community.uploadCsv') return impl.community.uploadCsv(payload as never, token as never) as Promise<unknown>;
      if (op === 'leaderboards.get') return impl.leaderboards.get('spring-cup' as never, token as never) as Promise<unknown>;
      return impl.backups.putManifest(token as never, manifest('ctx-one') as never) as Promise<unknown>;
    });
  }
  if (c.group === 'pure') {
    const [fn, arg] = c.args as [string, never];
    if (fn === 'kmlUrl') return impl.kmlUrl(arg);
    if (fn === 'slugify') return impl.slugify(arg);
    if (fn === 'isValidSlug') return impl.isValidSlug(arg);
    if (fn === 'seededVisibility') return impl.seededVisibility(arg);
    if (fn === 'verifyUrl') return (impl.fairdraw.verifyUrl as (c: string) => string)(arg);
    return (impl.shortLinks.redirectUrl as (c: string) => string)(arg);
  }
  return (impl[c.group as 'loadSnapshot'] as (s: unknown) => Promise<unknown>)(c.args[0]);
}

/**
 * Run every case against the impls a factory builds (one per base, sharing the recorder and the
 * session), and give each group's canonical text. Date.now is pinned and window.location.origin
 * stubbed while a case runs.
 */
export async function runGolden(
  makeImpl: (base: string, rec: Recorder, auth: AuthScript) => Promise<Impl>,
  cases = goldenCases(),
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  const rec = createRecorder();
  const auth = createAuthScript(() => rec.log);
  const g = globalThis as { window?: unknown };
  const hadWindow = 'window' in g;
  const oldWindow = g.window;
  g.window = { ...(oldWindow as object | undefined), location: { origin: SITE_ORIGIN } };
  const realNow = Date.now;
  try {
    for (const base of BASES) {
      const impl = await makeImpl(base, rec, auth);
      for (const c of cases) {
        rec.log = [];
        rec.answers = [...c.answers];
        auth.set(c.tokens ?? [], c.refreshes ?? []);
        Date.now = () => FIXED_NOW;
        let result: string;
        try {
          const value = await invoke(impl, c);
          result = c.group === 'auth.refresh' ? 'sent' : outcomeOf(value);
        } catch (e) {
          result = c.group === 'auth.refresh' ? 'sent' : failureOf(e, impl);
        } finally {
          Date.now = realNow;
        }
        const line = `${base} ${canon(c.args)} | ${rec.log.join(' ; ')} | ${result}`;
        if (!out.has(c.group)) out.set(c.group, []);
        out.get(c.group)!.push(line);
      }
    }
  } finally {
    Date.now = realNow;
    if (hadWindow) g.window = oldWindow;
    else delete g.window;
  }
  return out;
}

/** Each group's case count and digest. */
export async function goldenDigests(makeImpl: Parameters<typeof runGolden>[0]): Promise<Record<string, [number, string]>> {
  const groups = await runGolden(makeImpl);
  return Object.fromEntries([...groups].map(([k, lines]) => [k, [lines.length, digest(lines.join('\n'))]]));
}
