// Public data shapes for the tracker import package. Kept dependency-free so
// the whole `src/lib/tracker` folder can be lifted out into its own package.

/** One row of the trackers Google Sheet (keys are the sheet's column headers). */
export interface TrackerRow {
  Game: string;
  Link: string;
  Season: string;
  'Range start': string;
  'Range end': string;
  Host: string;
  'Discord thread/post link': string;
  'Discord server': string;
  [key: string]: string;
}

/** A single user→coordinate (or answer) row extracted from one map's KML. */
export interface ImportRow {
  game: string;
  season: string;
  round: string | number | null;
  type: 'guess' | 'answer';
  username: string;
  lat: number;
  lng: number;
  distance: string;
  rank: string;
  source_mid: string;
  discord_server: string;
  /** Who ran the map's rounds (the sheet's Host column). Official rows have none. */
  host?: string;
}

/**
 * One submission within a merged location:
 * [gameIdx, season, round, serverIdx, rank?]. `rank` is the player's placing
 * that round (e.g. "1", or a tie range like "20-22"), present only where the
 * source recorded it; older indexes omit it entirely (4-tuple).
 */
export type IndexedUse = [number, string, string, number, string?];

/**
 * A merged guess location: [lat, lng, uses]. Repeat submissions within a small
 * radius are merged during ingestion, so each entry is exactly one map marker
 * and `uses` records when/where it was submitted (game, season, round, server).
 */
export type IndexedPoint = [number, number, IndexedUse[]];

export interface IndexedUser {
  /** Normalized match key (lowercase, no whitespace). */
  h: string;
  /** Most common human-readable display spelling. */
  d: string;
  /** Handle with trailing digits stripped, for alias grouping. */
  stem: string;
  /** Total submissions (sum of uses across all merged locations). */
  n: number;
  /** Merged guess locations (one per map marker). */
  p: IndexedPoint[];
}

/**
 * A round's correct answer location: [gameIdx, season, round, lat, lng].
 * `gameIdx` indexes into `PlayerIndex.games`. One entry per round.
 */
export type IndexedAnswer = [number, string, string, number, number];

/**
 * What the index knows about one round: [gameIdx, season, round, answerCount,
 * hostIdx]. `answerCount` is the number of distinct answer spots (at least
 * 1 km apart); more than one means a multi-answer round (Ambiguous decoys, the
 * line games), where a distance to "the" answer means nothing. `hostIdx`
 * indexes `PlayerIndex.hosts`, -1 when unknown. One entry per round any row
 * mentions, guess or answer.
 */
export type IndexedRound = [number, string, string, number, number];

export interface PlayerIndex {
  games: string[];
  /** Discord servers, indexed by the point tuple's serverIdx. */
  servers: string[];
  users: IndexedUser[];
  /** Correct answer location per round (optional — older indexes lack it). */
  answers?: IndexedAnswer[];
  /** Round hosts, indexed by `IndexedRound`'s hostIdx (older indexes lack it). */
  hosts?: string[];
  /** Answer count + host per round (older indexes lack it). */
  rounds?: IndexedRound[];
}

/** canonical handle -> list of alias handles that resolve to the same person. */
export type AliasMap = Record<string, string[]>;

export interface ImportMeta {
  sheetUrl: string;
  importedAt: number;
  /** Wall-clock time the import took (fetch + parse + index), in ms. */
  durationMs: number;
  trackerCount: number;
  fetchedCount: number;
  failedCount: number;
  guessCount: number;
  answerCount: number;
  userCount: number;
  gameCount: number;
  /** Official TPG API contribution (present when the API was included). */
  official?: {
    games: number;
    rounds: number;
    guesses: number;
    failedRounds: number;
  };
}

export type ImportPhase = 'idle' | 'trackers' | 'official' | 'fetching' | 'building' | 'saving' | 'done' | 'error';

export interface ImportProgress {
  phase: ImportPhase;
  /** Total trackers to fetch (known once the sheet is read). */
  total: number;
  /** Trackers processed so far (success + failure). */
  completed: number;
  failed: number;
  /** Rows accumulated so far. */
  rows: number;
  message?: string;
}
