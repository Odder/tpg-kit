// The fake Worker's published boards: each answer follows the Worker's handler in
// apps/worker/src/leaderboard/{get, publish, delete, rename, live, live-config, live-bot}.ts, cited
// by file. The live round is read from the fake TPG bot with the board's key, through the mock's
// network, as live-bot.ts reads the real one.

import { type LiveFeed, type LivePost, type LiveRound, type LiveTarget, livePlayerId } from '@tpg-kit/board';
import type { Visibility } from '../../types';
import { type AuthedUser, extractBearer, isServiceKey, tpgGuildIds, validateBearer } from '../discord';
import { byteLength, json, type MockRequest, readJson, text } from '../http';
import { resolveServer, serverById } from '../servers';
import type { StoredBoard } from '../state';
import {
  boardScope,
  canAccessCsv,
  checkScope,
  denied,
  invalidJson,
  isPublic,
  isValidSlug,
  notFound,
  resolveDisplayName,
  unauthorized,
  validatePermissions,
  type WorkerEnv,
} from './env';
import { onGamesPage, transferModeration } from './listing';

const NO_STORE = 'no-store, max-age=0';

/** leaderboard/types.ts. */
const MAX_SNAPSHOT_BYTES = 2 * 1_048_576;
const MAX_KML_BYTES = 4 * 1_048_576;
const MAX_TITLE_LENGTH = 120;
const MIN_PUBLISH_INTERVAL_MS = 3_000;

type Meta = StoredBoard['meta'];

const metaOf = (env: WorkerEnv, slug: string): Meta | null => {
  const board = env.state.boards.get(slug);
  return board ? structuredClone(board.meta) : null;
};

/** The board's meta if the caller may see it, else the answer (get.ts). */
export function loadAndAuthorize(env: WorkerEnv, slug: string, request: MockRequest): { meta: Meta; requester: AuthedUser | null } | Response {
  const meta = metaOf(env, slug);
  if (!meta) return notFound();
  const shape = { visibility: meta.visibility, discord_id: meta.discord_id, allowed_users: meta.allowed_users };
  let requester: AuthedUser | null = null;
  if (!isPublic(shape)) {
    requester = validateBearer(env.state, extractBearer(request.headers));
    if (!canAccessCsv(shape, requester?.discord_id ?? null)) return notFound();
  }
  const refused = checkScope(env, request, boardScope(env, meta), meta.discord_id, requester);
  return refused ?? { meta, requester };
}

/** GET /leaderboards/:slug (get.ts). */
export function getBoard(env: WorkerEnv, slug: string, request: MockRequest): Response {
  if (!isValidSlug(slug)) return notFound();
  const authorized = loadAndAuthorize(env, slug, request);
  if (authorized instanceof Response) return authorized;
  const board = env.state.boards.get(slug);
  if (!board) return notFound();
  return new Response(board.snapshot, { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': NO_STORE } });
}

/**
 * GET /leaderboards/:slug.kml (get.ts). The mock has no service keys (no SERVICE_KEY_*
 * secrets), so a `tpgsk_` key is always an unknown one.
 */
export function getBoardKml(env: WorkerEnv, slug: string, request: MockRequest): Response {
  if (!isValidSlug(slug)) return notFound();
  if (isServiceKey(extractBearer(request.headers))) return text(401, 'Unknown or revoked service key'); // get.ts
  const authorized = loadAndAuthorize(env, slug, request);
  if (authorized instanceof Response) return authorized;
  const board = env.state.boards.get(slug);
  if (!board?.kml) return notFound();
  return new Response(board.kml, {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.google-earth.kml+xml; charset=utf-8',
      'Content-Disposition': `attachment; filename="${slug}.kml"`,
      'Cache-Control': NO_STORE,
    },
  });
}

/** GET /leaderboards/:slug/meta (get.ts): the owner gets it all and `on_games`, others less. */
export function getBoardMeta(env: WorkerEnv, slug: string, request: MockRequest): Response {
  if (!isValidSlug(slug)) return notFound();
  const authorized = loadAndAuthorize(env, slug, request);
  if (authorized instanceof Response) return authorized;
  let requester = authorized.requester;
  const bearer = extractBearer(request.headers);
  if (!requester && bearer) requester = validateBearer(env.state, bearer);
  const isOwner = !!requester && requester.discord_id === authorized.meta.discord_id;
  const { allowed_users: _al, discord_id: _own, listing_toggled_ms: _rl, ...publicMeta } = authorized.meta;
  const body = isOwner ? { ...authorized.meta, on_games: onGamesPage(env, authorized.meta) } : publicMeta;
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': NO_STORE } });
}

const clampInt = (value: unknown, min: number, max: number): number => {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : 0;
  return Math.max(min, Math.min(max, n));
};

/** The canonical label to store for a requested server ('' for none), or the refusal (publish.ts). */
function publishServer(env: WorkerEnv, raw: unknown, token: string): string | Response {
  const requested = typeof raw === 'string' ? raw.trim() : '';
  if (!requested) return '';
  const server = resolveServer(env.state.servers, requested);
  if (!server) return text(400, `Unknown Discord server "${requested.slice(0, 40)}"`);
  const guilds = tpgGuildIds(env.state, token);
  if (guilds === 'unavailable') {
    return text(503, "Couldn't check your Discord servers just now — try again in a moment", { 'Retry-After': '5' });
  }
  if (guilds === 'no-scope') return text(403, 'Reconnect Discord so I can check which servers you are in');
  if (!guilds.has(server.id)) return text(403, `You're not in ${server.label}, so you can't publish a board to it`);
  return server.label;
}

/** PUT /leaderboards/:slug (publish.ts). */
export function publishBoard(env: WorkerEnv, slug: string, request: MockRequest): Response {
  if (!isValidSlug(slug)) return text(400, 'Invalid slug — use 2–49 lowercase letters, digits or hyphens');
  const auth = validateBearer(env.state, extractBearer(request.headers));
  if (!auth) return unauthorized();

  const existing = metaOf(env, slug);
  if (existing) {
    if (existing.discord_id !== auth.discord_id) return text(409, 'That leaderboard URL is already taken');
    const elapsed = env.clock.now() - existing.last_updated_ms;
    if (elapsed >= 0 && elapsed < MIN_PUBLISH_INTERVAL_MS) {
      const retryAfterSec = Math.max(1, Math.ceil((MIN_PUBLISH_INTERVAL_MS - elapsed) / 1000));
      return text(429, 'Publishing too fast — slow down', { 'Retry-After': String(retryAfterSec) });
    }
  }

  let payload: Record<string, unknown>;
  try {
    payload = readJson(request) as Record<string, unknown>;
  } catch {
    return invalidJson();
  }
  const title = typeof payload?.title === 'string' ? payload.title.trim() : '';
  if (!title) return text(400, 'Missing "title"');
  if (title.length > MAX_TITLE_LENGTH) return text(400, `Title exceeds ${MAX_TITLE_LENGTH} characters`);
  if (payload?.snapshot === undefined || payload?.snapshot === null) return text(400, 'Missing "snapshot"');

  const adminFinal = !!existing?.admin_final;
  if (adminFinal && typeof payload.snapshot === 'object' && !Array.isArray(payload.snapshot)) {
    (payload.snapshot as { status?: string }).status = 'final';
  }
  const snapshotJson = JSON.stringify(payload.snapshot);
  const bytes = byteLength(snapshotJson);
  if (bytes > MAX_SNAPSHOT_BYTES) return text(413, `Snapshot is ${bytes} bytes; limit is ${MAX_SNAPSHOT_BYTES}`);
  const kml = typeof payload.kml === 'string' ? payload.kml : null;
  if (kml !== null) {
    const kmlBytes = byteLength(kml);
    if (kmlBytes > MAX_KML_BYTES) return text(413, `KML is ${kmlBytes} bytes; limit is ${MAX_KML_BYTES}`);
  }
  const permissions = validatePermissions(payload);
  if (!permissions.ok) return text(400, permissions.error);
  const visibility: Visibility = permissions.data.visibility ?? 'public';
  const allowedUsers = visibility === 'list' ? permissions.data.allowed_users : undefined;
  const status: 'live' | 'final' = adminFinal || payload.status === 'final' ? 'final' : 'live';
  const display = resolveDisplayName(auth);
  const now = env.clock.now();

  const server = publishServer(env, payload.server, extractBearer(request.headers)!);
  if (server instanceof Response) return server;

  const accent = typeof payload.accent === 'string' && /^#[0-9a-f]{6}$/.test(payload.accent) ? payload.accent : '';
  const formatLabel = typeof payload.format_label === 'string' ? payload.format_label.trim().slice(0, 60) : '';
  const season = typeof payload.season === 'number' && Number.isFinite(payload.season) ? clampInt(payload.season, 0, 10_000) : null;

  const meta: Meta = {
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
    ...(existing?.listed && visibility === 'public' ? { listed: true } : {}),
    ...(existing?.listing_toggled_ms ? { listing_toggled_ms: existing.listing_toggled_ms } : {}),
    ...(adminFinal ? { admin_final: true } : {}),
    ...(server ? { server } : {}),
    ...(accent ? { accent } : {}),
    ...(formatLabel ? { format_label: formatLabel } : {}),
    ...(season != null ? { season } : {}),
  };
  const live = env.state.boards.get(slug)?.live ?? null;
  env.state.boards.set(slug, { meta, snapshot: snapshotJson, kml, live });
  return json(200, meta);
}

/** DELETE /leaderboards/:slug (leaderboard/delete.ts): an absent board is a 204. */
export function deleteBoard(env: WorkerEnv, slug: string, request: MockRequest): Response {
  if (!isValidSlug(slug)) return text(400, 'Invalid slug');
  const auth = validateBearer(env.state, extractBearer(request.headers));
  if (!auth) return unauthorized();
  const meta = metaOf(env, slug);
  if (!meta) return new Response(null, { status: 204 });
  if (meta.discord_id !== auth.discord_id) return text(403, 'Not your leaderboard');
  env.state.boards.delete(slug);
  transferModeration(env, slug, null);
  return new Response(null, { status: 204 });
}

/** POST /leaderboards/:slug/rename (leaderboard/rename.ts). */
export function renameBoard(env: WorkerEnv, slug: string, request: MockRequest): Response {
  if (!isValidSlug(slug)) return text(400, 'Invalid slug');
  const auth = validateBearer(env.state, extractBearer(request.headers));
  if (!auth) return unauthorized();
  let body: { new_slug?: unknown };
  try {
    body = readJson(request) as { new_slug?: unknown };
  } catch {
    return invalidJson();
  }
  const newSlug = typeof body?.new_slug === 'string' ? body.new_slug.toLowerCase() : '';
  if (!isValidSlug(newSlug)) return text(400, 'Invalid new slug — use 2–49 lowercase letters, digits or hyphens');
  const board = env.state.boards.get(slug);
  if (!board) return text(404, 'Not found');
  const meta = structuredClone(board.meta);
  if (meta.discord_id !== auth.discord_id) return text(403, 'Not your leaderboard');
  if (newSlug === slug) return json(200, meta);
  if (env.state.boards.has(newSlug)) return text(409, 'That leaderboard URL is already taken');
  const moved: Meta = { ...meta, slug: newSlug };
  env.state.boards.set(newSlug, { ...board, meta: moved });
  env.state.boards.delete(slug);
  transferModeration(env, slug, newSlug);
  return json(200, moved);
}

// ─── The live round (leaderboard/live.ts, live-config.ts, live-bot.ts) ───

/** live-config.ts. */
const BOT_ID_RE = /^[0-9A-Za-z_-]{1,64}$/;
const BOT_KEY_RE = /^tpgb_[0-9A-Za-z_-]{1,95}$/;
const isSalt = (value: unknown): value is string => {
  if (typeof value !== 'string' || !/^[0-9A-Za-z_-]+$/.test(value) || value.length % 4 === 1) return false;
  const bytes = Math.floor((value.length * 3) / 4);
  return bytes >= 16 && bytes <= 64;
};

/** A setup with exactly the fields it should have, or what's wrong with it (live-config.ts). */
function parseLiveSetup(env: WorkerEnv, body: unknown): { ok: true; setup: NonNullable<StoredBoard['live']> } | { ok: false; error: string } {
  const raw = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  const { guildId, gameId, seasonId, key, salt } = raw;
  if (typeof guildId !== 'string' || !serverById(env.state.servers, guildId)) return { ok: false, error: "I don't know that Discord server." };
  if (typeof gameId !== 'string' || !BOT_ID_RE.test(gameId)) return { ok: false, error: "That doesn't look like a game id from the TPG bot." };
  if (typeof seasonId !== 'string' || !BOT_ID_RE.test(seasonId)) return { ok: false, error: "That doesn't look like a season id from the TPG bot." };
  if (typeof key !== 'string' || !BOT_KEY_RE.test(key)) return { ok: false, error: "That doesn't look like a TPG bot key. They start with tpgb_." };
  if (!isSalt(salt)) return { ok: false, error: "The board's salt has to be base64url, 16 to 64 bytes." };
  return { ok: true, setup: { guildId, gameId, seasonId, key, salt } };
}

/** The board if the caller owns it, null if there's none, else the refusal (live.ts). */
function ownedBoard(env: WorkerEnv, slug: string, request: MockRequest): Meta | null | Response {
  const auth = validateBearer(env.state, extractBearer(request.headers));
  if (!auth) return unauthorized();
  const meta = metaOf(env, slug);
  if (!meta) return null;
  return meta.discord_id === auth.discord_id ? meta : text(403, 'Not your leaderboard');
}

/** live.ts. */
function scopeProblem(env: WorkerEnv, meta: Meta, setup: { guildId: string }): string | null {
  const scope = boardScope(env, meta);
  if (scope.kind !== 'server') {
    return "This board isn't published to a Discord server I know, so I can't show it a live round. Publish it to the game's server first.";
  }
  if (scope.server.id === setup.guildId) return null;
  const game = serverById(env.state.servers, setup.guildId)?.label ?? 'another server';
  return `This board is published to ${scope.server.label} but that game runs in ${game}. They have to be the same server.`;
}

/** PUT /leaderboards/:slug/live (live.ts). */
export function putLive(env: WorkerEnv, slug: string, request: MockRequest): Response {
  if (!isValidSlug(slug)) return text(400, 'Invalid slug');
  const owned = ownedBoard(env, slug, request);
  if (owned instanceof Response) return owned;
  if (!owned) return notFound();
  if (!env.liveKeys) return text(503, "I can't keep a bot key safe right now, so live rounds are off.");
  let body: unknown;
  try {
    body = readJson(request);
  } catch {
    return invalidJson();
  }
  const parsed = parseLiveSetup(env, body);
  if (!parsed.ok) return text(400, parsed.error);
  const mismatch = scopeProblem(env, owned, parsed.setup);
  if (mismatch) return text(400, mismatch);
  const board = env.state.boards.get(slug)!;
  env.state.boards.set(slug, { ...board, live: parsed.setup });
  return new Response(null, { status: 204 });
}

/** DELETE /leaderboards/:slug/live (live.ts): 204, there or not. */
export function deleteLive(env: WorkerEnv, slug: string, request: MockRequest): Response {
  if (!isValidSlug(slug)) return text(400, 'Invalid slug');
  const owned = ownedBoard(env, slug, request);
  if (owned instanceof Response) return owned;
  const board = env.state.boards.get(slug);
  if (owned && board) env.state.boards.set(slug, { ...board, live: null });
  return new Response(null, { status: 204 });
}

/** GET /leaderboards/:slug/live (live.ts), always no-store. */
export async function getLive(env: WorkerEnv, slug: string, request: MockRequest): Promise<Response> {
  const response = await readLive(env, slug, request);
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', NO_STORE);
  return new Response(response.body, { status: response.status, headers });
}

async function readLive(env: WorkerEnv, slug: string, request: MockRequest): Promise<Response> {
  if (!isValidSlug(slug)) return notFound();
  const authorized = loadAndAuthorize(env, slug, request);
  if (authorized instanceof Response) return authorized;
  const config = env.state.boards.get(slug)?.live;
  if (!config) return notFound();
  const scope = boardScope(env, authorized.meta);
  if (scope.kind !== 'server' || scope.server.id !== config.guildId) return denied('not_member');
  const token = extractBearer(request.headers);
  if (!token || !validateBearer(env.state, token)) return denied('sign_in');
  const guilds = tpgGuildIds(env.state, token);
  if (guilds === 'no-scope') return denied('reconnect');
  if (guilds === 'unavailable') return denied('unavailable');
  if (!guilds.has(config.guildId)) return denied('not_member');
  return json(200, await readLiveFeed(env, config));
}

/**
 * The feed (live-cache.ts, without its cache): the bot read now, with the board's key. A key
 * the bot refuses (401/403) is `paused: 'key'` with nothing kept; any other failure is
 * `paused: 'bot'`. The Worker keeps a copy for 45 s and its last good one for 10 minutes while the
 * bot is down; the mock asks every time, so it has no last good copy to show.
 */
async function readLiveFeed(env: WorkerEnv, config: NonNullable<StoredBoard['live']>): Promise<LiveFeed> {
  if (!env.liveKeys) return { asOf: env.clock.now(), round: null, paused: 'bot' };
  try {
    // The event feed first, whose cursor a cache would keep (live-cache.ts). With no cached
    // copy to keep, the round is read whatever it says, as the Worker does on a cold cache.
    await changesSince(env, config, null);
    const round = await readLiveRound(env, config);
    return { asOf: env.clock.now(), round };
  } catch (error) {
    return { asOf: env.clock.now(), round: null, paused: error instanceof BotFailure ? error.paused : 'bot' };
  }
}

class BotFailure extends Error {
  constructor(readonly paused: 'key' | 'bot') {
    super('The TPG bot could not be read');
  }
}

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const textOf = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);
const shownName = (value: unknown): string | null => {
  const name = textOf(value);
  return name && !/^\d{15,}$/.test(name.trim()) ? name : null;
};

/** One GET under the guild (live-bot.ts). */
async function read(env: WorkerEnv, config: NonNullable<StoredBoard['live']>, path: string): Promise<unknown> {
  let res: Response;
  try {
    res = await env.botRead(`/v1/guilds/${config.guildId}${path}`, config.key);
  } catch {
    throw new BotFailure('bot');
  }
  if (res.ok) {
    try {
      return await res.json();
    } catch {
      throw new BotFailure('bot');
    }
  }
  if (res.status === 401 || res.status === 403) throw new BotFailure('key');
  throw new BotFailure('bot');
}

/** Whether anything happened in the game after `after`, and the cursor that reaches the newest event (live-bot.ts). */
async function changesSince(
  env: WorkerEnv,
  config: NonNullable<StoredBoard['live']>,
  after: string | null,
): Promise<{ cursor: string | null; changed: boolean }> {
  const part = encodeURIComponent;
  let cursor = after;
  let changed = false;
  for (let page = 0; page < 10; page++) {
    const answer = await read(env, config, `/games/${part(config.gameId)}/events?limit=100${cursor ? `&after=${part(cursor)}` : ''}`);
    if (!isObject(answer) || !Array.isArray(answer.events)) throw new BotFailure('bot');
    if (answer.events.length === 0) break;
    changed = true;
    const next = textOf(answer.cursor);
    if (!next) throw new BotFailure('bot');
    cursor = next;
    if (answer.events.length < 100) break;
  }
  return { cursor, changed };
}

/** The round in play (live-bot.ts). */
async function readLiveRound(env: WorkerEnv, config: NonNullable<StoredBoard['live']>): Promise<LiveRound | null> {
  const part = encodeURIComponent;
  const season = await read(env, config, `/seasons/${part(config.seasonId)}`);
  if (!isObject(season) || !Array.isArray(season.rounds)) throw new BotFailure('bot');
  let best: { id: string; ordinal: number } | null = null;
  for (const r of season.rounds) {
    if (!isObject(r)) continue;
    const id = textOf(r.id);
    const status = textOf(r.status);
    if (!id || !status || status === 'scheduled' || typeof r.ordinal !== 'number') continue;
    if (!best || r.ordinal > best.ordinal) best = { id, ordinal: r.ordinal };
  }
  if (!best) return null;
  const round = await read(env, config, `/rounds/${part(best.id)}`);
  if (!isObject(round)) throw new BotFailure('bot');
  if (round.status !== 'open' && round.status !== 'closed') return null;
  const submissions: unknown[] = [];
  let cursor: string | null = null;
  for (let page = 0; ; page++) {
    if (page >= 20) throw new BotFailure('bot'); // live-bot.ts
    const answer = await read(env, config, `/rounds/${part(best.id)}/submissions${cursor ? `?cursor=${part(cursor)}` : ''}`);
    if (!isObject(answer) || !Array.isArray(answer.submissions)) throw new BotFailure('bot');
    submissions.push(...answer.submissions);
    cursor = textOf(answer.nextCursor);
    if (!cursor) break;
  }
  return {
    id: best.id,
    title: textOf(round.title) ?? '',
    status: round.status,
    closesAt: textOf(round.closes_at),
    targets: toLiveTargets(round.targets),
    posts: await toLivePosts(submissions, config.salt),
  };
}

const latLon = (value: unknown): { lat: number; lon: number } | null => {
  if (!isObject(value)) return null;
  const { lat, lon } = value;
  if (typeof lat !== 'number' || typeof lon !== 'number') return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon };
};

/** Public points (a circle keeps its radius) and lines (live-bot.ts). */
function toLiveTargets(targets: unknown): LiveTarget[] {
  if (!Array.isArray(targets)) return [];
  const out: LiveTarget[] = [];
  for (const target of targets) {
    if (!isObject(target) || target.visibility !== 'public' || !isObject(target.geometry)) continue;
    const { geometry } = target;
    if (geometry.type === 'point') {
      const at = latLon(geometry.at);
      if (!at) continue;
      const ext =
        isObject(target.ext) && target.ext.shape === 'circle' && typeof target.ext.radiusKm === 'number' && target.ext.radiusKm > 0
          ? { shape: 'circle' as const, radiusKm: target.ext.radiusKm }
          : null;
      out.push(ext ? { type: 'point', at, ext } : { type: 'point', at });
    } else if (geometry.type === 'line' && Array.isArray(geometry.path)) {
      const path = geometry.path.map(latLon);
      if (path.length >= 2 && path.every((p): p is { lat: number; lon: number } => p !== null)) out.push({ type: 'line', path });
    }
  }
  return out;
}

/** One post per coordinate of a `seen` or `verified` submission (live-bot.ts). */
async function toLivePosts(submissions: readonly unknown[], salt: string): Promise<LivePost[]> {
  const personOf = (value: unknown) => {
    if (!isObject(value)) return null;
    const discordUserId = textOf(value.discordUserId);
    if (!discordUserId) return null;
    return { discordUserId, name: shownName(value.nick) ?? shownName(value.globalName) ?? shownName(value.username) };
  };
  const posts: LivePost[] = [];
  for (const submission of submissions) {
    if (!isObject(submission) || (submission.status !== 'seen' && submission.status !== 'verified')) continue;
    const at = textOf(submission.postedAt);
    if (!at || Number.isNaN(Date.parse(at)) || !Array.isArray(submission.entries)) continue;
    for (const entry of submission.entries) {
      if (!isObject(entry) || !isObject(entry.effective)) continue;
      const id = textOf(entry.id);
      const place = latLon({ lat: entry.effective.lat, lon: entry.effective.lon });
      if (!id || !place) continue;
      const observed = textOf(entry.observedName);
      const assigned = entry.effective.player;
      const person = assigned !== null && assigned !== undefined ? personOf(assigned) : observed ? null : personOf(submission.author);
      if (!person && !observed) continue;
      posts.push({
        id,
        player: person ? await livePlayerId(person.discordUserId, salt) : null,
        name: (person?.name ?? shownName(observed) ?? 'A player').slice(0, 100),
        lat: place.lat,
        lon: place.lon,
        at,
        verified: submission.status === 'verified',
        late: submission.timing === 'late',
      });
    }
  }
  return posts;
}
