import { createEffect, onCleanup } from 'solid-js';
import { useMapContext } from './MapContext';

/**
 * Reports the map's zoom to the page — for decisions that depend on how close
 * the view already is (e.g. flying to a point without zooming back out).
 */
export function MapZoomProbe(props: { onZoom: (zoom: number) => void }) {
  const { map, isReady } = useMapContext();

  createEffect(() => {
    const m = map();
    if (!m || !isReady()) return;
    const report = () => props.onZoom(m.getZoom());
    report();
    m.on('moveend', report);
    m.on('zoomend', report);
    onCleanup(() => {
      m.off('moveend', report);
      m.off('zoomend', report);
    });
  });

  return null;
}
