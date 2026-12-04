// What the fake Worker runs with (its Env, in the mock's terms), and the rules several of its routes
// share: who may see a CSV or a board, the visibility and allow-list check, the display name. Each
// follows the Worker's (apps/worker/src), cited by file.

import type { CommunityCsvMeta, Visibility } from '../../types';
import type { MockClock, MockRandom } from '../clock';
import { type AuthedUser, extractBearer, isAdmin, tpgGuildIds, validateBearer } from '../discord';
import type { MockRequest } from '../http';
import { resolveServer, type MockServer } from '../servers';
import type { MockState } from '../state';

export interface WorkerEnv {
  state: MockState;
  clock: MockClock;
  random: MockRandom;
  /** The site's origin: the CORS allow-list's one production entry, and the Origin a browser sends. */
  origin: string;
  /** DISCORD_CLIENT_SECRET is set, so POST /auth/refresh works. */
  refreshConfigured: boolean;
  /** LIVE_KEY_SECRET is set, so boards can have the live round. */
  liveKeys: boolean;
  /** A GET on the TPG bot with a game key, as leaderboard/live-bot.ts makes it. */
  botRead(path: string, key: string): Promise<Response>;
}

// ─── Visibility (lib/permissions.ts) ───

/** No visibility (an older meta) is public (lib/permissions.ts). */
export function isPublic(meta: Pick<CommunityCsvMeta, 'visibility'>): boolean {
  return meta.visibility === undefined || meta.visibility === 'public';
}

/** lib/permissions.ts. */
export function canAccessCsv(meta: Pick<CommunityCsvMeta, 'visibility' | 'discord_id' | 'allowed_users'>, requesterId: string | null): boolean {
  if (isPublic(meta)) return true;
  if (!requesterId) return false;
  if (requesterId === meta.discord_id) return true;
  if (meta.visibility === 'list' && meta.allowed_users?.includes(requesterId)) return true;
  return false;
}

/** The allow list and a server the requester isn't in come off for anyone but the owner (lib/permissions.ts). */
export function stripPrivateFields(meta: CommunityCsvMeta, requesterId: string | null, guildIds: ReadonlySet<string> | null): CommunityCsvMeta {
  if (requesterId === meta.discord_id) return meta;
  const { allowed_users: _allowed, server, ...rest } = meta;
  return (server && guildIds?.has(server) ? { ...rest, server } : rest) as CommunityCsvMeta;
}

// ─── Visibility and allow-list input (lib/validate-permissions.ts) ───

const VALID_VISIBILITIES: ReadonlySet<string> = new Set(['public', 'private', 'list']);
/** A Discord snowflake (lib/validate-permissions.ts). */
export const DISCORD_ID_RE = /^\d{17,20}$/;
/** lib/limits.ts. */
const MAX_ALLOWED_USERS = 50;

export type PermissionCheck = { ok: true; data: { visibility?: Visibility; allowed_users?: string[] } } | { ok: false; error: string };

/** lib/validate-permissions.ts, its errors word for word. */
export function validatePermissions(input: unknown): PermissionCheck {
  if (typeof input !== 'object' || input === null) return { ok: false, error: 'expected an object' };
  const obj = input as Record<string, unknown>;
  const out: { visibility?: Visibility; allowed_users?: string[] } = {};
  if (obj.visibility !== undefined) {
    if (typeof obj.visibility !== 'string' || !VALID_VISIBILITIES.has(obj.visibility)) {
      return { ok: false, error: 'visibility must be one of: public, private, list' };
    }
    out.visibility = obj.visibility as Visibility;
  }
  if (obj.allowed_users !== undefined) {
    if (!Array.isArray(obj.allowed_users)) return { ok: false, error: 'allowed_users must be an array' };
    if (obj.allowed_users.length > MAX_ALLOWED_USERS) {
      return { ok: false, error: `allowed_users exceeds the cap of ${MAX_ALLOWED_USERS}` };
    }
    const cleaned: string[] = [];
    for (const raw of obj.allowed_users) {
      if (typeof raw !== 'string') return { ok: false, error: 'allowed_users must contain only strings' };
      if (!DISCORD_ID_RE.test(raw)) return { ok: false, error: `invalid Discord ID: ${raw.slice(0, 30)}` };
      cleaned.push(raw);
    }
    out.allowed_users = [...new Set(cleaned)];
  }
  return { ok: true, data: out };
}

// ─── Display names (lib/display-name.ts) ───

const MAX_DISPLAY_NAME_LENGTH = 64;

/** display-name.ts. */
function sanitizeDisplayName(value: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the Worker strips control characters
  const cleaned = value.replace(/[\u0000-\u001f\u007f\u200B-\u200F\u2028-\u202F\uFEFF]/g, '').trim();
  if (cleaned.length === 0) return '';
  if (cleaned.length <= MAX_DISPLAY_NAME_LENGTH) return cleaned;
  return `${cleaned.slice(0, MAX_DISPLAY_NAME_LENGTH).trimEnd()}…`;
}

/** Global name, else username, else "Anonymous #<last 4 of the id>" (display-name.ts). */
export function resolveDisplayName(user: AuthedUser): { name: string; source: 'discord_global' | 'discord_username' | 'anonymous' } {
  if (user.global_name) {
    const cleaned = sanitizeDisplayName(user.global_name);
    if (cleaned) return { name: cleaned, source: 'discord_global' };
  }
  if (user.username) {
    const cleaned = sanitizeDisplayName(user.username);
    if (cleaned) return { name: cleaned, source: 'discord_username' };
  }
  return { name: `Anonymous #${user.discord_id.slice(-4)}`, source: 'anonymous' };
}

// ─── Server scope (leaderboard/scope.ts) ───

export type BoardScope = { kind: 'open' } | { kind: 'server'; server: MockServer } | { kind: 'unknown'; label: string };

/**
 * scope.ts. The Worker's LEGACY_BOARD_SERVERS name five real boards created before
 * boards recorded their server; the mock has none of them, so it has no legacy rule.
 */
export function boardScope(env: WorkerEnv, meta: { server?: string }): BoardScope {
  return serverScope(env, meta.server?.trim());
}

/** scope.ts. */
export function serverScope(env: WorkerEnv, label: string | undefined): BoardScope {
  const trimmed = label?.trim();
  if (!trimmed) return { kind: 'open' };
  const server = resolveServer(env.state.servers, trimmed);
  return server ? { kind: 'server', server } : { kind: 'unknown', label: trimmed };
}

export type DenialCode = 'sign_in' | 'reconnect' | 'not_member' | 'unavailable';

/** scope.ts, word for word. */
const DENIALS: Record<DenialCode, [number, string]> = {
  sign_in: [401, 'This board belongs to a Discord server. Sign in so I can check you are in it.'],
  reconnect: [403, 'Reconnect Discord so I can check which servers you are in.'],
  not_member: [403, "This board belongs to a Discord server you're not in."],
  unavailable: [503, "Couldn't check your Discord servers just now. Try again in a moment."],
};

/** scope.ts. */
export function denied(code: DenialCode): Response {
  const [status, message] = DENIALS[code];
  return new Response(JSON.stringify({ code, message }), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store, max-age=0',
      ...(code === 'unavailable' ? { 'Retry-After': '5' } : {}),
    },
  });
}

/** Members, the owner and the moderators (scope.ts); null when the caller may see it. */
export function checkScope(env: WorkerEnv, request: MockRequest, scope: BoardScope, ownerId: string | null, user?: AuthedUser | null): Response | null {
  if (scope.kind === 'open') return null;
  const token = extractBearer(request.headers);
  const caller = user ?? validateBearer(env.state, token);
  if (!token || !caller) return denied('sign_in');
  if (caller.discord_id === ownerId || isAdmin(env.state, caller.discord_id)) return null;
  if (scope.kind === 'unknown') return denied('not_member');
  const guilds = tpgGuildIds(env.state, token);
  if (guilds === 'no-scope') return denied('reconnect');
  if (guilds === 'unavailable') return denied('unavailable');
  return guilds.has(scope.server.id) ? null : denied('not_member');
}

/** A board slug (leaderboard/types.ts). */
export const isValidSlug = (slug: string): boolean => /^[a-z0-9][a-z0-9-]{1,48}$/.test(slug);

/** `Not found` 404, the Worker's most common answer (routes/get.ts, router.ts …). */
export const notFound = (): Response => new Response('Not found', { status: 404 });
/** `Unauthorized` 401 (routes/me.ts and every authenticated route). */
export const unauthorized = (): Response => new Response('Unauthorized', { status: 401 });
/** The common 400 for a body that isn't JSON (routes/upload.ts and most write routes). */
export const invalidJson = (): Response => new Response('Invalid JSON body', { status: 400 });
