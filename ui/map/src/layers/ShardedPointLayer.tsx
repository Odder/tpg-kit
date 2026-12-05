import { createEffect, onCleanup } from 'solid-js';
import type * as maplibregl from 'maplibre-gl';
import { useMapContext } from '../MapContext';

/**
 * Many editable points (200k+) on plain GeoJSON sources.
 *
 * Points are split across sources by stable id (`id % shards`), so:
 *  - loading adds one ~12k-point source per frame, each handed over as a blob
 *    URL of GeoJSON text — MapLibre's worker fetches and parses it, so the
 *    main thread never walks the objects (a 200k `setData` object blocks ~380 ms);
 *  - an edit updates only its shard via `updateData` (~20 ms vs ~350 ms for a
 *    full `setData`).
 *
 * The page owns the data and pushes changes through the api handed to `ref`.
 * Clicks are resolved here in one map-wide handler (nearest point within a few
 * pixels), so there's no ordering race between the map and layer listeners.
 */

export interface PointSource {
  ids: number[];
  lat: number[];
  lng: number[];
}

export interface PointPatch {
  add?: number[];
  update?: number[];
  remove?: number[];
}

export interface PointLayerApi {
  reset(src: PointSource): void;
  patch(src: PointSource, patch: PointPatch, indexOf: (id: number) => number): void;
}

const PER_SHARD = 12_500;
const MAX_SHARDS = 24;
const isTouch = typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0);

type Feature = GeoJSON.Feature<GeoJSON.Point>;
const feature = (id: number, lat: number, lng: number): Feature => ({
  type: 'Feature',
  id,
  geometry: { type: 'Point', coordinates: [lng, lat] },
  properties: {},
});

export function ShardedPointLayer(props: {
  id: string;
  ref: (api: PointLayerApi) => void;
  color: string;
  /** Dim the dots (e.g. while a point is selected). */
  opacity?: number;
  onClick?: (id: number | null) => void;
  onContextMenu?: (id: number, screen: { x: number; y: number }) => void;
}) {
  const { map, isReady } = useMapContext();
  let shards = 0; // shards currently on the map
  let loading = false;
  let dirty = false;
  let generation = 0;
  let last: PointSource | null = null;
  const present = new Set<number>();
  const urls: string[] = [];
  let dense = false; // big datasets get smaller dots so they read as a surface, not a blob

  const sourceId = (s: number) => `${props.id}-src-${s}`;
  const layerId = (s: number) => `${props.id}-lyr-${s}`;
  const layerIds = () => Array.from({ length: shards }, (_, s) => layerId(s)).filter((l) => map()?.getLayer(l));

  function paint(): maplibregl.CircleLayerSpecification['paint'] {
    return {
      'circle-radius': dense
        ? ['interpolate', ['linear'], ['zoom'], 0, 2, 5, 2.6, 10, 4.5, 16, 7]
        : ['interpolate', ['linear'], ['zoom'], 0, 3.5, 5, 4.5, 10, 6, 16, 8],
      'circle-color': props.color,
      'circle-opacity': props.opacity ?? 0.85,
      'circle-stroke-color': '#0b0b14',
      'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 0, 0, 6, 0.5, 12, 1],
    };
  }

  function removeShard(m: maplibregl.Map, s: number) {
    if (m.getLayer(layerId(s))) m.removeLayer(layerId(s));
    if (m.getSource(sourceId(s))) m.removeSource(sourceId(s));
  }

  function reset(src: PointSource) {
    last = src;
    const m = map();
    if (!m || !isReady()) return;
    const gen = ++generation;
    loading = true;
    dirty = false;
    present.clear();
    let placed = 0;
    for (let r = 0; r < src.ids.length; r++) if (src.lat[r] === src.lat[r]) placed++;
    const count = Math.min(MAX_SHARDS, Math.max(1, Math.ceil(placed / PER_SHARD)));
    const wasDense = dense;
    dense = placed > 20_000;
    if (dense !== wasDense) for (const l of layerIds()) m.setPaintProperty(l, 'circle-radius', paint()!['circle-radius']);
    // bucket row indices now; features are built in the frame that uploads them
    const buckets: number[][] = Array.from({ length: count }, () => []);
    for (let r = 0; r < src.ids.length; r++) {
      if (src.lat[r] === src.lat[r]) buckets[src.ids[r] % count].push(r);
    }
    for (let s = count; s < shards; s++) removeShard(m, s);
    const dropped = urls.splice(count);
    if (dropped.length) setTimeout(() => dropped.forEach((u) => u && URL.revokeObjectURL(u)), 10_000);
    shards = count;

    let s = 0;
    const step = () => {
      if (gen !== generation) return;
      const mm = map();
      if (!mm) return;
      // Hand MapLibre a URL, not an object: its worker messaging walks
      // objects in JS (~45 ms per 12k features on the main thread), while a
      // JSON string costs a few ms to build and the worker fetches + parses it.
      const rows = buckets[s];
      let json = '{"type":"FeatureCollection","features":[';
      for (let k = 0; k < rows.length; k++) {
        const r = rows[k];
        const id = src.ids[r];
        json += `${k ? ',' : ''}{"type":"Feature","id":${id},"geometry":{"type":"Point","coordinates":[${src.lng[r]},${src.lat[r]}]},"properties":{}}`;
        present.add(id);
      }
      json += ']}';
      const data = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
      // a quick second reset can supersede a URL the worker is still fetching
      const old = urls[s];
      if (old) setTimeout(() => URL.revokeObjectURL(old), 10_000);
      urls[s] = data;
      const existing = mm.getSource(sourceId(s)) as maplibregl.GeoJSONSource | undefined;
      if (existing) existing.setData(data);
      else {
        mm.addSource(sourceId(s), { type: 'geojson', data });
        mm.addLayer({ id: layerId(s), type: 'circle', source: sourceId(s), paint: paint() });
      }
      s++;
      if (s < count) requestAnimationFrame(step);
      else {
        loading = false;
        if (dirty && last) reset(last);
      }
    };
    step();
  }

  function patch(src: PointSource, p: PointPatch, indexOf: (id: number) => number) {
    last = src;
    const m = map();
    if (!m || !isReady()) return;
    if (loading) {
      dirty = true;
      return;
    }
    const n = Math.max(shards, 1);
    type Diff = { add: Feature[]; update: { id: number; newGeometry: GeoJSON.Point }[]; remove: number[] };
    const diffs = new Map<number, Diff>();
    const diff = (id: number) => {
      const s = id % n;
      let d = diffs.get(s);
      if (!d) diffs.set(s, (d = { add: [], update: [], remove: [] }));
      return d;
    };
    const upsert = (id: number) => {
      const r = indexOf(id);
      if (r === -1 || src.lat[r] !== src.lat[r]) return remove(id);
      if (present.has(id)) diff(id).update.push({ id, newGeometry: { type: 'Point', coordinates: [src.lng[r], src.lat[r]] } });
      else {
        diff(id).add.push(feature(id, src.lat[r], src.lng[r]));
        present.add(id);
      }
    };
    const remove = (id: number) => {
      if (!present.has(id)) return;
      diff(id).remove.push(id);
      present.delete(id);
    };
    p.add?.forEach(upsert);
    p.update?.forEach(upsert);
    p.remove?.forEach(remove);
    // The first point of an empty dataset needs a shard to land in.
    if (shards === 0 && diffs.size) return reset(src);
    for (const [s, d] of diffs) {
      const source = m.getSource(sourceId(s)) as maplibregl.GeoJSONSource | undefined;
      source?.updateData({ add: d.add, update: d.update, remove: d.remove });
    }
  }

  props.ref({ reset, patch });

  // Style reloads wipe sources — rebuild from the last data.
  createEffect(() => {
    const m = map();
    if (!m || !isReady()) return;
    shards = 0;
    if (last) reset(last);
  });

  createEffect(() => {
    const m = map();
    if (!m || !isReady()) return;
    const p = paint();
    for (const l of layerIds()) {
      m.setPaintProperty(l, 'circle-color', p!['circle-color']);
      m.setPaintProperty(l, 'circle-opacity', p!['circle-opacity']);
    }
  });

  // One map-wide hit test for click, right-click and hover.
  createEffect(() => {
    const m = map();
    if (!m) return;
    const pad = isTouch ? 14 : 7;
    const nearest = (pt: maplibregl.Point): number | null => {
      const layers = layerIds();
      if (layers.length === 0) return null;
      const hits = m.queryRenderedFeatures(
        [
          [pt.x - pad, pt.y - pad],
          [pt.x + pad, pt.y + pad],
        ],
        { layers },
      );
      let best: number | null = null;
      let bestD = Infinity;
      for (const f of hits) {
        const [lng, lat] = (f.geometry as GeoJSON.Point).coordinates;
        const q = m.project([lng, lat]);
        const d = (q.x - pt.x) ** 2 + (q.y - pt.y) ** 2;
        if (d < bestD) {
          bestD = d;
          best = f.id as number;
        }
      }
      return best;
    };
    const onClick = (e: maplibregl.MapMouseEvent) => {
      const id = nearest(e.point);
      if (id !== null) (e.originalEvent as unknown as { _layerHandled?: boolean })._layerHandled = true;
      props.onClick?.(id);
    };
    const onContext = (e: maplibregl.MapMouseEvent) => {
      const id = nearest(e.point);
      if (id !== null) props.onContextMenu?.(id, { x: e.originalEvent.clientX, y: e.originalEvent.clientY });
    };
    let raf = 0;
    const onMove = (e: maplibregl.MapMouseEvent) => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const canvas = m.getCanvas();
        const hit = nearest(e.point) !== null;
        if (hit) canvas.style.cursor = 'pointer';
        else if (canvas.style.cursor === 'pointer') canvas.style.cursor = '';
      });
    };
    m.on('click', onClick);
    m.on('contextmenu', onContext);
    if (!isTouch) m.on('mousemove', onMove);
    onCleanup(() => {
      m.off('click', onClick);
      m.off('contextmenu', onContext);
      m.off('mousemove', onMove);
      if (raf) cancelAnimationFrame(raf);
    });
  });

  onCleanup(() => {
    generation++;
    // revoke after MapLibre has let go of the sources
    setTimeout(() => urls.forEach((u) => u && URL.revokeObjectURL(u)), 5000);
    const m = map();
    if (!m) return;
    try {
      for (let s = 0; s < shards; s++) removeShard(m, s);
    } catch {
      // map already torn down
    }
  });

  return null;
}
