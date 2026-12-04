// The fake Worker's smaller routes: Fair Draw contracts and short links (the Worker's
// fairdraw/{create, get, types}.ts and short/{create, resolve, types}.ts), the official API and
// sheets passthroughs (routes/{official, sheets}.ts), a season's tracker KML (seasons/get.ts), and
// the routes for the data in R2 (tournaments, the World Cup's config, the seasons).

import { seasonToKML } from '@tpg-kit/board';
import { SEASON_SHEETS } from '../../games/sheets';
import { mintCode } from '../clock';
import { extractBearer, isServiceKey } from '../discord';
import { json, type MockRequest, readJson, text } from '../http';
import type { ShortLinkRecord } from '../state';
import { checkScope, invalidJson, notFound, serverScope, type WorkerEnv } from './env';

// ─── Fair Draw (fairdraw/*.ts) ───

/** fairdraw/types.ts. */
const MAX_CONTRACT_BYTES = 1_048_576;
/** fairdraw/types.ts. */
const looksLikeContract = (c: unknown): boolean => {
  const v = c as { generation?: unknown; target?: { drawTimeUtc?: unknown } } | null;
  return !!v && typeof v === 'object' && !!v.generation && typeof v.generation === 'object' && !!v.target && typeof v.target.drawTimeUtc === 'string';
};
/** short/types.ts. */
const isValidCode = (code: string) => /^[A-Za-z0-9]{6,12}$/.test(code);

/** A code no other contract or link has (create.ts: five tries). */
function freshCode(env: WorkerEnv, taken: (code: string) => boolean): string {
  let code = mintCode(env.random);
  for (let attempt = 0; attempt < 5; attempt++) {
    if (!taken(code)) break;
    code = mintCode(env.random);
  }
  return code;
}

/** POST /fairdraw (fairdraw/create.ts): `{ code }` only. */
export function createFairDraw(env: WorkerEnv, request: MockRequest): Response {
  const raw = request.body ?? '';
  if (raw.length > MAX_CONTRACT_BYTES) return text(413, `Contract exceeds ${MAX_CONTRACT_BYTES} bytes`);
  let body: { contract?: unknown };
  try {
    body = JSON.parse(raw) as { contract?: unknown };
  } catch {
    return invalidJson();
  }
  const contract = body?.contract;
  if (!looksLikeContract(contract)) return text(400, 'Missing or malformed "contract"');
  const code = freshCode(env, (c) => env.state.contracts.has(c));
  env.state.contracts.set(code, JSON.stringify(contract));
  return json(200, { code });
}

/** GET /fairdraw/:code (fairdraw/get.ts): `{ contract }`, cacheable forever. */
export function getFairDraw(env: WorkerEnv, code: string): Response {
  const missing = () => text(404, 'Fair Draw contract not found');
  if (!isValidCode(code)) return missing();
  const stored = env.state.contracts.get(code);
  if (stored === undefined) return missing();
  return new Response(JSON.stringify({ contract: JSON.parse(stored) }), {
    status: 200,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=31536000, immutable' },
  });
}

// ─── Short links (short/*.ts) ───

/** lib/cors.ts: any localhost (or *.localhost, 127.0.0.1) origin counts as the app's own. */
const LOCALHOST_RE = /^https?:\/\/((?:[a-z0-9-]+\.)*localhost|127\.0\.0\.1)(:\d+)?$/;
/** The Worker's own origins (lib/cors.ts): the site's, here, and localhost. */
export const isAllowedAppOrigin = (env: WorkerEnv, origin: string): boolean => origin === env.origin || LOCALHOST_RE.test(origin);

/** POST /s (short/create.ts): the short URL is on the requesting page's origin. */
export function createShortLink(env: WorkerEnv, request: MockRequest): Response {
  let body: { url?: unknown };
  try {
    body = readJson(request) as { url?: unknown };
  } catch {
    return invalidJson();
  }
  const url = typeof body?.url === 'string' ? body.url.trim() : '';
  if (!url) return text(400, 'Missing "url"');
  if (url.length > 4096) return text(413, 'URL exceeds 4096 characters'); // short/types.ts
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return text(400, 'Not a valid URL');
  }
  if (!isAllowedAppOrigin(env, parsed.origin)) return text(400, 'URL must point to this app');
  const requestOrigin = request.headers.get('Origin');
  const linkOrigin = requestOrigin && isAllowedAppOrigin(env, requestOrigin) ? requestOrigin : parsed.origin;
  const code = freshCode(env, (c) => env.state.shortLinks.has(c));
  const record: ShortLinkRecord = { schema_version: 1, url, created_ms: env.clock.now() };
  env.state.shortLinks.set(code, record);
  return json(200, { code, short_url: `${linkOrigin.replace(/\/$/, '')}/s/${code}` });
}

/** GET /s/:code (short/resolve.ts): a 302 to the stored URL. */
export function resolveShortLink(env: WorkerEnv, code: string): Response {
  const missing = () => text(404, 'Short link not found');
  if (!isValidCode(code)) return missing();
  const record = env.state.shortLinks.get(code);
  if (!record?.url) return missing();
  return new Response(null, { status: 302, headers: { Location: record.url, 'Cache-Control': 'no-store, max-age=0' } });
}

// ─── The passthroughs (routes/official.ts, routes/sheets.ts) ───

/** official.ts. */
const ALLOWED_SUBPATH = /^(?:games|players|rounds\/\d+|pending\/\d+|submissions\/game\/\d+\/round\/\d+|submissions\/user\/\d+(?:\/game\/\d+)?)$/;

/**
 * GET /official/* (official.ts): the upstream's status and body, relayed. `upstream` is the
 * fake official API; a network failure there is the Worker's 502.
 */
export async function officialProxy(subpath: string, search: string, upstream: (path: string) => Promise<Response>): Promise<Response> {
  if (!ALLOWED_SUBPATH.test(subpath)) return text(404, 'Not found');
  let res: Response;
  try {
    res = await upstream(`${subpath}${search}`);
  } catch {
    return text(502, 'Upstream fetch failed');
  }
  const body = await res.text();
  return new Response(body, { status: res.status, headers: { 'Content-Type': res.headers.get('Content-Type') ?? 'application/json' } });
}

/** The two sheets the Worker passes through (sheets.ts): the client's own SEASON_SHEETS ids. */
const ALLOWED_SHEETS = new Set(Object.values(SEASON_SHEETS).flatMap((seasons) => Object.values(seasons).map((s) => s.sheetId)));

/** GET /sheets/:sheetId/:gid (sheets.ts). */
export async function sheetsProxy(sheetId: string, gid: string, upstream: (path: string) => Promise<Response>): Promise<Response> {
  if (!ALLOWED_SHEETS.has(sheetId) || !/^\d+$/.test(gid)) return text(404, 'Not found');
  let res: Response;
  try {
    res = await upstream(`${sheetId}/${gid}`);
  } catch {
    return text(502, 'Upstream fetch failed');
  }
  const body = await res.text();
  return new Response(body, { status: res.status, headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'public, max-age=300' } });
}

// ─── Seasons ───

const decoded = (segment: string): string | null => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
};

/**
 * GET /seasons/:id.kml (seasons/get.ts): for the season's server only (D42). The Worker
 * builds it from the season in R2, as the mock does. The mock decodes the id first; the Worker
 * looks the matched text up as it is (no season id needs encoding).
 */
export function seasonKml(env: WorkerEnv, id: string, request: MockRequest): Response {
  const season = env.state.seasons.get(decoded(id) ?? '');
  if (!season) return text(404, 'Not found');
  if (isServiceKey(extractBearer(request.headers))) return text(401, 'Unknown or revoked service key');
  const refused = checkScope(env, request, serverScope(env, season.community), null);
  if (refused) return refused;
  return new Response(seasonToKML(season), {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.google-earth.kml+xml; charset=utf-8',
      'Content-Disposition': `attachment; filename="${season.id}.kml"`,
      'Cache-Control': 'no-store, max-age=0',
    },
  });
}

// ─── The routes for the R2 data ───
// Public (D42), no-store like the other name-bearing answers, 404 when R2 has nothing there.
// sources.golden.test.ts's m5.* goldens pin them.

const R2_HEADERS = { 'Cache-Control': 'no-store, max-age=0' };

/** GET /tournaments/:slug.json (route 1). */
export function tournamentSnapshot(env: WorkerEnv, slug: string): Response {
  const snapshot = env.state.tournaments.get(decoded(slug) ?? '');
  return snapshot ? json(200, snapshot, R2_HEADERS) : notFound();
}

/** GET /worldcup/config (route 2). */
export function worldcupConfig(env: WorkerEnv): Response {
  return env.state.worldcup ? json(200, env.state.worldcup, R2_HEADERS) : notFound();
}

/** GET /seasons/:id.json (route 3). */
export function seasonFile(env: WorkerEnv, id: string): Response {
  const season = env.state.seasons.get(decoded(id) ?? '');
  return season ? json(200, season, R2_HEADERS) : notFound();
}

/** GET /seasons/:id/files.json (route 4): only the files R2 holds are listed. */
export function seasonFiles(env: WorkerEnv, id: string): Response {
  const files = env.state.seasonFiles.get(decoded(id) ?? '');
  return files ? json(200, { files: files.files }, R2_HEADERS) : notFound();
}

/** GET /seasons/:id/files/:name (route 5). */
export function seasonDownload(env: WorkerEnv, id: string, name: string): Response {
  const file = env.state.seasonFiles.get(decoded(id) ?? '')?.bodies.get(decoded(name) ?? '');
  return file ? text(200, file.body, { 'Content-Type': file.type, ...R2_HEADERS }) : notFound();
}
