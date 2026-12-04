// Which Discord server a published board belongs to, and who may see it.
//
// A board published to a TPG server is that server's data: only its members
// see it, plus its owner (it's theirs) and the Games-page moderators (they
// review it). Signed out, nobody is a member of anything. The board's own
// visibility (public / list / private) is checked first and is unchanged:
// server scope narrows who sees a board, never widens it.
//
// A board with no server isn't any community's data, so it stays as visible as
// its owner made it. A label the registry doesn't know fails closed, since
// nobody can be checked against it. None exist in production, and publish now
// refuses them.

import { resolveServer, type TpgServer } from '../lib/servers';
import { isAdmin } from '../lib/admins';
import { extractBearer, validateBearer } from '../lib/auth';
import { tpgGuildIds } from '../lib/guilds';
import type { AuthedUser, Env } from '../types';
import type { LeaderboardMeta } from './types';

/**
 * Boards published before boards recorded their server. All ran in CG (the
 * SPA hardcoded them there; see SEED_MODERATION in listing.ts). Only applied
 * to a board with no server that was created before the cutoff, so a slug
 * someone reclaims later isn't pulled into CG.
 */
const LEGACY_BOARD_SERVERS: Record<string, string> = {
  'decreasing-lines-gauntlet-season-1': 'CG',
  'hungarian-feet-tpg': 'CG',
  'island-tpg': 'CG',
  'japan-tpg': 'CG',
  'scandinavia-tpg': 'CG',
};
const LEGACY_CUTOFF_MS = Date.UTC(2026, 9, 15);

export type BoardScope = { kind: 'open' } | { kind: 'server'; server: TpgServer } | { kind: 'unknown'; label: string };

export function boardScope(meta: Pick<LeaderboardMeta, 'slug' | 'server' | 'created_ms'>): BoardScope {
  const legacy = meta.created_ms < LEGACY_CUTOFF_MS ? LEGACY_BOARD_SERVERS[meta.slug] : undefined;
  return serverScope(meta.server?.trim() || legacy);
}

/** The scope of anything tagged with a server label ("CG", or a guild id). */
export function serverScope(label: string | undefined): BoardScope {
  const trimmed = label?.trim();
  if (!trimmed) return { kind: 'open' };
  const server = resolveServer(trimmed);
  return server ? { kind: 'server', server } : { kind: 'unknown', label: trimmed };
}

/** Why a board was refused. The SPA keys its message off `code`. */
export type DenialCode = 'sign_in' | 'reconnect' | 'not_member' | 'unavailable';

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

const DENIALS: Record<DenialCode, [number, string]> = {
  sign_in: [401, 'This board belongs to a Discord server. Sign in so I can check you are in it.'],
  reconnect: [403, 'Reconnect Discord so I can check which servers you are in.'],
  not_member: [403, "This board belongs to a Discord server you're not in."],
  unavailable: [503, "Couldn't check your Discord servers just now. Try again in a moment."],
};

/**
 * Server scope for one board: null when the caller may see it, else the
 * response to send. `user` is the caller if already resolved (saves a lookup).
 */
export async function checkBoardScope(request: Request, env: Env, meta: LeaderboardMeta, user?: AuthedUser | null): Promise<Response | null> {
  return checkScope(request, env, boardScope(meta), meta.discord_id, user);
}

/**
 * The same rule for anything in a server: its members, its owner (null when
 * nobody owns it, like a season baked into the app) and the moderators.
 */
export async function checkScope(request: Request, env: Env, scope: BoardScope, ownerId: string | null, user?: AuthedUser | null): Promise<Response | null> {
  if (scope.kind === 'open') return null;

  const token = extractBearer(request);
  const caller = user ?? (await validateBearer(token));
  if (!token || !caller) return denied('sign_in');
  if (caller.discord_id === ownerId || isAdmin(env, caller.discord_id)) return null;
  if (scope.kind === 'unknown') return denied('not_member');

  const guilds = await tpgGuildIds(token);
  if (guilds === 'no-scope') return denied('reconnect');
  if (guilds === 'unavailable') return denied('unavailable');
  return guilds.has(scope.server.id) ? null : denied('not_member');
}
