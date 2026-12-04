/** A saved dataset as the plain points the rest of the app consumes. */
import { loadDataset } from '@tpg-kit/browser/datasets';
import type { Point } from '@tpg-kit/geo';
import { openWorking, toPoints, withTrackerRounds } from '@tpg-kit/import';
import { linkedRounds } from './player-link-sync';

export async function loadDatasetPoints(id: string): Promise<Point[] | null> {
  const loaded = await loadDataset(id);
  if (!loaded) return null;
  return toPoints(openWorking(loaded.ds, loaded.lat, loaded.lng));
}

/**
 * The same points as a map shows them: rows that are tracker spots carry their
 * rounds as occurrences — the tracker's own when it's loaded here, so they
 * read exactly like the tracker point (grouped per server).
 */
export async function loadDatasetPointsWithRounds(id: string): Promise<Point[] | null> {
  const loaded = await loadDataset(id);
  if (!loaded) return null;
  const points = toPoints(openWorking(loaded.ds, loaded.lat, loaded.lng));
  const bySpot = loaded.ds.link ? await linkedRounds(loaded.ds.link) : null;
  return withTrackerRounds(points, bySpot);
}
