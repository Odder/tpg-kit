// The seasons' golden cases: the stand-in season (stand-in.test-utils.ts) under eight seeds, and
// live cuts of it part-way through, through every export of derive.ts, tables.ts and kml.ts. The
// pinned digests in season.golden.test.ts are these same cases' recorded outputs. So a passing
// test says: the same seasons give the same views, tables and KML as the recording, case for case.
//
// A digest is the board's (../golden.test-utils.ts): SHA-256 over the canonical JSON of what a
// batch of cases produced, in the letters a-p.
//
// This file imports types only (and the stand-in and the digest), so a harness can run it against
// a reference implementation.

import { digest } from '../golden.test-utils';
import type * as Board from '../index';
import { LETTERS, playerName, standInSeason } from './stand-in.test-utils';
import type { SeasonFile, SeasonPlayer, SeasonRound } from './types';

/** The package's index, or a reference implementation in the same shape. */
export type SeasonApi = Pick<
  typeof Board,
  | 'CONTINENTS'
  | 'continentColor'
  | 'coord'
  | 'resultLatLng'
  | 'finishLine'
  | 'placementPct'
  | 'isTopQuarter'
  | 'roundByN'
  | 'playerByName'
  | 'playerRounds'
  | 'eliminationRace'
  | 'finderSpeedTable'
  | 'fmtHours'
  | 'pct'
  | 'fmtDay'
  | 'roundNumbers'
  | 'eliminationCount'
  | 'meanPlacementShare'
  | 'roundRows'
  | 'hotSeatRows'
  | 'cutRows'
  | 'gameLog'
  | 'DISTANCE_BANDS'
  | 'seasonGrid'
  | 'records'
  | 'seasonToKML'
>;

// ─── The cases ───────────────────────────────────────────────────────────────────────────────

/** The final seasons' seeds (seed 1 is the one the season's unit tests read). */
export const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];

/** Where the live cuts stop: after round 1 (before the thread), the left round, the tiebreak, the penultimate. */
export const LIVE_AFTER = [1, 4, 8, 12];

/**
 * The season as it stood after round `k`, still live: the later rounds gone, everyone who went
 * out later still in, no winner and no finalists yet. The players' season figures and the stats
 * block stay as they were (the views read them as given).
 */
export function liveCut(season: SeasonFile, k: number): SeasonFile {
  const copy = JSON.parse(JSON.stringify(season)) as SeasonFile;
  copy.status = 'live';
  delete copy.winner;
  copy.finalists = [];
  copy.rounds = copy.rounds.filter((r) => r.n <= k);
  copy.lastResultsAt = copy.rounds[copy.rounds.length - 1].resultsAt ?? copy.lastResultsAt;
  for (const p of copy.players) {
    if (p.outRound != null && p.outRound > k) {
      p.status = 'alive';
      p.outRound = null;
      delete p.place;
      delete p.outVia;
    }
  }
  return copy;
}

export interface SeasonCase {
  label: string;
  season: SeasonFile;
}

export function seasonCases(): SeasonCase[] {
  const out: SeasonCase[] = SEEDS.map((seed) => ({ label: `final ${seed}`, season: standInSeason(seed) }));
  for (const seed of [1, 2]) for (const k of LIVE_AFTER) out.push({ label: `live ${seed} after ${k}`, season: liveCut(standInSeason(seed), k) });
  return out;
}

// Names to look up: every player, and some that aren't in the season.
const lookups = (season: SeasonFile): string[] => [...season.players.map((p) => p.name), playerName('z'), '', 'PLAYER-A'];

// ─── What each module gives for a season ─────────────────────────────────────────────────────

/** A round or player in an output, by its position in the season (-1: not the season's own object). */
const roundRef = (season: SeasonFile, round: SeasonRound): number => season.rounds.indexOf(round);
const playerRef = (season: SeasonFile, player: SeasonPlayer): number => season.players.indexOf(player);

export function deriveOf(api: SeasonApi, season: SeasonFile): unknown {
  const N = season.rounds.length;
  const ns = Array.from({ length: N + 3 }, (_, i) => i - 1);
  return {
    coord: season.rounds.map((r) => api.coord(r.target)),
    resultLatLng: season.rounds.map((r) => r.results.map((x) => api.resultLatLng(x, r))),
    tiebreakLatLng: season.rounds.map((r) => (r.tiebreak ? r.tiebreak.results.map((x) => api.resultLatLng(x, r.tiebreak!)) : null)),
    finishLine: season.players.map((p) => api.finishLine(season, p)),
    roundByN: ns.map((n) => {
      const r = api.roundByN(season, n);
      return r ? roundRef(season, r) : null;
    }),
    playerByName: lookups(season).map((name) => {
      const p = api.playerByName(season, name);
      return p ? playerRef(season, p) : null;
    }),
    playerRounds: lookups(season).map((name) => api.playerRounds(season, name).map((pr) => ({ ...pr, round: roundRef(season, pr.round) }))),
    eliminationRace: ns.map((n) => api.eliminationRace(season, n)),
    finderSpeedTable: [undefined, 0, 1, 3, 5, 6, 100].map((m) =>
      (m === undefined ? api.finderSpeedTable(season) : api.finderSpeedTable(season, m)).map((p) => playerRef(season, p)),
    ),
    fmtDay: [season.firstRoundAt, season.lastResultsAt, ...season.rounds.flatMap((r) => [r.openedAt, r.closesAt, r.resultsAt])].map((iso) => api.fmtDay(iso)),
    roundNumbers: api.roundNumbers(season),
    eliminationCount: api.eliminationCount(season),
  };
}

export function tablesOf(api: SeasonApi, season: SeasonFile): unknown {
  const metrics = ['place', 'distance', 'race', 'posted'] as const;
  return {
    meanPlacementShare: api.meanPlacementShare(season),
    roundRows: api.roundRows(season).map((r) => ({ ...r, round: roundRef(season, r.round) })),
    hotSeatRows: api.hotSeatRows(season).map((r) => ({ ...r, player: playerRef(season, r.player) })),
    cutRows: api.cutRows(season),
    gameLog: lookups(season).map((name) => api.gameLog(season, name).map((r) => ({ ...r, round: roundRef(season, r.round) }))),
    seasonGrid: metrics.map((m) => api.seasonGrid(season, m).map((row) => ({ player: playerRef(season, row.player), cells: row.cells }))),
    records: api.records(season),
  };
}

export const kmlOf = (api: SeasonApi, season: SeasonFile): string => api.seasonToKML(season);

/** The helpers that don't read a season: colours, shares, durations, percentages and dates. */
export function helpersOf(api: SeasonApi): unknown {
  const hours = [0, 0.001, 0.0083, 0.25, 0.5, 0.9916, 0.999, 1, 1.0083, 1.49, 1.5, 1.9917, 1.999, 2, 2.5, 23.99, 48, 100.75, -0.5, -2, Number.NaN];
  const shares = [0, 0.004, 0.005, 0.125, 0.25, 0.3333, 0.5, 0.995, 1, 1.234, -0.1, Number.NaN];
  const fields = Array.from({ length: 8 }, (_, alive) => alive);
  return {
    CONTINENTS: api.CONTINENTS,
    continentColor: [...api.CONTINENTS.map((c) => c.name), 'Antarctica', '', 'asia', 'Asia '].map((n) => api.continentColor(n)),
    placement: fields.map((alive) =>
      Array.from({ length: alive + 3 }, (_, i) => i - 1).map((rank) => [api.placementPct(rank, alive), api.isTopQuarter(rank, alive)]),
    ),
    fmtHours: hours.map((h) => api.fmtHours(h)),
    pct: shares.map((x) => api.pct(x)),
    fmtDay: [null, '', '2025-03-01T18:00:00.000Z', '2025-12-31T23:59:59.000Z', '2026-01-01T00:00:00Z', '2025-06-15', 'not a date'].map((iso) =>
      api.fmtDay(iso),
    ),
    DISTANCE_BANDS: api.DISTANCE_BANDS,
    letters: LETTERS,
  };
}

// ─── Digests ─────────────────────────────────────────────────────────────────────────────────

/**
 * Every batch's digest: derive, tables and KML over the final seasons (seeds 1-4, 5-8) and the
 * live cuts, plus the helpers.
 */
export function seasonDigests(api: SeasonApi): Record<string, string> {
  const cases = seasonCases();
  const batches: [string, SeasonCase[]][] = [
    ['final 1-4', cases.filter((c) => /^final [1-4]$/.test(c.label))],
    ['final 5-8', cases.filter((c) => /^final [5-8]$/.test(c.label))],
    ['live', cases.filter((c) => c.label.startsWith('live'))],
  ];
  const out: Record<string, string> = {};
  for (const [name, batch] of batches) {
    out[`derive ${name}`] = digest(batch.map((c) => [c.label, deriveOf(api, c.season)]));
    out[`tables ${name}`] = digest(batch.map((c) => [c.label, tablesOf(api, c.season)]));
    out[`kml ${name}`] = digest(batch.map((c) => [c.label, kmlOf(api, c.season)]));
  }
  out.helpers = digest(helpersOf(api));
  return out;
}
