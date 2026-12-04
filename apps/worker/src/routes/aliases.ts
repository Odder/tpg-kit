// GET /aliases — the redacted alias map, for signed-in users only.
//
// The map lives in the bucket at data/aliases.json (D68), uploaded without its
// Discord ids, in its original order, so its version is what it always was. We
// expose only { canonical_name, aliases } —
// the Discord username + the in-game names they appear as, with NO Discord id —
// and only to authenticated users. The client fetches this once and caches it,
// then does all matching offline: find your own entry by username, or resolve an
// in-game name to a Discord handle for the host tool. No per-lookup API calls.

import { extractBearer, validateBearer } from '../lib/auth';
import type { Env } from '../types';

/** Where the map is (D68). Only the Worker reads it: every bucket read goes through here. */
export const ALIASES_KEY = 'data/aliases.json';

interface RawPlayer {
  canonical_name?: string;
  aliases?: string[];
}

export interface RedactedAlias {
  /** Discord username. */
  canonical_name: string;
  /** In-game names this player appears as. */
  aliases: string[];
}

type AliasMap = { version: string; players: RedactedAlias[] };

// Built once per version of the object (its etag): keep name + aliases, nothing
// else, whatever else an entry holds (D68's form is a list of entries; a record
// keyed by Discord id reads the same way).
let cached: { etag: string; map: AliasMap } | null = null;

/** The map as served, or null when the bucket has none (or none that reads). */
async function build(env: Env): Promise<AliasMap | null> {
  // Unchanged since it was built: R2 answers with the object's metadata, no body.
  const obj = await env.CSV_BUCKET.get(ALIASES_KEY, cached ? { onlyIf: { etagDoesNotMatch: cached.etag } } : undefined);
  if (!obj) return null;
  if (!('body' in obj)) return cached?.map ?? null;
  let aliasData: unknown;
  try {
    aliasData = await obj.json();
  } catch {
    return null;
  }
  // A map that reads but isn't one (no `players` object, e.g. the list uploaded without its wrapper) is
  // unavailable, never an empty map.
  const src = (aliasData as { players?: unknown } | null)?.players;
  if (!src || typeof src !== 'object') return null;
  const players: RedactedAlias[] = [];
  for (const id in src) {
    const p = (src as Record<string, RawPlayer>)[id];
    const canonical_name = typeof p?.canonical_name === 'string' ? p.canonical_name : '';
    const aliases = Array.isArray(p?.aliases) ? p.aliases.filter((a): a is string => typeof a === 'string') : [];
    if (!canonical_name && aliases.length === 0) continue;
    players.push({ canonical_name, aliases });
  }
  if (players.length === 0) return null;
  cached = { etag: obj.etag, map: { version: hashOf(players), players } };
  return cached.map;
}

/** Stable djb2 hash over the redacted payload — lets the client cache-bust. */
function hashOf(players: RedactedAlias[]): string {
  const s = JSON.stringify(players);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

export async function handleGetAliases(request: Request, env: Env): Promise<Response> {
  const auth = await validateBearer(extractBearer(request));
  if (!auth) {
    return new Response('Unauthorized', { status: 401 });
  }
  const map = await build(env);
  if (!map) {
    // No map in the bucket (or one that doesn't read): never an empty map, which
    // the client would keep for an hour as the current one.
    return new Response('Alias map unavailable', { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  return new Response(JSON.stringify(map), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      // Signed-in-only content — never store in a shared/CDN cache.
      'Cache-Control': 'private, max-age=3600',
    },
  });
}
