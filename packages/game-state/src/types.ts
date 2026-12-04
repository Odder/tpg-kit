// Types mirroring the "TPG Game-State Standard" (see standard-schema/SPEC.md).
//
// The standard speaks `{ lat, lon }`; the rest of this app speaks `{ lat, lng }`.
// We convert at parse time so everything downstream uses the app's Coordinate.
import type { Coordinate } from '@tpg-kit/base';

export type StdTarget = { type: 'point'; at: Coordinate } | { type: 'line'; path: Coordinate[] } | { type: 'area'; area: Coordinate[] };

export interface StdPhoto {
  url: string;
  at: Coordinate;
  /** Optional member id (one of the submitting team's `members`). */
  by?: string;
  ext?: Record<string, unknown>;
}

export interface StdSubmission {
  /** Owning participant's id. */
  by: string;
  photos: StdPhoto[];
  /** Render hint for collapsing photos into one marker (e.g. `midpoint`). */
  aggregate?: string;
  /** Opaque score; the standard never interprets it. */
  score?: number;
  ext?: Record<string, unknown>;
}

export interface StdRound {
  id: string;
  title: string;
  startsAt?: string | null;
  endsAt?: string | null;
  targets: StdTarget[];
  submissions: StdSubmission[];
  ext?: Record<string, unknown>;
}

export interface StdParticipant {
  id: string;
  name: string;
  /** Present → a team. Absent → a solo player. */
  members?: string[];
  ext?: Record<string, unknown>;
}

export interface StdGame {
  tpgVersion: string;
  id: string;
  title: string;
  mode: string;
  season?: number;
  subSeason?: string;
  createdAt?: string;
  startsAt?: string | null;
  endsAt?: string | null;
  participants: StdParticipant[];
  rounds: StdRound[];
  ext?: Record<string, unknown>;
}

export interface ParseResult {
  games: StdGame[];
  /** Fatal problems that prevented a document from being read. */
  errors: string[];
  /** Non-fatal problems (still rendered): bad references, out-of-range coords… */
  warnings: string[];
}
