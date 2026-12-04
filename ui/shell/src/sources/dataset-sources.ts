// loadEditorFilePoints. It reads the tracker store (through ./points), so it's the shell's; the rest
// of the dataset sources (the pickers' list, the id mapping, the recents) are
// @tpg-kit/browser/datasets'.
import { migrateLegacyFiles, resolveEditorFileId } from '@tpg-kit/browser/datasets';
import type { Point } from '@tpg-kit/geo';
import { loadDatasetPointsWithRounds } from './points';

/** A dataset's points (tracker rounds attached, for popups). Null when it no longer exists. */
export async function loadEditorFilePoints(id: string): Promise<Point[] | null> {
  await migrateLegacyFiles();
  return loadDatasetPointsWithRounds(resolveEditorFileId(id));
}
