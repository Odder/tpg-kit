// Every submission on the map, as vector tiles cut in a worker. The layer's
// style never changes: each tile carries its dots' colour and draw order, so a
// new query or colouring is a new tile version, not a restyle of 100k+ points.
//
// Two sources take turns: the next version loads into the hidden one and the
// two swap once it's in, so the map never blanks between versions (MapLibre
// clears a vector source's tiles the moment its URL changes).

import type * as maplibregl from 'maplibre-gl';
import { createEffect, onSettled } from 'solid-js';
import { createLayerPlace, useMapContext } from '@tpg-kit/map';
import { setSubmissionPaint, setSubmissionPoints, submissionTileUrl } from './tile-client';
import { TILE_LAYER } from '@tpg-kit/explorer';
import type { RowPaint, Table } from '@tpg-kit/explorer';
import { createMade } from '../made';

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
/** The one id the two slots are made under. */
const ID = 'explorer-submissions';
const RADIUS = ['interpolate', ['linear'], ['zoom'], 0, 2.2, 4, 3, 10, 5, 16, 7] as maplibregl.ExpressionSpecification;
/** Give up waiting for a version's tiles after this long and show it anyway. */
const SWAP_TIMEOUT_MS = 2500;

// Versions are shared with the worker's cache, so they're unique per page load.
let versionSeq = 0;

export function SubmissionLayer(props: Props) {
  const { map, isReady } = useMapContext();
  // Where this component is written among the map's layers: its two slots go there, under the
  // layers written after it (the highlight rings).
  const place = createLayerPlace();
  // What it made, on which map, with its listeners (../made.ts).
  const made = createMade(() => ({ sources: SLOTS.map(sourceId), layers: SLOTS.map(layerId) }));
  let active: Slot = 'a';
  let shown = 0;
  let latest = 0;
  let pointsFor: Table | null = null;
  let pointsReady: Promise<void> = Promise.resolve();
  let cancelSwap: (() => void) | null = null;

  const opacity = (dense: boolean) => (dense ? 0.6 : 0.9);
  const setSlotOpacity = (m: maplibregl.Map, s: Slot, on: boolean, dense: boolean) => {
    m.setPaintProperty(layerId(s), 'circle-opacity', on ? opacity(dense) : 0);
    m.setPaintProperty(layerId(s), 'circle-stroke-opacity', on ? 1 : 0);
  };

  // The two slots on the map, one effect in two halves, as @tpg-kit/map's layers are written: the
  // first reads the map and the props, the second makes the sources and layers when they aren't
  // there, then gives them the look the props ask for, each part when it's new or the slots are.
  // Their listeners go on once a run, with each slot made or found, and come off when the run ends
  // (the map gone, or its style reloading).
  createEffect(
    () => {
      const m = map();
      return m && isReady() ? { m, dense: props.dense, visible: props.visible } : null;
    },
    (next, before) => {
      if (!next) {
        made.lost();
        return;
      }
      const { m, dense, visible } = next;
      const fresh = !before || before.m !== m;
      const listen = made.claim(m, ID);
      for (const s of SLOTS) {
        if (!m.getSource(sourceId(s))) addSlot(m, s, dense, visible);
        if (!listen) continue;
        made.on('click', layerId(s), onClick);
        made.on('contextmenu', layerId(s), onContext);
        made.on('mousemove', layerId(s), onMove);
        made.on('mouseleave', layerId(s), onLeave);
      }
      // Many dots read as a cloud: the slot on screen draws fainter.
      if ((fresh || before?.dense !== dense) && m.getLayer(layerId(active))) setSlotOpacity(m, active, true, dense);
      if (fresh || before?.visible !== visible) {
        for (const s of SLOTS) if (m.getLayer(layerId(s))) m.setLayoutProperty(layerId(s), 'visibility', visible ? 'visible' : 'none');
      }
    },
  );

  /** A slot's source and layer. After a style reload the active slot comes back on the version on screen. */
  function addSlot(m: maplibregl.Map, s: Slot, dense: boolean, visible: boolean) {
    m.addSource(sourceId(s), { type: 'vector', tiles: [submissionTileUrl(s === active ? shown : 0)], maxzoom: 12 });
    place.add(m, {
      id: layerId(s),
      type: 'circle',
      source: sourceId(s),
      'source-layer': TILE_LAYER,
      layout: { 'circle-sort-key': ['get', 's'], visibility: visible ? 'visible' : 'none' },
      paint: {
        'circle-color': ['get', 'c'],
        'circle-radius': RADIUS,
        'circle-opacity': s === active ? opacity(dense) : 0,
        'circle-opacity-transition': { duration: 150, delay: 0 },
        'circle-stroke-color': 'rgba(0,0,0,0.55)',
        'circle-stroke-width': 0.6,
        'circle-stroke-opacity': s === active ? 1 : 0,
        'circle-stroke-opacity-transition': { duration: 150, delay: 0 },
      },
    });
  }

  // What the tiler is told, one effect as well: the points, once per table, then a version for each
  // new paint, shown once its tiles are in. In that order, so a paint waits for the points it colours.
  createEffect(
    () => {
      const m = map();
      return { m: m && isReady() ? m : null, table: props.table, paint: props.paint };
    },
    (next, before) => {
      const { m, table: t, paint: p } = next;
      if (t && t !== pointsFor) {
        pointsFor = t;
        pointsReady = setSubmissionPoints(t.lat, t.lng);
      }
      // A version for a new paint, or for the one there is once the map is ready: not for new points alone.
      if (!p || !m || (before?.m === m && before.paint === p)) return;
      const version = ++versionSeq;
      latest = version;
      void (async () => {
        await pointsReady;
        await setSubmissionPaint(version, p);
        if (version === latest) show(m, version);
      })().catch((err) => console.warn('[explorer] paint failed', err));
    },
  );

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
      // From a MapLibre callback or a timer: the props as they are now.
      setSlotOpacity(m, next, true, props.dense);
      setSlotOpacity(m, active, false, props.dense);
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

  // What was made comes down on the map it was made on.
  onSettled(() => () => {
    cancelSwap?.();
    if (frame) cancelAnimationFrame(frame);
    made.remove();
  });

  return place.mark;
}
