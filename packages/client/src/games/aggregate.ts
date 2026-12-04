/**
 * Higher-level orchestration the Games pages consume. Combines the raw fetchers
 * (api.ts) with the scoring (scoring.ts) into the shapes pages render.
 *
 * The heavy one is `loadSeasonStandings`: the API has no bulk endpoint, so a
 * season fans out one submissions request per round (bounded concurrency, with
 * progress + partial-failure reporting — never a silent truncation).
 */

import { type OfficialApi, runPool } from './api';
import { computeSeasonStandings, scoreRoundSubmissions } from '@tpg-kit/board';
import { hasSeasonSheet, type SheetsApi } from './sheets';
import type { ActiveRound, Game, RawPending, RawSubmission, Round, ScoredSubmission, SeasonStanding, SeasonStandingsResult } from '@tpg-kit/board';

/** Distinct seasons in a game's rounds, most recent first. */
export function seasonsOf(rounds: Round[]): number[] {
  return [...new Set(rounds.map((r) => r.season))].sort((a, b) => b - a);
}

/** Rounds belonging to one season, newest round first. */
export function roundsInSeason(rounds: Round[], season: number): Round[] {
  return rounds.filter((r) => r.season === season).sort((a, b) => b.number - a.number);
}

/**
 * Whether a round is genuinely live. The API's `ongoing` flag goes stale — a
 * finished round can keep `ongoing: true` for months (e.g. Median's round 20
 * ended long ago) — so we also require the end timestamp to be in the future.
 */
export function isLiveRound(r: Round, now = Date.now()): boolean {
  return r.ongoing && (r.endTs == null || r.endTs > now);
}

/** The single genuinely-live round of a game, if any. */
export function ongoingRound(rounds: Round[]): Round | null {
  return rounds.find((r) => isLiveRound(r)) ?? null;
}

export interface GameSummary {
  rounds: Round[];
  seasons: number[];
  roundsCount: number;
  active: Round | null;
}

export interface SeasonProgress {
  total: number;
  loaded: number;
  failed: number;
}

export interface StandingsResult {
  /** Where the points came from — the official sheet, or reconstructed from the API. */
  source: 'sheet' | 'api';
  standings: SeasonStanding[];
  roundsFailed: number;
  /** Sheet only: round number → (normalized name → points), for the round view. */
  roundPoints?: Map<number, Map<string, number>>;
}

/**
 * The Games pages' loaders over one client's official API and sheets. `prefetchGamesData` runs
 * once per client.
 */
export function createAggregate(
  { fetchGames, fetchPending, fetchPlayerNames, fetchRoundSubmissions, fetchRounds, fetchUserSubmissions }: OfficialApi,
  { loadSheetSeason }: Pick<SheetsApi, 'loadSheetSeason'>,
) {
  async function loadGameSummary(gameId: number, signal?: AbortSignal): Promise<GameSummary> {
    const rounds = await fetchRounds(gameId, signal);
    return {
      rounds,
      seasons: seasonsOf(rounds),
      roundsCount: rounds.length,
      active: ongoingRound(rounds),
    };
  }

  /**
   * Full standings for one season. Fetches every round's submissions (bounded
   * concurrency) and aggregates via the scoring rules. Reports progress so the UI
   * can show a determinate bar; rounds that fail to load are counted, not hidden.
   */
  async function loadSeasonStandings(
    gameId: number,
    season: number,
    onProgress?: (p: SeasonProgress) => void,
    signal?: AbortSignal,
  ): Promise<SeasonStandingsResult> {
    const [allRounds, names] = await Promise.all([fetchRounds(gameId, signal), fetchPlayerNames(signal)]);
    const rounds = allRounds.filter((r) => r.season === season);

    const subsByRound = new Map<number, RawSubmission[]>();
    let loaded = 0;
    let failed = 0;
    const report = () => onProgress?.({ total: rounds.length, loaded, failed });
    report();

    await runPool(
      rounds,
      32,
      async (r) => {
        try {
          const subs = await fetchRoundSubmissions(gameId, r.number, r.ongoing, signal);
          subsByRound.set(r.number, subs);
          loaded++;
        } catch {
          failed++;
        }
        report();
      },
      signal,
    );

    return {
      standings: computeSeasonStandings(rounds, subsByRound, names),
      roundsTotal: rounds.length,
      roundsLoaded: loaded,
      roundsFailed: failed,
    };
  }

  /**
   * Season standings, preferring the official sheet (authoritative points) and
   * falling back to the API reconstruction for seasons we have no sheet for.
   */
  async function loadStandings(gameId: number, season: number, onProgress?: (p: SeasonProgress) => void, signal?: AbortSignal): Promise<StandingsResult> {
    if (hasSeasonSheet(gameId, season)) {
      const sheet = await loadSheetSeason(gameId, season);
      if (sheet && sheet.standings.length > 0) {
        return { source: 'sheet', standings: sheet.standings, roundsFailed: 0, roundPoints: sheet.roundPoints };
      }
    }
    const api = await loadSeasonStandings(gameId, season, onProgress, signal);
    return { source: 'api', standings: api.standings, roundsFailed: api.roundsFailed };
  }

  /** Season winner, from the sheet when we have one, else the API reconstruction. */
  async function loadWinner(gameId: number, season: number, signal?: AbortSignal): Promise<{ name: string; discordId: string; points: number } | null> {
    if (hasSeasonSheet(gameId, season)) {
      const sheet = await loadSheetSeason(gameId, season);
      const top = sheet?.standings[0];
      if (top) return { name: top.name, discordId: top.discordId, points: top.totalPoints };
    }
    return loadSeasonWinner(gameId, season, signal);
  }

  /** Just the season winner (top of standings) — for Game-page season cards. */
  async function loadSeasonWinner(gameId: number, season: number, signal?: AbortSignal): Promise<{ name: string; discordId: string; points: number } | null> {
    const { standings } = await loadSeasonStandings(gameId, season, undefined, signal);
    if (standings.length === 0) return null;
    const top = standings[0];
    return { name: top.name, discordId: top.discordId, points: top.totalPoints };
  }

  /** One round's scored field, ready to plot (sorted by place). */
  async function loadRoundField(gameId: number, round: Round, signal?: AbortSignal): Promise<ScoredSubmission[]> {
    const subs = await fetchRoundSubmissions(gameId, round.number, round.ongoing, signal);
    return scoreRoundSubmissions(round, subs).sort((a, b) => a.place - b.place);
  }

  /**
   * The active round of a game plus its submitted/pending breakdown. Scored
   * submissions count as "submitted"; entries still in the pending queue
   * (not yet processed) count as "pending".
   */
  async function loadActiveRound(
    gameId: number,
    signal?: AbortSignal,
  ): Promise<(ActiveRound & { pendingList: RawPending[]; scored: ScoredSubmission[] }) | null> {
    const rounds = await fetchRounds(gameId, signal);
    const round = ongoingRound(rounds);
    if (!round) return null;

    const [scored, pending] = await Promise.all([loadRoundField(gameId, round, signal), fetchPending(gameId, signal)]);
    const pendingList = pending.filter((p) => !p.processed);

    return {
      round,
      submitted: scored.length,
      pending: pendingList.length,
      pendingList,
      scored,
    };
  }

  /**
   * A cheap "how many are playing" figure for the overview grid: distinct
   * submitters in the active round (via pending) or, failing that, the latest
   * completed round. One request, not a whole game — counting every distinct
   * player across all rounds would mean one request per round (hundreds), which
   * stalls the grid; the API has no per-game player endpoint to do it cheaply.
   */
  async function loadPlayerCount(gameId: number, signal?: AbortSignal): Promise<number> {
    const rounds = await fetchRounds(gameId, signal);
    if (rounds.length === 0) return 0;

    const active = ongoingRound(rounds);
    if (active) {
      const pending = await fetchPending(gameId, signal).catch(() => []);
      if (pending.length > 0) return new Set(pending.map((p) => p.player)).size;
    }

    const completed = rounds.filter((r) => !r.ongoing);
    const pool = completed.length > 0 ? completed : rounds;
    const latest = pool.reduce((a, b) => (b.number > a.number ? b : a));
    const subs = await fetchRoundSubmissions(gameId, latest.number, latest.ongoing, signal);
    return new Set(subs.map((s) => s.discord_id)).size;
  }

  // ─── Background prefetch ───

  let prefetchStarted = false;

  /**
   * Warm the cache for the whole Games section in the background, so drilling
   * into a game / season / standings is instant by the time the user gets there.
   *
   * Runs once per tab and is best-effort. Everything goes through the shared
   * cache, so on a return visit (within the cache TTL) this does no network at
   * all. Seasons are walked newest-first and one at a time, with a small breather
   * between them, so the user's own navigation can still interleave.
   */
  function prefetchGamesData(): void {
    if (prefetchStarted) return;
    prefetchStarted = true;

    void (async () => {
      const games = await fetchGames().catch(() => [] as Game[]);
      await fetchPlayerNames().catch(() => {});
      for (const g of games) {
        const summary = await loadGameSummary(g.id).catch(() => null);
        if (!summary) continue;
        if (summary.active) await loadActiveRound(g.id).catch(() => {});
        for (const season of [...summary.seasons].sort((a, b) => b - a)) {
          await loadStandings(g.id, season).catch(() => {});
          await new Promise((r) => setTimeout(r, 50)); // breather for user navigation
        }
      }
    })();
  }

  /** All of one player's submissions, with the games they touched. */
  async function loadPlayerProfile(discordId: string, signal?: AbortSignal) {
    const [subs, names] = await Promise.all([fetchUserSubmissions(discordId, signal), fetchPlayerNames(signal)]);
    return {
      name: names.get(discordId) || discordId,
      submissions: subs,
    };
  }

  return {
    loadGameSummary,
    loadSeasonStandings,
    loadStandings,
    loadWinner,
    loadSeasonWinner,
    loadRoundField,
    loadActiveRound,
    loadPlayerCount,
    prefetchGamesData,
    loadPlayerProfile,
  };
}

/** The Games pages' loaders, as one client has them. */
export type AggregateApi = ReturnType<typeof createAggregate>;
