import type { Point } from '@tpg-kit/geo';
import type { User } from './user';
import { matchPlayersToUsers, type PlayerSource } from './excel-parser';

/**
 * A player on a hand-picked roster: who they matched (if anyone) and their
 * dataset. Built from a pasted name list by `matchRosterNames`.
 */
export interface RosterPlayer {
  id: string;
  name: string; // display name
  username: string; // for fuzzy-matching submissions
  user: User | null; // matched identity (null for unmatched / ad-hoc CSV)
  collection: Point[];
}

export function playerFromUser(user: User, points: Point[]): RosterPlayer {
  return {
    id: `u:${user.discord_id}`,
    name: user.name || user.username,
    username: user.username || user.name,
    user,
    collection: points,
  };
}

/**
 * Bulk-load a roster from a list of names: fuzzy-match each, then load all
 * datasets in parallel (sequential awaits over a network make this crawl).
 */
export async function loadRosterFromNames(names: string[], source: PlayerSource): Promise<RosterPlayer[]> {
  return (await matchRosterNames(names, source)).players;
}

/** `loadRosterFromNames`, also reporting the names that matched nobody. */
export async function matchRosterNames(names: string[], source: PlayerSource): Promise<{ players: RosterPlayer[]; unmatched: string[] }> {
  const rows = names.map((playerName) => ({ playerName }));
  const matches = await matchPlayersToUsers(rows, source);
  const unmatched = matches.filter((m) => !m.playerUser).map((m) => m.playerName);

  // Dedupe matched users by id so we load each dataset once.
  const uniq = new Map<string, User>();
  for (const m of matches) if (m.playerUser) uniq.set(m.playerUser.discord_id, m.playerUser);

  const players = await Promise.all(
    [...uniq.values()].map(async (user) => {
      let points: Point[] = [];
      try {
        points = await source.fetchUserPoints(user.discord_id);
      } catch {
        /* dataset unavailable */
      }
      return playerFromUser(user, points);
    }),
  );
  return { players, unmatched };
}
