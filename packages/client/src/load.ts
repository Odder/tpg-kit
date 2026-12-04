// Loader for the public /leaderboard/:slug page. Wraps the backend in a
// discriminated result so the page can render distinct loading / 404 /
// denied / error UI.

import { CommunityApiError } from './community';
import type { ApiFetch } from './fetch';
import { BoardDeniedError, type BoardDenial, type LeaderboardBackend } from './leaderboards';
import type { LiveFeed } from '@tpg-kit/board';
import type { LeaderboardSnapshot } from '@tpg-kit/board';

/**
 * What the loaders read with (createApiClient hands its own over): the board backend, the
 * session's token, the Worker without its trailing slash, and fetch.
 */
export interface BoardLoader {
  backend: LeaderboardBackend;
  getToken: () => Promise<string | null>;
  apiUrl: string;
  fetch: ApiFetch;
}

export type LoadResult =
  | { status: 'ok'; snapshot: LeaderboardSnapshot }
  | { status: 'notFound' }
  /** The board belongs to a Discord server, and you're not (known to be) in it. */
  | { status: 'denied'; reason: BoardDenial }
  | { status: 'error'; message: string };

/**
 * Load a board as the signed-in user: a board published to a Discord server
 * is only served to that server's members, so the token always goes along.
 */
export async function loadSnapshot(loader: BoardLoader, slug: string): Promise<LoadResult> {
  const { backend: leaderboardBackend, getToken: ensureFreshToken } = loader;
  try {
    const snapshot = await leaderboardBackend.get(slug, await ensureFreshToken());
    if (!snapshot) return { status: 'notFound' };
    return { status: 'ok', snapshot };
  } catch (e) {
    if (e instanceof BoardDeniedError) return { status: 'denied', reason: e.reason };
    const message = e instanceof CommunityApiError ? e.message : e instanceof Error ? e.message : String(e);
    return { status: 'error', message };
  }
}

// ─── The live round ──────────────────────────────────────────

export type LiveFeedResult =
  | { status: 'ok'; feed: LiveFeed }
  /** This viewer doesn't get live data (401/403/404). The board says nothing about it. */
  | { status: 'refused' }
  /** Couldn't get an answer just now: try again next time, and keep what's on screen. */
  | { status: 'unreachable' };

const looksLikeFeed = (value: unknown): value is LiveFeed => {
  const feed = value as LiveFeed | null;
  return !!feed && typeof feed.asOf === 'number' && (feed.round === null || (Array.isArray(feed.round?.posts) && Array.isArray(feed.round?.targets)));
};

/** Ask the Worker for the round in play, with the same token the board was fetched with. */
export async function loadLiveFeed(loader: BoardLoader, slug: string): Promise<LiveFeedResult> {
  const { getToken: ensureFreshToken, apiUrl, fetch } = loader;
  try {
    const token = await ensureFreshToken();
    const res = await fetch(`${apiUrl}/leaderboards/${encodeURIComponent(slug)}/live`, {
      credentials: 'omit',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (res.status === 401 || res.status === 403 || res.status === 404) return { status: 'refused' };
    if (!res.ok) return { status: 'unreachable' };
    const body: unknown = await res.json();
    return looksLikeFeed(body) ? { status: 'ok', feed: body } : { status: 'unreachable' };
  } catch {
    return { status: 'unreachable' };
  }
}

/** When the board was last published (its `/meta`), or null if that can't be read right now. */
export async function loadBoardVersion(loader: BoardLoader, slug: string): Promise<number | null> {
  const { backend: leaderboardBackend, getToken: ensureFreshToken } = loader;
  try {
    const meta = await leaderboardBackend.getMeta(slug, await ensureFreshToken());
    return meta?.last_updated_ms ?? null;
  } catch {
    return null;
  }
}
