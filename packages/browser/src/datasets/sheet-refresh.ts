// Refreshing a saved, sheet-linked dataset with the editor closed: refreshSavedFromSheet and
// RefreshOutcome. The rest of the sheet link is @tpg-kit/import's. @tpg-kit/import's fetchSheet
// takes the fetch, so this takes one too; it defaults to the global, read at each call.

import { fetchSheet, mergeSheet, openWorking, placedCount, prepareRefresh, type FetchLike } from '@tpg-kit/import';
import { loadDataset, saveDataset } from './store';

export type RefreshOutcome = 'changed' | 'same' | 'none';

/**
 * Refresh a SAVED dataset from its sheet without the editor open (My CSV does
 * this when you visit, so the published CSV follows the sheet). Only a real
 * change bumps modifiedAt — which is what makes My CSV republish.
 */
export async function refreshSavedFromSheet(id: string, fetch: FetchLike = globalThis.fetch): Promise<RefreshOutcome> {
  const loaded = await loadDataset(id);
  const sheet = loaded?.ds.sheet;
  if (!loaded || !sheet) return 'none';
  const { text } = await fetchSheet(sheet.url, fetch);
  const { ds } = loaded;
  const w = openWorking(ds, loaded.lat, loaded.lng);
  const modifiedBefore = ds.modifiedAt;
  const out = mergeSheet(w, prepareRefresh(text, ds.headers, ds.roles), sheet);
  if (!out.changed) ds.modifiedAt = modifiedBefore; // a re-read alone republishes nothing
  await saveDataset(w.ds, placedCount(w), { lat: w.lat, lng: w.lng });
  return out.changed ? 'changed' : 'same';
}
