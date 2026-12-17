// Embedded map preview for a community CSV's points.
//
// Two flavors:
//
// - Inline (default): always opens at a fixed Europe-centered overview so
//   the user gets a consistent global frame regardless of where the points
//   actually are. Pan/zoom freely from there.
//
// - fitToBounds=true: auto-fits the camera to the bounding box of the
//   supplied points. Used by MapPreviewModal for the fullscreen "explore"
//   view where focusing on the data matters more than the global frame.
//
// Point styling is driven by the user's mapTheme settings — same look and
// feel as the source points on Closest > Single, so people aren't surprised
// by a different render in the embed.

import { createMemo, Show } from 'solid-js';
import { Map as MapComponent } from '@tpg-kit/map';
import { CircleLayer } from '@tpg-kit/map';
import { useServices } from '../services';
import type { Coordinate, Point } from '@tpg-kit/geo';

interface CommunityMapProps {
  points: Point[];
  /** Tailwind sizing class for the wrapper, e.g. "h-72 w-full". */
  class?: string;
  /** Show a small "N points" badge in the bottom-left corner. */
  showCountBadge?: boolean;
  /**
   * If true, fit the camera to the points' bounding box on mount instead of
   * using the default Europe-centered view. Used by MapPreviewModal.
   */
  fitToBounds?: boolean;
}

/**
 * Default opening view for inline previews. Europe roughly centered
 * horizontally, slightly north of the equator so the northern hemisphere
 * (Europe + USA) gets the upper portion and the southern landmasses
 * (Africa, parts of SA, Australia) fit below. Zoom 1.5 keeps almost a
 * full world inside typical container widths.
 */
const DEFAULT_CENTER: Coordinate = { lat: 25, lng: 15 };
const DEFAULT_ZOOM = 1.5;

/** Compute the [SW, NE] bounding box for a non-empty point set. */
function computeBounds(points: Point[]): [Coordinate, Coordinate] | null {
  if (points.length === 0) return null;
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const p of points) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lng < minLng) minLng = p.lng;
    if (p.lng > maxLng) maxLng = p.lng;
  }
  if (minLat === maxLat && minLng === maxLng) {
    // Single-point bounds: pad slightly so the camera doesn't infinite-zoom.
    return [
      { lat: minLat - 0.1, lng: minLng - 0.1 },
      { lat: maxLat + 0.1, lng: maxLng + 0.1 },
    ];
  }
  return [
    { lat: minLat, lng: minLng },
    { lat: maxLat, lng: maxLng },
  ];
}

export function CommunityMap(props: CommunityMapProps) {
  const { mapTheme } = useServices().settings;
  const bounds = createMemo(() => (props.fitToBounds ? computeBounds(props.points) : null));

  return (
    <div class={`relative overflow-hidden rounded-lg border border-white/10 ${props.class ?? ''}`}>
      <Show
        when={props.points.length > 0}
        fallback={<div class="flex items-center justify-center h-full text-text-muted text-sm bg-bg-secondary">No points to preview.</div>}
      >
        <MapComponent flyToBounds={bounds()} center={DEFAULT_CENTER} zoom={DEFAULT_ZOOM} class="w-full h-full">
          <CircleLayer
            id="community-preview-points"
            points={props.points}
            color={mapTheme().colorA}
            minPixelRadius={mapTheme().pointSize}
            strokeWidth={mapTheme().pointBorders ? 1 : 0}
          />
        </MapComponent>
        {/* At the bottom left (D54): the map's own buttons hold the top left, its zoom control the top
            right on a desktop, the attribution the bottom right. */}
        <Show when={props.showCountBadge}>
          <div class="absolute bottom-2 left-2 px-2.5 py-1 rounded-md bg-bg-primary/80 backdrop-blur-sm border border-white/10 text-xs text-text-secondary pointer-events-none">
            {props.points.length.toLocaleString('en-US')} points
          </div>
        </Show>
      </Show>
    </div>
  );
}
