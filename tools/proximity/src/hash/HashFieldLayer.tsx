import type * as maplibregl from 'maplibre-gl';
import { createEffect, onCleanup } from 'solid-js';
import { useMapContext } from '@tpg-kit/map';
import { HASH_TILE_SIZE, hashFieldMaxZoom, hashFieldUrls, type FieldDetail } from './hash-client';

interface HashFieldLayerProps {
  id: string;
  targets: { lat: number; lng: number }[];
  /** Colour only spots whose hash lands within this many km. */
  withinKm: number;
  /** How far a submission may sit from its photo, km: zoomed in, a pixel shows the best within it. */
  fudgeKm: number;
  detail: FieldDetail;
  /** The wash's opacity; the marks are always solid. */
  opacity: number;
}

/**
 * The reverse-hash field: each block coloured by the best hash a photo taken
 * inside it can be submitted as (lib/hash/field.ts), tiles drawn in workers.
 * Two layers from one computation: the wash (every lit block, see-through)
 * and the marks over it (lone spots solid, small ones ringed) — so a spot on
 * its own never gets lost, and a crowd of them never hides the map.
 * Nearest-neighbour resampling keeps the wash's blocks honest — a blur would
 * show spots that aren't there; the marks are drawn a pixel per screen pixel,
 * so smoothing only softens their rings. Both sit under the basemap's labels.
 */
export function HashFieldLayer(props: HashFieldLayerProps) {
  const { map, isReady } = useMapContext();
  const parts = [
    { source: `${props.id}-source`, layer: `${props.id}-raster`, part: 'wash' as const, resampling: 'nearest' as const },
    { source: `${props.id}-marks-source`, layer: `${props.id}-marks`, part: 'marks' as const, resampling: 'linear' as const },
  ];

  createEffect(() => {
    const m = map();
    if (!m || !isReady()) return;
    const urls = hashFieldUrls({ targets: props.targets, withinKm: props.withinKm, fudgeKm: props.fudgeKm, detail: props.detail });
    const maxzoom = hashFieldMaxZoom(props.detail);
    const opacity = { wash: props.opacity, marks: 1 };

    const sources = parts.map((p) => m.getSource(p.source) as maplibregl.RasterTileSource | undefined);
    if (sources.every((s) => s && s.maxzoom === maxzoom)) {
      parts.forEach((p, i) => {
        if (sources[i]!.tiles?.[0] !== urls[p.part]) sources[i]!.setTiles([urls[p.part]]);
        m.setPaintProperty(p.layer, 'raster-opacity', opacity[p.part]);
      });
      return;
    }
    for (const p of parts) {
      if (m.getLayer(p.layer)) m.removeLayer(p.layer);
      if (m.getSource(p.source)) m.removeSource(p.source);
    }
    const labels = m.getStyle().layers.find((l) => l.type === 'symbol')?.id;
    for (const p of parts) {
      m.addSource(p.source, { type: 'raster', tiles: [urls[p.part]], tileSize: HASH_TILE_SIZE, maxzoom });
      m.addLayer(
        {
          id: p.layer,
          type: 'raster',
          source: p.source,
          paint: { 'raster-opacity': opacity[p.part], 'raster-resampling': p.resampling, 'raster-fade-duration': 0 },
        },
        labels,
      );
    }
  });

  onCleanup(() => {
    const m = map();
    if (!m) return;
    for (const p of parts) {
      if (m.getLayer(p.layer)) m.removeLayer(p.layer);
      if (m.getSource(p.source)) m.removeSource(p.source);
    }
  });

  return null;
}
