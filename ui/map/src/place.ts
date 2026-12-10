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
// stacking they were added with, until the style next reloads.
//
// A field that belongs under the basemap's labels (DistanceFieldLayer, and the tools' own) names
// them as the layer to stay under: it goes in its written place or under that layer, whichever is
// lower. On a basemap with labels that's under the labels, below every layer of the page; on one
// with no symbol layer of its own it's where the field is written.
import type * as maplibregl from 'maplibre-gl';

/** A component's MapLibre layers on a map, lowest first, by its text node. */
const held = new WeakMap<Node, { map: maplibregl.Map; layers: string[] }>();

export interface LayerPlace {
  /** What the component returns: an empty text node. It shows nothing, and says where the component is written. */
  readonly mark: Text;
  /**
   * `m.addLayer(layer)`, in this component's place: under the lowest MapLibre layer, on this map, of
   * the next layer component after this one in the document, or on top when there is none.
   *
   * `stayUnder` names a layer this one must not be drawn over, for a field that belongs under the
   * basemap's labels: the style's first symbol layer, as the component finds it. The layer then goes
   * in its written place or under that one, whichever is lower. A basemap with labels has them
   * under every layer of the page, so the field goes under the labels (and no other layer takes
   * its place from it: it's out of the written order). A basemap without a symbol layer leaves
   * the name to one of the page's own, the target pins as a rule, which is above where the field
   * is written: the field then stays in its written place, under the points, as any layer would.
   */
  add(m: maplibregl.Map, layer: maplibregl.AddLayerObject, stayUnder?: string): void;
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
 * It isn't for HTML markers (they're above the map's own drawing). A field that belongs under the
 * basemap's labels passes them to `add` as the layer to stay under:
 * `place.add(m, layer, m.getStyle().layers.find((l) => l.type === 'symbol')?.id)`.
 */
/**
 * Forgets the layers `place` added: its component took them down, or is to make them under another
 * id, and a name it had may be another component's next (src/made.ts). Not exported by the package.
 */
export function forgetPlace(place: LayerPlace): void {
  held.delete(place.mark);
}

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
    add(m, layer, stayUnder) {
      let before = under(m);
      // The layer to stay under wins when it is the lower of the two (or the only one).
      let sunk = false;
      if (stayUnder !== undefined && stayUnder !== before && m.getLayer(stayUnder)) {
        const order = before === undefined ? null : m.getLayersOrder();
        if (!order || order.indexOf(stayUnder) < order.indexOf(before as string)) {
          before = stayUnder;
          sunk = true;
        }
      }
      // With no layer to go under, MapLibre gets one argument, as it always did.
      if (before === undefined) m.addLayer(layer);
      else m.addLayer(layer, before);
      // A layer sunk under the one it was told to stay under is out of the written order: the
      // layers written before this component don't take their place from it.
      let mine = held.get(mark);
      if (mine?.map !== m) held.set(mark, (mine = { map: m, layers: [] }));
      const at = mine.layers.indexOf(layer.id);
      if (sunk && at !== -1) mine.layers.splice(at, 1);
      else if (!sunk && at === -1) mine.layers.push(layer.id);
    },
  };
}
