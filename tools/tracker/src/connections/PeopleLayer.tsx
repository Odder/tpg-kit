// Every guess of every player as one circle layer. The points are uploaded
// once per dataset, tagged with their owner; recolouring (a new chain, an
// island picked, a ripple) only swaps the layer's paint expressions, so it's
// instant even with ~60k points — re-uploading the GeoJSON took ~250 ms a go.

import type * as maplibregl from 'maplibre-gl';
import { createEffect, createMemo, onSettled } from 'solid-js';
import { createLayerPlace, useMapContext } from '@tpg-kit/map';
import type { People } from '@tpg-kit/connections';
import { createMade } from '../made';

interface Props {
  id: string;
  people: People | null;
  /** Colour and opacity per person (opacity 0 hides them). */
  color: string[] | null;
  alpha: Float32Array | null;
  /** People drawn on top of everyone else. */
  front?: Set<number>;
  radius: number;
  onPick?: (person: number) => void;
}

type Expr = maplibregl.ExpressionSpecification;

/** A `match` on the owner, grouping people that share a value into one branch. */
function byPerson<T extends string | number>(values: ArrayLike<T>, fallback: T): Expr | T {
  const groups = new Map<T, number[]>();
  for (let p = 0; p < values.length; p++) {
    const v = values[p];
    if (v === fallback) continue;
    const g = groups.get(v);
    if (g) g.push(p);
    else groups.set(v, [p]);
  }
  if (!groups.size) return fallback;
  const expr: unknown[] = ['match', ['get', 'p']];
  for (const [v, ids] of groups) expr.push(ids, v);
  expr.push(fallback);
  return expr as Expr;
}

export function PeopleLayer(props: Props) {
  const { map, isReady } = useMapContext();
  // Where this component is written among the map's layers: its layer goes there.
  const place = createLayerPlace();
  const sourceId = () => `${props.id}-source`;
  const layerId = () => `${props.id}-layer`;
  // What it made, on which map and under which id, with its listeners (../made.ts).
  const made = createMade((id) => ({ sources: [`${id}-source`], layers: [`${id}-layer`] }));

  const data = createMemo<GeoJSON.FeatureCollection>(() => {
    const p = props.people;
    const features: GeoJSON.Feature[] = [];
    if (p) {
      for (let v = 0; v < p.count; v++) {
        for (let i = p.ownerStart[v]; i < p.ownerStart[v + 1]; i++) {
          features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [p.latlng[2 * i + 1], p.latlng[2 * i]] }, properties: { p: v } });
        }
      }
    }
    return { type: 'FeatureCollection', features };
  });

  let uploaded: GeoJSON.FeatureCollection | null = null;

  // One effect in two halves, as @tpg-kit/map's layers are written: the first reads the map and the
  // props, the second makes the source and the layer when they aren't there, uploads the points when
  // they're other ones, and paints. Its listeners go on once a run, with the layer made or found, and
  // come off when the run ends (the map gone, or its style reloading). The teardown is below.
  createEffect(
    () => {
      const m = map();
      if (!m || !isReady()) return null;
      return {
        m,
        id: props.id,
        source: sourceId(),
        layer: layerId(),
        fc: data(),
        color: props.color,
        alpha: props.alpha,
        front: props.front,
        radius: props.radius,
      };
    },
    (next) => {
      if (!next) {
        made.lost();
        return;
      }
      const { m, source, layer, fc, color, alpha, front, radius: r } = next;
      const fresh = made.claim(m, next.id);
      const src = m.getSource(source) as maplibregl.GeoJSONSource | undefined;
      if (!src) {
        m.addSource(source, { type: 'geojson', data: fc });
        uploaded = fc;
        place.add(m, {
          id: layer,
          type: 'circle',
          source,
          paint: { 'circle-radius': r, 'circle-color': '#9a9aa6', 'circle-opacity': 0 },
        });
      } else if (uploaded !== fc) {
        src.setData(fc);
        uploaded = fc;
      }
      if (fresh) {
        made.on('click', layer, onClick);
        made.on('mouseenter', layer, onEnter);
        made.on('mouseleave', layer, onLeave);
      }

      // Paint: cheap, re-evaluated on the GPU side, and applied again after a re-upload or a style reload.
      if (!color || !alpha || !m.getLayer(layer)) return;
      m.setPaintProperty(layer, 'circle-color', byPerson(color, '#9a9aa6'));
      m.setPaintProperty(
        layer,
        'circle-opacity',
        byPerson(
          Array.from(alpha, (a) => Math.round(a * 100) / 100),
          0,
        ),
      );
      // People the story is about are drawn a little bigger.
      const bump = byPerson(
        Array.from(alpha, (_, p) => (front?.has(p) ? 1.5 : 0)),
        0,
      );
      const at = (base: number) => (typeof bump === 'number' ? base : (['+', base, bump] as Expr));
      m.setPaintProperty(layer, 'circle-radius', ['interpolate', ['linear'], ['zoom'], 0, at(r), 8, at(r), 12, at(r + 2), 16, at(r + 4)] as Expr);
      const rank = Array.from(alpha, (a, p) => (front?.has(p) ? 2 : a >= 0.9 ? 1 : 0));
      m.setLayoutProperty(layer, 'circle-sort-key', byPerson(rank, 0));
    },
  );

  function onClick(e: maplibregl.MapLayerMouseEvent) {
    const alpha = props.alpha;
    // The top-most visible person under the cursor.
    const hit = e.features?.find((f) => (alpha?.[f.properties?.p as number] ?? 0) > 0.15);
    if (hit) props.onPick?.(hit.properties!.p as number);
  }
  const onEnter = () => {
    const m = map();
    if (m) m.getCanvas().style.cursor = 'pointer';
  };
  const onLeave = () => {
    const m = map();
    if (m) m.getCanvas().style.cursor = '';
  };

  // What was made comes down under the id it was made under.
  onSettled(() => () => made.remove());

  return place.mark;
}
