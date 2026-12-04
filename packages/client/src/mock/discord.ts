// The fake Discord, as the Worker asks it: who a bearer token belongs to (/users/@me), which TPG
// servers they're in (/users/@me/guilds), whether a token was issued to this app (/oauth2/@me),
// and the token endpoint the auth refresh relays. The rules are the Worker's (apps/worker/src);
// the answers come from the mock's own accounts.
//
// Known difference: the Worker keeps a resolved user for 60 s (lib/auth.ts) and a server list for
// five minutes (lib/guilds.ts). The mock asks afresh every time, so an expired token or a changed
// membership shows at once.

import type { MockRandom } from './clock';
import type { MockState, MockUser } from './state';

/** Who a token resolves to, in the Worker's AuthedUser shape (types.ts). */
export interface AuthedUser {
  discord_id: string;
  username: string;
  global_name: string | null;
  avatar: string | null;
}

/** The Bearer token of a request (lib/auth.ts). */
export function extractBearer(headers: Headers): string | null {
  const header = headers.get('Authorization');
  if (!header) return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

/** A service key, never a Discord token (lib/service-keys.ts). */
export const isServiceKey = (token: string | null | undefined): boolean => !!token && token.startsWith('tpgsk_');

/**
 * The user a token belongs to, or null (lib/auth.ts: missing, a service key, or Discord says no).
 * The mock's Worker has the site's Discord app (as DISCORD_CLIENT_ID), so a token issued to another app
 * signs nobody in, on every route (D74: the Worker's lib/auth.ts).
 */
export function validateBearer(state: MockState, token: string | null): AuthedUser | null {
  if (!token || isServiceKey(token)) return null;
  const user = userOf(state, token);
  if (!user || !tokenBelongsToApp(state, token)) return null;
  return { discord_id: user.id, username: user.username, global_name: user.global_name ?? null, avatar: user.avatar ?? null };
}

function userOf(state: MockState, token: string): MockUser | null {
  const entry = state.tokens.get(token);
  if (!entry?.valid) return null;
  return state.users.get(entry.userId) ?? null;
}

/** The registry's servers the token's user is in, or why that can't be told (lib/guilds.ts). */
export function tpgGuildIds(state: MockState, token: string): ReadonlySet<string> | 'no-scope' | 'unavailable' {
  if (state.discord.guilds === 'unavailable') return 'unavailable';
  const user = userOf(state, token);
  // A token that doesn't resolve answers 401 there too, which reads as a missing scope (guilds.ts).
  if (!user || !user.guildsScope) return 'no-scope';
  const known = new Set(state.servers.map((s) => s.id));
  return new Set(user.guilds.filter((id) => known.has(id)));
}

/** The servers the token's user is in, or null when there's no token or it can't be told (guilds.ts). */
export function knownGuildIds(state: MockState, token: string | null): ReadonlySet<string> | null {
  if (!token) return null;
  const answer = tpgGuildIds(state, token);
  return typeof answer === 'string' ? null : answer;
}

/** A Games-page moderator (lib/admins.ts' isAdmin, against the mock's own list). */
export function isAdmin(state: MockState, discordId: string): boolean {
  return state.users.get(discordId)?.admin === true;
}

/** Was the token issued to this app (lib/auth.ts)? */
export function tokenBelongsToApp(state: MockState, token: string): boolean {
  const entry = state.tokens.get(token);
  return !!entry?.valid && !entry.foreignApp;
}

/** Sign someone in: a fresh access token and refresh token, as a Discord login hands out. */
export function issueSession(state: MockState, random: MockRandom, userId: string, foreignApp = false): { accessToken: string; refreshToken: string } {
  // Tokens are only ever invalidated, never dropped, so the count numbers them.
  const n = state.tokens.size + 1;
  const tag = Math.floor(random.next() * 0xffffff).toString(36);
  const accessToken = `mock-access-${n}-${tag}`;
  const refreshToken = `mock-refresh-${n}-${tag}`;
  state.tokens.set(accessToken, { userId, valid: true, foreignApp });
  state.refreshTokens.set(refreshToken, userId);
  return { accessToken, refreshToken };
}

/**
 * Discord's token endpoint for `grant_type=refresh_token`, as the Worker relays it
 * (routes/auth-refresh.ts): a known refresh token gets a new pair (the old one is used up),
 * anything else is 400 `invalid_grant`.
 */
export function refreshGrant(state: MockState, random: MockRandom, refreshToken: string): Response {
  const userId = state.refreshTokens.get(refreshToken);
  if (!userId || !state.users.has(userId)) {
    return new Response(JSON.stringify({ error: 'invalid_grant', error_description: 'Invalid "refresh_token" in request.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  state.refreshTokens.delete(refreshToken);
  const next = issueSession(state, random, userId);
  return new Response(
    JSON.stringify({
      token_type: 'Bearer',
      access_token: next.accessToken,
      expires_in: 604800,
      refresh_token: next.refreshToken,
      scope: state.users.get(userId)?.guildsScope ? 'identify guilds' : 'identify',
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}
