// A page's target store (D47: beside TargetCard): its targets, the target mode and circle radius, and
// the round they were imported from, kept under the keys `<prefix>_targets`, `<prefix>_target_mode`
// and `<prefix>_target_prov`, with the legacy keys it migrates from.
//
// The store takes the storage it keeps them in (`storage`, the services' WidgetStorage; the shell
// passes localStorage). toGeneratedTargets is @tpg-kit/targets', and the page instances are the
// tools' own.
import { createMemo, createSignal, createStore, type StoreSetter } from 'solid-js';
import { parseCoordinate, formatCoordinate } from '@tpg-kit/geo';
import type { Coordinate, TargetMode } from '@tpg-kit/geo';
import type { WidgetStorage } from '../services';
import type { RoundProvenance, TargetEntry } from '../types';

// ========== Factory ==========

function createEmptyTarget(): TargetEntry {
  return {
    id: crypto.randomUUID(),
    input: '',
    coord: null,
    lineEndInput: '',
    lineEnd: null,
  };
}

interface StoredTarget {
  id: string;
  input: string;
  lineEndInput: string;
}

interface StoredTargetMode {
  mode: TargetMode;
  circleRadius: number;
}

/** The targets in the form they are saved in. */
const toStored = (list: readonly TargetEntry[]): StoredTarget[] => list.map((t) => ({ id: t.id, input: t.input, lineEndInput: t.lineEndInput }));

/**
 * Create an independent target store scoped to a localStorage key prefix.
 * Each page group (closest, midpoint) gets its own instance.
 *
 * @param storage where it keeps them (a page passes `localStorage`).
 */
export function createTargetStore(storagePrefix: string, storage: WidgetStorage) {
  const TARGETS_KEY = `${storagePrefix}_targets`;
  const TARGET_MODE_KEY = `${storagePrefix}_target_mode`;
  const PROVENANCE_KEY = `${storagePrefix}_target_prov`;

  const first = [createEmptyTarget()];
  const [targets, writeTargets] = createStore<TargetEntry[]>(first);

  // The list as the newest write left it, in the form it is saved in: what a save stores, and what
  // removeTarget counts. Neither reads the store. The store shows a write at Solid's flush, and while
  // Solid holds a tick (an on-screen async memo that reads the targets is asking again: docs/solid.md,
  // "held") only when the answer lands: a save that read the list back would store the one from
  // before the edit, and nothing would save again. Only a setter's draft has every write made so
  // far, a held one too, so every write to the store goes through setTargets, which keeps what its
  // draft holds.
  let latest = toStored(first);
  const setTargets: StoreSetter<TargetEntry[]> = (change) =>
    writeTargets((draft) => {
      const replaced = change(draft);
      latest = toStored(Array.isArray(replaced) ? replaced : draft);
      return replaced;
    });

  // The mode and the radius, each twice: in a signal for what renders from it, and in `now` for
  // saveTargetModeSettings, which a page calls straight after setting one, before the signal shows it.
  const now: StoredTargetMode = { mode: 'point', circleRadius: 500 };
  const [targetMode, setTargetModeSignal] = createSignal<TargetMode>(now.mode);
  const [circleRadius, setCircleRadiusSignal] = createSignal(now.circleRadius);
  function setTargetMode(mode: TargetMode) {
    now.mode = mode;
    setTargetModeSignal(mode);
  }
  function setCircleRadius(km: number) {
    now.circleRadius = km;
    setCircleRadiusSignal(km);
  }

  // Round provenance lives with the targets: pages sharing this store (e.g.
  // midpoint single + multi) see the same "imported from round X" state.
  const [provenance, setProvenanceSignal] = createSignal<RoundProvenance | null>(null);

  function setProvenance(p: RoundProvenance | null) {
    setProvenanceSignal(p);
    try {
      if (p) storage.setItem(PROVENANCE_KEY, JSON.stringify(p));
      else storage.removeItem(PROVENANCE_KEY);
    } catch {}
  }

  // ========== Derived ==========

  const validTargets = createMemo(() => targets.filter((t) => t.coord !== null) as (TargetEntry & { coord: Coordinate })[]);

  const firstTargetCoord = createMemo(() => {
    const valid = validTargets();
    return valid.length > 0 ? valid[0].coord : null;
  });

  // ========== CRUD ==========
  //
  // Each change queues its save, a microtask behind the write as it always was (the pages'
  // recordings hold the order their storage is written in). What the save stores is `latest`, which
  // has the change whatever the flush does.

  /** Adds an empty target and returns it: the list shows it at the next flush. */
  function addTarget(): TargetEntry {
    const added = createEmptyTarget();
    setTargets((list) => {
      list.push(added);
    });
    queueMicrotask(saveTargets);
    return added;
  }

  /** Removes the target with this id, never the last one left (by `latest`: two removes in one tick leave one). */
  function removeTarget(id: string) {
    if (latest.length <= 1) return;
    setTargets((list) => {
      const i = list.findIndex((t) => t.id === id);
      if (i >= 0) list.splice(i, 1);
    });
    queueMicrotask(saveTargets);
  }

  /** Changes the target with this id, in place. */
  function patchTarget(id: string, patch: Partial<TargetEntry>) {
    setTargets((list) => {
      for (const t of list) if (t.id === id) Object.assign(t, patch);
    });
  }

  /** Remove every target at once, leaving a single empty entry to type into. */
  function clearTargets() {
    setTargets(() => [createEmptyTarget()]);
    setProvenance(null);
    queueMicrotask(saveTargets);
  }

  function updateTargetInput(id: string, input: string) {
    const coord = parseCoordinate(input);
    patchTarget(id, { input, coord });
    queueMicrotask(saveTargets);
  }

  function updateTargetLineEnd(id: string, input: string) {
    const lineEnd = parseCoordinate(input);
    patchTarget(id, { lineEndInput: input, lineEnd });
    queueMicrotask(saveTargets);
  }

  function setTargetCoord(id: string, coord: Coordinate) {
    const input = formatCoordinate(coord.lat, coord.lng, 6);
    patchTarget(id, { input, coord });
    queueMicrotask(saveTargets);
  }

  function setTargetLineEndCoord(id: string, coord: Coordinate) {
    const input = formatCoordinate(coord.lat, coord.lng, 6);
    patchTarget(id, { lineEndInput: input, lineEnd: coord });
    queueMicrotask(saveTargets);
  }

  function bulkImportTargets(entries: { input: string; lineEndInput: string }[]) {
    const restored: TargetEntry[] = entries.map((e) => ({
      id: crypto.randomUUID(),
      input: e.input,
      coord: parseCoordinate(e.input),
      lineEndInput: e.lineEndInput,
      lineEnd: parseCoordinate(e.lineEndInput),
    }));
    setTargets(() => restored);
    queueMicrotask(saveTargets);
  }

  // ========== Persistence ==========

  /** Saves the targets as the newest write left them (`latest`), shown yet or not. */
  function saveTargets() {
    try {
      storage.setItem(TARGETS_KEY, JSON.stringify(latest));
    } catch (e) {
      console.warn('Failed to save targets:', e);
    }
  }

  function saveTargetModeSettings() {
    try {
      storage.setItem(TARGET_MODE_KEY, JSON.stringify(now));
    } catch (e) {
      console.warn('Failed to save target mode settings:', e);
    }
  }

  function loadTargets() {
    try {
      const rawProv = storage.getItem(PROVENANCE_KEY);
      if (rawProv) setProvenanceSignal(JSON.parse(rawProv));
    } catch {}
    try {
      const stored = storage.getItem(TARGETS_KEY);
      if (stored) {
        const data: StoredTarget[] = JSON.parse(stored);
        if (Array.isArray(data) && data.length > 0) {
          const restored: TargetEntry[] = data.map((d) => ({
            id: d.id || crypto.randomUUID(),
            input: d.input || '',
            coord: parseCoordinate(d.input || ''),
            lineEndInput: d.lineEndInput || '',
            lineEnd: parseCoordinate(d.lineEndInput || ''),
          }));
          setTargets(() => restored);
          return;
        }
      }

      // Migration: check legacy keys (only for closest, which was the original)
      if (storagePrefix === 'tpg_closest') {
        const oldTarget = storage.getItem('tpg_target_coords');
        if (oldTarget) {
          const coord = parseCoordinate(oldTarget);
          const entry: TargetEntry = {
            id: crypto.randomUUID(),
            input: oldTarget,
            coord,
            lineEndInput: '',
            lineEnd: null,
          };
          const oldLineEnd = storage.getItem('tpg_closest_line_end');
          if (oldLineEnd) {
            entry.lineEndInput = oldLineEnd;
            entry.lineEnd = parseCoordinate(oldLineEnd);
          }
          setTargets(() => [entry]);
          queueMicrotask(saveTargets);
        }
      }

      // Migration: check old shared key (for midpoint, which used to share)
      if (storagePrefix === 'tpg_midpoint') {
        const oldShared = storage.getItem('tpg_targets');
        if (oldShared) {
          const data: StoredTarget[] = JSON.parse(oldShared);
          if (Array.isArray(data) && data.length > 0) {
            const restored: TargetEntry[] = data.map((d) => ({
              id: d.id || crypto.randomUUID(),
              input: d.input || '',
              coord: parseCoordinate(d.input || ''),
              lineEndInput: '',
              lineEnd: null,
            }));
            setTargets(() => restored);
            queueMicrotask(saveTargets);
          }
        }
      }
    } catch (e) {
      console.warn('Failed to load targets:', e);
    }
  }

  function loadTargetModeSettings() {
    try {
      // Try scoped key first, fall back to old shared key
      const stored = storage.getItem(TARGET_MODE_KEY) || (storagePrefix === 'tpg_closest' ? storage.getItem('tpg_closest_target_mode') : null);
      if (!stored) return;

      const data: StoredTargetMode = JSON.parse(stored);
      if (data.mode && ['point', 'line', 'circle'].includes(data.mode)) {
        setTargetMode(data.mode);
      }
      if (typeof data.circleRadius === 'number' && data.circleRadius > 0) {
        setCircleRadius(data.circleRadius);
      }
    } catch (e) {
      console.warn('Failed to load target mode settings:', e);
    }
  }

  return {
    targets,
    setTargets,
    targetMode,
    setTargetMode,
    circleRadius,
    setCircleRadius,
    provenance,
    setProvenance,
    validTargets,
    firstTargetCoord,
    addTarget,
    removeTarget,
    clearTargets,
    updateTargetInput,
    updateTargetLineEnd,
    setTargetCoord,
    setTargetLineEndCoord,
    bulkImportTargets,
    saveTargets,
    saveTargetModeSettings,
    loadTargets,
    loadTargetModeSettings,
  };
}
