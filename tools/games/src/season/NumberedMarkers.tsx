import { createEffect } from 'solid-js';
import * as maplibregl from 'maplibre-gl';
import { useMapContext } from '@tpg-kit/map';
import type { Coordinate } from '@tpg-kit/geo';

export interface NumberedMarker {
  coord: Coordinate;
  label: string;
  color: string;
  /** Text colour on the badge (dark on light fills). */
  ink?: string;
  dim?: boolean;
  /** Pixel offset from the point, e.g. to sit beside a pin that's already there. */
  offset?: [number, number];
}

/**
 * Small numbered badges drawn over the map (the finder order). Plain HTML
 * markers — there are only ever a handful — and click-through: the batched
 * marker layer underneath keeps handling clicks and the context menu.
 */
export function NumberedMarkers(props: { markers: NumberedMarker[] }) {
  const { map, isReady } = useMapContext();

  // The badges of one list of markers: made when the list (or the map) changes, removed before the next
  // ones are made and when the layer goes.
  createEffect(
    () => ({ m: isReady() ? map() : null, markers: props.markers }),
    ({ m, markers }) => {
      if (!m) return;
      const live: maplibregl.Marker[] = [];
      for (const mk of markers) {
        const el = document.createElement('div');
        el.textContent = mk.label;
        el.setAttribute('aria-hidden', 'true');
        el.style.cssText = [
          'width:18px',
          'height:18px',
          'border-radius:9999px',
          'display:flex',
          'align-items:center',
          'justify-content:center',
          'font:700 10px/1 Inter,system-ui,sans-serif',
          'pointer-events:none',
          `background:${mk.color}`,
          `color:${mk.ink ?? '#1a1406'}`,
          'box-shadow:0 0 0 2px #0f0f1a',
          `opacity:${mk.dim ? 0.25 : 1}`,
        ].join(';');
        live.push(new maplibregl.Marker({ element: el, offset: mk.offset }).setLngLat([mk.coord.lng, mk.coord.lat]).addTo(m));
      }
      return () => {
        for (const marker of live) marker.remove();
      };
    },
  );
  return null;
}
