// The fake Worker's community CSV routes, /me, /aliases and /auth/refresh: each answer (status,
// body, headers) follows the Worker's handler in apps/worker/src/routes/{list, get, upload,
// patch-meta, delete, me, aliases, auth-refresh}.ts, cited by file. The canonical CSV comes
// from @tpg-kit/import's buildCanonicalCsv, whose code is the Worker's lib/canonicalize.ts (the two
// differ only in their comments).

import { buildCanonicalCsv, CanonicalCsvError } from '@tpg-kit/import';
import type { CommunityCsvMeta, Visibility } from '../../types';
import { extractBearer, knownGuildIds, refreshGrant, tpgGuildIds, validateBearer } from '../discord';
import { byteLength, json, type MockRequest, readJson, text } from '../http';
import { serverById } from '../servers';
import {
  canAccessCsv,
  DISCORD_ID_RE,
  invalidJson,
  isPublic,
  notFound,
  resolveDisplayName,
  stripPrivateFields,
  unauthorized,
  validatePermissions,
  type WorkerEnv,
} from './env';

const NO_STORE = 'no-store, max-age=0';
/** lib/limits.ts. */
const MAX_BYTES = 1_048_576;
const MAX_ROWS = 20_000;
const MIN_UPLOAD_INTERVAL_MS = 5_000;

/** The CSVs as R2 lists them: by key, `csvs/<id>.meta.json`, in lexicographic order. */
function metasInKeyOrder(env: WorkerEnv): CommunityCsvMeta[] {
  return [...env.state.csvs.entries()].sort(([a], [b]) => (`csvs/${a}.meta.json` < `csvs/${b}.meta.json` ? -1 : 1)).map(([, v]) => structuredClone(v.meta));
}

/** GET /csvs (routes/list.ts). */
export function listCsvs(env: WorkerEnv, request: MockRequest): Response {
  const bearer = extractBearer(request.headers);
  const auth = bearer ? validateBearer(env.state, bearer) : null;
  const requesterId = auth?.discord_id ?? null;
  const visible = metasInKeyOrder(env).filter((meta) => canAccessCsv(meta, requesterId));
  const needGuilds = visible.some((m) => m.server && m.discord_id !== requesterId);
  const guildIds = needGuilds && auth ? knownGuildIds(env.state, bearer) : null;
  const stripped = visible.map((m) => stripPrivateFields(m, requesterId, guildIds));
  stripped.sort((a, b) => b.last_updated_ms - a.last_updated_ms);
  return new Response(JSON.stringify(stripped), {
    status: 200,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': NO_STORE },
  });
}

/** routes/get.ts. */
const isValidId = (id: string) => /^[A-Za-z0-9._-]{1,64}$/.test(id);

/** The meta, if the requester may see it (routes/get.ts). Public skips the token. */
function loadAndAuthorize(env: WorkerEnv, id: string, request: MockRequest): { meta: CommunityCsvMeta; requesterId: string | null } | null {
  const stored = env.state.csvs.get(id);
  if (!stored) return null;
  const meta = structuredClone(stored.meta);
  if (isPublic(meta)) return { meta, requesterId: null };
  const auth = validateBearer(env.state, extractBearer(request.headers));
  const requesterId = auth?.discord_id ?? null;
  if (!canAccessCsv(meta, requesterId)) return null;
  return { meta, requesterId };
}

/** GET /csvs/:id (routes/get.ts). */
export function getCsv(env: WorkerEnv, id: string, request: MockRequest): Response {
  if (!isValidId(id)) return notFound();
  const authorized = loadAndAuthorize(env, id, request);
  if (!authorized) return notFound();
  const stored = env.state.csvs.get(id);
  if (!stored) return notFound();
  return new Response(stored.csv, {
    status: 200,
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': NO_STORE },
  });
}

/** GET /csvs/:id/meta (routes/get.ts). */
export function getMeta(env: WorkerEnv, id: string, request: MockRequest): Response {
  if (!isValidId(id)) return notFound();
  const authorized = loadAndAuthorize(env, id, request);
  if (!authorized) return notFound();
  const bearer = extractBearer(request.headers);
  let requesterId = authorized.requesterId;
  let guildIds: ReadonlySet<string> | null = null;
  if (authorized.meta.server && bearer) {
    requesterId ??= validateBearer(env.state, bearer)?.discord_id ?? null;
    if (requesterId && requesterId !== authorized.meta.discord_id) guildIds = knownGuildIds(env.state, bearer);
  }
  return new Response(JSON.stringify(stripPrivateFields(authorized.meta, requesterId, guildIds)), {
    status: 200,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': NO_STORE },
  });
}

/** Dedupe, uppercase and cap a code list (upload.ts). */
function sanitizeCodeList(input: unknown[], maxLen: number): string[] {
  const out = new Set<string>();
  for (const raw of input) {
    if (typeof raw !== 'string') continue;
    const cleaned = raw.trim().toUpperCase().slice(0, 8);
    if (cleaned.length === 0) continue;
    out.add(cleaned);
    if (out.size >= maxLen) break;
  }
  return [...out].sort();
}

/** PUT /csvs/me (routes/upload.ts). */
export function uploadCsv(env: WorkerEnv, request: MockRequest): Response {
  const auth = validateBearer(env.state, extractBearer(request.headers));
  if (!auth) return unauthorized();

  const prevMeta = env.state.csvs.get(auth.discord_id)?.meta ?? null;
  if (prevMeta) {
    const elapsed = env.clock.now() - prevMeta.last_updated_ms;
    if (elapsed >= 0 && elapsed < MIN_UPLOAD_INTERVAL_MS) {
      const retryAfterSec = Math.max(1, Math.ceil((MIN_UPLOAD_INTERVAL_MS - elapsed) / 1000));
      return text(429, 'Too many uploads — slow down', { 'Retry-After': String(retryAfterSec) }); // upload.ts
    }
  }

  let payload: Record<string, unknown> | null;
  try {
    payload = readJson(request) as Record<string, unknown> | null;
  } catch {
    return invalidJson(); // upload.ts
  }
  if (typeof payload?.csv !== 'string') return text(400, 'Missing "csv" field');
  if (typeof payload?.point_count !== 'number' || payload.point_count < 0) return text(400, 'Invalid "point_count"');
  if (!Array.isArray(payload?.countries) || !Array.isArray(payload?.continents)) return text(400, 'Invalid stats arrays');

  const permissions = validatePermissions(payload);
  if (!permissions.ok) return text(400, permissions.error);
  const explicit = permissions.data.visibility !== undefined;
  const visibility: Visibility = explicit ? permissions.data.visibility! : (prevMeta?.visibility ?? 'public');
  const allowedUsers = visibility !== 'list' ? undefined : explicit ? permissions.data.allowed_users : prevMeta?.allowed_users;

  let canonical: ReturnType<typeof buildCanonicalCsv>;
  try {
    canonical = buildCanonicalCsv(payload.csv);
  } catch (err) {
    if (err instanceof CanonicalCsvError) return text(400, `Invalid CSV: ${err.message}`);
    throw err;
  }
  const canonicalBytes = byteLength(canonical.canonicalCsv);
  if (canonicalBytes > MAX_BYTES) return text(413, `Canonical CSV is ${canonicalBytes} bytes; limit is ${MAX_BYTES}`);
  if (canonical.rowCount > MAX_ROWS) return text(413, `Canonical CSV has ${canonical.rowCount} rows; limit is ${MAX_ROWS}`);

  const countries = sanitizeCodeList(payload.countries as unknown[], 250);
  const continents = sanitizeCodeList(payload.continents as unknown[], 7);
  const display = resolveDisplayName(auth);
  const meta: CommunityCsvMeta = {
    schema_version: 1,
    discord_id: auth.discord_id,
    display_name: display.name,
    display_name_source: display.source,
    username: auth.username,
    point_count: canonical.rowCount,
    countries,
    country_count: countries.length,
    continents,
    continent_count: continents.length,
    last_updated_ms: env.clock.now(),
    visibility,
    ...(allowedUsers !== undefined && { allowed_users: allowedUsers }),
    ...(prevMeta?.server && { server: prevMeta.server }),
  };
  env.state.csvs.set(auth.discord_id, { meta, csv: canonical.canonicalCsv });
  return json(200, meta);
}

/**
 * The patch's `server` (patch-meta.ts): absent, cleared (null or ''), or a guild id. The
 * Worker takes only a Discord snowflake; the mock's guild ids aren't numbers (D18), so it takes one
 * of its own registry's ids too.
 */
function parseServerTag(env: WorkerEnv, raw: unknown): { ok: true; present: boolean; value?: string } | { ok: false; error: string } {
  if (raw === undefined) return { ok: true, present: false };
  if (raw === null || raw === '') return { ok: true, present: true };
  if (typeof raw === 'string' && (DISCORD_ID_RE.test(raw) || serverById(env.state.servers, raw))) return { ok: true, present: true, value: raw };
  return { ok: false, error: 'server must be a Discord guild id (or null to clear)' };
}

/** PATCH /csvs/me (routes/patch-meta.ts). */
export function patchMeta(env: WorkerEnv, request: MockRequest): Response {
  const auth = validateBearer(env.state, extractBearer(request.headers));
  if (!auth) return unauthorized();
  let body: unknown;
  try {
    body = readJson(request);
  } catch {
    return invalidJson(); // patch-meta.ts
  }
  const validation = validatePermissions(body);
  if (!validation.ok) return text(400, validation.error);
  const serverTag = parseServerTag(env, (body as Record<string, unknown>).server);
  if (!serverTag.ok) return text(400, serverTag.error);
  const existing = env.state.csvs.get(auth.discord_id);
  if (!existing) return text(404, 'No CSV published yet');

  const updated: CommunityCsvMeta = { ...structuredClone(existing.meta), ...validation.data, username: auth.username };
  if (updated.visibility !== 'list') delete updated.allowed_users;

  if (serverTag.present && serverTag.value) {
    const server = serverById(env.state.servers, serverTag.value);
    if (!server) return text(400, 'That is not a known TPG Discord server');
    const guilds = tpgGuildIds(env.state, extractBearer(request.headers)!);
    if (guilds === 'unavailable') {
      return text(503, "Couldn't check your Discord servers just now — try again in a moment", { 'Retry-After': '5' });
    }
    if (guilds === 'no-scope') return text(403, 'Reconnect Discord so I can check which servers you are in');
    if (!guilds.has(server.id)) return text(403, `You're not in ${server.label}, so you can't tag your CSV with it`);
  }
  if (serverTag.present) {
    if (serverTag.value) updated.server = serverTag.value;
    else delete updated.server;
  }
  env.state.csvs.set(auth.discord_id, { meta: updated, csv: existing.csv });
  return new Response(JSON.stringify(updated), {
    status: 200,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' },
  });
}

/** DELETE /csvs/me (routes/delete.ts): 204 whether or not there was one. */
export function deleteCsv(env: WorkerEnv, request: MockRequest): Response {
  const auth = validateBearer(env.state, extractBearer(request.headers));
  if (!auth) return unauthorized();
  env.state.csvs.delete(auth.discord_id);
  return new Response(null, { status: 204 });
}

/** GET /me (routes/me.ts). */
export function me(env: WorkerEnv, request: MockRequest): Response {
  const auth = validateBearer(env.state, extractBearer(request.headers));
  if (!auth) return unauthorized();
  return json(200, { discord_id: auth.discord_id, username: auth.username, global_name: auth.global_name, avatar: auth.avatar });
}

/** The djb2 hash the Worker versions the alias map with (routes/aliases.ts). */
function hashOf(players: unknown): string {
  const s = JSON.stringify(players);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

/** GET /aliases (routes/aliases.ts), over the mock's synthetic map. */
export function aliases(env: WorkerEnv, request: MockRequest): Response {
  const auth = validateBearer(env.state, extractBearer(request.headers));
  if (!auth) return unauthorized();
  const players = env.state.aliases
    .filter((p) => p.canonical_name || p.aliases.length > 0)
    .map((p) => ({ canonical_name: p.canonical_name, aliases: [...p.aliases] }));
  return json(200, { version: hashOf(players), players }, { 'Cache-Control': 'private, max-age=3600' });
}

/** routes/auth-refresh.ts. */
const refreshJson = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

/** POST /auth/refresh (routes/auth-refresh.ts), with the fake Discord's token endpoint behind it. */
export function authRefresh(env: WorkerEnv, request: MockRequest): Response {
  if (!env.refreshConfigured) return refreshJson({ error: 'not_configured' }, 503);
  let refreshToken: unknown;
  try {
    refreshToken = (readJson(request) as { refresh_token?: unknown } | null)?.refresh_token;
  } catch {
    return refreshJson({ error: 'invalid_request' }, 400);
  }
  if (typeof refreshToken !== 'string' || !refreshToken || refreshToken.length > 512) {
    return refreshJson({ error: 'invalid_request' }, 400);
  }
  if (env.state.discord.tokens === 'unreachable') return refreshJson({ error: 'upstream_unreachable' }, 502);
  const upstream = refreshGrant(env.state, env.random, refreshToken);
  const headers = new Headers({ 'Content-Type': upstream.headers.get('Content-Type') ?? 'application/json', 'Cache-Control': 'no-store' });
  const retryAfter = upstream.headers.get('Retry-After');
  if (retryAfter) headers.set('Retry-After', retryAfter);
  return new Response(upstream.body, { status: upstream.status, headers });
}
