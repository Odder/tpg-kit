// What the publish form starts from: the board as the server has it.
//
// Who can see a board is the board's own setting, so the form starts from it
// rather than from a default, and doesn't let go until it knows. A failed read
// is not "public": it's unknown, and the Update button waits.

import type { Visibility } from './types';
import type { BoardLoader } from './load';
import type { LeaderboardMeta } from './leaderboards';

export type PublishedBoardState =
  /** Read it (or there's no board to read). `meta` is null when the server has no board there. */
  | { known: true; meta: LeaderboardMeta | null }
  /** Couldn't read it, so what the form would send can't be trusted. */
  | { known: false };

export async function readPublishedBoard(loader: Pick<BoardLoader, 'backend' | 'getToken'>, slug: string | undefined): Promise<PublishedBoardState> {
  const { backend: leaderboardBackend, getToken: ensureFreshToken } = loader;
  if (!slug) return { known: true, meta: null };
  try {
    const token = await ensureFreshToken();
    if (!token) return { known: false };
    return { known: true, meta: await leaderboardBackend.getMeta(slug, token) };
  } catch {
    return { known: false };
  }
}

/** Who can see the board now, as the form shows it: the visibility and any allow-list. */
export function seededVisibility(meta: LeaderboardMeta): { visibility: Visibility; allowList: string } {
  const visibility = meta.visibility ?? 'public';
  return { visibility, allowList: visibility === 'list' ? (meta.allowed_users ?? []).join(' ') : '' };
}
