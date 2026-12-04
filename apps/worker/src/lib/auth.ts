// Bearer token validation against Discord.
//
// Every authenticated request to the Worker carries the Discord access
// token the SPA acquired via PKCE. We resolve it by calling Discord's
// /users/@me endpoint, which returns the user the token belongs to.
//
// In-isolate cache: a Workers isolate can serve many requests over its
// lifetime (minutes), so caching the resolved user by token avoids
// hammering Discord and burning rate limit. The cache is per-isolate (no
// persistence), which is fine — the worst case is we re-resolve a token
// after a cold start.
//
// We do NOT cache failures. A 401 today might be a network blip, not a
// revoked token, so we keep retrying.
//
// D74: where DISCORD_CLIENT_ID is set, a token signs someone in only if Discord
// says it was issued to that app (/oauth2/@me's application id): a token another
// OAuth app holds for the same account (which /users/@me resolves all the same)
// is no sign-in, on every route. index.ts hands the id over before routing
// (useClientId), as it hands lib/cors.ts the allow-list; the local Worker sets
// none, so its dev app still works. A check that can't be made fails closed.

import type { AuthedUser, Env } from '../types';
import { isServiceKey } from './service-keys';

const DISCORD_USER_URL = 'https://discord.com/api/users/@me';
const DISCORD_OAUTH_URL = 'https://discord.com/api/oauth2/@me';
const CACHE_TTL_MS = 60 * 1000;

/** The site's Discord app, when the Worker has one (D74). */
let appClientId: string | undefined;

/** Take the site's app from the Worker's vars (the same for every request an isolate serves). */
export function useClientId(env: Pick<Env, 'DISCORD_CLIENT_ID'>): void {
  appClientId = env.DISCORD_CLIENT_ID || undefined;
}

/** Was `token` issued to the app `clientId`? False on any error (fail closed). */
async function issuedTo(token: string, clientId: string): Promise<boolean> {
  try {
    const res = await fetch(DISCORD_OAUTH_URL, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) return false;
    const data = (await res.json()) as { application?: { id?: string } };
    return data?.application?.id === clientId;
  } catch (e) {
    console.warn('[auth] token app check failed:', e);
    return false;
  }
}

interface CacheEntry {
  user: AuthedUser;
  expiresAt: number;
}

// Module-level cache. Lives for the life of the isolate.
const tokenCache = new Map<string, CacheEntry>();

/** Pull the Bearer token out of the Authorization header. */
export function extractBearer(request: Request): string | null {
  const header = request.headers.get('Authorization');
  if (!header) return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

/**
 * Resolve a Discord access token to a user. Returns null if the token is
 * missing, invalid, or Discord returned an unexpected status.
 */
export async function validateBearer(token: string | null): Promise<AuthedUser | null> {
  // A service key (lib/service-keys.ts) is never a Discord token — and must
  // never be sent to Discord.
  if (!token || isServiceKey(token)) return null;

  // Cache hit: a user is kept only once the app check (when there is one) has passed, under the app.
  const clientId = appClientId;
  const key = clientId ? `${clientId} ${token}` : token;
  const cached = tokenCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.user;
  }
  if (cached) {
    // Expired — drop the entry so the cache doesn't grow unbounded.
    tokenCache.delete(key);
  }

  let res: Response;
  try {
    res = await fetch(DISCORD_USER_URL, {
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch (e) {
    console.error('[auth] discord fetch failed:', e);
    return null;
  }

  if (res.status === 401 || res.status === 403) return null;
  if (!res.ok) {
    console.warn('[auth] discord returned', res.status);
    return null;
  }

  let data: {
    id: string;
    username: string;
    global_name: string | null;
    avatar: string | null;
  };
  try {
    data = await res.json();
  } catch {
    return null;
  }

  if (!data?.id || !data?.username) return null;

  // D74: another app's token is no sign-in here.
  if (clientId && !(await issuedTo(token, clientId))) return null;

  const user: AuthedUser = {
    discord_id: data.id,
    username: data.username,
    global_name: data.global_name ?? null,
    avatar: data.avatar ?? null,
  };

  tokenCache.set(key, { user, expiresAt: Date.now() + CACHE_TTL_MS });
  return user;
}
