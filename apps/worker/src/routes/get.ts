// GET /csvs/:id — raw canonical CSV bytes
// GET /csvs/:id/meta — JSON metadata
//
// Permission-aware: public CSVs serve unauthenticated like before. Private
// or list-restricted CSVs require a Bearer token AND the requester must be
// the owner or in the allow list. On denial we return 404 (not 403) so
// non-owners can't even confirm a private CSV exists.

import { extractBearer, validateBearer } from '../lib/auth';
import { knownGuildIds } from '../lib/guilds';
import { canAccessCsv, isPublic, stripPrivateFields } from '../lib/permissions';
import type { CommunityCsvMeta, Env } from '../types';

const NOT_FOUND = () => new Response('Not found', { status: 404 });

/** Reject IDs that aren't safe to interpolate into an R2 key. */
function isValidId(id: string): boolean {
  // Discord snowflakes are 17-20 ASCII digits. Allow a slightly wider
  // character set for forward compatibility.
  return /^[A-Za-z0-9._-]{1,64}$/.test(id);
}

/**
 * Read the meta and run the access check. Returns the meta if the
 * requester is allowed to see it, or null if they should get 404.
 *
 * Public CSVs short-circuit without ever validating the Bearer — keeps
 * anonymous library browsing fast and avoids burning Discord API quota.
 */
async function loadAndAuthorize(env: Env, id: string, request: Request): Promise<{ meta: CommunityCsvMeta; requesterId: string | null } | null> {
  const obj = await env.CSV_BUCKET.get(`csvs/${id}.meta.json`);
  if (!obj) return null;

  let meta: CommunityCsvMeta;
  try {
    meta = (await obj.json()) as CommunityCsvMeta;
  } catch {
    return null;
  }

  if (isPublic(meta)) {
    return { meta, requesterId: null };
  }

  // Non-public — token is required.
  const auth = await validateBearer(extractBearer(request));
  const requesterId = auth?.discord_id ?? null;
  if (!canAccessCsv(meta, requesterId)) {
    return null;
  }
  return { meta, requesterId };
}

/**
 * Cache header that NEVER lets a browser or intermediate cache hold a
 * response longer than the lifetime of the request.
 *
 * Why no-store across the board (even for public CSVs): permissions can
 * change at any time. If we set `max-age=60` on a public response and the
 * owner immediately flips visibility to private, the browser still serves
 * the cached public copy for up to 60s — looking exactly like a permission
 * leak from the user's perspective. The Worker is the only authority on
 * "who can see what right now"; every fetch must reach the server to get
 * an authoritative answer.
 *
 * Performance is fine: responses are small (KB-range) and the Worker is
 * fast. The SW's NetworkFirst route still provides offline support for
 * anonymous reads — workbox caches the response after a successful fetch,
 * but online users always go to network first.
 */
const NO_STORE: string = 'no-store, max-age=0';

function cacheHeaderFor(meta: CommunityCsvMeta): string {
  // Argument unused at the moment but kept so future ETag-based caching
  // (which CAN safely cache by-permission) has a place to plug in.
  void meta;
  return NO_STORE;
}

export async function handleGetCsv(env: Env, id: string, request: Request): Promise<Response> {
  if (!isValidId(id)) return NOT_FOUND();

  const authorized = await loadAndAuthorize(env, id, request);
  if (!authorized) return NOT_FOUND();

  const csvObj = await env.CSV_BUCKET.get(`csvs/${id}.csv`);
  if (!csvObj) return NOT_FOUND();

  return new Response(csvObj.body, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Cache-Control': cacheHeaderFor(authorized.meta),
    },
  });
}

export async function handleGetMeta(env: Env, id: string, request: Request): Promise<Response> {
  if (!isValidId(id)) return NOT_FOUND();

  const authorized = await loadAndAuthorize(env, id, request);
  if (!authorized) return NOT_FOUND();

  // A server tag is only shown to that server's members (and the owner), so
  // resolve who's asking when the tag is there to hide.
  const bearer = extractBearer(request);
  let requesterId = authorized.requesterId;
  let guildIds: ReadonlySet<string> | null = null;
  if (authorized.meta.server && bearer) {
    requesterId ??= (await validateBearer(bearer))?.discord_id ?? null;
    if (requesterId && requesterId !== authorized.meta.discord_id) guildIds = await knownGuildIds(bearer);
  }
  const safeMeta = stripPrivateFields(authorized.meta, requesterId, guildIds);

  return new Response(JSON.stringify(safeMeta), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': cacheHeaderFor(authorized.meta),
    },
  });
}
