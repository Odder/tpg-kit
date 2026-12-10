// What a layer component made on its map: under which id, on which map, and the listeners it added.
//
// A layer is made once and then updated (docs/solid.md, "An object made once and then updated"):
// its effect makes the source, the MapLibre layers and the listeners when they aren't there, and
// updates them when they are. What it made belongs to the id and the map it was made under:
//
// - A change of id is a remake. What was made under the old id comes down (its listeners off, its
//   layers and its source removed), and the run makes it again under the new one, in its written
//   place (src/place.ts).
// - Rows of a <For> whose ids come from their index trade ids when a row comes or goes, and a row
//   can take an id before the row that had it lets it go (a row added at the top runs first). A
//   run whose id another layer component still holds waits for it to let go (its own remake, or its
//   unmount), and makes its layers then. So two components never share a source, and none takes
//   down what another has made since.
// - A run that ends with the map gone or its style reloading takes its listeners off. A new style
//   drops the sources and the layers but not the listeners, so the layer made again after it has
//   exactly one of each. Nothing is held any more: the layers went with the style (or the map).
// - The teardown at unmount takes down what was made, under the id it was made under, whatever the
//   id prop says by then.
import type * as maplibregl from 'maplibre-gl';
import { forgetPlace, type LayerPlace } from './place';

/** A layer component's names on the map for one id: its source, and its layers in the order they come off. */
export interface MadeNames {
  source: string;
  layers: string[];
}

/** How a ready run stands: its layers are to be made (or found) now, are made already, or wait for an id another component holds. */
export type Claim = 'fresh' | 'held' | 'waiting';

export interface Made {
  /** Whether the layers are made (or found) on `m` under `id`: until they are, a run reads what only making them uses. */
  holds(m: maplibregl.Map, id: string): boolean;
  /**
   * At the start of a ready run: takes `id` on `m`. What was made under another id, or on another
   * map, comes down first. 'fresh' when the layers are to be made or found now (the listeners go
   * on then), 'held' when they're this component's already, 'waiting' when another layer
   * component holds the id: `retry` runs once that one lets it go.
   */
  claim(m: maplibregl.Map, id: string, retry: () => void): Claim;
  /** `m.on(type, layer, fn)`, taken off again when what was made comes down or the run ends. */
  on<T extends keyof maplibregl.MapLayerEventType>(type: T, layer: string, fn: (e: maplibregl.MapLayerEventType[T] & object) => void): void;
  /** `m.on(type, fn)`, on the map itself, taken off the same way. */
  on<T extends keyof maplibregl.MapEventType>(type: T, fn: (e: maplibregl.MapEventType[T] & object) => void): void;
  /** The run ended with the map gone or its style reloading: the listeners come off, and nothing is held. */
  lost(): void;
  /** At unmount: the listeners off, and what was made taken down under the id it was made under. */
  remove(): void;
}

/** Who holds each source name on a map, and who waits for it, in the order they asked. */
interface Slot {
  holder: Holder | null;
  waiting: Holder[];
}
interface Holder {
  wake(): void;
}
const slots = new WeakMap<maplibregl.Map, Map<string, Slot>>();

function slotOf(m: maplibregl.Map, source: string): Slot {
  let onMap = slots.get(m);
  if (!onMap) slots.set(m, (onMap = new Map()));
  let slot = onMap.get(source);
  if (!slot) onMap.set(source, (slot = { holder: null, waiting: [] }));
  return slot;
}

/**
 * What a layer component made, for its one effect and its teardown. Made once, in the component's
 * setup, beside its place: `names` gives its source and layers for an id.
 *
 *   const made = createMade(place, (id) => ({ source: `${id}-source`, layers: [`${id}-layer`] }));
 *   createEffect(
 *     () => (… make: made.holds(m, id) ? null : { … }),
 *     function apply(next) {
 *       if (!next.m) return made.lost();
 *       const claim = made.claim(next.m, next.id, () => apply(next));
 *       if (claim === 'waiting') return;
 *       … update, or make with place.add …
 *       if (claim === 'fresh' && next.make) made.on('click', layerId, onClick);
 *     },
 *   );
 *   onSettled(() => () => made.remove());
 */
export function createMade(place: LayerPlace, names: (id: string) => MadeNames): Made {
  /** What this component holds: the map and the id its layers are (or are being) made under. */
  let at: { m: maplibregl.Map; id: string } | null = null;
  /** The id whose layers the place lists: a run under another id starts the list again. */
  let placedAs: string | null = null;
  /** What takes each listener off again, in the order they went on. */
  let listeners: (() => void)[] = [];
  /** The slot this component waits for, and what it runs when it gets it. */
  let waiting: { slot: Slot; retry: () => void } | null = null;

  const me: Holder = {
    wake() {
      const retry = waiting?.retry;
      waiting = null;
      retry?.();
    },
  };

  /** Every listener off, the newest first. */
  function off() {
    for (const take of listeners.reverse()) take();
    listeners = [];
  }

  function stopWaiting() {
    if (!waiting) return;
    waiting.slot.waiting = waiting.slot.waiting.filter((h) => h !== me);
    waiting = null;
  }

  /** Takes down what was made (listeners, layers, source) and lets the id go to whoever waits for it. */
  function release() {
    if (!at) return;
    off();
    const { m, id } = at;
    at = null;
    const { source, layers } = names(id);
    for (const layer of layers) if (m.getLayer(layer)) m.removeLayer(layer);
    if (m.getSource(source)) m.removeSource(source);
    forgetPlace(place);
    placedAs = null;
    const slot = slotOf(m, source);
    if (slot.holder !== me) return;
    slot.holder = null;
    slot.waiting.shift()?.wake();
  }

  function on<T extends keyof maplibregl.MapLayerEventType>(type: T, layer: string, fn: (e: maplibregl.MapLayerEventType[T] & object) => void): void;
  function on<T extends keyof maplibregl.MapEventType>(type: T, fn: (e: maplibregl.MapEventType[T] & object) => void): void;
  function on(type: string, ...rest: unknown[]): void {
    if (!at) return;
    // MapLibre types on() and off() per event; the overloads above hold the callers to them.
    const map = at.m as unknown as { on(type: string, ...rest: unknown[]): unknown; off(type: string, ...rest: unknown[]): unknown };
    map.on(type, ...rest);
    listeners.push(() => void map.off(type, ...rest));
  }

  return {
    holds: (m, id) => at !== null && at.m === m && at.id === id,
    claim(m, id, retry) {
      if (at && at.m === m && at.id === id) return 'held';
      release();
      stopWaiting();
      const slot = slotOf(m, names(id).source);
      if (slot.holder && slot.holder !== me) {
        slot.waiting.push(me);
        waiting = { slot, retry };
        return 'waiting';
      }
      slot.holder = me;
      at = { m, id };
      if (placedAs !== null && placedAs !== id) forgetPlace(place);
      placedAs = id;
      return 'fresh';
    },
    on,
    lost() {
      off();
      stopWaiting();
      if (!at) return;
      const slot = slotOf(at.m, names(at.id).source);
      if (slot.holder === me) slot.holder = null;
      at = null;
    },
    remove() {
      stopWaiting();
      release();
    },
  };
}
