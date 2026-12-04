/**
 * The I/O half of tracker-linked datasets: fetching a player's current tracker
 * points, and syncing a saved dataset without the editor open (My CSV's live
 * publish uses this so the published CSV follows the tracker too).
 */
import { loadDataset, saveDataset } from '@tpg-kit/browser/datasets';
import type { Point } from '@tpg-kit/geo';
import { openWorking, placedCount, spotOccurrences, syncWithTracker, type PlayerLink, type PointOccurrence } from '@tpg-kit/import';
import { fetchSubmissions } from './players';
import { isTrackerId } from './tracker-source';
import { initTracker, trackerMeta, trackerReady } from '../tracker/tracker';

/** The player's points, or null when the tracker isn't loaded in this browser (never sync against nothing). */
export async function linkedPoints(link: PlayerLink): Promise<Point[] | null> {
  if (isTrackerId(link.playerId)) {
    await initTracker();
    if (!trackerReady()) return null;
  }
  return fetchSubmissions(link.playerId);
}

/**
 * Spot key → the tracker's rounds there for a linked player (servers and all),
 * or null when there's no tracker to ask in this browser. Tracker players
 * only: a local-folder player's points carry no rounds, and reading the
 * folder could ask for permission.
 */
export async function linkedRounds(link: PlayerLink): Promise<Map<string, PointOccurrence[]> | null> {
  if (!isTrackerId(link.playerId)) return null;
  const points = await linkedPoints(link).catch(() => null);
  return points ? spotOccurrences(points) : null;
}

/** Has the tracker been re-imported since this link last synced? */
export function trackerNewerThan(syncedAt: number): boolean {
  const importedAt = trackerMeta()?.importedAt ?? 0;
  return importedAt > syncedAt;
}

/** Sync a saved dataset in the background. Resolves true when it changed and was saved. */
export async function syncSavedDataset(id: string): Promise<boolean> {
  const loaded = await loadDataset(id);
  const link = loaded?.ds.link;
  if (!loaded || !link) return false;
  const points = await linkedPoints(link);
  if (!points) return false;
  const w = openWorking(loaded.ds, loaded.lat, loaded.lng);
  const out = syncWithTracker(w, points, new Set(link.hidden));
  link.syncedAt = Date.now();
  await saveDataset(w.ds, placedCount(w), { lat: w.lat, lng: w.lng });
  return out.changed;
}
