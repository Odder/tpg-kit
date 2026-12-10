import { createEffect } from 'solid-js';
import { useMapContext } from './MapContext';

/**
 * Reports the map's zoom to the page — for decisions that depend on how close
 * the view already is (e.g. flying to a point without zooming back out).
 */
export function MapZoomProbe(props: { onZoom: (zoom: number) => void }) {
  const { map, isReady } = useMapContext();

  createEffect(
    () => {
      const m = map();
      if (!m || !isReady()) return null;
      return { m, onZoom: props.onZoom };
    },
    (next) => {
      if (!next) return;
      const { m, onZoom } = next;
      const report = () => onZoom(m.getZoom());
      report();
      m.on('moveend', report);
      m.on('zoomend', report);
      return () => {
        m.off('moveend', report);
        m.off('zoomend', report);
      };
    },
  );

  return null;
}
