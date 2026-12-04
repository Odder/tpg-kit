// The fake community Worker: the Worker's path dispatch (apps/worker/src/router.ts), in its order,
// each route named for the mock's faults, every answer wrapped in the Worker's CORS headers
// (lib/cors.ts) and an exception answered as the Worker's top-level guard answers it (index.ts).
// The routes for the R2 data sit before the final 404, where no other route matches them.

import type { MockRequest } from '../http';
import { text } from '../http';
import * as backups from './backups';
import * as boards from './boards';
import * as community from './community';
import type { WorkerEnv } from './env';
import * as listing from './listing';
import * as misc from './misc';

/** A matched route: its name (what a fault is keyed by) and how to answer it. */
export interface WorkerRoute {
  id: string;
  run(): Response | Promise<Response>;
}

/** The services behind the Worker's passthroughs, as the network reaches them. */
export interface WorkerUpstreams {
  official(path: string): Promise<Response>;
  sheets(path: string): Promise<Response>;
}

const methodNotAllowed = () => text(405, 'Method not allowed'); // router.ts

/** router.ts, in its order. */
export function matchWorker(env: WorkerEnv, request: MockRequest, upstreams: WorkerUpstreams): WorkerRoute {
  const { method } = request;
  const path = request.url.pathname;
  const route = (id: string, run: WorkerRoute['run']): WorkerRoute => ({ id, run });

  if (method === 'OPTIONS') return route('OPTIONS *', () => new Response(null, { status: 204 }));
  if (path === '/auth/refresh' && method === 'POST') return route('POST /auth/refresh', () => community.authRefresh(env, request));
  if (path === '/me' && method === 'GET') return route('GET /me', () => community.me(env, request));
  if (path === '/aliases' && method === 'GET') return route('GET /aliases', () => community.aliases(env, request));
  if (path === '/csvs' && method === 'GET') return route('GET /csvs', () => community.listCsvs(env, request));
  if (path === '/s' && method === 'POST') return route('POST /s', () => misc.createShortLink(env, request));

  const shortMatch = path.match(/^\/s\/([^/]+)$/);
  if (shortMatch && method === 'GET') return route('GET /s/:code', () => misc.resolveShortLink(env, shortMatch[1]));
  if (path === '/fairdraw' && method === 'POST') return route('POST /fairdraw', () => misc.createFairDraw(env, request));
  const fairMatch = path.match(/^\/fairdraw\/([^/]+)$/);
  if (fairMatch && method === 'GET') return route('GET /fairdraw/:code', () => misc.getFairDraw(env, fairMatch[1]));
  const officialMatch = path.match(/^\/official\/(.+)$/);
  if (officialMatch && method === 'GET') {
    return route('GET /official/*', () => misc.officialProxy(officialMatch[1], request.url.search, upstreams.official));
  }
  const sheetsMatch = path.match(/^\/sheets\/([\w-]+)\/(\d+)$/);
  if (sheetsMatch && method === 'GET') {
    return route('GET /sheets/:sheetId/:gid', () => misc.sheetsProxy(sheetsMatch[1], sheetsMatch[2], upstreams.sheets));
  }

  if (path === '/csvs/me') {
    if (method === 'PUT') return route('PUT /csvs/me', () => community.uploadCsv(env, request));
    if (method === 'PATCH') return route('PATCH /csvs/me', () => community.patchMeta(env, request));
    if (method === 'DELETE') return route('DELETE /csvs/me', () => community.deleteCsv(env, request));
    return route(`${method} /csvs/me`, methodNotAllowed);
  }
  const metaMatch = path.match(/^\/csvs\/([^/]+)\/meta$/);
  if (metaMatch && method === 'GET') return route('GET /csvs/:id/meta', () => community.getMeta(env, metaMatch[1], request));
  const csvMatch = path.match(/^\/csvs\/([^/]+)$/);
  if (csvMatch && method === 'GET') return route('GET /csvs/:id', () => community.getCsv(env, csvMatch[1], request));

  if (path === '/backups/me/contexts' && method === 'GET') return route('GET /backups/me/contexts', () => backups.listBackups(env, request));
  const ctxMatch = path.match(/^\/backups\/me\/contexts\/([^/]+)$/);
  if (ctxMatch) {
    const ctx = ctxMatch[1];
    if (method === 'GET') return route('GET /backups/me/contexts/:ctx', () => backups.getManifest(env, request, ctx));
    if (method === 'PUT') return route('PUT /backups/me/contexts/:ctx', () => backups.putManifest(env, request, ctx));
    if (method === 'DELETE') return route('DELETE /backups/me/contexts/:ctx', () => backups.deleteBackup(env, request, ctx));
    return route(`${method} /backups/me/contexts/:ctx`, methodNotAllowed);
  }
  const blobMatch = path.match(/^\/backups\/me\/blobs\/([0-9a-f]{64})$/);
  if (blobMatch) {
    const hash = blobMatch[1];
    if (method === 'HEAD') return route('HEAD /backups/me/blobs/:hash', () => backups.headBlob(env, request, hash));
    if (method === 'GET') return route('GET /backups/me/blobs/:hash', () => backups.getBlob(env, request, hash));
    if (method === 'PUT') return route('PUT /backups/me/blobs/:hash', () => backups.putBlob(env, request, hash));
    return route(`${method} /backups/me/blobs/:hash`, methodNotAllowed);
  }

  const seasonKmlMatch = path.match(/^\/seasons\/([^/]+)\.kml$/);
  if (seasonKmlMatch && method === 'GET') return route('GET /seasons/:id.kml', () => misc.seasonKml(env, seasonKmlMatch[1], request));

  // The routes for the R2 data.
  if (method === 'GET') {
    const tournament = path.match(/^\/tournaments\/([^/]+)\.json$/);
    if (tournament) return route('GET /tournaments/:slug.json', () => misc.tournamentSnapshot(env, tournament[1]));
    if (path === '/worldcup/config') return route('GET /worldcup/config', () => misc.worldcupConfig(env));
    const files = path.match(/^\/seasons\/([^/]+)\/files\.json$/);
    if (files) return route('GET /seasons/:id/files.json', () => misc.seasonFiles(env, files[1]));
    const file = path.match(/^\/seasons\/([^/]+)\/files\/([^/]+)$/);
    if (file) return route('GET /seasons/:id/files/:name', () => misc.seasonDownload(env, file[1], file[2]));
    const season = path.match(/^\/seasons\/([^/]+)\.json$/);
    if (season) return route('GET /seasons/:id.json', () => misc.seasonFile(env, season[1]));
  }

  if (path === '/games-directory' && method === 'GET') return route('GET /games-directory', () => listing.gamesDirectory(env, request));
  if (path === '/admin/listing' && method === 'GET') return route('GET /admin/listing', () => listing.adminListing(env, request));
  const adminStatus = path.match(/^\/admin\/leaderboards\/([^/]+)\/status$/);
  if (adminStatus && method === 'POST') {
    return route('POST /admin/leaderboards/:slug/status', () => listing.adminSetStatus(env, adminStatus[1], request));
  }
  const adminListing = path.match(/^\/admin\/listing\/([^/]+)$/);
  if (adminListing && method === 'POST') return route('POST /admin/listing/:slug', () => listing.moderateListing(env, adminListing[1], request));
  const lbListing = path.match(/^\/leaderboards\/([^/]+)\/listing$/);
  if (lbListing && method === 'POST') return route('POST /leaderboards/:slug/listing', () => listing.setListing(env, lbListing[1], request));
  const lbMeta = path.match(/^\/leaderboards\/([^/]+)\/meta$/);
  if (lbMeta && method === 'GET') return route('GET /leaderboards/:slug/meta', () => boards.getBoardMeta(env, lbMeta[1], request));
  const lbKml = path.match(/^\/leaderboards\/([^/]+)\.kml$/);
  if (lbKml && method === 'GET') return route('GET /leaderboards/:slug.kml', () => boards.getBoardKml(env, lbKml[1], request));
  const lbRename = path.match(/^\/leaderboards\/([^/]+)\/rename$/);
  if (lbRename && method === 'POST') return route('POST /leaderboards/:slug/rename', () => boards.renameBoard(env, lbRename[1], request));
  const lbLive = path.match(/^\/leaderboards\/([^/]+)\/live$/);
  if (lbLive) {
    const slug = lbLive[1];
    if (method === 'GET') return route('GET /leaderboards/:slug/live', () => boards.getLive(env, slug, request));
    if (method === 'PUT') return route('PUT /leaderboards/:slug/live', () => boards.putLive(env, slug, request));
    if (method === 'DELETE') return route('DELETE /leaderboards/:slug/live', () => boards.deleteLive(env, slug, request));
    return route(`${method} /leaderboards/:slug/live`, methodNotAllowed);
  }
  const lb = path.match(/^\/leaderboards\/([^/]+)$/);
  if (lb) {
    const slug = lb[1];
    if (method === 'GET') return route('GET /leaderboards/:slug', () => boards.getBoard(env, slug, request));
    if (method === 'PUT') return route('PUT /leaderboards/:slug', () => boards.publishBoard(env, slug, request));
    if (method === 'DELETE') return route('DELETE /leaderboards/:slug', () => boards.deleteBoard(env, slug, request));
    return route(`${method} /leaderboards/:slug`, methodNotAllowed);
  }
  return route(`${method} (no route)`, () => text(404, 'Not found'));
}

/** lib/cors.ts. */
const LOCALHOST_RE = /^https?:\/\/((?:[a-z0-9-]+\.)*localhost|127\.0\.0\.1)(:\d+)?$/;

/** The Worker's CORS and CORP headers on an answer (lib/cors.ts), with the site's origin allowed. */
export function withCors(env: WorkerEnv, response: Response, request: MockRequest): Response {
  const headers = new Headers(response.headers);
  headers.set('Vary', 'Origin');
  headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
  const origin = request.headers.get('Origin');
  if (origin && (origin === env.origin || LOCALHOST_RE.test(origin))) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Allow-Methods', 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS');
    headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    headers.set('Access-Control-Max-Age', '86400');
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

/** Run a route as the Worker would: a throw is a 500 `Internal error` (index.ts). */
export async function runWorker(env: WorkerEnv, route: WorkerRoute, request: MockRequest): Promise<Response> {
  let response: Response;
  try {
    response = await route.run();
  } catch {
    response = text(500, 'Internal error');
  }
  return withCors(env, response, request);
}
