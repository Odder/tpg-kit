import { createEffect, onCleanup, untrack } from 'solid-js';
import * as maplibregl from 'maplibre-gl';
import { useMapContext } from './MapContext';
import type { Coordinate } from '@tpg-kit/geo';

/**
 * A single highlighted point you can drag. DOM marker (not a layer) so the
 * drag follows the pointer at full frame rate regardless of dataset size.
 */
export function DraggableMarker(props: {
  coord: Coordinate;
  color: string;
  draggable?: boolean;
  onDragEnd?: (coord: Coordinate) => void;
  /** Optional text shown beside the dot (e.g. a name). */
  label?: string;
  /**
   * Keep clicks on the marker from reaching the map (a click on the map adds
   * something on some pages — and the browser fires a click after every drag).
   */
  swallowClicks?: boolean;
}) {
  const { map } = useMapContext();
  let marker: maplibregl.Marker | null = null;
  let dragging = false;

  const el = document.createElement('div');
  el.style.cssText =
    'width:16px;height:16px;border-radius:50%;border:2.5px solid #fff;box-shadow:0 0 0 6px rgb(var(--tpg-accent-blue) / 0.25),0 2px 8px rgba(0,0,0,0.5);';
  const tag = document.createElement('span');
  tag.style.cssText =
    'position:absolute;left:20px;top:50%;transform:translateY(-50%);white-space:nowrap;font:600 12px Inter,system-ui,sans-serif;color:rgb(var(--tpg-text-primary));text-shadow:0 1px 3px #000,0 0 6px #000;pointer-events:none;';

  createEffect(() => {
    const m = map();
    if (!m) return;
    // created once per map; position/draggable are kept in sync by the effects below
    marker = untrack(() => new maplibregl.Marker({ element: el, draggable: props.draggable ?? true }).setLngLat([props.coord.lng, props.coord.lat]).addTo(m));
    // The marker sits above the canvas, so right-clicks on it never reach the
    // map — hand them over so the point's context menu still opens.
    const forward = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      m.fire(new maplibregl.MapMouseEvent('contextmenu', m, e));
    };
    el.addEventListener('contextmenu', forward);
    onCleanup(() => el.removeEventListener('contextmenu', forward));
    if (props.swallowClicks) {
      const swallow = (e: MouseEvent) => e.stopPropagation();
      el.addEventListener('click', swallow);
      onCleanup(() => el.removeEventListener('click', swallow));
    }
    marker.on('dragstart', () => {
      dragging = true;
      el.style.cursor = 'grabbing';
    });
    marker.on('dragend', () => {
      dragging = false;
      el.style.cursor = 'grab';
      const ll = marker!.getLngLat().wrap();
      props.onDragEnd?.({ lat: ll.lat, lng: ll.lng });
    });
    onCleanup(() => {
      marker?.remove();
      marker = null;
    });
  });

  createEffect(() => {
    tag.textContent = props.label ?? '';
    if (props.label && !tag.isConnected) el.appendChild(tag);
    else if (!props.label && tag.isConnected) tag.remove();
  });

  createEffect(() => {
    el.style.background = props.color;
    el.style.cursor = props.draggable === false ? 'default' : 'grab';
    marker?.setDraggable(props.draggable ?? true);
  });

  createEffect(() => {
    const { lat, lng } = props.coord;
    if (marker && !dragging) marker.setLngLat([lng, lat]);
  });

  return null;
}
