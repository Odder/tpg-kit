// PATCH /csvs/me — partial update for the authenticated user's meta.
//
// Used by the My CSV page to flip visibility / edit the allow list without
// re-uploading the CSV bytes. Lighter than the full upload path:
//   - no CSV body
//   - no canonicalization
//   - no stats recompute
//   - does NOT bump last_updated_ms (visibility flips don't represent
//     content freshness, and bumping it would re-shuffle the Library's
//     "Recently updated" sort order for cosmetic edits)
//
// Auth and ownership are implied by the Bearer token (the path is /me, not
// /:id), exactly like the upload route.

import { serverById } from '../lib/servers';
import { extractBearer, validateBearer } from '../lib/auth';
import { tpgGuildIds } from '../lib/guilds';
import { validatePermissions } from '../lib/validate-permissions';
import type { CommunityCsvMeta, Env } from '../types';

export async function handlePatchMeta(request: Request, env: Env): Promise<Response> {
  const auth = await validateBearer(extractBearer(request));
  if (!auth) {
    return new Response('Unauthorized', { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return new Response('Invalid JSON body', { status: 400 });
  }

  const validation = validatePermissions(body);
  if (!validation.ok) {
    return new Response(validation.error, { status: 400 });
  }

  // Server tag is validated separately (validatePermissions only handles
  // visibility/allow-list). `null`/'' clears it; a value must be a snowflake.
  const serverTag = parseServerTag((body as Record<string, unknown>).server);
  if (!serverTag.ok) {
    return new Response(serverTag.error, { status: 400 });
  }

  // Read the existing meta — patch is meaningless if there's nothing to update.
  const existing = await env.CSV_BUCKET.get(`csvs/${auth.discord_id}.meta.json`);
  if (!existing) {
    return new Response('No CSV published yet', { status: 404 });
  }

  let current: CommunityCsvMeta;
  try {
    current = (await existing.json()) as CommunityCsvMeta;
  } catch {
    // Corrupt meta file. Should never happen but fail loudly rather than
    // silently overwrite.
    return new Response('Existing meta is unreadable', { status: 500 });
  }

  // Apply the validated updates over the existing meta. Backfill the username
  // from the token so metas predating it get stamped on the owner's next edit.
  const updated: CommunityCsvMeta = {
    ...current,
    ...validation.data,
    username: auth.username,
  };

  // Coerce: if visibility is moving to anything other than 'list', the
  // allow list is meaningless and should be removed entirely. This applies
  // even if the patch only set `visibility` (without explicitly clearing
  // allowed_users) — keeps the persisted state internally consistent.
  if (updated.visibility !== 'list') {
    delete updated.allowed_users;
  }

  // Server tag: set or clear only when the field was present in the patch.
  // Setting one is claiming a place in that server, so you must be in it
  // (checked with Discord). Clearing is always yours to do.
  if (serverTag.present && serverTag.value) {
    const server = serverById(serverTag.value);
    if (!server) return new Response('That is not a known TPG Discord server', { status: 400 });
    const guilds = await tpgGuildIds(extractBearer(request)!);
    if (guilds === 'unavailable') {
      return new Response("Couldn't check your Discord servers just now — try again in a moment", {
        status: 503,
        headers: { 'Retry-After': '5' },
      });
    }
    if (guilds === 'no-scope') {
      return new Response('Reconnect Discord so I can check which servers you are in', { status: 403 });
    }
    if (!guilds.has(server.id)) {
      return new Response(`You're not in ${server.label}, so you can't tag your CSV with it`, { status: 403 });
    }
  }
  if (serverTag.present) {
    if (serverTag.value) updated.server = serverTag.value;
    else delete updated.server;
  }

  await env.CSV_BUCKET.put(`csvs/${auth.discord_id}.meta.json`, JSON.stringify(updated), { httpMetadata: { contentType: 'application/json' } });

  return new Response(JSON.stringify(updated), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      // Visibility flips are user-private; never cache.
      'Cache-Control': 'private, no-store',
    },
  });
}

const DISCORD_ID_RE = /^\d{17,20}$/;

/** Parse the optional `server` tag from a patch body. Absent → not present;
 *  null/'' → clear; a snowflake → set; anything else → error. An id the
 *  registry holds is taken too (D72): every real one is a snowflake, so
 *  production is unchanged, and the mock's made-up ids pass. */
function parseServerTag(raw: unknown): { ok: true; present: boolean; value?: string } | { ok: false; error: string } {
  if (raw === undefined) return { ok: true, present: false };
  if (raw === null || raw === '') return { ok: true, present: true };
  if (typeof raw === 'string' && (DISCORD_ID_RE.test(raw) || serverById(raw))) {
    return { ok: true, present: true, value: raw };
  }
  return { ok: false, error: 'server must be a Discord guild id (or null to clear)' };
}
