import type { Coordinate } from '@tpg-kit/base';
import type { PointOccurrence } from './occurrence';

export type { Coordinate };

export interface Point extends Coordinate {
  radius?: number;
  description?: string;
  location?: string; // Formatted location: "🇺🇸 United States, California"
  /** Extra fields from the data source (CSV columns, etc.) */
  metadata?: Record<string, string | number>;
  /** Where this point has been used (game and round occurrences) */
  occurrences?: PointOccurrence[];
}

export interface ReflectionResult extends Coordinate {
  source: Coordinate;
  distance: number;
  type: 'good' | 'antipodal' | 'too-far';
}

export interface CombinationResult {
  pointA: Point;
  pointB: Point;
  midpoint: Point; // Can include location
  distanceAB: number; // Distance between A and B
  distanceToTarget?: number; // Optional - only when target is set
  matchedTargetIndex?: number; // Which target was closest (multi-target)
}

export type TargetMode = 'point' | 'line' | 'circle';

export interface PlayerData {
  source: 'user' | 'csv' | 'community' | null;
  name: string; // Display name (user name or filename)
  discordId?: string; // For user source
  /** For community source: the uploader's Discord ID (used as the R2 key). */
  communityId?: string;
  points: Point[];
}

export interface ClosestGroupMember {
  id: string;
  name: string;
  enabled: boolean;
  data: PlayerData;
}

export interface ClosestGroup {
  id: string;
  name: string;
  color: string;
  members: ClosestGroupMember[];
}

export interface Team {
  id: string;
  name: string;
  color: string;
  playerA: PlayerData;
  playerB: PlayerData;
}

export interface ClosestPlayer {
  id: string;
  name: string;
  color: string;
  data: PlayerData;
}

export interface ClosestPointResult {
  point: Point;
  distanceToTarget: number;
  distanceToAntipode: number;
  isInAntipodeZone: boolean;
  matchedTargetIndex?: number;
}

export interface PlayerLeaderboardResult {
  player: ClosestPlayer;
  closestPoint: Point;
  distanceToTarget: number;
  distanceToAntipode: number;
  isInAntipodeZone: boolean;
  matchedTargetIndex?: number;
}

export interface TeamLeaderboardResult {
  team: Team;
  pointA: Point;
  pointB: Point;
  midpoint: Point;
  distanceToTarget: number;
  distanceAB: number;
  matchedTargetIndex?: number;
}
