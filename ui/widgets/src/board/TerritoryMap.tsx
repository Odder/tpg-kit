// The World Cup page's territory map and its two percentage formats, which the public board's
// Players, Seeds and Head-to-head tabs use too (D59: moved here so neither tool imports the other).
//
// fmtStrength, fmtPct and TerritoryMap. One colour is a token (D38): the canvas's background, the
// theme's page colour, is the tokens' constant for it (`surface-page`: the same string; a canvas can't
// read a CSS variable).

import { type Accessor, createEffect } from 'solid-js';
import type { Coordinate } from '@tpg-kit/geo';
import { DEFAULT_THEME, THEMES } from '@tpg-kit/tokens';

/** Strength (0..1 expected score vs the field) shown as a 0–100 rating. */
export function fmtStrength(s: number): string {
  return (s * 100).toFixed(1);
}

export function fmtPct(p: number, decimals = 1): string {
  if (p <= 0) return '—';
  if (p >= 0.9995) return '100%';
  if (p < 0.001) return '<0.1%';
  return `${(p * 100).toFixed(decimals)}%`;
}

/**
 * Canvas world map with an arbitrary color per land seed — used for the
 * player territory view (field-rank bands) and anything else per-seed.
 *
 * Pass `bounds` ([minLng, minLat, maxLng, maxLat]) to zoom into a region
 * instead of plotting the whole world — used when the seed pool covers a
 * specific draw area (e.g. a Japan-only competition). The region is fitted
 * with equal lat/lng scale and a little padding, centered in the canvas.
 */
export function TerritoryMap(props: {
  seeds: Accessor<Coordinate[]>;
  colors: Accessor<string[] | null>;
  bounds?: Accessor<[number, number, number, number] | null>;
}) {
  let canvas: HTMLCanvasElement | undefined;
  const W = 1000;
  const H = 500;

  createEffect(() => ({ seeds: props.seeds(), colors: props.colors(), bounds: props.bounds?.() ?? null }), draw);

  function draw({ seeds, colors, bounds: b }: { seeds: Coordinate[]; colors: string[] | null; bounds: [number, number, number, number] | null }) {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = THEMES[DEFAULT_THEME]['surface-page'];
    ctx.fillRect(0, 0, W, H);
    if (!colors) return;

    let toX = (lng: number) => ((lng + 180) / 360) * W;
    let toY = (lat: number) => ((90 - lat) / 180) * H;
    if (b) {
      const padLng = (b[2] - b[0]) * 0.05 || 1;
      const padLat = (b[3] - b[1]) * 0.05 || 1;
      const minLng = Math.max(-180, b[0] - padLng);
      const maxLng = Math.min(180, b[2] + padLng);
      const minLat = Math.max(-90, b[1] - padLat);
      const maxLat = Math.min(90, b[3] + padLat);
      const scale = Math.min(W / (maxLng - minLng), H / (maxLat - minLat));
      const offX = (W - (maxLng - minLng) * scale) / 2;
      const offY = (H - (maxLat - minLat) * scale) / 2;
      toX = (lng) => offX + (lng - minLng) * scale;
      toY = (lat) => offY + (maxLat - lat) * scale;
    }

    const n = Math.min(seeds.length, colors.length);
    for (let i = 0; i < n; i++) {
      const s = seeds[i];
      ctx.fillStyle = colors[i];
      ctx.fillRect(toX(s.lng) - 1.5, toY(s.lat) - 1.5, 3, 3);
    }
  }

  return <canvas ref={canvas} width={W} height={H} class="w-full rounded-lg border border-white/10" style={{ 'aspect-ratio': '2 / 1' }} />;
}
