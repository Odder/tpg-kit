// PUT /leaderboards/:slug — publish or update a leaderboard snapshot.
//
// Auth-required. The slug comes from the path, but ownership is enforced by the
// Bearer token: if the slug already exists and belongs to someone else, we
// refuse with 409. The owner re-publishing the same slug overwrites it in place
// (this is how a live competition updates its public board between rounds).
//
// Like the CSV upload route, this is a trust boundary — everything the browser
// sends is untrusted. We validate the slug, title, permissions and snapshot
// size; the snapshot body itself is stored verbatim (opaque) but size-capped.

import { resolveServer } from '../lib/servers';
import { extractBearer, validateBearer } from '../lib/auth';
import { resolveDisplayName } from '../lib/display-name';
import { tpgGuildIds } from '../lib/guilds';
import { validatePermissions } from '../lib/validate-permissions';
import type { Env, Visibility } from '../types';
import {
  isValidSlug,
  KML_KEY,
  type LeaderboardMeta,
  type LeaderboardPublishPayload,
  MAX_KML_BYTES,
  MAX_SNAPSHOT_BYTES,
  MAX_TITLE_LENGTH,
  META_KEY,
  MIN_PUBLISH_INTERVAL_MS,
  SNAPSHOT_KEY,
} from './types';

export async function handlePublishLeaderboard(request: Request, env: Env, slug: string): Promise<Response> {
  if (!isValidSlug(slug)) {
    return new Response('Invalid slug — use 2–49 lowercase letters, digits or hyphens', { status: 400 });
  }

  const auth = await validateBearer(extractBearer(request));
  if (!auth) {
    return new Response('Unauthorized', { status: 401 });
  }

  // Ownership + per-slug rate limit: read any existing meta first.
  // Fail CLOSED — if we can't read/parse the existing meta we cannot verify
  // ownership, so we must refuse rather than proceed. Proceeding would let a
  // transient R2 read error (or a corrupted meta) overwrite a slug that belongs
  // to someone else, which is exactly the takeover we're guarding against.
  let existing: LeaderboardMeta | null = null;
  try {
    const obj = await env.CSV_BUCKET.get(META_KEY(slug));
    if (obj) existing = (await obj.json()) as LeaderboardMeta;
  } catch (e) {
    console.warn('[leaderboard] meta read failed:', e);
    return new Response('Could not verify slug ownership — try again', { status: 503 });
  }

  if (existing) {
    if (existing.discord_id !== auth.discord_id) {
      return new Response('That leaderboard URL is already taken', { status: 409 });
    }
    const elapsed = Date.now() - existing.last_updated_ms;
    if (elapsed >= 0 && elapsed < MIN_PUBLISH_INTERVAL_MS) {
      const retryAfterSec = Math.max(1, Math.ceil((MIN_PUBLISH_INTERVAL_MS - elapsed) / 1000));
      return new Response('Publishing too fast — slow down', {
        status: 429,
        headers: { 'Retry-After': String(retryAfterSec) },
      });
    }
  }

  // Body.
  let payload: LeaderboardPublishPayload;
  try {
    payload = (await request.json()) as LeaderboardPublishPayload;
  } catch {
    return new Response('Invalid JSON body', { status: 400 });
  }

  const title = typeof payload?.title === 'string' ? payload.title.trim() : '';
  if (!title) return new Response('Missing "title"', { status: 400 });
  if (title.length > MAX_TITLE_LENGTH) {
    return new Response(`Title exceeds ${MAX_TITLE_LENGTH} characters`, { status: 400 });
  }
  if (payload?.snapshot === undefined || payload?.snapshot === null) {
    return new Response('Missing "snapshot"', { status: 400 });
  }

  // An admin ended this board: it stays ended. Results can still be updated,
  // but neither the meta nor the snapshot the board reads goes back to live.
  const adminFinal = !!existing?.admin_final;
  if (adminFinal && typeof payload.snapshot === 'object' && !Array.isArray(payload.snapshot)) {
    (payload.snapshot as { status?: string }).status = 'final';
  }

  const snapshotJson = JSON.stringify(payload.snapshot);
  const bytes = new TextEncoder().encode(snapshotJson).length;
  if (bytes > MAX_SNAPSHOT_BYTES) {
    return new Response(`Snapshot is ${bytes} bytes; limit is ${MAX_SNAPSHOT_BYTES}`, { status: 413 });
  }

  // Optional combined-rounds KML, baked by the SPA from the same snapshot. Stored
  // verbatim (opaque) and served at `/leaderboards/{slug}.kml`. Older clients omit
  // it — that's fine, the board just has no `.kml` until its next publish.
  const kml = typeof payload.kml === 'string' ? payload.kml : null;
  if (kml !== null) {
    const kmlBytes = new TextEncoder().encode(kml).length;
    if (kmlBytes > MAX_KML_BYTES) {
      return new Response(`KML is ${kmlBytes} bytes; limit is ${MAX_KML_BYTES}`, { status: 413 });
    }
  }

  const permissionsCheck = validatePermissions(payload);
  if (!permissionsCheck.ok) {
    return new Response(permissionsCheck.error, { status: 400 });
  }
  const visibility: Visibility = permissionsCheck.data.visibility ?? 'public';
  const allowedUsers = visibility === 'list' ? permissionsCheck.data.allowed_users : undefined;

  const status: 'live' | 'final' = adminFinal || payload.status === 'final' ? 'final' : 'live';
  const display = await resolveDisplayName(auth);
  const now = Date.now();

  // The Discord server the board belongs to. Membership is a permission, so
  // you can only publish into a server you're in, checked with Discord, not
  // taken from the browser. Stored as the registry's canonical label.
  const server = await publishServer(payload.server, extractBearer(request)!);
  if (server instanceof Response) return server;

  // Card fields for the Games-page directory — from the payload, so the
  // snapshot stays opaque. Untrusted: trimmed, capped, format-checked.
  const accent = typeof payload.accent === 'string' && /^#[0-9a-f]{6}$/.test(payload.accent) ? payload.accent : '';
  const formatLabel = typeof payload.format_label === 'string' ? payload.format_label.trim().slice(0, 60) : '';
  const season = typeof payload.season === 'number' && Number.isFinite(payload.season) ? clampInt(payload.season, 0, 10_000) : null;

  const meta: LeaderboardMeta = {
    schema_version: 1,
    slug,
    discord_id: auth.discord_id,
    display_name: display.name,
    title,
    status,
    round_count: clampInt(payload.round_count, 0, 10_000),
    competitor_count: clampInt(payload.competitor_count, 0, 100_000),
    created_ms: existing?.created_ms ?? now,
    last_updated_ms: now,
    visibility,
    ...(allowedUsers !== undefined && { allowed_users: allowedUsers }),
    // A listing request survives re-publishes — but flipping the board off
    // public withdraws it (a non-public board can't sit in a public directory).
    ...(existing?.listed && visibility === 'public' ? { listed: true } : {}),
    // Keep the toggle rate-limit clock too, so republishing can't reset it.
    ...(existing?.listing_toggled_ms ? { listing_toggled_ms: existing.listing_toggled_ms } : {}),
    ...(adminFinal ? { admin_final: true } : {}),
    ...(server ? { server } : {}),
    ...(accent ? { accent } : {}),
    ...(formatLabel ? { format_label: formatLabel } : {}),
    ...(season != null ? { season } : {}),
  };

  await Promise.all([
    env.CSV_BUCKET.put(SNAPSHOT_KEY(slug), snapshotJson, {
      httpMetadata: { contentType: 'application/json' },
    }),
    env.CSV_BUCKET.put(META_KEY(slug), JSON.stringify(meta), {
      httpMetadata: { contentType: 'application/json' },
    }),
    // Keep the `.kml` twin in lock-step with the snapshot: write it when present,
    // else drop any stale copy so the endpoint never serves KML that disagrees
    // with the board (a 404 tells a tool "not available", which beats wrong data).
    kml !== null
      ? env.CSV_BUCKET.put(KML_KEY(slug), kml, {
          httpMetadata: { contentType: 'application/vnd.google-earth.kml+xml' },
        })
      : env.CSV_BUCKET.delete(KML_KEY(slug)),
  ]);

  return new Response(JSON.stringify(meta), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** The canonical label to store for a requested server ('' for none), or the refusal. */
export async function publishServer(raw: unknown, token: string): Promise<string | Response> {
  const requested = typeof raw === 'string' ? raw.trim() : '';
  if (!requested) return '';
  const server = resolveServer(requested);
  if (!server) return new Response(`Unknown Discord server "${requested.slice(0, 40)}"`, { status: 400 });

  const guilds = await tpgGuildIds(token);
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
    return new Response(`You're not in ${server.label}, so you can't publish a board to it`, { status: 403 });
  }
  return server.label;
}

function clampInt(value: unknown, min: number, max: number): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : 0;
  return Math.max(min, Math.min(max, n));
}
