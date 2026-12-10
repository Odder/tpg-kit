import type * as maplibregl from 'maplibre-gl';
import { createEffect, onSettled } from 'solid-js';
import { createLayerPlace, useMapContext } from '@tpg-kit/map';
import { gridEast, gridNorth, type HeatGrid } from '@tpg-kit/line-heat';

/**
 * One-hue sequential ramp, dark → light so the bright end (good) stands off
 * the dark basemap and the low end recedes into it.
 */
export const RAMP = ['#0d366b', '#184f95', '#256abf', '#3987e5', '#6da7ec', '#9ec5f4', '#cde2fb'];
const RAMP_RGB = RAMP.map((h) => [1, 3, 5].map((o) => parseInt(h.slice(o, o + 2), 16)));

function rampAt(t: number): [number, number, number] {
  const x = Math.max(0, Math.min(1, t)) * (RAMP_RGB.length - 1);
  const i = Math.min(RAMP_RGB.length - 2, Math.floor(x));
  const f = x - i;
  const a = RAMP_RGB[i],
    b = RAMP_RGB[i + 1];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

/** CSS gradient of the ramp, for legends. */
export const RAMP_CSS = `linear-gradient(to right, ${RAMP.join(', ')})`;

const mercY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
const latOfMercY = (y: number) => (360 / Math.PI) * Math.atan(Math.exp(y)) - 90;

interface HeatGridLayerProps {
  id: string;
  grid: HeatGrid;
  values: Float32Array;
  /** Where a value sits on the ramp, 0–1; NaN leaves the cell clear. */
  toT: (v: number) => number;
  opacity: number;
  /** Bumped by the page when `values` changed in place. */
  version: number;
}

/**
 * A lat/lng grid painted as one image. MapLibre stretches an image source
 * linearly in Web Mercator, so the canvas rows are laid out in Mercator y and
 * each looks up the grid row under it. Nearest resampling: cells stay cells.
 * It sits under the basemap's labels; on a basemap that has none, where it's
 * written among the page's layers (the first: under its arcs).
 */
export function HeatGridLayer(props: HeatGridLayerProps) {
  const { map, isReady } = useMapContext();
  // Where this layer is written among the page's layers: it goes there, or under the basemap's labels
  // when those are lower.
  const place = createLayerPlace();
  const idsOf = (id: string) => ({ sourceId: `${id}-source`, layerId: `${id}-raster` });
  const canvas = document.createElement('canvas');

  function paint(g: HeatGrid, values: Float32Array, toT: (v: number) => number): string {
    const north = gridNorth(g),
      south = g.south;
    const w = g.cols;
    const yN = mercY(north),
      yS = mercY(south);
    const h = Math.max(1, Math.round((w * (yN - yS)) / ((g.cols * g.step * Math.PI) / 180)));
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      const lat = latOfMercY(yN - ((y + 0.5) / h) * (yN - yS));
      const row = Math.min(g.rows - 1, Math.max(0, Math.floor((lat - south) / g.step)));
      for (let x = 0; x < w; x++) {
        const t = toT(values[row * g.cols + x]);
        const o = (y * w + x) * 4;
        if (Number.isNaN(t)) {
          img.data[o + 3] = 0;
          continue;
        }
        const [r, gr, b] = rampAt(t);
        img.data[o] = r;
        img.data[o + 1] = gr;
        img.data[o + 2] = b;
        img.data[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return canvas.toDataURL();
  }

  // One effect in two halves, as @tpg-kit/map's layers are written: compute reads the map and the
  // props (`version` among them: the values change in place), apply paints and talks to MapLibre.
  createEffect(
    () => {
      const m = map();
      if (!m || !isReady()) return null;
      void props.version;
      return { m, ...idsOf(props.id), grid: props.grid, values: props.values, toT: props.toT, opacity: props.opacity };
    },
    (next) => {
      if (!next) return;
      const { m, sourceId, layerId, grid: g, opacity } = next;
      const east = gridEast(g),
        north = gridNorth(g);
      const coordinates: [[number, number], [number, number], [number, number], [number, number]] = [
        [g.west, north],
        [east, north],
        [east, g.south],
        [g.west, g.south],
      ];
      const url = paint(g, next.values, next.toT);
      const src = m.getSource(sourceId) as maplibregl.ImageSource | undefined;
      if (src) {
        src.updateImage({ url, coordinates });
        m.setPaintProperty(layerId, 'raster-opacity', opacity);
        return;
      }
      m.addSource(sourceId, { type: 'image', url, coordinates });
      // The style's first symbol layer: the basemap's labels, or on a basemap without any, one of the page's own.
      const labels = m.getStyle().layers.find((l) => l.type === 'symbol')?.id;
      place.add(
        m,
        {
          id: layerId,
          type: 'raster',
          source: sourceId,
          paint: { 'raster-opacity': opacity, 'raster-resampling': 'nearest', 'raster-fade-duration': 0 },
        },
        labels,
      );
    },
  );

  onSettled(() => () => {
    const m = map();
    if (!m) return;
    const { sourceId, layerId } = idsOf(props.id);
    if (m.getLayer(layerId)) m.removeLayer(layerId);
    if (m.getSource(sourceId)) m.removeSource(sourceId);
  });

  return place.mark;
}
