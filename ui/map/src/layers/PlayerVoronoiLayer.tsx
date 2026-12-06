import type * as maplibregl from 'maplibre-gl';
import { createEffect, createMemo, onSettled } from 'solid-js';
import { useMapContext } from '../MapContext';
import { createLayerPlace } from '../place';
import { voronoiCellsToGeoJSON } from '@tpg-kit/geo';
import { initWasm, wasmReady as wasmReadyReadable, wasmComputeVoronoi } from '@tpg-kit/geo-wasm';
import { fromReadable } from '@tpg-kit/solid';
import { startTimer } from '@tpg-kit/base';
import type { Point, Coordinate } from '@tpg-kit/geo';

// On touch a tap opens the context menu; on desktop only right-click does.
const isTouchDevice = typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0);

interface PlayerPoints {
  id: string;
  name: string;
  color: string;
  points: Point[];
}

interface PlayerVoronoiLayerProps {
  id: string;
  players: PlayerPoints[];
  onCellClick?: (playerId: string, pointIndex: number) => void;
  onCellContextMenu?: (playerId: string, pointIndex: number, clickedAt: Coordinate, pos: { x: number; y: number }) => void;
  selectedPlayerId?: string;
  opacity?: number;
}

interface PointWithPlayer {
  coord: Coordinate;
  playerId: string;
  playerName: string;
  playerColor: string;
  pointIndex: number;
}

const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

/**
 * Voronoi layer for multiple players, where each cell is colored by the player
 * who owns that point. Useful for visualizing which player is "closest" from
 * any location on the map. Cells are computed in WASM and rendered with exact
 * great-circle edges, antimeridian and pole handling via voronoiCellsToGeoJSON.
 */
export function PlayerVoronoiLayer(props: PlayerVoronoiLayerProps) {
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

  // Cell highlighted by clicking it on the map. Not a signal: only the map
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

  // Memoized heavy computation — recomputes only when players change or WASM
  // loads. Selection changes are handled by the lightweight filter effect.
  const voronoiData = createMemo<GeoJSON.FeatureCollection>(() => {
    // Flatten all player points into a single array with metadata
    const allPoints: PointWithPlayer[] = [];
    const playerSetIds = new Map<string, number>();
    for (const player of props.players) {
      if (!playerSetIds.has(player.id)) playerSetIds.set(player.id, playerSetIds.size);
      player.points.forEach((point, pointIndex) => {
        allPoints.push({
          coord: { lat: point.lat, lng: point.lng },
          playerId: player.id,
          playerName: player.name,
          playerColor: player.color,
          pointIndex,
        });
      });
    }

    if (!wasmReady() || allPoints.length < 3) return EMPTY;

    const timer = startTimer('RENDER', `PlayerVoronoiLayer:geojson:${props.id}`);
    const cells = wasmComputeVoronoi(
      allPoints.map((p) => ({
        lat: p.coord.lat,
        lng: p.coord.lng,
        setId: playerSetIds.get(p.playerId) ?? 0,
      })),
    );
    if (!cells) {
      timer.stop({ points: allPoints.length, status: 'wasm_failed' });
      return EMPTY;
    }

    const data = voronoiCellsToGeoJSON({
      cells,
      generators: allPoints.map((p) => p.coord),
      cellProperties: (cell) => {
        const pointInfo = allPoints[cell.point_index];
        if (!pointInfo) return null;
        return {
          index: cell.point_index,
          playerId: pointInfo.playerId,
          playerName: pointInfo.playerName,
          color: pointInfo.playerColor,
          pointIndex: pointInfo.pointIndex,
        };
      },
    });
    timer.stop({ points: allPoints.length, features: data.features.length });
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

        // Fill layer with player colors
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

        // Stroke layer for cell boundaries — outline geometry contains only
        // real cell edges (no pole/antimeridian closure segments)
        place.add(m, {
          id: strokeLayerId,
          type: 'line',
          source: sourceId,
          filter: ['==', ['get', 'kind'], 'outline'],
          paint: {
            'line-color': '#ffffff',
            'line-width': 0.5,
            'line-opacity': 0.4,
          },
        });

        // Selected player highlight (thicker border for selected player's cells)
        place.add(m, {
          id: selectedLayerId,
          type: 'line',
          source: sourceId,
          filter: ['all', ['==', ['get', 'kind'], 'outline'], ['==', ['get', 'playerId'], '']],
          paint: {
            'line-color': '#ffffff',
            'line-width': 2,
            'line-opacity': 0.8,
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
              const playerId = features[0].properties?.playerId;
              const pointIndex = features[0].properties?.pointIndex;
              const cellIndex = features[0].properties?.index;
              if (playerId !== undefined && pointIndex !== undefined) {
                if (typeof cellIndex === 'number') setHighlighted(cellIndex);
                const clickedAt: Coordinate = { lat: e.lngLat.lat, lng: e.lngLat.lng };
                props.onCellContextMenu!(playerId, pointIndex, clickedAt, {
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
              const playerId = features[0].properties?.playerId;
              const pointIndex = features[0].properties?.pointIndex;
              if (playerId !== undefined && pointIndex !== undefined) {
                props.onCellClick!(playerId, pointIndex);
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

  // Lightweight effect: update selected player highlight filter only (no recomputation)
  createEffect(
    () => {
      const m = map();
      if (!m || !isReady()) return null;
      return { m, id: props.id, selectedPlayerId: props.selectedPlayerId ?? '' };
    },
    (next) => {
      if (!next) return;
      const { m } = next;
      const selectedLayerId = `${next.id}-selected`;
      if (m.getLayer(selectedLayerId)) {
        m.setFilter(selectedLayerId, ['all', ['==', ['get', 'kind'], 'outline'], ['==', ['get', 'playerId'], next.selectedPlayerId]]);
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
