// Games-page directory: host opt-in + owner moderation.
//
// Four surfaces:
//   POST /leaderboards/:slug/listing  (owner)   — request/withdraw a listing
//   GET  /games-directory             (members) — approved boards of your servers
//   GET  /admin/listing               (admin)   — the moderation queue
//   POST /admin/listing/:slug         (admin)   — approve / feature / hide / clear
//
// Approval-first, host-controlled: a board appears in the public directory ONLY
// when it exists, is public, the host wants it there (`listed` on the meta) AND
// a moderator approved (or featured) it. Both hands stay on the switch — the
// host can withdraw at any time without touching the approval, and re-request
// without a re-review; approving force-sets `listed` (admin listing a board =
// an implicit request, which is also how the pre-directory boards were seeded).
//
// Moderation state is ONE small R2 JSON written only by admin calls — a single
// moderator means no write races (host publishes never touch it). When the file
// doesn't exist yet it seeds with the boards that were hardcoded in the SPA
// before this existed, so rollout doesn't blank the Games page.
//
// The Games page is grouped by Discord server, and membership is a permission:
// the directory only ever lists boards of servers the caller is in (checked
// with Discord, see lib/guilds.ts). Signed out, it's empty. A board with no
// server belongs to no group, so it can't be listed at all.

import { isAdmin } from '../lib/admins';
import { extractBearer, validateBearer } from '../lib/auth';
import { siteOrigin } from '../lib/cors';
import { tpgGuildIds } from '../lib/guilds';
import type { AuthedUser, Env } from '../types';
import { boardScope } from './scope';
import { isValidSlug, type LeaderboardMeta, LISTING_TOGGLE_INTERVAL_MS, META_KEY, SNAPSHOT_KEY } from './types';

export const MODERATION_KEY = 'games-directory/moderation.json';

export type ModerationState = 'approved' | 'featured' | 'hidden';
/**
 * A stored decision. New decisions are OWNER-BOUND records — an approval given
 * to one host must not transfer to whoever claims the slug after they delete
 * (delete clears the entry, but that cleanup is best-effort; the binding makes
 * a stale entry harmless). Legacy plain strings (the seeds) stay unbound.
 */
type StoredModeration = ModerationState | { state: ModerationState; discord_id?: string };
type ModerationMap = Partial<Record<string, StoredModeration>>;

/**
 * The decision that applies to `slug` for its CURRENT owner — undefined when
 * there's no entry or the entry was made for a different owner (→ pending).
 */
function moderationFor(map: ModerationMap, slug: string, ownerId: string): ModerationState | undefined {
  const entry = map[slug];
  if (!entry) return undefined;
  if (typeof entry === 'string') return entry; // legacy/seed: unbound
  if (entry.discord_id && entry.discord_id !== ownerId) return undefined;
  return entry.state;
}

/** The boards the SPA used to hardcode — approved from day one (see header). */
const SEED_MODERATION: ModerationMap = {
  'decreasing-lines-gauntlet-season-1': 'approved',
  'hungarian-feet-tpg': 'approved',
  'island-tpg': 'approved',
  'japan-tpg': 'approved',
  'scandinavia-tpg': 'approved',
};

/**
 * The decisions: the file's, or the seed while there's no file yet. Null when the file is there but
 * can't be read or isn't a map of decisions (D75): then moderation answers 503 and nothing writes, so
 * a bad read never turns into a seed that the next decision writes over every earlier one.
 */
async function loadModeration(env: Env): Promise<ModerationMap | null> {
  let obj: R2ObjectBody | null;
  try {
    obj = await env.CSV_BUCKET.get(MODERATION_KEY);
  } catch (e) {
    console.warn('[listing] moderation read failed:', e);
    return null;
  }
  if (!obj) return { ...SEED_MODERATION };
  try {
    const map = (await obj.json()) as unknown;
    if (typeof map !== 'object' || map === null || Array.isArray(map)) throw new Error('not a map of decisions');
    return map as ModerationMap;
  } catch (e) {
    console.warn('[listing] moderation file unreadable:', e);
    return null;
  }
}

/** The answer while the moderation file can't be read (D75): nothing about the Games page changes. */
function moderationUnavailable(): Response {
  return new Response("The Games page's moderation file can't be read just now, so nothing on it changes", {
    status: 503,
    headers: { 'Cache-Control': 'no-store, max-age=0' },
  });
}

async function saveModeration(env: Env, map: ModerationMap): Promise<void> {
  await env.CSV_BUCKET.put(MODERATION_KEY, JSON.stringify(map), {
    httpMetadata: { contentType: 'application/json' },
  });
}

/** Move a slug's moderation entry (rename) or drop it (unpublish). No-ops fast
 *  when the slug has no entry, so the common path costs one R2 read. */
export async function transferModeration(env: Env, slug: string, newSlug: string | null): Promise<void> {
  try {
    const map = await loadModeration(env);
    // Unreadable (D75): the decision stays where it is, and the file as it was.
    if (!map) return;
    const state = map[slug];
    if (!state) return;
    delete map[slug];
    if (newSlug) map[newSlug] = state;
    await saveModeration(env, map);
  } catch (e) {
    // Never fail the caller (delete/rename) over directory bookkeeping.
    console.warn('[listing] moderation transfer failed:', e);
  }
}

/**
 * Resolve the caller as an admin, or the error Response to return. A token another
 * Discord app was issued signs nobody in where DISCORD_CLIENT_ID is set (D74: the
 * check this function made alone is lib/auth.ts's now, for every route), so it's a 401 here.
 */
async function requireAdmin(request: Request, env: Env): Promise<AuthedUser | Response> {
  const auth = await validateBearer(extractBearer(request));
  if (!auth) return new Response('Unauthorized', { status: 401 });
  if (!isAdmin(env, auth.discord_id)) return new Response('Forbidden', { status: 403 });
  return auth;
}

/** Scan every board meta (fine while the community is small; swap in an index if it grows). */
async function scanMetas(env: Env): Promise<LeaderboardMeta[]> {
  const out: LeaderboardMeta[] = [];
  let cursor: string | undefined;
  do {
    const page = await env.CSV_BUCKET.list({ prefix: 'leaderboards/', cursor, limit: 1000 });
    const metaKeys = page.objects.map((o) => o.key).filter((k) => k.endsWith('.meta.json'));
    const fetched = await Promise.all(
      metaKeys.map(async (key) => {
        try {
          const obj = await env.CSV_BUCKET.get(key);
          if (!obj) return null;
          return (await obj.json()) as LeaderboardMeta;
        } catch (e) {
          console.warn('[listing] failed to read', key, e);
          return null;
        }
      }),
    );
    for (const meta of fetched) if (meta) out.push(meta);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return out;
}

/** The public card shape — everything the Games page needs, nothing more. */
function directoryEntry(meta: LeaderboardMeta, featured: boolean) {
  const scope = boardScope(meta);
  // The canonical label ("CGCORD" → "CG"; a legacy board gets the server it ran in).
  const server = scope.kind === 'server' ? scope.server.label : meta.server;
  return {
    slug: meta.slug,
    title: meta.title,
    status: meta.status,
    round_count: meta.round_count,
    competitor_count: meta.competitor_count,
    last_updated_ms: meta.last_updated_ms,
    ...(server ? { server } : {}),
    ...(meta.accent ? { accent: meta.accent } : {}),
    ...(meta.format_label ? { format_label: meta.format_label } : {}),
    ...(meta.season != null ? { season: meta.season } : {}),
    ...(featured ? { featured: true } : {}),
  };
}

// ─── POST /leaderboards/:slug/listing (owner) ────────────────

export async function handleSetListing(request: Request, env: Env, slug: string): Promise<Response> {
  if (!isValidSlug(slug)) return new Response('Invalid slug', { status: 400 });

  const auth = await validateBearer(extractBearer(request));
  if (!auth) return new Response('Unauthorized', { status: 401 });

  let body: { listed?: unknown };
  try {
    body = (await request.json()) as { listed?: unknown };
  } catch {
    return new Response('Invalid JSON body', { status: 400 });
  }
  if (typeof body?.listed !== 'boolean') return new Response('Missing "listed"', { status: 400 });

  const obj = await env.CSV_BUCKET.get(META_KEY(slug));
  if (!obj) return new Response('Not found', { status: 404 });
  let meta: LeaderboardMeta;
  try {
    meta = (await obj.json()) as LeaderboardMeta;
  } catch {
    return new Response('Conflict', { status: 409 });
  }
  if (meta.discord_id !== auth.discord_id) {
    return new Response('Not your leaderboard', { status: 403 });
  }
  // Only public boards can sit in a public directory.
  if (body.listed && (meta.visibility ?? 'public') !== 'public') {
    return new Response('Only public boards can be listed on the Games page', { status: 400 });
  }
  // The Games page is grouped by server; a board in none has nowhere to go.
  if (body.listed && boardScope(meta).kind !== 'server') {
    return new Response('Publish this board to a Discord server first: the Games page is grouped by server', {
      status: 400,
    });
  }

  if (!!meta.listed === body.listed) return json(meta); // no-op

  // Rate-limit toggles: each flip can cost a moderation webhook ping and R2
  // writes, so bound it hard (a human changes their mind once, not in a loop).
  const now = Date.now();
  const sinceToggle = now - (meta.listing_toggled_ms ?? 0);
  if (sinceToggle >= 0 && sinceToggle < LISTING_TOGGLE_INTERVAL_MS) {
    const retryAfterSec = Math.max(1, Math.ceil((LISTING_TOGGLE_INTERVAL_MS - sinceToggle) / 1000));
    return new Response('Changing the listing too fast — wait a moment', {
      status: 429,
      headers: { 'Retry-After': String(retryAfterSec) },
    });
  }

  const updated: LeaderboardMeta = { ...meta, listing_toggled_ms: now };
  if (body.listed) updated.listed = true;
  else delete updated.listed;
  await env.CSV_BUCKET.put(META_KEY(slug), JSON.stringify(updated), {
    httpMetadata: { contentType: 'application/json' },
  });

  // Ping the moderator on a NEW request that will actually sit in the queue
  // (already-approved boards re-requesting don't need attention).
  if (body.listed) {
    // An unreadable moderation file (D75) can't say it's approved: the request waits, so they're told.
    const map = await loadModeration(env);
    const state = map ? moderationFor(map, slug, meta.discord_id) : undefined;
    if (state !== 'approved' && state !== 'featured') await notifyListingRequest(env, updated);
  }

  return json(updated);
}

/** Fire-and-forget Discord ping. A webhook failure must never fail the request. */
async function notifyListingRequest(env: Env, meta: LeaderboardMeta): Promise<void> {
  const url = env.LISTING_WEBHOOK_URL;
  if (!url) return;
  // The site's address is the config's (ALLOWED_ORIGINS' first origin, D71); without one, no links.
  const site = siteOrigin(env);
  try {
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content:
          `📋 Games-page listing request: **${meta.title}** by ${meta.display_name}` +
          (site ? `\nBoard: <${site}/leaderboard/${meta.slug}>\nReview: <${site}/admin>` : ''),
        // Title/display name are attacker-controlled text — never let them
        // resolve @everyone/@here/role mentions in the channel.
        allowed_mentions: { parse: [] },
        // SUPPRESS_EMBEDS: keep the message a clean one-liner. The <>-wrapped
        // links already opt out of previews, but the flag also covers any URL
        // an attacker smuggles into the title.
        flags: 4,
      }),
    });
  } catch (e) {
    console.warn('[listing] webhook failed:', e);
  }
}

// ─── GET /games-directory (members) ──────────────────────────

/**
 * The Games-page state of one board, regardless of who's asking: listed by its
 * host, public, approved (or featured) by a moderator, and in a server. Null
 * when it isn't on the page.
 */
function directoryState(meta: LeaderboardMeta, moderation: ModerationMap): 'approved' | 'featured' | null {
  if (!meta.listed || (meta.visibility ?? 'public') !== 'public') return null;
  if (boardScope(meta).kind !== 'server') return null;
  const state = moderationFor(moderation, meta.slug, meta.discord_id);
  return state === 'approved' || state === 'featured' ? state : null;
}

/** Is this board on the Games page (for members of its server)? For its host. */
export async function onGamesPage(env: Env, meta: LeaderboardMeta): Promise<boolean> {
  // Unreadable (D75): the directory itself answers 503, so the board is on no Games page.
  const moderation = await loadModeration(env);
  return moderation !== null && directoryState(meta, moderation) !== null;
}

const NO_STORE_JSON = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store, max-age=0' };

export async function handleGamesDirectory(request: Request, env: Env): Promise<Response> {
  // Which servers' boards you may see. Signed out, or signed in without the
  // `guilds` scope, that's none (the SPA prompts a sign-in / reconnect).
  const token = extractBearer(request);
  const user = await validateBearer(token);
  const guilds = token && user ? await tpgGuildIds(token) : 'no-scope';
  if (guilds === 'unavailable') {
    return new Response("Couldn't check your Discord servers just now", {
      status: 503,
      headers: { 'Retry-After': '5' },
    });
  }
  if (guilds === 'no-scope' || guilds.size === 0) {
    return new Response('[]', { status: 200, headers: NO_STORE_JSON });
  }

  const [metas, moderation] = await Promise.all([scanMetas(env), loadModeration(env)]);
  if (!moderation) return moderationUnavailable();

  const out = metas
    .filter((m) => {
      const scope = boardScope(m);
      return scope.kind === 'server' && guilds.has(scope.server.id);
    })
    .map((m) => ({ m, state: directoryState(m, moderation) }))
    .filter(({ state }) => state !== null)
    .map(({ m, state }) => directoryEntry(m, state === 'featured'));

  // Featured first, then freshest.
  out.sort((a, b) => Number(!!b.featured) - Number(!!a.featured) || b.last_updated_ms - a.last_updated_ms);

  // no-store: a hide/unpublish must take effect immediately, and the answer
  // differs per caller.
  return new Response(JSON.stringify(out), { status: 200, headers: NO_STORE_JSON });
}

// ─── GET /admin/listing (admin) ──────────────────────────────

export async function handleAdminListing(request: Request, env: Env): Promise<Response> {
  const admin = await requireAdmin(request, env);
  if (admin instanceof Response) return admin;

  const [metas, moderation] = await Promise.all([scanMetas(env), loadModeration(env)]);
  if (!moderation) return moderationUnavailable();

  // Everything moderation-relevant: boards that asked, plus boards a moderator
  // has already acted on (even if the host never asked — e.g. seeded ones).
  // A decision bound to a PREVIOUS owner reads as pending here too, so a
  // reclaimed slug goes back through review.
  const out = metas
    .filter((m) => m.listed || moderation[m.slug])
    .map((m) => {
      const state = moderationFor(moderation, m.slug, m.discord_id);
      return {
        ...directoryEntry(m, state === 'featured'),
        display_name: m.display_name,
        visibility: m.visibility ?? 'public',
        listed: !!m.listed,
        moderation: state ?? 'pending',
      };
    });

  // Pending first (the queue), then by freshness.
  out.sort((a, b) => Number(b.moderation === 'pending') - Number(a.moderation === 'pending') || b.last_updated_ms - a.last_updated_ms);

  return new Response(JSON.stringify(out), {
    status: 200,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store, max-age=0' },
  });
}

// ─── POST /admin/listing/:slug (admin) ───────────────────────

const ACTIONS = ['approve', 'feature', 'hide', 'clear'] as const;
type Action = (typeof ACTIONS)[number];

export async function handleModerateListing(request: Request, env: Env, slug: string): Promise<Response> {
  if (!isValidSlug(slug)) return new Response('Invalid slug', { status: 400 });

  const admin = await requireAdmin(request, env);
  if (admin instanceof Response) return admin;

  let body: { action?: unknown };
  try {
    body = (await request.json()) as { action?: unknown };
  } catch {
    return new Response('Invalid JSON body', { status: 400 });
  }
  const action = body?.action as Action;
  if (!ACTIONS.includes(action)) {
    return new Response(`Invalid action — one of ${ACTIONS.join(', ')}`, { status: 400 });
  }

  // Approving works even without a host request (that's how the pre-directory
  // boards were seeded), but the board itself must exist.
  const exists = await env.CSV_BUCKET.get(META_KEY(slug));
  if (!exists && action !== 'clear') return new Response('No board at that slug', { status: 404 });
  let meta: LeaderboardMeta | null = null;
  if (exists) {
    try {
      meta = (await exists.json()) as LeaderboardMeta;
    } catch {
      return new Response('Conflict', { status: 409 });
    }
  }

  const map = await loadModeration(env);
  // D75: a decision never writes over a file that can't be read (nor lists the board).
  if (!map) return moderationUnavailable();
  if (action === 'clear') delete map[slug];
  else {
    const state: ModerationState = action === 'approve' ? 'approved' : action === 'feature' ? 'featured' : 'hidden';
    // Bind the decision to the board's current owner (see StoredModeration).
    map[slug] = meta ? { state, discord_id: meta.discord_id } : state;
  }
  await saveModeration(env, map);

  // Approving a board that never asked = an implicit request: force-set its
  // `listed` flag so the directory's listed+approved gate opens. The host keeps
  // the off switch either way (withdrawing clears `listed`).
  if ((action === 'approve' || action === 'feature') && meta && !meta.listed) {
    try {
      await env.CSV_BUCKET.put(META_KEY(slug), JSON.stringify({ ...meta, listed: true }), {
        httpMetadata: { contentType: 'application/json' },
      });
    } catch (e) {
      console.warn('[listing] force-list failed:', e);
    }
  }

  const applied = meta ? moderationFor(map, slug, meta.discord_id) : undefined;
  return new Response(JSON.stringify({ slug, moderation: applied ?? 'pending' }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

// ─── POST /admin/leaderboards/:slug/status (admin) ───────────

/**
 * End (or reopen) someone else's board — for hosts who never get round to it.
 * The board reads its status from the SNAPSHOT and the directory from the
 * META, so both are rewritten. `admin_final` keeps it ended through the host's
 * later re-publishes (see publish.ts); reopening clears it. `last_updated_ms`
 * is left alone so the host's publish rate limit isn't disturbed.
 */
export async function handleAdminSetStatus(request: Request, env: Env, slug: string): Promise<Response> {
  if (!isValidSlug(slug)) return new Response('Invalid slug', { status: 400 });

  const admin = await requireAdmin(request, env);
  if (admin instanceof Response) return admin;

  let body: { status?: unknown };
  try {
    body = (await request.json()) as { status?: unknown };
  } catch {
    return new Response('Invalid JSON body', { status: 400 });
  }
  const status = body?.status;
  if (status !== 'final' && status !== 'live') {
    return new Response('Invalid status — one of final, live', { status: 400 });
  }

  const [metaObj, snapObj] = await Promise.all([env.CSV_BUCKET.get(META_KEY(slug)), env.CSV_BUCKET.get(SNAPSHOT_KEY(slug))]);
  if (!metaObj) return new Response('No board at that slug', { status: 404 });
  let meta: LeaderboardMeta;
  let snapshot: Record<string, unknown> | null = null;
  try {
    meta = (await metaObj.json()) as LeaderboardMeta;
    if (snapObj) snapshot = (await snapObj.json()) as Record<string, unknown>;
  } catch {
    return new Response('Conflict — stored board is unreadable', { status: 409 });
  }

  const updated: LeaderboardMeta = { ...meta, status };
  if (status === 'final') updated.admin_final = true;
  else delete updated.admin_final;

  const writes: Promise<unknown>[] = [
    env.CSV_BUCKET.put(META_KEY(slug), JSON.stringify(updated), {
      httpMetadata: { contentType: 'application/json' },
    }),
  ];
  if (snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot)) {
    writes.push(
      env.CSV_BUCKET.put(SNAPSHOT_KEY(slug), JSON.stringify({ ...snapshot, status }), {
        httpMetadata: { contentType: 'application/json' },
      }),
    );
  }
  await Promise.all(writes);
  console.log(`[listing] admin ${admin.discord_id} set ${slug} → ${status}`);

  return new Response(JSON.stringify({ slug, status }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

function json(meta: LeaderboardMeta): Response {
  return new Response(JSON.stringify(meta), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}
