/**
 * Types for the Games section — a spectator view over the official
 * travelpicsgame.com API. Raw shapes mirror the API verbatim; derived shapes
 * are what the UI actually renders.
 *
 * See `src/lib/games/api.ts` for the fetchers and `scoring.ts` for how raw
 * submissions become season standings.
 */

import type { Coordinate } from '@tpg-kit/geo';

// ─── Raw API shapes (as returned by the proxy) ───

/** `/games` */
export interface RawGame {
  id: number;
  name: string;
  server_id?: string;
  submissions_channel?: string;
  leaderboard_link?: string | null;
  adm_division_name?: string | null;
  pings?: boolean;
}

/** `/players` */
export interface RawPlayer {
  discord_id: string;
  name: string;
  username: string | null;
}

/** `/rounds/{game}` */
export interface RawRound {
  number: number;
  latitude: number;
  longitude: number;
  water?: boolean;
  ongoing: boolean;
  country: string | null;
  start_timestamp: string | null;
  end_timestamp: string | null;
  season: number;
  game: number;
  closest_country?: string | null;
}

/** `/submissions/game/{game}/round/{n}` — already scored & placed. */
export interface RawSubmission {
  id: number;
  round: number;
  latitude: number;
  longitude: number;
  place: number;
  /** Exact / within-5km bullseye on the target. */
  '5k': boolean;
  /** 5km from the antipode of the target. */
  antipode_5k: boolean;
  discord_id: string;
  is_tie: boolean;
  game: number;
}

/** `/submissions/user/{discord_id}` — a player's scored guesses across games. */
export interface RawUserSubmission extends RawSubmission {
  season?: number;
}

/** `/pending/{game}` — current-round submissions awaiting scoring. */
export interface RawPending {
  message_id: string;
  timestamp?: string;
  image_url?: string;
  latitude: number;
  longitude: number;
  message?: string;
  /** Discord id of the submitter. */
  player: string;
  approved: boolean | null;
  processed: boolean;
  game: number;
}

// ─── Derived / view shapes ───

export interface Game {
  id: number;
  name: string;
  /** Region label the game scopes guesses to, e.g. "State" (US TPG). */
  admDivisionName: string | null;
  leaderboardLink: string | null;
  /** Discord server the game runs in — carried from the API, not yet surfaced. */
  serverId: string | null;
  /** Submissions channel id — carried from the API, not yet surfaced. */
  submissionsChannel: string | null;
}

export interface Round {
  number: number;
  game: number;
  target: Coordinate;
  season: number;
  ongoing: boolean;
  country: string | null;
  startTs: number | null;
  endTs: number | null;
  water: boolean;
}

/** A scored submission with its computed per-round points attached. */
export interface ScoredSubmission {
  discordId: string;
  coord: Coordinate;
  place: number;
  isTie: boolean;
  is5k: boolean;
  isAntipode5k: boolean;
  /** Great-circle km from the round target (computed). */
  distanceKm: number;
  /** Breakdown of the computed round points. */
  points: RoundPoints;
  /** A current-round submission not yet scored (no points). */
  pending?: boolean;
}

export interface RoundPoints {
  distance: number;
  ranking: number;
  bonus: number;
  total: number;
}

/** A player's aggregate row within one season's standings. */
export interface SeasonStanding {
  discordId: string;
  /** Cleaned display name (falls back to the discord id). */
  name: string;
  rank: number;
  totalPoints: number;
  roundsPlayed: number;
  wins: number;
  podiums: number;
  fives: number;
  /** Mean finishing place across rounds played (lower is better). */
  avgPlace: number;
  bestPlace: number;
}

/** Result of aggregating a whole season (heavy — fans out one request/round). */
export interface SeasonStandingsResult {
  standings: SeasonStanding[];
  roundsTotal: number;
  roundsLoaded: number;
  roundsFailed: number;
}

/** The active round of a game plus its in/pending counts. */
export interface ActiveRound {
  round: Round;
  submitted: number;
  pending: number;
}
