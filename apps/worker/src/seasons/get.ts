// GET /seasons/:id.kml — a finished season's tracker KML: the link that goes in
// the trackers sheet so the Tracker import picks the season's submissions up.
//
// The season file is in the bucket at data/seasons/<id>.json (D68), the same
// object GET /seasons/:id.json serves, and the KML comes from the SPA's own
// builder (@tpg-kit/board's seasonToKML), so the tracker reads exactly the
// season the Season Explorer shows. A re-uploaded season reaches this KML at once.
//
// A season is its Discord server's data, like a board published there: members
// only, plus the moderators, refused the same way (see leaderboard/scope.ts).
// Nobody owns a season here, so there's no owner exception. A service key reads
// it the way it reads a public board's KML, whichever server it's in.

import { seasonToKML } from '@tpg-kit/board/season-kml';
import { seasonIdOf, seasonKey } from '../data/r2';
import { checkScope, serverScope } from '../leaderboard/scope';
import { serviceForRequest } from '../lib/service-keys';
import type { Env } from '../types';

/** A season file (@tpg-kit/board's SeasonFile: its root entry reaches DOM-typed code). */
type SeasonFile = Parameters<typeof seasonToKML>[0];

interface Built {
  community: string;
  kml: string;
}

// A season changes only when it's uploaded again: build each KML once per
// isolate per version of the object (its etag).
const built = new Map<string, { etag: string; season: Built }>();

/** The season's KML and server, null when the bucket has none, 'unreadable' when its file isn't a season. */
async function season(env: Env, id: string): Promise<Built | null | 'unreadable'> {
  const cached = built.get(id);
  // Unchanged since it was built: R2 answers with the object's metadata, no body.
  const obj = await env.CSV_BUCKET.get(seasonKey(id), cached ? { onlyIf: { etagDoesNotMatch: cached.etag } } : undefined);
  if (!obj) {
    built.delete(id);
    return null;
  }
  if (!('body' in obj)) return cached ? cached.season : 'unreadable';
  let file: SeasonFile;
  try {
    file = (await obj.json()) as SeasonFile;
  } catch {
    return 'unreadable';
  }
  if (!file || typeof file !== 'object' || !Array.isArray(file.rounds)) return 'unreadable';
  let kml: string;
  try {
    kml = seasonToKML(file);
  } catch {
    // Reads, but a round isn't one (no results or target): unavailable, not an uncaught 500.
    return 'unreadable';
  }
  const next = { community: file.community, kml };
  built.set(id, { etag: obj.etag, season: next });
  return next;
}

export async function handleGetSeasonKml(env: Env, rawId: string, request: Request): Promise<Response> {
  const id = seasonIdOf(rawId);
  const found = id === null ? null : await season(env, id);
  if (!found) return new Response('Not found', { status: 404 });
  if (found === 'unreadable') {
    return new Response('Season unavailable', { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  const { community, kml } = found;

  const service = await serviceForRequest(request, env);
  if (service === 'invalid') {
    return new Response('Unknown or revoked service key', { status: 401 });
  }
  if (service) {
    console.log(`[service] ${service.name} read seasons/${id}.kml`);
  } else {
    const refused = await checkScope(request, env, serverScope(community), null);
    if (refused) return refused;
  }

  return new Response(kml, {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.google-earth.kml+xml; charset=utf-8',
      'Content-Disposition': `attachment; filename="${id}.kml"`,
      'Cache-Control': 'no-store, max-age=0',
    },
  });
}
