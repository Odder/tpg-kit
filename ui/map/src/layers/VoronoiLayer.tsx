import type * as maplibregl from 'maplibre-gl';
import { createEffect, createMemo, onSettled } from 'solid-js';
import { useMapContext } from '../MapContext';
import { createLayerPlace } from '../place';
import { voronoiCellsToGeoJSON } from '@tpg-kit/geo';
import { initWasm, wasmReady as wasmReadyReadable, wasmComputeVoronoi } from '@tpg-kit/geo-wasm';
import { fromReadable } from '@tpg-kit/solid';
import { startTimer } from '@tpg-kit/base';
import type { Coordinate } from '@tpg-kit/geo';

// On touch a tap opens the context menu; on desktop only right-click does.
const isTouchDevice = typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0);

interface VoronoiLayerProps {
  id: string;
  midpoints: Coordinate[];
  onCellClick?: (index: number) => void;
  onCellContextMenu?: (index: number, clickedAt: Coordinate, pos: { x: number; y: number }) => void;
  selectedIndex?: number;
  opacity?: number;
}

// Color palette for Voronoi cells — graph coloring in WASM guarantees no two
// neighboring cells share a palette index
export const VORONOI_COLORS = [
  '#3b82f6', // blue
  '#22c55e', // green
  '#f59e0b', // amber
  '#ec4899', // pink
  '#8b5cf6', // purple
  '#06b6d4', // cyan
  '#f97316', // orange
  '#84cc16', // lime
];

const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

/**
 * Spherical Voronoi layer: each input point gets the region of the globe
 * closest to it. Cells are computed in WASM (3D convex hull dualization) and
 * rendered with exact great-circle edges, antimeridian and pole handling via
 * voronoiCellsToGeoJSON.
 */
export function VoronoiLayer(props: VoronoiLayerProps) {
  const { map, isReady } = useMapContext();
  // Where this component is written among the layers: its MapLibre layers go there (src/place.ts).
  const place = createLayerPlace();
  const wasmReady = fromReadable(wasmReadyReadable);
  let clickHandler: ((e: maplibregl.MapMouseEvent) => void) | null = null;
  let contextMenuHandler: ((e: maplibregl.MapMouseEvent) => void) | null = null;
  let highlightClickHandler: ((e: maplibregl.MapMouseEvent) => void) | null = null;
  // Whether the last run of the main effect found the layers or made them: until then it also
  // reads what only making them uses.
  let made = false;

  // Cell highlighted by clicking it on the map (independent of selectedIndex,
  // which tracks list selections from the page). Not a signal: only the map
  // shows it, so the click that changes it writes the two filters itself, and
  // the effect at the end writes them again on layers made anew.
  let highlighted: number | null = null;
  const showHighlight = (m: maplibregl.Map, id: string) => {
    const index = highlighted ?? -1;
    const highlightFillId = `${id}-highlight-fill`;
    const highlightLineId = `${id}-highlight-line`;
    if (m.getLayer(highlightFillId)) {
      m.setFilter(highlightFillId, ['all', ['==', ['get', 'kind'], 'fill'], ['==', ['get', 'index'], index]]);
    }
    if (m.getLayer(highlightLineId)) {
      m.setFilter(highlightLineId, ['all', ['==', ['get', 'kind'], 'outline'], ['==', ['get', 'index'], index]]);
    }
  };
  /** From MapLibre's events, which run outside Solid: the map and the id as they are at the click. */
  const setHighlighted = (index: number | null) => {
    if (index === highlighted) return;
    highlighted = index;
    const m = map();
    if (m && isReady()) showHighlight(m, props.id);
  };

  // Kick off WASM loading; wasmReady() flips when done and recomputes the memo
  initWasm().catch(() => {});

  // Memoized heavy computation — recomputes only when midpoints change or WASM loads.
  // Changing selectedIndex does NOT trigger recomputation.
  const voronoiData = createMemo<GeoJSON.FeatureCollection>(() => {
    const midpoints = props.midpoints;
    if (!wasmReady() || !midpoints || midpoints.length < 3) return EMPTY;

    const timer = startTimer('RENDER', 'VoronoiLayer:geojson');
    const cells = wasmComputeVoronoi(midpoints.map((p) => ({ lat: p.lat, lng: p.lng, setId: 0 })));
    if (!cells) {
      timer.stop({ midpoints: midpoints.length, status: 'wasm_failed' });
      return EMPTY;
    }

    const data = voronoiCellsToGeoJSON({
      cells,
      generators: midpoints,
      cellProperties: (cell) => {
        if (cell.point_index >= midpoints.length) return null;
        return {
          index: cell.point_index,
          color: VORONOI_COLORS[cell.color_index] ?? VORONOI_COLORS[0],
        };
      },
    });
    timer.stop({ midpoints: midpoints.length, features: data.features.length });
    return data;
  });

  // Main effect: update source data when voronoi computation changes
  createEffect(
    () => {
      const m = map();
      if (!m || !isReady()) return null;
      const id = props.id;
      return {
        m,
        id,
        data: voronoiData(),
        // What only making the layers uses is read only until they're made, so a later change to
        // it re-runs nothing here (the opacity has its own effect below).
        make: made ? null : { opacity: props.opacity ?? 0.3, onCellContextMenu: !!props.onCellContextMenu, onCellClick: !!props.onCellClick },
      };
    },
    (next) => {
      if (!next) {
        made = false;
        return;
      }
      const { m, make, data } = next;

      const sourceId = `${next.id}-source`;
      const fillLayerId = `${next.id}-fill`;
      const strokeLayerId = `${next.id}-stroke`;
      const selectedLayerId = `${next.id}-selected`;
      const highlightFillId = `${next.id}-highlight-fill`;
      const highlightLineId = `${next.id}-highlight-line`;

      const existingSource = m.getSource(sourceId);
      if (existingSource) {
        (existingSource as maplibregl.GeoJSONSource).setData(data);
      } else if (make) {
        m.addSource(sourceId, {
          type: 'geojson',
          data,
        });

        // Fill layer with data-driven color
        place.add(m, {
          id: fillLayerId,
          type: 'fill',
          source: sourceId,
          filter: ['==', ['get', 'kind'], 'fill'],
          paint: {
            'fill-color': ['get', 'color'],
            'fill-opacity': make.opacity,
          },
        });

        // Stroke layer for cell boundaries — uses the outline geometry, which
        // contains only real cell edges (no pole/antimeridian closure segments)
        place.add(m, {
          id: strokeLayerId,
          type: 'line',
          source: sourceId,
          filter: ['==', ['get', 'kind'], 'outline'],
          paint: {
            'line-color': '#ffffff',
            'line-width': 1,
            'line-opacity': 0.5,
          },
        });

        // Selected cell highlight — uses filter on index, updated by separate effect
        place.add(m, {
          id: selectedLayerId,
          type: 'line',
          source: sourceId,
          filter: ['all', ['==', ['get', 'kind'], 'outline'], ['==', ['get', 'index'], -1]],
          paint: {
            'line-color': '#ffffff',
            'line-width': 3,
            'line-opacity': 1,
          },
        });

        // Click-highlighted cell — brighter fill + emphasized outline
        place.add(m, {
          id: highlightFillId,
          type: 'fill',
          source: sourceId,
          filter: ['all', ['==', ['get', 'kind'], 'fill'], ['==', ['get', 'index'], -1]],
          paint: {
            'fill-color': ['get', 'color'],
            'fill-opacity': Math.min(make.opacity + 0.2, 1),
          },
        });
        place.add(m, {
          id: highlightLineId,
          type: 'line',
          source: sourceId,
          filter: ['all', ['==', ['get', 'kind'], 'outline'], ['==', ['get', 'index'], -1]],
          paint: {
            'line-color': '#ffffff',
            'line-width': 2.5,
            'line-opacity': 0.9,
          },
        });

        // Left-click highlights the cell under the cursor (clicking outside any
        // cell clears it). Map-level handler so it never consumes the click —
        // pages that also act on map clicks keep working.
        highlightClickHandler = (e: maplibregl.MapMouseEvent) => {
          if (!m.getLayer(fillLayerId)) return;
          const features = m.queryRenderedFeatures(e.point, { layers: [fillLayerId] });
          const index = features[0]?.properties?.index;
          setHighlighted(typeof index === 'number' ? index : null);
        };
        m.on('click', highlightClickHandler);

        // Context menu handler — used for both right-click and left-click on cells
        if (make.onCellContextMenu) {
          const handleContextAction = (e: maplibregl.MapMouseEvent) => {
            const features = m.queryRenderedFeatures(e.point, { layers: [fillLayerId] });
            if (features.length > 0) {
              (e.originalEvent as any)._layerHandled = true;
              const index = features[0].properties?.index;
              if (index !== undefined) {
                setHighlighted(index);
                const clickedAt: Coordinate = { lat: e.lngLat.lat, lng: e.lngLat.lng };
                props.onCellContextMenu!(index, clickedAt, {
                  x: e.originalEvent.clientX,
                  y: e.originalEvent.clientY,
                });
              }
            }
          };
          contextMenuHandler = handleContextAction;
          m.on('contextmenu', fillLayerId, contextMenuHandler);
          // Desktop summons the menu via right-click only; on touch a tap opens it.
          if (isTouchDevice) {
            clickHandler = handleContextAction;
            m.on('click', fillLayerId, clickHandler);
          }
        } else if (make.onCellClick) {
          clickHandler = (e: maplibregl.MapMouseEvent) => {
            const features = m.queryRenderedFeatures(e.point, { layers: [fillLayerId] });
            if (features.length > 0) {
              e.originalEvent.stopPropagation();
              const index = features[0].properties?.index;
              if (index !== undefined) {
                props.onCellClick!(index);
              }
            }
          };
          m.on('click', fillLayerId, clickHandler);
        }

        // Cursor change on hover
        m.on('mouseenter', fillLayerId, () => {
          m.getCanvas().style.cursor = 'pointer';
        });
        m.on('mouseleave', fillLayerId, () => {
          m.getCanvas().style.cursor = '';
        });
      }
      made = true;
    },
  );

  // Lightweight effect: update selected cell highlight filter only (no recomputation)
  createEffect(
    () => {
      const m = map();
      if (!m || !isReady()) return null;
      return { m, id: props.id, selectedIndex: props.selectedIndex };
    },
    (next) => {
      if (!next) return;
      const { m } = next;
      const selectedLayerId = `${next.id}-selected`;
      if (m.getLayer(selectedLayerId)) {
        m.setFilter(selectedLayerId, ['all', ['==', ['get', 'kind'], 'outline'], ['==', ['get', 'index'], next.selectedIndex ?? -1]]);
      }
    },
  );

  // Lightweight effect: update fill opacity in place (no recomputation)
  createEffect(
    () => {
      const m = map();
      if (!m || !isReady()) return null;
      return { m, id: props.id, opacity: props.opacity ?? 0.3 };
    },
    (next) => {
      if (!next) return;
      const { m, opacity } = next;
      const fillLayerId = `${next.id}-fill`;
      const highlightFillId = `${next.id}-highlight-fill`;
      if (m.getLayer(fillLayerId)) {
        m.setPaintProperty(fillLayerId, 'fill-opacity', opacity);
      }
      if (m.getLayer(highlightFillId)) {
        m.setPaintProperty(highlightFillId, 'fill-opacity', Math.min(opacity + 0.2, 1));
      }
    },
  );

  // Lightweight effect: the click-highlight filters, on layers made anew
  createEffect(
    () => {
      const m = map();
      if (!m || !isReady()) return null;
      return { m, id: props.id };
    },
    (next) => {
      if (next) showHighlight(next.m, next.id);
    },
  );

  onSettled(() => () => {
    const m = map();
    if (!m) return;

    const sourceId = `${props.id}-source`;
    const fillLayerId = `${props.id}-fill`;
    const strokeLayerId = `${props.id}-stroke`;
    const selectedLayerId = `${props.id}-selected`;
    const highlightFillId = `${props.id}-highlight-fill`;
    const highlightLineId = `${props.id}-highlight-line`;

    if (clickHandler && m.getLayer(fillLayerId)) {
      m.off('click', fillLayerId, clickHandler);
    }
    if (contextMenuHandler && m.getLayer(fillLayerId)) {
      m.off('contextmenu', fillLayerId, contextMenuHandler);
    }
    if (highlightClickHandler) {
      m.off('click', highlightClickHandler);
    }

    // Remove layers in reverse order
    [highlightLineId, highlightFillId, selectedLayerId, strokeLayerId, fillLayerId].forEach((layerId) => {
      if (m.getLayer(layerId)) {
        m.removeLayer(layerId);
      }
    });

    if (m.getSource(sourceId)) {
      m.removeSource(sourceId);
    }
  });

  return place.mark;
}
