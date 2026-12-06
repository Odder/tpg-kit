// Where a layer component's MapLibre layers go among the others on a map: where it's written.
//
// MapLibre stacks layers in the order they're added, unless a layer is added under a named one.
// The layers add themselves from their effects, and Solid 2 runs effects in an order of its own.
// When the map loads or its style changes, the effects under a <Show>, a <For> or a component run
// after their plain siblings; branches that turn on together aren't made in the order they're
// written; and a <For> makes its rows after everything beside it. Adding in turn can't give the
// written order.
//
// So each layer component takes its place by name. It leaves an empty text node where it's
// written (the document keeps those in the written order, whatever control flow lies between),
// and adds each MapLibre layer under the lowest layer of the next component after that node that
// has one on the map. The stack is then the written order however the effects ran: on the first
// load, after a style change, and for a branch or a row that arrives later.
//
// What it doesn't do is move a layer that's on the map: rows of a <For> that swap places keep the
// stacking they were added with, until the style next reloads. DistanceFieldLayer takes no part:
// it goes under the basemap's labels, below every layer here.
import type * as maplibregl from 'maplibre-gl';

/** A component's MapLibre layers on a map, lowest first, by its text node. */
const held = new WeakMap<Node, { map: maplibregl.Map; layers: string[] }>();

export interface LayerPlace {
  /** What the component returns: an empty text node. It shows nothing, and says where the component is written. */
  readonly mark: Text;
  /**
   * `m.addLayer(layer)`, in this component's place: under the lowest MapLibre layer, on this map, of
   * the next layer component after this one in the document, or on top when there is none.
   */
  add(m: maplibregl.Map, layer: maplibregl.AddLayerObject): void;
}

/**
 * A layer component's place among the layers around it. Made once, in the component's setup.
 *
 * Every layer in this package has one, so a page that only writes those needs nothing. A tool
 * needs it for a component of its own that calls `m.addLayer` itself and is written among other
 * layers: without it that layer goes on top whenever its effect happens to run, and no layer
 * written before it goes under it.
 *
 *   const place = createLayerPlace();           // in the component's setup
 *   place.add(m, { id, type, source, paint });  // where it called m.addLayer(...)
 *   return place.mark;                          // where it returned null
 *
 * A component that returns other things too puts the mark among them, where its layers belong
 * (`<>{place.mark}…</>`). All the layers one place adds stay together, in the order they're added.
 * It isn't for HTML markers (they're above the map's own drawing), nor for a layer that says
 * itself where it goes, as one put under the basemap's labels does.
 */
export function createLayerPlace(): LayerPlace {
  const mark = document.createTextNode('');

  /** The layer to go under: `undefined` when nothing written after this component is on the map. */
  function under(m: maplibregl.Map): string | undefined {
    // The search stops at the end of the element that holds both this node and the map: <Map>'s own frame.
    const mapElement = m.getContainer();
    let within: Node | null = mark.parentNode;
    while (within && !within.contains(mapElement)) within = within.parentNode;
    const walker = document.createTreeWalker(within ?? mark.getRootNode(), NodeFilter.SHOW_TEXT);
    walker.currentNode = mark;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const next = held.get(node);
      if (next?.map !== m) continue;
      const lowest = next.layers.find((id) => m.getLayer(id));
      if (lowest) return lowest;
    }
    return undefined;
  }

  return {
    mark,
    add(m, layer) {
      const before = under(m);
      // With no layer to go under, MapLibre gets one argument, as it always did.
      if (before === undefined) m.addLayer(layer);
      else m.addLayer(layer, before);
      const mine = held.get(mark);
      if (mine?.map !== m) held.set(mark, { map: m, layers: [layer.id] });
      else if (!mine.layers.includes(layer.id)) mine.layers.push(layer.id);
    },
  };
}
