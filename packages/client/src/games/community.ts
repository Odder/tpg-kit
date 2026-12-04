/**
 * Community leaderboards surfaced across the app (the games overview grid and
 * the round-import cards).
 *
 * Fed by the Worker's moderated Games-page directory (`GET /games-directory`):
 * hosts request a listing from the host Leaderboard page, and only boards I've
 * approved on /admin appear. The last good directory answer is cached in
 * localStorage so the overview paints instantly and survives the Worker being
 * unreachable; the hardcoded fallback below covers the very first visit.
 */

import type { DirectoryEntry, LeaderboardBackend } from '../leaderboards';
import { getColor } from '@tpg-kit/base';

export interface CommunityBoard {
  /** Published-leaderboard slug on the csv-share Worker. */
  slug: string;
  title: string;
  /** Format label shown as the card's chip ("Standard", "Gauntlet", …). */
  format: string;
  /** Season number, when the host set one — the chip's neighbour. */
  season?: number;
  accent: string;
  /** The Discord community that runs it — the overview groups by this, and only
   *  members see it. Absent = no community: the board is listed nowhere. */
  server?: string;
  /** Live vs concluded — live boards sort first on the overview. */
  status?: 'live' | 'final';
  /** Moderator-featured — floats to the front of its group. */
  featured?: boolean;
}

/** Pre-directory registry — the very-first-visit fallback (no cache, no Worker). */
const FALLBACK_BOARDS: CommunityBoard[] = [
  { slug: 'decreasing-lines-gauntlet-season-1', title: 'Decreasing Lines Gauntlet', format: 'Gauntlet', season: 1, accent: '#22c55e', server: 'CG' },
  { slug: 'hungarian-feet-tpg', title: 'Hungarian Feet TPG', format: 'Standard', accent: '#f97316', server: 'CG' },
  { slug: 'island-tpg', title: 'Island TPG', format: 'Standard', accent: '#3b82f6', server: 'CG' },
  { slug: 'japan-tpg', title: 'Japan TPG', format: 'Standard', accent: '#ef4444', server: 'CG' },
  { slug: 'scandinavia-tpg', title: 'Scandinavia TPG', format: 'Standard', accent: '#eab308', server: 'CG' },
];

const CACHE_KEY = 'tpg_games_directory_cache';

/**
 * A server's display label for any stored value (a guild id, a known alias, free text): the
 * servers registry's `serverLabel`, which the site has. Blank in, undefined out.
 */
export type ServerLabel = (labelOrId: string | null | undefined) => string | undefined;

/** Where the directory's last good answer is kept, under `tpg_games_directory_cache` (localStorage, in a browser). */
export interface DirectoryStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/**
 * The community boards over one client's board directory and session, the site's server labels
 * and a storage.
 */
export function createCommunityBoards(
  leaderboardBackend: Pick<LeaderboardBackend, 'directory'>,
  ensureFreshToken: () => Promise<string | null>,
  serverLabel: ServerLabel,
  localStorage: DirectoryStorage,
) {
  function toBoard(entry: DirectoryEntry, index: number): CommunityBoard {
    return {
      slug: entry.slug,
      title: entry.title,
      format: entry.format_label || 'Standard',
      ...(entry.season != null ? { season: entry.season } : {}),
      // No host-set colour → a stable palette colour by position.
      accent: entry.accent ?? getColor(index),
      // Normalize free-text labels ("CGCORD" → "CG") so groups never split. No
      // default community: a board without one is in none. The only exception is
      // a pre-directory board whose entry predates the server field — the
      // fallback list above records where those actually ran.
      ...withServer(serverLabel(entry.server) ?? FALLBACK_BOARDS.find((b) => b.slug === entry.slug)?.server),
      status: entry.status,
      ...(entry.featured ? { featured: true } : {}),
    };
  }

  function withServer(server: string | undefined): { server?: string } {
    return server ? { server } : {};
  }

  /** The last good directory answer (else the hardcoded fallback) — synchronous,
   *  for instant first paint and for non-reactive call sites. */
  function cachedCommunityBoards(): CommunityBoard[] {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as CommunityBoard[];
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return FALLBACK_BOARDS;
  }

  /** Fetch the moderated directory: the Worker only lists the boards of servers
   *  you're in, so it goes out with your token. Falls back to the cache (then the
   *  hardcoded list) when the Worker is unreachable. Never rejects. */
  async function fetchCommunityBoards(): Promise<CommunityBoard[]> {
    try {
      const boards = (await leaderboardBackend.directory(await ensureFreshToken())).map(toBoard);
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify(boards));
      } catch {}
      return boards;
    } catch {
      return cachedCommunityBoards();
    }
  }

  return { cachedCommunityBoards, fetchCommunityBoards };
}

/** The community boards, as one client has them. */
export type CommunityBoardsApi = ReturnType<typeof createCommunityBoards>;

/** Boards grouped by their Discord community, preserving list order. A board
 *  with no community belongs to no group. */
export function communityBoardsByServer(boards: CommunityBoard[]): { server: string; boards: CommunityBoard[] }[] {
  const groups: { server: string; boards: CommunityBoard[] }[] = [];
  for (const board of boards) {
    const server = board.server;
    if (!server) continue;
    let group = groups.find((g) => g.server === server);
    if (!group) {
      group = { server, boards: [] };
      groups.push(group);
    }
    group.boards.push(board);
  }
  return groups;
}
