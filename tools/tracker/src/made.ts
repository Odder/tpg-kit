// What one of the Tracker's own map layers made (the Explorer's submissions, Connections' people and
// chain): on which map, under which id, and the listeners it added. They call MapLibre themselves,
// so they keep @tpg-kit/map's rules for its layers (ui/map's src/made.ts, which the package doesn't
// export):
//
// - A run that ends with the map gone or its style reloading takes its listeners off (`lost`). A new
//   style drops the sources and the layers but not the listeners, so the layer made again after it
//   adds exactly one of each, and one click runs its handler once.
// - A run on another map or under another id takes down what was made under the old one first.
// - The teardown at unmount takes down what was made, under the id it was made under, whatever the
//   id prop says by then.
//
// Unlike ui/map's, nothing here waits for an id another component holds: each of these layers is
// written once on its page, under an id of its own.
import type * as maplibregl from 'maplibre-gl';

/** A layer component's names on the map for one id: its sources, and its layers in the order they come off. */
export interface MadeNames {
  sources: string[];
  layers: string[];
}

export interface Made {
  /**
   * At the start of a ready run: takes `id` on `m`, taking down first what was made under another id
   * or on another map. True when the layers are to be made (or found) now, and the listeners go on;
   * false when this run's map and id have them already.
   */
  claim(m: maplibregl.Map, id: string): boolean;
  /** `m.on(type, layer, fn)`, taken off again when the run ends or what was made comes down. */
  on<T extends keyof maplibregl.MapLayerEventType>(type: T, layer: string, fn: (e: maplibregl.MapLayerEventType[T] & object) => void): void;
  /** The run ended with the map gone or its style reloading: the listeners come off, and nothing is held. */
  lost(): void;
  /** At unmount: the listeners off, and what was made taken down under the id it was made under. */
  remove(): void;
}

export function createMade(names: (id: string) => MadeNames): Made {
  let at: { m: maplibregl.Map; id: string } | null = null;
  /** What takes each listener off again, in the order they went on. */
  let listeners: (() => void)[] = [];

  /** Every listener off, in the order they went on. */
  function off() {
    for (const take of listeners) take();
    listeners = [];
  }

  function takeDown() {
    if (!at) return;
    off();
    const { m, id } = at;
    at = null;
    const { sources, layers } = names(id);
    for (const layer of layers) if (m.getLayer(layer)) m.removeLayer(layer);
    for (const source of sources) if (m.getSource(source)) m.removeSource(source);
  }

  return {
    claim(m, id) {
      if (at && at.m === m && at.id === id) return false;
      takeDown();
      at = { m, id };
      return true;
    },
    on(type, layer, fn) {
      if (!at) return;
      const m = at.m;
      m.on(type, layer, fn);
      listeners.push(() => void m.off(type, layer, fn));
    },
    lost() {
      off();
      at = null;
    },
    remove: takeDown,
  };
}
