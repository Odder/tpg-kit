/**
 * Official leaderboards, read straight from the public Google Sheets — the
 * authoritative source of truth for points (the API exposes coordinates but not
 * the scored points/ties). Each (game, season) maps to one sheet tab in the
 * "<season> Points Leaderboard" format: a header row of `Place, Player, …,
 * Total Points, <round>, <round>, …` followed by one row per player.
 *
 * The browser can't fetch Google directly (cross-origin redirect), so reads go
 * through the csv-share Worker's `/sheets/{id}/{gid}` passthrough (dev: the
 * `/tpg-sheets` Vite proxy). Geometry (targets, submission pins) still comes
 * from the API — these sheets carry no coordinates.
 */

import type { ApiFetch } from '../fetch';
import type { OfficialApi } from './api';
import type { GamesCache } from './cache';
import { normalizeName, parseLeaderboardCsv, type SheetRow } from '@tpg-kit/board';
import type { SeasonStanding } from '@tpg-kit/board';

/** (game id → season → sheet tab). World TPG seasons 2–5 are wired up. */
const WORLD_ARCHIVE = '1fv7PsYWesrr-3r07mS-Db29-v930oUMGCS9V9wAldmI';
const WORLD_CURRENT = '10Nl4fx0r5DcOChLdxJt7w2VSvqquLbQUbnpFU0jt0Uw';
export const SEASON_SHEETS: Record<number, Record<number, { sheetId: string; gid: string }>> = {
  1: {
    2: { sheetId: WORLD_ARCHIVE, gid: '927763837' },
    3: { sheetId: WORLD_ARCHIVE, gid: '68976359' },
    4: { sheetId: WORLD_ARCHIVE, gid: '514822263' },
    5: { sheetId: WORLD_CURRENT, gid: '1321218774' },
  },
};

/** Whether we have an official sheet for this (game, season). */
export function hasSeasonSheet(gameId: number, season: number): boolean {
  return !!SEASON_SHEETS[gameId]?.[season];
}

// ─── Season standings from a sheet ───

export interface SheetSeason {
  standings: SeasonStanding[];
  /** round number → (normalized player name → points that round). */
  roundPoints: Map<number, Map<string, number>>;
  rounds: number[];
}

/** Points at/above this in a single round indicate a 5K (≈15000). */
const FIVE_K_POINTS = 14000;

export interface SheetRoundResult {
  /** Official points that round. */
  points: number;
  /** Deduced finishing place (rank by points; ties share the lowest place). */
  place: number;
  /** Deduced 5K (points ≥ 14,000). */
  is5k: boolean;
}

/**
 * The official sheets' reads, through one passthrough (`SHEETS_API`: the Worker's `/sheets`, or
 * the dev proxy), one Games cache and the same client's player names.
 */
export function createSheets(SHEETS_API: string, fetch: ApiFetch, { cached, TTL }: GamesCache, { fetchPlayerNames }: Pick<OfficialApi, 'fetchPlayerNames'>) {
  function fetchSheetCsv(sheetId: string, gid: string): Promise<string> {
    return cached(`sheet:${sheetId}:${gid}`, TTL.long, async () => {
      const res = await fetch(`${SHEETS_API}/${sheetId}/${gid}`);
      if (!res.ok) throw new Error(`sheet ${sheetId}/${gid} → HTTP ${res.status}`);
      return res.text();
    });
  }

  /**
   * Build season standings straight from the official sheet. Totals come verbatim;
   * per-round place (and thus wins/podiums/avg) is reconstructed by ranking each
   * round's points, and 5Ks are inferred from the points. Player names are matched
   * to API discord ids (best-effort) so rows can link to profiles.
   */
  async function loadSheetSeason(gameId: number, season: number): Promise<SheetSeason | null> {
    const cfg = SEASON_SHEETS[gameId]?.[season];
    if (!cfg) return null;

    const [csv, apiNames] = await Promise.all([fetchSheetCsv(cfg.sheetId, cfg.gid), fetchPlayerNames().catch(() => new Map<string, string>())]);
    const parsed = parseLeaderboardCsv(csv);
    if (parsed.rows.length === 0) return null;

    const nameToId = new Map<string, string>();
    for (const [id, name] of apiNames) nameToId.set(normalizeName(name), id);

    // Per-round place (rank by points desc; ties share the lowest place) + a
    // normalized-name → points lookup the round view consumes.
    const placeByRound = new Map<number, Map<SheetRow, number>>();
    const roundPoints = new Map<number, Map<string, number>>();
    for (const round of parsed.rounds) {
      const entrants = parsed.rows.filter((r) => r.perRound.has(round)).sort((a, b) => b.perRound.get(round)! - a.perRound.get(round)!);
      const places = new Map<SheetRow, number>();
      const pts = new Map<string, number>();
      let place = 0;
      let prev: number | null = null;
      entrants.forEach((row, i) => {
        const p = row.perRound.get(round)!;
        if (prev === null || p < prev - 1e-9) place = i + 1;
        places.set(row, place);
        prev = p;
        pts.set(normalizeName(row.name), p);
      });
      placeByRound.set(round, places);
      roundPoints.set(round, pts);
    }

    const standings: SeasonStanding[] = parsed.rows.map((row) => {
      let wins = 0,
        podiums = 0,
        fives = 0,
        placeSum = 0,
        best = Infinity,
        played = 0;
      for (const round of parsed.rounds) {
        const pts = row.perRound.get(round);
        if (pts === undefined) continue;
        played++;
        const pl = placeByRound.get(round)!.get(row)!;
        placeSum += pl;
        if (pl === 1) wins++;
        if (pl <= 3) podiums++;
        if (best > pl) best = pl;
        if (pts >= FIVE_K_POINTS) fives++;
      }
      const norm = normalizeName(row.name);
      return {
        discordId: nameToId.get(norm) ?? norm,
        name: row.name,
        rank: 0,
        totalPoints: row.total,
        roundsPlayed: played,
        wins,
        podiums,
        fives,
        avgPlace: played > 0 ? placeSum / played : 0,
        bestPlace: Number.isFinite(best) ? best : 0,
      };
    });

    standings.sort((a, b) => b.totalPoints - a.totalPoints);
    standings.forEach((s, i) => (s.rank = i + 1));

    return { standings, roundPoints, rounds: parsed.rounds };
  }

  /**
   * One player's per-round results across the sheets we have, keyed by
   * `${game}:${round}`. Points come verbatim from the sheet; place and 5K are
   * deduced (ranked by points / the 14k threshold) — the same trick we use for
   * the API's missing data, but with the authoritative points.
   */
  async function loadPlayerSheetResults(playerName: string, gameSeasons: { game: number; season: number }[]): Promise<Map<string, SheetRoundResult>> {
    const norm = normalizeName(playerName);
    const result = new Map<string, SheetRoundResult>();

    const seen = new Set<string>();
    const wanted = gameSeasons.filter((gs) => {
      const key = `${gs.game}:${gs.season}`;
      if (seen.has(key) || !hasSeasonSheet(gs.game, gs.season)) return false;
      seen.add(key);
      return true;
    });

    await Promise.all(
      wanted.map(async ({ game, season }) => {
        const sheet = await loadSheetSeason(game, season).catch(() => null);
        if (!sheet) return;
        for (const [round, pts] of sheet.roundPoints) {
          const mine = pts.get(norm);
          if (mine === undefined) continue;
          let ahead = 0;
          for (const v of pts.values()) if (v > mine + 1e-9) ahead++;
          result.set(`${game}:${round}`, { points: mine, place: ahead + 1, is5k: mine >= FIVE_K_POINTS });
        }
      }),
    );
    return result;
  }

  return { loadSheetSeason, loadPlayerSheetResults };
}

/** The official sheets' reads, as one client has them. */
export type SheetsApi = ReturnType<typeof createSheets>;
