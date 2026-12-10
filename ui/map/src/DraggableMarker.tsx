import { createEffect, untrack } from 'solid-js';
import * as maplibregl from 'maplibre-gl';
import { useMapContext } from './MapContext';
import type { Coordinate } from '@tpg-kit/geo';
import { latLng } from './plain';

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

  createEffect(
    () => {
      const m = map();
      if (!m) return null;
      return {
        m,
        // The marker is made once per map with the position and the draggable flag it has then: the
        // effects below keep both in step, so making it must not follow them.
        start: untrack(() => ({ draggable: props.draggable ?? true, coord: latLng(props.coord) })),
        swallowClicks: props.swallowClicks,
      };
    },
    (next) => {
      if (!next) return;
      const { m, start } = next;
      const made = new maplibregl.Marker({ element: el, draggable: start.draggable }).setLngLat([start.coord.lng, start.coord.lat]).addTo(m);
      marker = made;
      // The marker sits above the canvas, so right-clicks on it never reach the
      // map — hand them over so the point's context menu still opens.
      const forward = (e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        m.fire(new maplibregl.MapMouseEvent('contextmenu', m, e));
      };
      el.addEventListener('contextmenu', forward);
      const swallow = (e: MouseEvent) => e.stopPropagation();
      if (next.swallowClicks) el.addEventListener('click', swallow);
      made.on('dragstart', () => {
        dragging = true;
        el.style.cursor = 'grabbing';
      });
      made.on('dragend', () => {
        dragging = false;
        el.style.cursor = 'grab';
        const ll = made.getLngLat().wrap();
        props.onDragEnd?.({ lat: ll.lat, lng: ll.lng });
      });
      return () => {
        made.remove();
        marker = null;
        el.removeEventListener('click', swallow);
        el.removeEventListener('contextmenu', forward);
      };
    },
  );

  createEffect(
    () => props.label,
    (label) => {
      tag.textContent = label ?? '';
      if (label && !tag.isConnected) el.appendChild(tag);
      else if (!label && tag.isConnected) tag.remove();
    },
  );

  createEffect(
    () => ({ color: props.color, draggable: props.draggable }),
    ({ color, draggable }) => {
      el.style.background = color;
      el.style.cursor = draggable === false ? 'default' : 'grab';
      marker?.setDraggable(draggable ?? true);
    },
  );

  // The two numbers are read here, where the reads are tracked: a coordinate edited in place in a
  // store moves the marker too.
  createEffect(
    () => latLng(props.coord),
    ({ lat, lng }) => {
      if (marker && !dragging) marker.setLngLat([lng, lat]);
    },
  );

  return null;
}
