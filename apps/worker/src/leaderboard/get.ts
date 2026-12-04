// GET /leaderboards/:slug      — the baked snapshot JSON
// GET /leaderboards/:slug/meta — just the metadata
//
// Permission-aware, mirroring the CSV get route: public boards serve
// unauthenticated; private / list boards require a Bearer token and the
// requester must be owner or on the allow list. Denial returns 404 so a
// private board's existence isn't confirmable. Always no-store: the Worker is
// the only authority on current visibility (see the CSV get route for why).
//
// On top of that, a board published to a Discord server is only served to
// that server's members (see scope.ts). Those refusals say why (sign in,
// reconnect, not a member) without naming the server.

import { extractBearer, validateBearer } from '../lib/auth';
import { canAccessCsv, isPublic } from '../lib/permissions';
import { serviceForRequest } from '../lib/service-keys';
import type { AuthedUser, CommunityCsvMeta, Env } from '../types';
import { onGamesPage } from './listing';
import { checkBoardScope } from './scope';
import { isValidSlug, KML_KEY, type LeaderboardMeta, META_KEY, SNAPSHOT_KEY } from './types';

const NOT_FOUND = () => new Response('Not found', { status: 404 });
const NO_STORE = 'no-store, max-age=0';

/** Adapt a LeaderboardMeta to the shape the shared permission helpers read. */
function accessShape(meta: LeaderboardMeta): CommunityCsvMeta {
  return {
    visibility: meta.visibility,
    discord_id: meta.discord_id,
    allowed_users: meta.allowed_users,
  } as CommunityCsvMeta;
}

async function readMeta(env: Env, slug: string): Promise<LeaderboardMeta | null> {
  const obj = await env.CSV_BUCKET.get(META_KEY(slug));
  if (!obj) return null;
  try {
    return (await obj.json()) as LeaderboardMeta;
  } catch {
    return null;
  }
}

/** The board's meta if the caller may see it, else the response to send. */
export async function loadAndAuthorize(env: Env, slug: string, request: Request): Promise<{ meta: LeaderboardMeta; requester: AuthedUser | null } | Response> {
  const meta = await readMeta(env, slug);
  if (!meta) return NOT_FOUND();

  // Visibility first: a board its owner hid 404s, and its server never comes
  // into it.
  const shape = accessShape(meta);
  let requester: AuthedUser | null = null;
  if (!isPublic(shape)) {
    requester = await validateBearer(extractBearer(request));
    if (!canAccessCsv(shape, requester?.discord_id ?? null)) return NOT_FOUND();
  }

  const refused = await checkBoardScope(request, env, meta, requester);
  return refused ?? { meta, requester };
}

export async function handleGetLeaderboard(env: Env, slug: string, request: Request): Promise<Response> {
  if (!isValidSlug(slug)) return NOT_FOUND();

  const authorized = await loadAndAuthorize(env, slug, request);
  if (authorized instanceof Response) return authorized;

  const obj = await env.CSV_BUCKET.get(SNAPSHOT_KEY(slug));
  if (!obj) return NOT_FOUND();

  return new Response(obj.body, {
    status: 200,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': NO_STORE },
  });
}

// GET /leaderboards/:slug.kml — the combined-rounds KML (one folder per round).
// Same permission gating as the snapshot: private/list boards need a Bearer token
// and 404 to everyone else. Serves the blob baked by the SPA at publish time; a
// board published by an older client (no KML) returns 404.
//
// A trusted service with a service key (lib/service-keys.ts) reads the KML of
// any PUBLIC board, whichever server it's in. Private and list-only boards stay
// 404 to it, exactly as they were before boards became members-only.
export async function handleGetLeaderboardKml(env: Env, slug: string, request: Request): Promise<Response> {
  if (!isValidSlug(slug)) return NOT_FOUND();

  const service = await serviceForRequest(request, env);
  if (service === 'invalid') {
    return new Response('Unknown or revoked service key', { status: 401 });
  }
  if (service) {
    const meta = await readMeta(env, slug);
    if (!meta || !isPublic(accessShape(meta))) return NOT_FOUND();
    console.log(`[service] ${service.name} read ${slug}.kml`);
  } else {
    const authorized = await loadAndAuthorize(env, slug, request);
    if (authorized instanceof Response) return authorized;
  }

  const obj = await env.CSV_BUCKET.get(KML_KEY(slug));
  if (!obj) return NOT_FOUND();

  return new Response(obj.body, {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.google-earth.kml+xml; charset=utf-8',
      'Content-Disposition': `attachment; filename="${slug}.kml"`,
      'Cache-Control': NO_STORE,
    },
  });
}

export async function handleGetLeaderboardMeta(env: Env, slug: string, request: Request): Promise<Response> {
  if (!isValidSlug(slug)) return NOT_FOUND();

  const authorized = await loadAndAuthorize(env, slug, request);
  if (authorized instanceof Response) return authorized;

  // Public boards skip token resolution in loadAndAuthorize — resolve it here
  // (when one was sent) so the owner still gets their full meta back.
  let requester = authorized.requester;
  if (!requester && extractBearer(request)) {
    requester = await validateBearer(extractBearer(request));
  }
  const isOwner = !!requester && requester.discord_id === authorized.meta.discord_id;

  // Owner-only fields: the allow list (obviously), the owner id (no reason to
  // hand anonymous callers a board→Discord-account mapping) and the
  // rate-limit clock (internal). The owner also learns whether the board is on
  // the Games page right now: the directory only lists your own servers'
  // boards, so it can't answer that for a host.
  const { allowed_users: _al, discord_id: _own, listing_toggled_ms: _rl, ...publicMeta } = authorized.meta;
  const body = isOwner ? { ...authorized.meta, on_games: await onGamesPage(env, authorized.meta) } : publicMeta;

  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': NO_STORE },
  });
}
