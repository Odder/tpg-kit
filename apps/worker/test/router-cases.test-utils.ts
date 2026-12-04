// The router's dispatch table: requests, and what the Worker's entry answers each with when every
// handler is a stand-in (router-markers): its status, its body, the handler it reached and with which
// arguments, and the CORS headers. router.equivalence.test.ts holds the Worker to the recorded table
// (router-goldens.json). Plain data and plain fetch. The origins are a localhost one (allowed by the
// localhost rule) and one on no list, so ALLOWED_ORIGINS doesn't come into it.

const LOCAL = 'http://site.localhost:4114';
const FOREIGN = 'https://elsewhere.example.invalid';
const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];

export interface RouterCase {
  id: string;
  method: string;
  path: string;
  origin: string | null;
}

/** Paths near the routes, which a pattern must tell apart from them. */
const EDGES = [
  '/csvs/me/meta',
  '/csvs/',
  '/csvs/a%20b/meta',
  '/csvs/a/b',
  '/ME',
  '/me/',
  '/s/',
  '/s/a/b',
  '/official/',
  '/official/rounds/1?page=2',
  '/sheets/abc/notdigits',
  '/sheets/a.b/0',
  '/sheets/abc/0/x',
  `/backups/me/blobs/${'A'.repeat(64)}`,
  `/backups/me/blobs/${'a'.repeat(63)}`,
  '/backups/me/contexts/',
  '/backups/me/contexts/a/b',
  '/seasons/x.kml/y',
  '/seasons/x/files.json/y',
  '/seasons/x/files/a/b',
  '/seasons/x/files/',
  '/tournaments/x.kml',
  '/tournaments/.json',
  '/worldcup/config/',
  '/worldcup',
  '/leaderboards/',
  '/leaderboards/a.json',
  '/leaderboards/a/b',
  '/leaderboards/a.kml/meta',
  '/admin/listing/',
  '/admin/leaderboards/a/status/x',
  '/auth/refresh/',
];

/** A path for every route, in router.ts's order (the router reads no ids, so they're plain tokens). */
const ROUTES = [
  '/auth/refresh',
  '/me',
  '/aliases',
  '/csvs',
  '/s',
  '/s/code-1',
  '/fairdraw',
  '/fairdraw/code-1',
  '/official/games',
  '/sheets/sheet-a1/0',
  '/csvs/me',
  '/csvs/id-a/meta',
  '/csvs/id-a',
  '/backups/me/contexts',
  '/backups/me/contexts/ctx-a',
  `/backups/me/blobs/${'0123456789abcdef'.repeat(4)}`,
  '/seasons/season-a.kml',
  '/tournaments/cup-a.json',
  '/worldcup/config',
  '/seasons/season-a/files.json',
  '/seasons/season-a/files/rounds.csv',
  '/seasons/season-a.json',
  '/games-directory',
  '/admin/listing',
  '/admin/leaderboards/board-a/status',
  '/admin/listing/board-a',
  '/leaderboards/board-a/listing',
  '/leaderboards/board-a/meta',
  '/leaderboards/board-a.kml',
  '/leaderboards/board-a/rename',
  '/leaderboards/board-a/live',
  '/leaderboards/board-a',
  '/no-such-route',
];

/** Every route with every method; the edges with GET and PUT; the origins; a handler that throws. */
export const CASES: RouterCase[] = [
  ...ROUTES.flatMap((path) => METHODS.map((method) => ({ method, path, origin: LOCAL }))),
  ...EDGES.flatMap((path) => ['GET', 'PUT'].map((method) => ({ method, path, origin: LOCAL }))),
  ...['/csvs', '/no-such-route', '/leaderboards/board-a'].flatMap((path) =>
    [null, FOREIGN].flatMap((origin) => ['GET', 'OPTIONS'].map((method) => ({ method, path, origin }))),
  ),
  { method: 'GET', path: '/csvs/throw-here', origin: LOCAL },
  { method: 'GET', path: '/csvs/throw-here', origin: null },
].map((c) => ({ ...c, id: `${c.method} ${c.path}${c.origin === LOCAL ? '' : c.origin === null ? ' (no Origin)' : ' (another origin)'}` }));

/** The headers the table keeps. */
const KEPT = [
  'content-type',
  'x-handler',
  'vary',
  'cross-origin-resource-policy',
  'access-control-allow-origin',
  'access-control-allow-methods',
  'access-control-allow-headers',
  'access-control-max-age',
];

/** The Worker's entry, as it exports it. */
export interface WorkerEntry {
  fetch(request: Request, env: never, ctx: never): Promise<Response>;
}

/** One case's row: what the entry answered. */
export async function answerOf(worker: WorkerEntry, c: RouterCase, env: Record<string, unknown>) {
  const headers: Record<string, string> = c.origin ? { Origin: c.origin } : {};
  const request = new Request(`https://api.example.invalid${c.path}`, {
    method: c.method,
    headers,
    ...(['POST', 'PUT', 'PATCH', 'DELETE'].includes(c.method) ? { body: '{}' } : {}),
  });
  const log = console.error;
  console.error = () => {};
  let res: Response;
  try {
    res = await worker.fetch(request, env as never, {} as never);
  } finally {
    console.error = log;
  }
  const text = c.method === 'HEAD' ? '' : await res.text();
  const kept: Record<string, string> = {};
  for (const name of KEPT) {
    const v = res.headers.get(name);
    if (v !== null) kept[name] = v;
  }
  return { status: res.status, body: res.headers.get('x-handler') && text ? JSON.parse(text) : text, headers: kept };
}
