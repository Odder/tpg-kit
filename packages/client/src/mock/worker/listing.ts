// The fake Worker's Games-page directory and its moderation: each answer follows the Worker's
// handler in apps/worker/src/leaderboard/listing.ts. The
// moderation file starts from the mock's own seed, not the Worker's SEED_MODERATION, which
// names five real boards.

import type { AdminListingEntry, DirectoryEntry } from '../../leaderboards';
import { extractBearer, isAdmin, tpgGuildIds, validateBearer, type AuthedUser } from '../discord';
import { json, type MockRequest, readJson, text } from '../http';
import type { StoredBoard, StoredModeration } from '../state';
import { boardScope, invalidJson, isValidSlug, unauthorized, type WorkerEnv } from './env';

type Meta = StoredBoard['meta'];
type ModerationState = 'approved' | 'featured' | 'hidden';

/** leaderboard/types.ts. */
const LISTING_TOGGLE_INTERVAL_MS = 60_000;
const NO_STORE_JSON = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store, max-age=0' };

/** The decision for the slug's current owner (listing.ts). */
function moderationFor(env: WorkerEnv, slug: string, ownerId: string): ModerationState | undefined {
  const entry = env.state.moderation.get(slug);
  if (!entry) return undefined;
  if (typeof entry === 'string') return entry;
  if (entry.discord_id && entry.discord_id !== ownerId) return undefined;
  return entry.state;
}

/** Move a slug's decision (rename) or drop it (unpublish) (listing.ts). */
export function transferModeration(env: WorkerEnv, slug: string, newSlug: string | null): void {
  const state = env.state.moderation.get(slug);
  if (!state) return;
  env.state.moderation.delete(slug);
  if (newSlug) env.state.moderation.set(newSlug, state);
}

/** Every board meta, as R2 lists `leaderboards/<slug>.meta.json` (lexicographic). */
function scanMetas(env: WorkerEnv): Meta[] {
  return [...env.state.boards.entries()]
    .sort(([a], [b]) => (`leaderboards/${a}.meta.json` < `leaderboards/${b}.meta.json` ? -1 : 1))
    .map(([, b]) => structuredClone(b.meta));
}

/** The card (listing.ts). */
function directoryEntry(env: WorkerEnv, meta: Meta, featured: boolean): DirectoryEntry {
  const scope = boardScope(env, meta);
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

/** Listed, public, approved or featured, and in a server (listing.ts). */
function directoryState(env: WorkerEnv, meta: Meta): 'approved' | 'featured' | null {
  if (!meta.listed || (meta.visibility ?? 'public') !== 'public') return null;
  if (boardScope(env, meta).kind !== 'server') return null;
  const state = moderationFor(env, meta.slug, meta.discord_id);
  return state === 'approved' || state === 'featured' ? state : null;
}

/** listing.ts. */
export function onGamesPage(env: WorkerEnv, meta: Meta): boolean {
  return directoryState(env, meta) !== null;
}

/** POST /leaderboards/:slug/listing (listing.ts). The webhook ping isn't sent. */
export function setListing(env: WorkerEnv, slug: string, request: MockRequest): Response {
  if (!isValidSlug(slug)) return text(400, 'Invalid slug');
  const auth = validateBearer(env.state, extractBearer(request.headers));
  if (!auth) return unauthorized();
  let body: { listed?: unknown };
  try {
    body = readJson(request) as { listed?: unknown };
  } catch {
    return invalidJson();
  }
  if (typeof body?.listed !== 'boolean') return text(400, 'Missing "listed"');
  const board = env.state.boards.get(slug);
  if (!board) return text(404, 'Not found');
  const meta = structuredClone(board.meta);
  if (meta.discord_id !== auth.discord_id) return text(403, 'Not your leaderboard');
  if (body.listed && (meta.visibility ?? 'public') !== 'public') return text(400, 'Only public boards can be listed on the Games page');
  if (body.listed && boardScope(env, meta).kind !== 'server') {
    return text(400, 'Publish this board to a Discord server first: the Games page is grouped by server');
  }
  if (!!meta.listed === body.listed) return json(200, meta);
  const now = env.clock.now();
  const sinceToggle = now - (meta.listing_toggled_ms ?? 0);
  if (sinceToggle >= 0 && sinceToggle < LISTING_TOGGLE_INTERVAL_MS) {
    const retryAfterSec = Math.max(1, Math.ceil((LISTING_TOGGLE_INTERVAL_MS - sinceToggle) / 1000));
    return text(429, 'Changing the listing too fast — wait a moment', { 'Retry-After': String(retryAfterSec) });
  }
  const updated: Meta = { ...meta, listing_toggled_ms: now };
  if (body.listed) updated.listed = true;
  else delete updated.listed;
  env.state.boards.set(slug, { ...board, meta: updated });
  return json(200, updated);
}

/** GET /games-directory (listing.ts). */
export function gamesDirectory(env: WorkerEnv, request: MockRequest): Response {
  const token = extractBearer(request.headers);
  const user = validateBearer(env.state, token);
  const guilds = token && user ? tpgGuildIds(env.state, token) : 'no-scope';
  if (guilds === 'unavailable') return text(503, "Couldn't check your Discord servers just now", { 'Retry-After': '5' });
  if (guilds === 'no-scope' || guilds.size === 0) return new Response('[]', { status: 200, headers: NO_STORE_JSON });
  const out = scanMetas(env)
    .filter((m) => {
      const scope = boardScope(env, m);
      return scope.kind === 'server' && guilds.has(scope.server.id);
    })
    .map((m) => ({ m, state: directoryState(env, m) }))
    .filter(({ state }) => state !== null)
    .map(({ m, state }) => directoryEntry(env, m, state === 'featured'));
  out.sort((a, b) => Number(!!b.featured) - Number(!!a.featured) || b.last_updated_ms - a.last_updated_ms);
  return new Response(JSON.stringify(out), { status: 200, headers: NO_STORE_JSON });
}

/**
 * The caller as an admin, or the refusal (listing.ts). A token another app was issued is no
 * sign-in (validateBearer, D74), so it's the 401 here.
 */
function requireAdmin(env: WorkerEnv, request: MockRequest): AuthedUser | Response {
  const auth = validateBearer(env.state, extractBearer(request.headers));
  if (!auth) return unauthorized();
  if (!isAdmin(env.state, auth.discord_id)) return text(403, 'Forbidden');
  return auth;
}

/** GET /admin/listing (listing.ts): pending first, then freshest. */
export function adminListing(env: WorkerEnv, request: MockRequest): Response {
  const admin = requireAdmin(env, request);
  if (admin instanceof Response) return admin;
  const out: AdminListingEntry[] = scanMetas(env)
    .filter((m) => m.listed || env.state.moderation.get(m.slug))
    .map((m) => {
      const state = moderationFor(env, m.slug, m.discord_id);
      return {
        ...directoryEntry(env, m, state === 'featured'),
        display_name: m.display_name,
        visibility: m.visibility ?? 'public',
        listed: !!m.listed,
        moderation: state ?? 'pending',
      };
    });
  out.sort((a, b) => Number(b.moderation === 'pending') - Number(a.moderation === 'pending') || b.last_updated_ms - a.last_updated_ms);
  return new Response(JSON.stringify(out), { status: 200, headers: NO_STORE_JSON });
}

const ACTIONS = ['approve', 'feature', 'hide', 'clear'] as const;

/** POST /admin/listing/:slug (listing.ts). */
export function moderateListing(env: WorkerEnv, slug: string, request: MockRequest): Response {
  if (!isValidSlug(slug)) return text(400, 'Invalid slug');
  const admin = requireAdmin(env, request);
  if (admin instanceof Response) return admin;
  let body: { action?: unknown };
  try {
    body = readJson(request) as { action?: unknown };
  } catch {
    return invalidJson();
  }
  const action = body?.action as (typeof ACTIONS)[number];
  if (!ACTIONS.includes(action)) return text(400, `Invalid action — one of ${ACTIONS.join(', ')}`);
  const board = env.state.boards.get(slug);
  if (!board && action !== 'clear') return text(404, 'No board at that slug');
  const meta = board ? structuredClone(board.meta) : null;
  if (action === 'clear') env.state.moderation.delete(slug);
  else {
    const state: ModerationState = action === 'approve' ? 'approved' : action === 'feature' ? 'featured' : 'hidden';
    const entry: StoredModeration = meta ? { state, discord_id: meta.discord_id } : state;
    env.state.moderation.set(slug, entry);
  }
  if ((action === 'approve' || action === 'feature') && meta && !meta.listed && board) {
    env.state.boards.set(slug, { ...board, meta: { ...meta, listed: true } });
  }
  const applied = meta ? moderationFor(env, slug, meta.discord_id) : undefined;
  return json(200, { slug, moderation: applied ?? 'pending' });
}

/** POST /admin/leaderboards/:slug/status (listing.ts). */
export function adminSetStatus(env: WorkerEnv, slug: string, request: MockRequest): Response {
  if (!isValidSlug(slug)) return text(400, 'Invalid slug');
  const admin = requireAdmin(env, request);
  if (admin instanceof Response) return admin;
  let body: { status?: unknown };
  try {
    body = readJson(request) as { status?: unknown };
  } catch {
    return invalidJson();
  }
  const status = body?.status;
  if (status !== 'final' && status !== 'live') return text(400, 'Invalid status — one of final, live');
  const board = env.state.boards.get(slug);
  if (!board) return text(404, 'No board at that slug');
  const updated: Meta = { ...structuredClone(board.meta), status };
  if (status === 'final') updated.admin_final = true;
  else delete updated.admin_final;
  let snapshot = board.snapshot;
  try {
    const parsed = JSON.parse(board.snapshot) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) snapshot = JSON.stringify({ ...parsed, status });
  } catch {
    return text(409, 'Conflict — stored board is unreadable');
  }
  env.state.boards.set(slug, { ...board, meta: updated, snapshot });
  return json(200, { slug, status });
}
