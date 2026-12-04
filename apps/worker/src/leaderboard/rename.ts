// POST /leaderboards/:slug/rename — move a board to a new slug.
//
// Auth-required and owner-only. R2 has no native rename, so we copy both objects
// (snapshot + meta) to the new keys — with meta.slug updated — then delete the
// old ones. Write-new-BEFORE-delete-old so a mid-flight failure leaves the
// original intact and the call is safely re-runnable. The new slug must be free:
// we refuse (409) rather than clobber an existing board, even the owner's own.

import { extractBearer, validateBearer } from '../lib/auth';
import { transferModeration } from './listing';
import { isValidSlug, KML_KEY, type LeaderboardMeta, LIVE_KEY, META_KEY, SNAPSHOT_KEY } from './types';
import type { Env } from '../types';

export async function handleRenameLeaderboard(request: Request, env: Env, slug: string): Promise<Response> {
  if (!isValidSlug(slug)) return new Response('Invalid slug', { status: 400 });

  const auth = await validateBearer(extractBearer(request));
  if (!auth) return new Response('Unauthorized', { status: 401 });

  let body: { new_slug?: unknown };
  try {
    body = (await request.json()) as { new_slug?: unknown };
  } catch {
    return new Response('Invalid JSON body', { status: 400 });
  }
  const newSlug = typeof body?.new_slug === 'string' ? body.new_slug.toLowerCase() : '';
  if (!isValidSlug(newSlug)) {
    return new Response('Invalid new slug — use 2–49 lowercase letters, digits or hyphens', { status: 400 });
  }

  // Load + own the source.
  const srcMetaObj = await env.CSV_BUCKET.get(META_KEY(slug));
  if (!srcMetaObj) return new Response('Not found', { status: 404 });
  let meta: LeaderboardMeta;
  try {
    meta = (await srcMetaObj.json()) as LeaderboardMeta;
  } catch {
    return new Response('Conflict', { status: 409 });
  }
  if (meta.discord_id !== auth.discord_id) {
    return new Response('Not your leaderboard', { status: 403 });
  }

  // No-op rename — return current meta so the client stays in sync.
  if (newSlug === slug) {
    return json(meta);
  }

  // Target must be free (don't overwrite another board, even your own).
  const targetMeta = await env.CSV_BUCKET.get(META_KEY(newSlug));
  if (targetMeta) return new Response('That leaderboard URL is already taken', { status: 409 });

  const srcSnap = await env.CSV_BUCKET.get(SNAPSHOT_KEY(slug));
  if (!srcSnap) return new Response('Not found', { status: 404 });
  const snapshotJson = await srcSnap.text();

  // The `.kml` twin is optional (older boards have none) — carry it over only if
  // it exists, so the renamed board keeps a working `.kml` endpoint.
  const srcKml = await env.CSV_BUCKET.get(KML_KEY(slug));
  const kmlText = srcKml ? await srcKml.text() : null;

  // The live round's sealed key travels with the board, untouched: nothing in it
  // names the slug, so the move needs no decrypting.
  const srcLive = await env.CSV_BUCKET.get(LIVE_KEY(slug));
  const liveText = srcLive ? await srcLive.text() : null;

  const movedMeta: LeaderboardMeta = { ...meta, slug: newSlug };

  // Write the new set first…
  await Promise.all([
    env.CSV_BUCKET.put(SNAPSHOT_KEY(newSlug), snapshotJson, {
      httpMetadata: { contentType: 'application/json' },
    }),
    env.CSV_BUCKET.put(META_KEY(newSlug), JSON.stringify(movedMeta), {
      httpMetadata: { contentType: 'application/json' },
    }),
    ...(kmlText !== null
      ? [
          env.CSV_BUCKET.put(KML_KEY(newSlug), kmlText, {
            httpMetadata: { contentType: 'application/vnd.google-earth.kml+xml' },
          }),
        ]
      : []),
    ...(liveText !== null
      ? [
          env.CSV_BUCKET.put(LIVE_KEY(newSlug), liveText, {
            httpMetadata: { contentType: 'application/json' },
          }),
        ]
      : []),
  ]);
  // …then remove the old.
  await Promise.all([
    env.CSV_BUCKET.delete(SNAPSHOT_KEY(slug)),
    env.CSV_BUCKET.delete(META_KEY(slug)),
    env.CSV_BUCKET.delete(KML_KEY(slug)),
    env.CSV_BUCKET.delete(LIVE_KEY(slug)),
  ]);
  // A moderation decision follows the board to its new slug.
  await transferModeration(env, slug, newSlug);

  return json(movedMeta);
}

function json(meta: LeaderboardMeta): Response {
  return new Response(JSON.stringify(meta), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}
