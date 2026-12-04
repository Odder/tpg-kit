// A finished season's data (D68): its file, its downloads' list and each download. Public (D42),
// no-store, 404 when the bucket has nothing there; the season's tracker KML is seasons/get.ts's, for
// the season's server only. The routes follow the client README's "The R2 routes" (routes 3-5), as
// the mock does (packages/client mock/worker/misc.ts).
//
// The downloads' list names only files the bucket holds (route 4): the client goes by the name
// alone. So each read lists the season's files/ and keeps an entry whose file is there, or the
// season file's own entry (`<id>.json`, which the client links to route 3) when the season is.

import type { Env } from '../types';
import { fileNameOf, NO_STORE, notFound, seasonFilesKey, seasonFilesPrefix, seasonIdOf, seasonKey, storedJson } from './r2';

/** GET /seasons/:id.json — the season's file, as uploaded. */
export async function handleGetSeason(env: Env, rawId: string, _request: Request): Promise<Response> {
  const id = seasonIdOf(rawId);
  if (id === null) return notFound();
  const obj = await env.CSV_BUCKET.get(seasonKey(id));
  return obj ? storedJson(obj) : notFound();
}

/** The names of the season's downloads the bucket holds. */
async function heldFiles(env: Env, id: string): Promise<Set<string>> {
  const prefix = seasonFilesPrefix(id);
  const names = new Set<string>();
  let cursor: string | undefined;
  do {
    const listing = await env.CSV_BUCKET.list({ prefix, delimiter: '/', cursor });
    for (const o of listing.objects) names.add(o.key.slice(prefix.length));
    cursor = listing.truncated ? listing.cursor : undefined;
  } while (cursor);
  return names;
}

/** GET /seasons/:id/files.json — `{ files }`, only the entries whose file the bucket holds. */
export async function handleGetSeasonFiles(env: Env, rawId: string, _request: Request): Promise<Response> {
  const id = seasonIdOf(rawId);
  if (id === null) return notFound();
  const obj = await env.CSV_BUCKET.get(seasonFilesKey(id));
  if (!obj) return notFound();
  let files: unknown;
  try {
    files = ((await obj.json()) as { files?: unknown } | null)?.files;
  } catch {
    files = undefined;
  }
  if (!Array.isArray(files)) {
    return new Response('Season files unavailable', { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  const [held, season] = await Promise.all([heldFiles(env, id), env.CSV_BUCKET.head(seasonKey(id))]);
  const kept = files.filter((f: { name?: unknown } | null) => {
    const name = f?.name;
    if (typeof name !== 'string') return false;
    return held.has(name) || (name === `${id}.json` && season !== null);
  });
  return new Response(JSON.stringify({ files: kept }), { status: 200, headers: { 'Content-Type': 'application/json', ...NO_STORE } });
}

/** A download's type when the upload set none. */
function typeOf(name: string): string {
  if (name.endsWith('.csv')) return 'text/csv; charset=utf-8';
  if (name.endsWith('.md')) return 'text/markdown; charset=utf-8';
  if (name.endsWith('.json')) return 'application/json';
  return 'application/octet-stream';
}

/** GET /seasons/:id/files/:name — one download, with the type it was uploaded with. */
export async function handleGetSeasonFile(env: Env, rawId: string, rawName: string, _request: Request): Promise<Response> {
  const id = seasonIdOf(rawId);
  const name = fileNameOf(rawName);
  if (id === null || name === null) return notFound();
  const obj = await env.CSV_BUCKET.get(`${seasonFilesPrefix(id)}${name}`);
  if (!obj) return notFound();
  return new Response(obj.body, { status: 200, headers: { 'Content-Type': obj.httpMetadata?.contentType ?? typeOf(name), ...NO_STORE } });
}
