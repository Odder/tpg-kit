// Which TPG Discord servers the caller is in: the Worker's half of "server
// membership is a permission". The SPA hides what you're not a member of, but
// the SPA is only a client. Anything server-scoped the Worker hands out has to
// be checked here, against Discord, never against what the browser claims.
//
// Membership comes from Discord's /users/@me/guilds, called with the caller's
// own bearer token (the SPA asks for the `guilds` scope at sign-in). Only the
// intersection with the known TPG servers is kept: the registry is the site's
// own list (./servers: Cellery's servers.ts, D72), so the two never disagree
// about which servers exist. We never need the rest of someone's server list,
// so we never hold it.
//
// Discord rate-limits that endpoint hard (about one call a second per token),
// and one page view can fan out into a dozen board fetches, so answers are
// cached for a few minutes: in the isolate (concurrent asks share one call)
// and in the colo's Cache API, keyed by a hash of the token, so other isolates
// reuse it. Five minutes is the cap: a copy keeps the expiry of the answer it
// came from, so moving between the caches never buys it more time. A 429 with a
// short retry_after waits once, then re-checks the shared cache before asking
// again.

import { TPG_SERVERS } from './servers';

const GUILDS_URL = 'https://discord.com/api/users/@me/guilds?limit=200';
const TTL_MS = 5 * 60 * 1000;
/** Longest 429 back-off worth waiting out inside a request. */
const MAX_WAIT_MS = 3000;
/** Synthetic origin for Cache API keys; never fetched. */
const CACHE_ORIGIN = 'https://tpg-membership.invalid/';

const TPG_IDS = new Set(TPG_SERVERS.map((s) => s.id));

/**
 * The TPG guild ids the token's user is in (possibly none), or why we can't
 * tell: the token wasn't granted the `guilds` scope, or Discord couldn't be
 * asked right now.
 */
export type GuildAnswer = ReadonlySet<string> | 'no-scope' | 'unavailable';

interface Remembered {
  ids: ReadonlySet<string>;
  expiresAt: number;
}

const remembered = new Map<string, Remembered>();
const inFlight = new Map<string, Promise<GuildAnswer>>();

/**
 * The TPG servers the token's user belongs to. Call it only with a token that
 * already resolved to a user (`validateBearer`): a 401 here then means a
 * missing scope, not a bad token.
 */
export async function tpgGuildIds(token: string): Promise<GuildAnswer> {
  const hit = remembered.get(token);
  if (hit && hit.expiresAt > Date.now()) return hit.ids;
  if (hit) remembered.delete(token);

  let pending = inFlight.get(token);
  if (!pending) {
    pending = lookup(token).finally(() => inFlight.delete(token));
    inFlight.set(token, pending);
  }
  return pending;
}

/** The TPG servers the token's user is in, or null when there's no token or we can't tell. */
export async function knownGuildIds(token: string | null): Promise<ReadonlySet<string> | null> {
  if (!token) return null;
  const answer = await tpgGuildIds(token);
  return typeof answer === 'string' ? null : answer;
}

async function lookup(token: string): Promise<GuildAnswer> {
  const key = await cacheKey(token);
  const shared = await readShared(key);
  if (shared) return remember(token, shared);

  for (let attempt = 0; attempt < 2; attempt++) {
    let res: Response;
    try {
      res = await fetch(GUILDS_URL, { headers: { Authorization: `Bearer ${token}` } });
    } catch (e) {
      console.warn('[guilds] discord fetch failed:', e);
      return 'unavailable';
    }

    if (res.ok) {
      let list: unknown;
      try {
        list = await res.json();
      } catch {
        return 'unavailable';
      }
      if (!Array.isArray(list)) return 'unavailable';
      const ids = new Set(list.map((g) => String((g as { id?: unknown })?.id ?? '')).filter((id) => TPG_IDS.has(id)));
      const answer: Remembered = { ids, expiresAt: Date.now() + TTL_MS };
      await writeShared(key, answer);
      return remember(token, answer);
    }

    if (res.status === 401 || res.status === 403) return 'no-scope';

    if (res.status === 429 && attempt === 0) {
      const wait = await retryAfterMs(res);
      if (wait !== null && wait <= MAX_WAIT_MS) {
        await new Promise((r) => setTimeout(r, wait));
        // Whoever held the bucket has probably cached the answer by now.
        const again = await readShared(key);
        if (again) return remember(token, again);
        continue;
      }
    }

    console.warn('[guilds] discord returned', res.status);
    return 'unavailable';
  }
  return 'unavailable';
}

function remember(token: string, answer: Remembered): ReadonlySet<string> {
  // Sweep now and then so a long-lived isolate doesn't grow without bound.
  if (remembered.size > 1000) {
    const now = Date.now();
    for (const [k, v] of remembered) if (v.expiresAt <= now) remembered.delete(k);
  }
  remembered.set(token, answer);
  return answer.ids;
}

/** Discord sends retry_after (seconds) in the body; Retry-After as a fallback. */
async function retryAfterMs(res: Response): Promise<number | null> {
  try {
    const body = (await res.clone().json()) as { retry_after?: unknown };
    if (typeof body?.retry_after === 'number') return Math.ceil(body.retry_after * 1000);
  } catch {}
  const header = Number(res.headers.get('Retry-After'));
  return Number.isFinite(header) && header >= 0 ? header * 1000 : null;
}

// ─── Shared (per-colo) cache ─────────────────────────────────

/** The Cache API, when this runtime has one (it does in Workers, not in tests). */
function sharedCache(): Cache | null {
  const c = (globalThis as { caches?: CacheStorage & { default?: Cache } }).caches;
  return c?.default ?? null;
}

async function cacheKey(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return CACHE_ORIGIN + hex;
}

/** A copy still inside its original five minutes. Anything else counts as a miss. */
async function readShared(key: string): Promise<Remembered | null> {
  const cache = sharedCache();
  if (!cache) return null;
  try {
    const res = await cache.match(key);
    if (!res) return null;
    const { ids, expiresAt } = (await res.json()) as { ids?: unknown; expiresAt?: unknown };
    if (!Array.isArray(ids) || typeof expiresAt !== 'number' || expiresAt <= Date.now()) return null;
    return { ids: new Set(ids.map(String)), expiresAt };
  } catch {
    return null;
  }
}

async function writeShared(key: string, answer: Remembered): Promise<void> {
  const cache = sharedCache();
  if (!cache) return;
  try {
    await cache.put(
      key,
      new Response(JSON.stringify({ ids: [...answer.ids], expiresAt: answer.expiresAt }), {
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': `max-age=${Math.floor(TTL_MS / 1000)}`,
        },
      }),
    );
  } catch (e) {
    console.warn('[guilds] cache write failed:', e);
  }
}

/** Test hook: forget everything remembered in this isolate. */
export function _resetGuildCache(): void {
  remembered.clear();
  inFlight.clear();
}
