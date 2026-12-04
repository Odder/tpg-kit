// A page's target store (D47: beside TargetCard): its targets, the target mode and circle radius, and
// the round they were imported from, kept under the keys `<prefix>_targets`, `<prefix>_target_mode`
// and `<prefix>_target_prov`, with the legacy keys it migrates from.
//
// The store takes the storage it keeps them in (`storage`, the services' WidgetStorage; the shell
// passes localStorage). toGeneratedTargets is @tpg-kit/targets', and the page instances are the
// tools' own.
import { createSignal, createMemo } from 'solid-js';
import { createStore } from 'solid-js/store';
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

  const [targets, setTargets] = createStore<TargetEntry[]>([createEmptyTarget()]);

  const [targetMode, setTargetMode] = createSignal<TargetMode>('point');
  const [circleRadius, setCircleRadius] = createSignal(500);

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

  function addTarget() {
    setTargets((prev) => [...prev, createEmptyTarget()]);
    queueMicrotask(saveTargets);
  }

  function removeTarget(id: string) {
    if (targets.length <= 1) return;
    setTargets((prev) => prev.filter((t) => t.id !== id));
    queueMicrotask(saveTargets);
  }

  /** Remove every target at once, leaving a single empty entry to type into. */
  function clearTargets() {
    setTargets([createEmptyTarget()]);
    setProvenance(null);
    queueMicrotask(saveTargets);
  }

  function updateTargetInput(id: string, input: string) {
    const coord = parseCoordinate(input);
    setTargets(
      (t) => t.id === id,
      (prev) => ({ ...prev, input, coord }),
    );
    queueMicrotask(saveTargets);
  }

  function updateTargetLineEnd(id: string, input: string) {
    const lineEnd = parseCoordinate(input);
    setTargets(
      (t) => t.id === id,
      (prev) => ({ ...prev, lineEndInput: input, lineEnd }),
    );
    queueMicrotask(saveTargets);
  }

  function setTargetCoord(id: string, coord: Coordinate) {
    const input = formatCoordinate(coord.lat, coord.lng, 6);
    setTargets(
      (t) => t.id === id,
      (prev) => ({ ...prev, input, coord }),
    );
    queueMicrotask(saveTargets);
  }

  function setTargetLineEndCoord(id: string, coord: Coordinate) {
    const input = formatCoordinate(coord.lat, coord.lng, 6);
    setTargets(
      (t) => t.id === id,
      (prev) => ({ ...prev, lineEndInput: input, lineEnd: coord }),
    );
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
    setTargets(restored);
    queueMicrotask(saveTargets);
  }

  // ========== Persistence ==========

  function saveTargets() {
    try {
      const data: StoredTarget[] = targets.map((t) => ({
        id: t.id,
        input: t.input,
        lineEndInput: t.lineEndInput,
      }));
      storage.setItem(TARGETS_KEY, JSON.stringify(data));
    } catch (e) {
      console.warn('Failed to save targets:', e);
    }
  }

  function saveTargetModeSettings() {
    try {
      const data: StoredTargetMode = {
        mode: targetMode(),
        circleRadius: circleRadius(),
      };
      storage.setItem(TARGET_MODE_KEY, JSON.stringify(data));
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
          setTargets(restored);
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
          setTargets([entry]);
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
            setTargets(restored);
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
