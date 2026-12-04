// Proximity's own types: GroupLeaderboardResult and MemberLeaderboardResult, with the types they name
// from @tpg-kit/geo (the other shared types are @tpg-kit/geo's, @tpg-kit/base's, @tpg-kit/import's and
// @tpg-kit/widgets').
import type { ClosestGroup, ClosestGroupMember, Point } from '@tpg-kit/geo';

export interface GroupLeaderboardResult {
  group: ClosestGroup;
  /** The best enabled member (null when the group has no enabled members with points). */
  bestMember: ClosestGroupMember | null;
  /** The best point of the best member, or null when empty. */
  closestPoint: Point | null;
  /** Infinity when the group has no enabled members with points. */
  distanceToTarget: number;
  distanceToAntipode: number;
  isInAntipodeZone: boolean;
  matchedTargetIndex?: number;
}

/**
 * Flat per-member best result — one row per enabled member with data.
 * Powers the "All players" leaderboard filter and the derived groupLeaderboard.
 */
export interface MemberLeaderboardResult {
  group: ClosestGroup;
  member: ClosestGroupMember;
  closestPoint: Point;
  distanceToTarget: number;
  distanceToAntipode: number;
  isInAntipodeZone: boolean;
  matchedTargetIndex?: number;
}
