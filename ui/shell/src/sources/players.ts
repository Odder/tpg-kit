/**
 * Player data facade.
 *
 * Routes the app's player/submission lookups to either the local CSV folder or
 * the imported tracker dataset, based on the `playerSource` setting. Ids are
 * prefixed (`local:` / `tracker:`) so per-id lookups (restore, point loading)
 * route correctly regardless of the current setting; the player *list* follows
 * the active source. Consumers import these instead of any concrete source.
 *
 * The tracker dataset itself is a merge of the community trackers sheet and the
 * official TPG API, combined at import time (see `lib/data/official-import.ts`),
 * so this facade stays a thin router — both worlds already live in one index.
 */

import type { Point } from '@tpg-kit/geo';
import type { User } from '@tpg-kit/import';
import { playerSource } from '../settings/settings';
import { isLocalId, localIdToName, listLocalPlayers, loadLocalPlayerPoints, clearLocalCache } from '@tpg-kit/browser/players';
import { isTrackerId, trackerIdToName, listTrackerPlayers, loadTrackerPlayerPoints } from './tracker-source';
import { initTracker } from '../tracker/tracker';

export type { User } from '@tpg-kit/import';
// Pure, list-based fuzzy search. No routing needed.
export {
  fuzzySearchPlayers,
  fuzzySearchPlayersScored,
  fuzzySearchUsers,
  relevanceScore,
  relevanceThreshold,
  type ScoredPlayer,
} from '@tpg-kit/import';

export async function fetchPlayers(forceRefresh = false): Promise<User[]> {
  if (playerSource() === 'local') return listLocalPlayers(forceRefresh);
  await initTracker();
  return listTrackerPlayers();
}

export async function fetchSubmissions(id: string): Promise<Point[]> {
  if (isLocalId(id)) return loadLocalPlayerPoints(id);
  if (isTrackerId(id)) {
    await initTracker();
    return loadTrackerPlayerPoints(id);
  }
  return [];
}

export async function fetchPlayerData(id: string): Promise<{
  discord_id: string;
  name: string;
  username: string;
  points: Point[];
}> {
  if (isLocalId(id)) {
    const points = await loadLocalPlayerPoints(id);
    const name = localIdToName(id);
    return { discord_id: id, name, username: name, points };
  }
  if (isTrackerId(id)) {
    await initTracker();
    const points = loadTrackerPlayerPoints(id);
    const name = trackerIdToName(id);
    return { discord_id: id, name, username: name, points };
  }
  return { discord_id: id, name: '', username: '', points: [] };
}

/**
 * Best-effort match of a display name to a pickable player (name / username /
 * alias). Used to deep-link a player by name (e.g. from the Games section) into
 * the data loader so their full tracker dataset loads.
 */
export async function findPlayerByName(name: string): Promise<User | null> {
  const target = normalizeForMatch(name);
  if (!target) return null;
  const players = await fetchPlayers();
  return (
    players.find((p) => normalizeForMatch(p.name) === target || normalizeForMatch(p.username) === target) ??
    players.find((p) => p.aliases?.some((a) => normalizeForMatch(a) === target)) ??
    null
  );
}

function normalizeForMatch(s: string): string {
  return (
    (s ?? '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/\p{M}/gu, '') // fold accents (José → jose)
      // Keep letters/numbers of ANY script (Cyrillic, Greek, CJK…), dropping only
      // punctuation/spaces/emoji. The old [^a-z0-9] deleted every non-ASCII char,
      // so a Cyrillic-only name like "Игрок" collapsed to "" and never matched.
      .replace(/[^\p{L}\p{N}]/gu, '')
  );
}

export async function getPlayerById(id: string): Promise<User | null> {
  if (isLocalId(id)) {
    const players = await listLocalPlayers();
    return players.find((p) => p.discord_id === id) ?? null;
  }
  if (isTrackerId(id)) {
    await initTracker();
    return listTrackerPlayers().find((p) => p.discord_id === id) ?? null;
  }
  return null;
}

export function clearAllUserCache(): void {
  clearLocalCache();
}

// Convenience aliases mirroring the retired player API's naming.
export const fetchUserList = fetchPlayers;
export const fetchUserPoints = fetchSubmissions;
