// The tournament tool's reads: the live bracket off Challonge, through the site's own passthrough,
// and the snapshot to fall back on, from the Worker. The parse half is @tpg-kit/bracket's.

import { fromSnapshot, parseChallongeModule, type TournamentData, type TournamentSnapshot } from '@tpg-kit/bracket';
import type { ApiFetch } from './fetch';

/**
 * The tournament reads. `PROXY_BASE` is the Challonge passthrough: in production the same-origin
 * `/challonge/:slug` Pages Function, beside the app; in dev, which has no Pages runtime, the
 * `/tpg-challonge` Vite proxy. `apiUrl` is the Worker, which keeps the snapshots.
 */
export function createTournamentsApi(PROXY_BASE: string, fetch: ApiFetch, apiUrl: string) {
  // ─────────────────────────────────────────────────────────────────────────
  // Fetching
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Live tournament data. Throws if the passthrough is unreachable — callers
   * decide whether to fall back to the bundled snapshot.
   */
  async function fetchTournament(slug: string): Promise<TournamentData> {
    // Cache-bust: results change while a tournament is running.
    const response = await fetch(`${PROXY_BASE}/${slug}?_=${Date.now()}`, { cache: 'no-store' });
    if (!response.ok) {
      throw new Error(`Challonge fetch failed (HTTP ${response.status})`);
    }
    return parseChallongeModule(await response.text(), slug, Date.now());
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Snapshots
  // ─────────────────────────────────────────────────────────────────────────

  // A snapshot is a real tournament, so it lives in R2 behind the Worker and never in git (D24).
  // Asked for only when the live passthrough is unavailable. None (404), or one that can't be
  // read, is null.
  async function loadSnapshot(slug: string): Promise<TournamentData | null> {
    try {
      const res = await fetch(`${apiUrl}/tournaments/${encodeURIComponent(slug)}.json`, { credentials: 'omit' });
      if (!res.ok) return null;
      return fromSnapshot((await res.json()) as TournamentSnapshot);
    } catch {
      return null;
    }
  }

  /** Live if we can reach Challonge, the bundled snapshot if we can't. */
  async function loadTournament(slug: string): Promise<TournamentData> {
    try {
      return await fetchTournament(slug);
    } catch (liveError) {
      const snap = await loadSnapshot(slug);
      if (snap) return snap;
      throw liveError;
    }
  }

  return { fetchTournament, loadSnapshot, load: loadTournament };
}

/** The tournament reads, as one client has them. */
export type TournamentsApi = ReturnType<typeof createTournamentsApi>;
