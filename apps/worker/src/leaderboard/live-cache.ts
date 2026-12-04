// The live round is read when someone is looking, and no more than about every
// 45 seconds. No timed job, no listener: a request that finds the cached copy
// too old asks the bot, and the answer goes in the colo's Cache API for the next
// viewer. Only the access check in live.ts decides who gets to see any of this.
//
// A copy past FRESH_MS first asks the bot's event feed whether anything changed,
// since those reads aren't logged and personal-data reads are. If nothing did,
// the copy is good for another FRESH_MS.
//
// A cached copy holds names and coordinates, so it doesn't outlive KEEP_MS past
// the last time the bot confirmed it, however long the bot stays down. A key
// that's stopped working ends it at once: a host who revokes one expects that.

import type { LiveFeed, LiveRound } from '@tpg-kit/board/live-feed';
import type { Env } from '../types';
import { BotFailure, botReader, changesSince, readLiveRound } from './live-bot';
import { openLiveConfig, type LiveConfig } from './live-config';

/** With the board asking every 30 seconds, a new post shows within about 75. */
const FRESH_MS = 45_000;
/** How long a copy may be served past its last confirmation while the bot can't be reached. */
const KEEP_MS = 10 * 60_000;
/** Every bot call in one refresh shares this much time. */
const REFRESH_BUDGET_MS = 20_000;
/** A refresh older than this is treated as lost: its request may have been cancelled. */
const REFRESH_LIMIT_MS = REFRESH_BUDGET_MS + 5_000;
/** Synthetic origin for Cache API keys; never fetched. */
const CACHE_ORIGIN = 'https://tpg-live.invalid/';

interface LiveCacheEntry {
  /** What the bot last said, or null if it never answered. */
  feed: { asOf: number; round: LiveRound | null } | null;
  /** The bot's event cursor from just before that read. */
  cursor: string | null;
  /** When the bot was last asked, answered or not. */
  checkedAt: number;
  /** Set when that last ask failed. */
  paused?: 'key' | 'bot';
  /** Don't ask the bot again before this (a 429's Retry-After). */
  retryAt?: number;
}

/** The feed for a board whose access check has already passed. */
export async function readLiveFeed(env: Env, slug: string, config: LiveConfig): Promise<LiveFeed> {
  // Filed under the setup's IV, so changing the setup never reads the old one's copy.
  const key = `${CACHE_ORIGIN}${slug}/${config.iv}`;
  const entry = await readEntry(key);
  if (entry && (isFresh(entry) || isWaiting(entry))) return present(entry);
  return sharedRefresh(
    key,
    () => refresh(env, key, config, entry),
    () => (entry ? { ...present(entry), paused: 'bot' } : { asOf: Date.now(), round: null, paused: 'bot' }),
  );
}

function isFresh(entry: LiveCacheEntry): boolean {
  const age = Date.now() - entry.checkedAt;
  return age >= 0 && age < FRESH_MS;
}

function isWaiting(entry: LiveCacheEntry): boolean {
  return entry.retryAt !== undefined && Date.now() < entry.retryAt;
}

const stillKept = (feed: LiveCacheEntry['feed']): boolean => feed !== null && Date.now() - feed.asOf <= KEEP_MS;

function present(entry: LiveCacheEntry): LiveFeed {
  const out: LiveFeed = entry.feed && stillKept(entry.feed) ? { asOf: entry.feed.asOf, round: entry.feed.round } : { asOf: Date.now(), round: null };
  if (entry.paused) out.paused = entry.paused;
  return out;
}

async function refresh(env: Env, key: string, config: LiveConfig, previous: LiveCacheEntry | null): Promise<LiveFeed> {
  const entry = await askBot(env, config, previous).catch((error: unknown) => failed(previous, error));
  await writeEntry(key, entry);
  return present(entry);
}

async function askBot(env: Env, config: LiveConfig, previous: LiveCacheEntry | null): Promise<LiveCacheEntry> {
  if (!env.LIVE_KEY_SECRET || !env.BOT_API) throw new BotFailure('bot');
  const secrets = await openLiveConfig(config, env.LIVE_KEY_SECRET);
  if (!secrets) throw new BotFailure('key');

  const base = env.BOT_API.replace(/\/+$/, '');
  const read = botReader(base, secrets.key, config.guildId, AbortSignal.timeout(REFRESH_BUDGET_MS));

  // The cursor comes from before the read: a change that lands during it is
  // picked up by the next check instead of being skipped over for good.
  const { cursor, changed } = await changesSince(read, config.gameId, previous?.cursor ?? null);
  if (!changed && previous?.feed) {
    const now = Date.now();
    return { feed: { asOf: now, round: previous.feed.round }, cursor, checkedAt: now };
  }

  const round = await readLiveRound(read, config.seasonId, secrets.salt);
  const now = Date.now();
  return { feed: { asOf: now, round }, cursor, checkedAt: now };
}

/**
 * Keep the cursor, so nothing since then gets skipped, and remember the failure for FRESH_MS.
 * The last good copy stays too while the bot is down, but not once the key has stopped working.
 */
function failed(previous: LiveCacheEntry | null, error: unknown): LiveCacheEntry {
  const failure = error instanceof BotFailure ? error : new BotFailure('bot');
  // Only ever the kind and the status: nothing the bot said, and nothing from the read.
  console.warn('[live] bot read failed:', failure.paused, failure.status ?? 'no status');
  const now = Date.now();
  const entry: LiveCacheEntry = {
    feed: failure.paused !== 'key' && previous?.feed && stillKept(previous.feed) ? previous.feed : null,
    cursor: previous?.cursor ?? null,
    checkedAt: now,
    paused: failure.paused,
  };
  if (failure.retryAfterMs) entry.retryAt = now + Math.min(failure.retryAfterMs, KEEP_MS);
  return entry;
}

// ─── One refresh per isolate ─────────────────────────────────

const refreshing = new Map<string, { startedAt: number; feed: Promise<LiveFeed> }>();

/**
 * Concurrent requests share one refresh. If the request that started it is
 * cancelled, its promise never settles, so a follower gives up at the time
 * limit and the next request starts afresh instead of waiting behind it.
 */
function sharedRefresh(key: string, run: () => Promise<LiveFeed>, fallback: () => LiveFeed): Promise<LiveFeed> {
  const now = Date.now();
  const running = refreshing.get(key);
  if (running && now - running.startedAt < REFRESH_LIMIT_MS) {
    return outOfTime(running.feed, running.startedAt + REFRESH_LIMIT_MS - now, fallback);
  }
  const record = {
    startedAt: now,
    feed: run().finally(() => {
      if (refreshing.get(key) === record) refreshing.delete(key);
    }),
  };
  refreshing.set(key, record);
  return record.feed;
}

function outOfTime(feed: Promise<LiveFeed>, waitMs: number, fallback: () => LiveFeed): Promise<LiveFeed> {
  let timer: ReturnType<typeof setTimeout>;
  const expired = new Promise<LiveFeed>((resolve) => {
    timer = setTimeout(() => resolve(fallback()), waitMs);
  });
  return Promise.race([feed, expired]).finally(() => clearTimeout(timer));
}

// ─── Shared (per-colo) cache ─────────────────────────────────

/** The Cache API, when this runtime has one (it does in Workers). */
function sharedCache(): Cache | null {
  const c = (globalThis as { caches?: CacheStorage & { default?: Cache } }).caches;
  return c?.default ?? null;
}

async function readEntry(key: string): Promise<LiveCacheEntry | null> {
  const cache = sharedCache();
  if (!cache) return null;
  try {
    const res = await cache.match(key);
    return res ? ((await res.json()) as LiveCacheEntry) : null;
  } catch {
    return null;
  }
}

async function writeEntry(key: string, entry: LiveCacheEntry): Promise<void> {
  const cache = sharedCache();
  if (!cache) return;
  const now = Date.now();
  const kept = entry.feed ? KEEP_MS - (now - entry.feed.asOf) : 0;
  const waiting = entry.retryAt ? entry.retryAt - now : 0;
  const maxAge = Math.ceil(Math.max(FRESH_MS, kept, waiting) / 1000);
  try {
    await cache.put(
      key,
      new Response(JSON.stringify(entry), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': `max-age=${maxAge}` },
      }),
    );
  } catch {
    console.warn('[live] cache write failed');
  }
}

/** Test hook: forget any refresh this isolate thinks is running. */
export function _resetLiveRefreshes(): void {
  refreshing.clear();
}
