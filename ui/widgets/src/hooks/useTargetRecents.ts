/**
 * useTargetRecents — recent target *states*, shared globally across pages.
 *
 * One entry per settled target set: all targets (including line ends), the
 * target mode, circle radius and round provenance. Restoring an entry brings
 * the whole state back at once — a 15-target session is one entry, not 15.
 *
 * Entries are deduped by a coordinate signature; re-creating a known set
 * bumps it to the top. The legacy per-coordinate history
 * (`tpg_target_history`) is migrated into single-target states on first load.
 */

import { createSignal } from 'solid-js';
import { parseCoordinate } from '@tpg-kit/geo';
import type { Coordinate, TargetMode } from '@tpg-kit/geo';
import { useServices, type WidgetStorage } from '../services';
import type { RoundProvenance } from '../types';

const STORAGE_KEY = 'tpg_target_recents';
const LEGACY_HISTORY_KEY = 'tpg_target_history';
const MAX_RECENTS = 8;

export interface TargetRecentState {
  /** Order-insensitive signature of the target set (dedupe + edit detection). */
  sig: string;
  targets: { input: string; lineEndInput: string }[];
  mode: TargetMode;
  circleRadius: number;
  provenance: RoundProvenance | null;
  ts: number;
}

/**
 * Order-insensitive signature of a target set. Includes line ends so two sets
 * with the same starts but different ends stay distinct.
 */
export function sigOfEntries(entries: { coord: Coordinate | null; lineEnd?: Coordinate | null }[]): string {
  return entries
    .flatMap((e) => {
      if (!e.coord) return [];
      const start = `${e.coord.lat.toFixed(4)},${e.coord.lng.toFixed(4)}`;
      return [e.lineEnd ? `${start}>${e.lineEnd.lat.toFixed(4)},${e.lineEnd.lng.toFixed(4)}` : start];
    })
    .sort()
    .join('|');
}

function load(storage: WidgetStorage): TargetRecentState[] {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return migrateLegacyHistory(storage);
}

/** Old history entries were single coordinates — each becomes a 1-target state. */
function migrateLegacyHistory(storage: WidgetStorage): TargetRecentState[] {
  try {
    const raw = storage.getItem(LEGACY_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const migrated: TargetRecentState[] = [];
    for (const e of parsed) {
      if (typeof e?.input !== 'string') continue;
      const coord = parseCoordinate(e.input);
      if (!coord) continue;
      migrated.push({
        sig: sigOfEntries([{ coord }]),
        targets: [{ input: e.input, lineEndInput: '' }],
        mode: 'point',
        circleRadius: 500,
        provenance: null,
        ts: typeof e.timestamp === 'number' ? e.timestamp : Date.now(),
      });
    }
    const result = migrated.slice(0, MAX_RECENTS);
    save(result, storage);
    return result;
  } catch {
    return [];
  }
}

function save(recents: TargetRecentState[], storage: WidgetStorage) {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(recents));
  } catch (e) {
    console.warn('Failed to save target recents:', e);
  }
}

export function useTargetRecents() {
  const { storage } = useServices();
  const [recents, setRecents] = createSignal<TargetRecentState[]>(load(storage));

  /** Re-read from storage — other picker instances may have written since. */
  function refresh() {
    setRecents(load(storage));
  }

  function pushRecent(state: TargetRecentState) {
    const next = [state, ...load(storage).filter((r) => r.sig !== state.sig)].slice(0, MAX_RECENTS);
    setRecents(next);
    save(next, storage);
  }

  function removeRecent(ts: number) {
    const next = load(storage).filter((r) => r.ts !== ts);
    setRecents(next);
    save(next, storage);
  }

  return { recents, refresh, pushRecent, removeRecent };
}
