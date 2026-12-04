/**
 * Official TPG API client for the Games section.
 *
 * Standalone from `lib/data/official-import.ts` (which is shaped for the tracker
 * import pipeline), but uses the same proxy strategy: the upstream sends no CORS
 * headers, so we never call it directly.
 *   Dev:  Vite proxies `/tpg-official/*` → travelpicsgame.com (see vite.config).
 *   Prod: the csv-share Worker's `/official/*` passthrough (adds CORS).
 *
 * All reads go through `cached()` so navigation is instant and we don't hammer
 * the upstream. Returns derived view shapes (see types.ts), not raw rows.
 */

import type { ApiFetch } from '../fetch';
import type { GamesCache } from './cache';
import { cleanDisplayName } from '@tpg-kit/board';
import type { Game, RawGame, RawPending, RawPlayer, RawRound, RawSubmission, RawUserSubmission, Round } from '@tpg-kit/board';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class GamesApiError extends Error {}

/** Run `worker` over `items` with at most `limit` in flight. */
export async function runPool<T>(items: T[], limit: number, worker: (item: T, index: number) => Promise<void>, signal?: AbortSignal): Promise<void> {
  let next = 0;
  async function runner() {
    while (next < items.length) {
      if (signal?.aborted) throw new GamesApiError('aborted');
      const i = next++;
      await worker(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, runner));
}

// ─── Mappers ───

function toGame(g: RawGame): Game {
  return {
    id: g.id,
    name: g.name,
    admDivisionName: g.adm_division_name ?? null,
    leaderboardLink: g.leaderboard_link ?? null,
    // Carried through for future Discord context on cards — not rendered yet.
    serverId: g.server_id ?? null,
    submissionsChannel: g.submissions_channel ?? null,
  };
}

function toTimestamp(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function toRound(r: RawRound): Round {
  return {
    number: r.number,
    game: r.game,
    target: { lat: r.latitude, lng: r.longitude },
    season: r.season,
    ongoing: !!r.ongoing,
    country: r.country ?? null,
    startTs: toTimestamp(r.start_timestamp),
    endTs: toTimestamp(r.end_timestamp),
    water: !!r.water,
  };
}

/**
 * The official API's reads, through one passthrough (`API`: the Worker's `/official`, or the dev
 * proxy) and one Games cache. One per client, so a mock and the real API can live side by side.
 */
export function createOfficialApi(API: string, fetch: ApiFetch, { cached, TTL }: GamesCache) {
  /** GET JSON with retry/backoff on transient (429/5xx/network) failures. */
  async function fetchJson<T>(path: string, signal?: AbortSignal): Promise<T> {
    let lastErr: unknown;
    for (let attempt = 1; attempt <= 3; attempt++) {
      if (signal?.aborted) throw new GamesApiError('aborted');
      let res: Response;
      try {
        res = await fetch(`${API}/${path}`, { signal });
      } catch (err) {
        if (signal?.aborted) throw new GamesApiError('aborted');
        lastErr = err;
        await sleep(150 * attempt);
        continue;
      }
      if (res.ok) return res.json() as Promise<T>;
      if (res.status === 429 || res.status >= 500) {
        lastErr = new GamesApiError(`HTTP ${res.status}`);
        await sleep(600 * attempt);
        continue;
      }
      throw new GamesApiError(`HTTP ${res.status} for ${path}`);
    }
    throw lastErr instanceof Error ? lastErr : new GamesApiError(`Request failed: ${path}`);
  }

  // ─── Public fetchers ───

  function fetchGames(signal?: AbortSignal): Promise<Game[]> {
    return cached('games', TTL.long, async () => {
      const raw = await fetchJson<RawGame[]>('games', signal);
      // Order by id ascending — World (1), US (2), Median (3) — the canonical
      // flagship-first order, not alphabetical.
      return raw
        .filter((g) => g && typeof g.id === 'number' && g.name)
        .map(toGame)
        .sort((a, b) => a.id - b.id);
    });
  }

  /**
   * The raw players list, cached. We cache the array (JSON-safe) rather than a
   * Map — the session cache serializes values, and a Map round-trips to `{}`.
   */
  function fetchPlayersRaw(signal?: AbortSignal): Promise<RawPlayer[]> {
    return cached('players', TTL.long, async () => {
      try {
        return await fetchJson<RawPlayer[]>('players', signal);
      } catch (e) {
        console.warn('[games] players fetch failed; ids used as names:', e);
        return [];
      }
    });
  }

  /** discord_id → cleaned display name. Best-effort; empty map on failure. */
  async function fetchPlayerNames(signal?: AbortSignal): Promise<Map<string, string>> {
    const raw = await fetchPlayersRaw(signal);
    const map = new Map<string, string>();
    for (const p of raw) map.set(p.discord_id, cleanDisplayName(p));
    return map;
  }

  /** All rounds for a game, sorted by round number ascending. */
  function fetchRounds(gameId: number, signal?: AbortSignal): Promise<Round[]> {
    return cached(`rounds:${gameId}`, TTL.live, async () => {
      const raw = await fetchJson<RawRound[]>(`rounds/${gameId}`, signal);
      return raw.map(toRound).sort((a, b) => a.number - b.number);
    });
  }

  function fetchRoundSubmissions(gameId: number, round: number, ongoing: boolean, signal?: AbortSignal): Promise<RawSubmission[]> {
    // Completed rounds are immutable → cache hard; ongoing rounds → short TTL.
    return cached(`subs:${gameId}:${round}`, ongoing ? TTL.live : TTL.permanent, () =>
      fetchJson<RawSubmission[]>(`submissions/game/${gameId}/round/${round}`, signal),
    );
  }

  function fetchUserSubmissions(discordId: string, signal?: AbortSignal): Promise<RawUserSubmission[]> {
    return cached(`user:${discordId}`, TTL.live, () => fetchJson<RawUserSubmission[]>(`submissions/user/${discordId}`, signal));
  }

  function fetchPending(gameId: number, signal?: AbortSignal): Promise<RawPending[]> {
    return cached(`pending:${gameId}`, TTL.live, async () => {
      try {
        return await fetchJson<RawPending[]>(`pending/${gameId}`, signal);
      } catch (e) {
        // Pending is best-effort — a game with no active round may 404.
        console.warn(`[games] pending fetch failed for game ${gameId}:`, e);
        return [];
      }
    });
  }

  return { fetchGames, fetchPlayerNames, fetchRounds, fetchRoundSubmissions, fetchUserSubmissions, fetchPending };
}

/** The official API's reads, as one client has them. */
export type OfficialApi = ReturnType<typeof createOfficialApi>;
