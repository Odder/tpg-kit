// Every submission on the map, as vector tiles cut in a worker. The layer's
// style never changes: each tile carries its dots' colour and draw order, so a
// new query or colouring is a new tile version, not a restyle of 100k+ points.
//
// Two sources take turns: the next version loads into the hidden one and the
// two swap once it's in, so the map never blanks between versions (MapLibre
// clears a vector source's tiles the moment its URL changes).

import type * as maplibregl from 'maplibre-gl';
import { createEffect, onCleanup } from 'solid-js';
import { useMapContext } from '@tpg-kit/map';
import { setSubmissionPaint, setSubmissionPoints, submissionTileUrl } from './tile-client';
import { TILE_LAYER } from '@tpg-kit/explorer';
import type { RowPaint, Table } from '@tpg-kit/explorer';

interface Props {
  table: Table | null;
  paint: RowPaint | null;
  /** Many dots read as a cloud: draw them fainter. */
  dense: boolean;
  visible: boolean;
  onPick?: (row: number) => void;
  /** Right-click on a submission (the map opens its menu; this says which one). */
  onContext?: (row: number) => void;
  /** The submission under the cursor (null when there's none), and where. */
  onHover?: (row: number | null, at: { x: number; y: number } | null) => void;
}

type Slot = 'a' | 'b';
const SLOTS: Slot[] = ['a', 'b'];
const sourceId = (s: Slot) => `explorer-submissions-${s}`;
const layerId = (s: Slot) => `explorer-submissions-${s}-layer`;
const RADIUS = ['interpolate', ['linear'], ['zoom'], 0, 2.2, 4, 3, 10, 5, 16, 7] as maplibregl.ExpressionSpecification;
/** Give up waiting for a version's tiles after this long and show it anyway. */
const SWAP_TIMEOUT_MS = 2500;

// Versions are shared with the worker's cache, so they're unique per page load.
let versionSeq = 0;

export function SubmissionLayer(props: Props) {
  const { map, isReady } = useMapContext();
  let active: Slot = 'a';
  let shown = 0;
  let latest = 0;
  let pointsFor: Table | null = null;
  let pointsReady: Promise<void> = Promise.resolve();
  let cancelSwap: (() => void) | null = null;

  const opacity = () => (props.dense ? 0.6 : 0.9);
  const setSlotOpacity = (m: maplibregl.Map, s: Slot, on: boolean) => {
    m.setPaintProperty(layerId(s), 'circle-opacity', on ? opacity() : 0);
    m.setPaintProperty(layerId(s), 'circle-stroke-opacity', on ? 1 : 0);
  };

  createEffect(() => {
    const m = map();
    if (!m || !isReady()) return;
    for (const s of SLOTS) {
      if (m.getSource(sourceId(s))) continue;
      // After a style reload the active slot comes back on the version on screen.
      m.addSource(sourceId(s), { type: 'vector', tiles: [submissionTileUrl(s === active ? shown : 0)], maxzoom: 12 });
      // Under the highlight rings, whichever mounted first.
      const below = m.getLayer('explorer-highlight-ring') ? 'explorer-highlight-ring' : undefined;
      m.addLayer(
        {
          id: layerId(s),
          type: 'circle',
          source: sourceId(s),
          'source-layer': TILE_LAYER,
          layout: { 'circle-sort-key': ['get', 's'], visibility: props.visible ? 'visible' : 'none' },
          paint: {
            'circle-color': ['get', 'c'],
            'circle-radius': RADIUS,
            'circle-opacity': s === active ? opacity() : 0,
            'circle-opacity-transition': { duration: 150, delay: 0 },
            'circle-stroke-color': 'rgba(0,0,0,0.55)',
            'circle-stroke-width': 0.6,
            'circle-stroke-opacity': s === active ? 1 : 0,
            'circle-stroke-opacity-transition': { duration: 150, delay: 0 },
          },
        },
        below,
      );
      m.on('click', layerId(s), onClick);
      m.on('contextmenu', layerId(s), onContext);
      m.on('mousemove', layerId(s), onMove);
      m.on('mouseleave', layerId(s), onLeave);
    }
  });

  // The points, once per table.
  createEffect(() => {
    const t = props.table;
    if (!t || t === pointsFor) return;
    pointsFor = t;
    pointsReady = setSubmissionPoints(t.lat, t.lng);
  });

  // A new paint → a new version, shown once its tiles are in.
  createEffect(() => {
    const p = props.paint;
    const m = map();
    if (!p || !m || !isReady()) return;
    const version = ++versionSeq;
    latest = version;
    void (async () => {
      await pointsReady;
      await setSubmissionPaint(version, p);
      if (version === latest) show(m, version);
    })().catch((err) => console.warn('[explorer] paint failed', err));
  });

  function show(m: maplibregl.Map, version: number) {
    cancelSwap?.();
    const next: Slot = active === 'a' ? 'b' : 'a';
    const src = m.getSource(sourceId(next)) as maplibregl.VectorTileSource | undefined;
    if (!src) return;
    src.setTiles([submissionTileUrl(version)]);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = () => {
      stop();
      if (version !== latest) return;
      setSlotOpacity(m, next, true);
      setSlotOpacity(m, active, false);
      active = next;
      shown = version;
    };
    const onData = (e: maplibregl.MapSourceDataEvent) => {
      if (e.sourceId === sourceId(next) && e.tile && m.isSourceLoaded(sourceId(next))) done();
    };
    const stop = () => {
      m.off('sourcedata', onData);
      clearTimeout(timer);
      if (cancelSwap === stop) cancelSwap = null;
    };
    m.on('sourcedata', onData);
    timer = setTimeout(done, SWAP_TIMEOUT_MS);
    cancelSwap = stop;
  }

  createEffect(() => {
    const m = map();
    const dense = props.dense;
    if (!m || !isReady() || !m.getLayer(layerId(active))) return;
    void dense;
    setSlotOpacity(m, active, true);
  });

  createEffect(() => {
    const m = map();
    const on = props.visible;
    if (!m || !isReady()) return;
    for (const s of SLOTS) if (m.getLayer(layerId(s))) m.setLayoutProperty(layerId(s), 'visibility', on ? 'visible' : 'none');
  });

  // Only the slot on screen answers the mouse; the other holds stale dots.
  const rowAt = (e: maplibregl.MapLayerMouseEvent): number | null => {
    const f = e.features?.find((x) => x.layer.id === layerId(active));
    return f?.id == null ? null : Number(f.id);
  };

  function onClick(e: maplibregl.MapLayerMouseEvent) {
    const row = rowAt(e);
    if (row === null) return;
    (e.originalEvent as unknown as { _layerHandled?: boolean })._layerHandled = true;
    props.onPick?.(row);
  }

  function onContext(e: maplibregl.MapLayerMouseEvent) {
    const row = rowAt(e);
    if (row !== null) props.onContext?.(row);
  }

  // Hover: at most once per frame.
  let frame = 0;
  let pendingMove: { row: number | null; at: { x: number; y: number } } | null = null;
  function onMove(e: maplibregl.MapLayerMouseEvent) {
    const row = rowAt(e);
    const m = map();
    if (m) m.getCanvas().style.cursor = row === null ? '' : 'pointer';
    pendingMove = { row, at: { x: e.point.x, y: e.point.y } };
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (pendingMove) props.onHover?.(pendingMove.row, pendingMove.row === null ? null : pendingMove.at);
    });
  }
  function onLeave() {
    const m = map();
    if (m) m.getCanvas().style.cursor = '';
    pendingMove = null;
    props.onHover?.(null, null);
  }

  onCleanup(() => {
    cancelSwap?.();
    if (frame) cancelAnimationFrame(frame);
    const m = map();
    if (!m) return;
    for (const s of SLOTS) {
      m.off('click', layerId(s), onClick);
      m.off('contextmenu', layerId(s), onContext);
      m.off('mousemove', layerId(s), onMove);
      m.off('mouseleave', layerId(s), onLeave);
      if (m.getLayer(layerId(s))) m.removeLayer(layerId(s));
      if (m.getSource(sourceId(s))) m.removeSource(sourceId(s));
    }
  });

  return null;
}
