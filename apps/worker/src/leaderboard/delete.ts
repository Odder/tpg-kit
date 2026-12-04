// DELETE /leaderboards/:slug — unpublish a board.
//
// Auth-required and owner-only: unlike the CSV `/me` slot, leaderboards are
// addressed by slug and many-per-user, so we must check that the Bearer token's
// user actually owns this slug before deleting. A missing slug is a no-op 204.

import { extractBearer, validateBearer } from '../lib/auth';
import type { Env } from '../types';
import { transferModeration } from './listing';
import { isValidSlug, KML_KEY, type LeaderboardMeta, LIVE_KEY, META_KEY, SNAPSHOT_KEY } from './types';

export async function handleDeleteLeaderboard(request: Request, env: Env, slug: string): Promise<Response> {
  if (!isValidSlug(slug)) return new Response('Invalid slug', { status: 400 });

  const auth = await validateBearer(extractBearer(request));
  if (!auth) return new Response('Unauthorized', { status: 401 });

  const obj = await env.CSV_BUCKET.get(META_KEY(slug));
  if (!obj) return new Response(null, { status: 204 }); // already gone

  let meta: LeaderboardMeta;
  try {
    meta = (await obj.json()) as LeaderboardMeta;
  } catch {
    // Unreadable meta — let the owner-by-nobody case fall through to refuse.
    return new Response('Conflict', { status: 409 });
  }

  if (meta.discord_id !== auth.discord_id) {
    return new Response('Not your leaderboard', { status: 403 });
  }

  await Promise.all([
    env.CSV_BUCKET.delete(SNAPSHOT_KEY(slug)),
    env.CSV_BUCKET.delete(META_KEY(slug)),
    env.CSV_BUCKET.delete(KML_KEY(slug)), // no-op if the board predates the `.kml` twin
    env.CSV_BUCKET.delete(LIVE_KEY(slug)), // no-op if the live round was never on
  ]);
  // Directory bookkeeping: an unpublished board's moderation entry is stale.
  await transferModeration(env, slug, null);

  return new Response(null, { status: 204 });
}
